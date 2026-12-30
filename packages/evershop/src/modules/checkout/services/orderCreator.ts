import {
  commit,
  getConnection,
  insert,
  PoolClient,
  rollback,
  select,
  startTransaction,
  update
} from '@evershop/postgres-query-builder';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../../../lib/postgres/connection.js';
import { getConfig } from '../../../lib/util/getConfig.js';
import { hookable, hookBefore, hookAfter } from '../../../lib/util/hookable.js';
import type { OrderRow, InsertResultWithRow } from '../../../types/db/index.js';
import { PaymentStatus } from '../../../types/order.js';
import addOrderActivityLog from '../../oms/services/addOrderActivityLog.js';
import { insertOrder } from '../../oms/services/orderNumber.js';
import { resolveOrderStatus } from '../../oms/services/updateOrderStatus.js';
import { Cart } from './cart/Cart.js';
import { validateBeforeCreateOrder } from './orderValidator.js';

// ============================================================================
// Hook Type Exports - Import these when registering hooks for type safety
// ============================================================================

/** Context available in saveOrder hooks via 'this' */
export interface SaveOrderContext {
  cart: Cart;
}

/** Arguments passed to saveOrder function */
export type SaveOrderArgs = [cart: Cart, connection: PoolClient];

/** Context available in saveOrderItems hooks via 'this' */
export interface SaveOrderItemsContext {
  cart: Cart;
}

/** Arguments passed to saveOrderItems function */
export type SaveOrderItemsArgs = [
  cart: Cart,
  orderId: number,
  connection: PoolClient
];

/** Context available in disableCart hooks via 'this' */
export interface DisableCartContext {
  cart: Cart;
}

/** Arguments passed to disableCart function */
export type DisableCartArgs = [cartId: number, connection: PoolClient];

/** Context available in createOrderFunc hooks via 'this' */
export interface CreateOrderContext {
  cart: Cart;
}

/** Arguments passed to createOrderFunc function */
export type CreateOrderArgs = [cart: Cart];

// ============================================================================
// Order Result Type - Extends DB type with insert result
// ============================================================================

export type CreateOrderResult = InsertResultWithRow<OrderRow>;

async function disableCart(cartId: number, connection: PoolClient) {
  const cart = await update('cart')
    .given({ status: false })
    .where('cart_id', '=', cartId)
    .execute(connection);
  return cart;
}

async function saveOrder<T = CreateOrderResult>(
  cart: Cart,
  connection: PoolClient
): Promise<T> {
  const paymentStatusList = getConfig('oms.order.paymentStatus', {}) as Record<
    string,
    PaymentStatus
  >;
  // `order.shipment_status` holds an order-level ROLLUP value (one of
  // `pending` / `partially_shipped` / `shipped` / `partially_delivered` /
  // `delivered` / `canceled`), not a per-shipment status code. A brand-new
  // order has zero shipments by construction → the rollup is `pending`
  // ("no items shipped yet"). Hardcoded here; the rollup recompute that
  // runs after the order items are inserted will overwrite this if the
  // order is all-digital (→ rollup short-circuits to `delivered`).
  const defaultShipmentStatus = 'pending';

  let defaultPaymentStatus;
  Object.keys(paymentStatusList).forEach((key) => {
    if (paymentStatusList[key].isDefault) {
      defaultPaymentStatus = key;
    }
  });
  // Cart → order address copy. Column-agnostic on purpose (spec § 1.11, § 3.1
  // strict three-table parity): the whole `cart_address` row — the fourteen
  // shared columns and the `extra` JSONB, which `given()` serializes as is —
  // lands in `order_address` without naming a field, so a registered extra
  // field reaches the order untouched. An extension that keeps address data in
  // a side table keyed by uuid carries it across with `hookAfter('createOrder')`
  // (acceptance #12).
  let shipAddr;
  if (cart.getData('shipping_address_id')) {
    // Save the shipping address
    const cartShippingAddress = await select()
      .from('cart_address')
      .where('cart_address_id', '=', cart.getData('shipping_address_id'))
      .load(connection);
    delete cartShippingAddress.uuid;
    shipAddr = await insert('order_address')
      .given(cartShippingAddress)
      .execute(connection);
  }

  // Save the billing address. Optional for zero-total orders (nothing is
  // charged, taxed, or invoiced there) — the `billingAddress` validation
  // rule requires it for every other order.
  let billAddr;
  if (cart.getData('billing_address_id')) {
    const cartBillingAddress = await select()
      .from('cart_address')
      .where('cart_address_id', '=', cart.getData('billing_address_id'))
      .load(connection);
    delete cartBillingAddress.uuid;
    billAddr = await insert('order_address')
      .given(cartBillingAddress)
      .execute(connection);
  }

  const orderStatus = resolveOrderStatus(
    defaultPaymentStatus,
    defaultShipmentStatus
  );

  // Save order to DB. Its number is built from the id it gets, so two
  // checkouts at the same time never share one (they used to: both read the
  // same highest order id). Extensions change the number with an
  // `orderNumber` processor, see oms/services/orderNumber.ts.
  const order = await insertOrder(
    connection,
    {
      ...cart.exportData(),
      // The cart's own times (when the shopper started it, when it last
      // changed) are not the order's: left out, the order gets the time it
      // is placed
      created_at: undefined,
      updated_at: undefined,
      uuid: uuidv4().replace(/-/g, ''),
      // FIXME: Must be structured
      shipping_address_id: shipAddr ? shipAddr.insertId : null,
      billing_address_id: billAddr ? billAddr.insertId : null,
      status: orderStatus,
      payment_status: defaultPaymentStatus,
      shipment_status: defaultShipmentStatus
    },
    {
      source: 'checkout',
      shippingAddress: shipAddr ?? null,
      billingAddress: billAddr ?? null,
      cart
    }
  );
  return order as unknown as T;
}

async function saveOrderItems(
  cart: Cart,
  orderId: number,
  connection: PoolClient
) {
  // Save order items
  const items = cart.getItems();
  const savedItems = await Promise.all(
    items.map(async (item) => {
      await insert('order_item')
        .given({
          ...item.export(),
          uuid: uuidv4().replace(/-/g, ''),
          order_item_order_id: orderId
        })
        .execute(connection);
    })
  );
  return savedItems;
}

/**
 * Lock the stock of the cart's products until the order is committed, and
 * check that it still covers the cart. The cart's own check (the `qty` field)
 * read the stock without a lock, before this transaction, so checkouts at the
 * same moment all pass it; the trigger that takes the stock when the order
 * items are saved does not check it. The rows are locked in the order of the
 * product id, so carts that share products cannot deadlock.
 */
async function lockAndCheckStock(cart: Cart, connection: PoolClient) {
  const qtyByProduct = new Map<number, number>();
  cart.getItems().forEach((item) => {
    const { product_id: productId, qty } = item.export();
    if (productId) {
      const id = Number(productId);
      qtyByProduct.set(id, (qtyByProduct.get(id) ?? 0) + Number(qty));
    }
  });
  if (qtyByProduct.size === 0) {
    return;
  }
  const { rows } = await connection.query(
    `SELECT product_inventory_product_id AS product_id, qty
       FROM product_inventory
      WHERE product_inventory_product_id = ANY($1::int[])
        AND manage_stock = TRUE
      ORDER BY product_inventory_product_id
        FOR UPDATE`,
    [[...qtyByProduct.keys()]]
  );
  if (rows.some((row) => row.qty < (qtyByProduct.get(row.product_id) ?? 0))) {
    throw new Error('We do not have enough stock');
  }
}

async function createOrderFunc<T extends CreateOrderResult>(cart: Cart) {
  // Start creating order
  const connection = await getConnection(pool);
  try {
    await startTransaction(connection);

    // Validate the cart
    const validateResult = await validateBeforeCreateOrder(cart);
    if (!validateResult.valid) {
      throw new Error(
        `Order validation failed: ${validateResult.errors.join('\r\n-- ')}`
      );
    }

    // Checkouts of the same product wait here for each other
    await lockAndCheckStock(cart, connection);

    // Save order to DB
    const order = await hookable(saveOrder<T>, { cart })(cart, connection);

    // Save order items
    await hookable(saveOrderItems, { cart })(cart, order.insertId, connection);

    // Multi-shipment refactor (A3): recompute order.shipment_status from the
    // rollup now that items are in the DB. For all-digital orders this writes
    // `'delivered'` (vacuously true — no shippable items). For physical orders
    // it stays `'pending'`. The bootstrap `hookAfter('changeShipmentStatus')`
    // re-runs psoMapping so order.status reflects the new shipment_status.
    // Replaces the legacy `createShipmentForVirtualProductsOrder` hook.
    const { recomputeOrderShipmentStatus } = await import(
      '../../oms/services/recomputeOrderShipmentStatus.js'
    );
    await recomputeOrderShipmentStatus(order.insertId, connection);

    // Save order activity
    await addOrderActivityLog(
      order.insertId,
      `Order has been created`,
      false,
      connection
    );

    // Disable the cart
    await hookable(disableCart, { cart })(cart.getData('cart_id'), connection);

    await commit(connection);
    return order;
  } catch (e) {
    await rollback(connection);
    throw e;
  }
}

/**
 * Create a new order from the cart
 * @param cart
 * @returns {Promise<Object>} - The created order object
 * @throws {Error} - If the order creation fails due to validation errors or database issues
 */
export const createOrder = async <T extends CreateOrderResult>(
  cart: Cart
): Promise<T> => {
  const order = await hookable(createOrderFunc<T>, {
    cart
  })(cart);
  return order;
};

export function hookBeforeDisableCart(
  callback: (
    this: { cart: Cart },
    ...args: [
    cartId: number,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('disableCart', callback, priority);
}

export function hookAfterDisableCart(
  callback: (
    this: { cart: Cart },
    ...args: [
    cartId: number,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('disableCart', callback, priority);
}

export function hookBeforeSaveOrder(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('saveOrder', callback, priority);
}

export function hookAfterSaveOrder(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('saveOrder', callback, priority);
}

export function hookBeforeSaveOrderItems(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart,
    orderId: number,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('saveOrderItems', callback, priority);
}

export function hookAfterSaveOrderItems(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart,
    orderId: number,
    connection: PoolClient
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('saveOrderItems', callback, priority);
}

export function hookBeforeCreateOrderFunc(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('createOrderFunc', callback, priority);
}

export function hookAfterCreateOrderFunc(
  callback: (
    this: { cart: Cart },
    ...args: [
    cart: Cart
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('createOrderFunc', callback, priority);
}
