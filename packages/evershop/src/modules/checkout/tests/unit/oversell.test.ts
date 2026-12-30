process.env.ALLOW_CONFIG_MUTATIONS = 'true';
import { randomUUID } from 'crypto';
import { jest, describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import {
  openScratchDb,
  type ScratchDb
} from '../../../oms/tests/unit/helpers/orderScratchDb.js';

/**
 * Checkouts at the same moment never sell more than the stock (#1273). The
 * cart's stock check reads `product_inventory` before the order's transaction
 * and without a lock, so checkouts at the same moment all passed it, and the
 * trigger that takes the stock does not check it: 20 checkouts of a product
 * with 5 in stock gave 20 orders and a stock of -15.
 *
 * Runs the real cart, the real order validation and `createOrder` on a scratch
 * database with every core migration; skips itself when no Postgres server is
 * reachable. The products are free and need no shipping: such a cart needs no
 * address, and the stock rule is the same for every order.
 */
jest.setTimeout(60000);

const scratch: ScratchDb | null = await openScratchDb(
  'evershop_oversell_scratch_test'
);
const describeDb = scratch ? describe : describe.skip;

type Line = [product: Record<string, any>, qty: number];

describeDb('stock at checkout (scratch DB)', () => {
  // Read while collecting a skipped suite too: no destructuring of null
  const db = scratch?.db as ScratchDb['db'];
  let getCart: (uuid: string) => Promise<{ hasError: () => boolean }>;
  let createOrder: (cart: unknown) => Promise<Record<string, any>>;
  let sequence = 0;

  /** A row of `table`, every required column filled from the real schema */
  async function insertRow(
    table: string,
    values: Record<string, unknown>
  ): Promise<Record<string, any>> {
    const { rows: columns } = await db.query(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1
          AND is_nullable = 'NO' AND column_default IS NULL
          AND is_identity = 'NO'`,
      [table]
    );
    sequence += 1;
    const given: Record<string, unknown> = {};
    columns.forEach(({ column_name: name, data_type: type }) => {
      given[name] = /int|numeric|double|real/.test(type)
        ? 0
        : type === 'boolean'
        ? false
        : /json/.test(type)
        ? '{}'
        : `os-${name}-${sequence}`;
    });
    Object.assign(given, values);
    const names = Object.keys(given);
    const { rows } = await db.query(
      `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(', ')})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      names.map((n) => given[n])
    );
    return rows[0];
  }

  async function createProduct(qty: number, manageStock = true) {
    const product = await insertRow('product', {
      status: true,
      price: 0,
      no_shipping_required: true
    });
    await insertRow('product_description', {
      product_description_product_id: product.product_id
    });
    await insertRow('product_inventory', {
      product_inventory_product_id: product.product_id,
      qty,
      manage_stock: manageStock,
      stock_availability: true
    });
    return product;
  }

  /** A saved cart, loaded as the checkout loads it: its stock check has run */
  async function loadCart(...lines: Line[]) {
    const uuid = randomUUID();
    const { cart_id: cartId } = await insertRow('cart', {
      uuid,
      status: true,
      currency: 'USD',
      customer_email: 'shopper@example.test',
      payment_method: 'zero_checkout'
    });
    for (const [product, qty] of lines) {
      await insertRow('cart_item', {
        uuid: randomUUID(),
        cart_id: cartId,
        product_id: product.product_id,
        product_sku: product.sku,
        qty
      });
    }
    const cart = await getCart(uuid);
    return { cartId, cart };
  }

  async function stockOf(product: Record<string, any>): Promise<number> {
    const { rows } = await db.query(
      `SELECT qty FROM product_inventory
        WHERE product_inventory_product_id = $1`,
      [product.product_id]
    );
    return rows[0].qty;
  }

  /** Place the orders at the same moment */
  async function placeAll(carts: Array<{ cart: unknown }>) {
    const results = await Promise.allSettled(
      carts.map(({ cart }) => createOrder(cart))
    );
    return {
      accepted: results.filter((r) => r.status === 'fulfilled').length,
      errors: results
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map((r) => (r.reason as Error).message)
    };
  }

  beforeAll(async () => {
    // A cart item links to the route that removes it
    const { addRoute } = await import('../../../../lib/router/Router.js');
    addRoute({
      id: 'removeMineCartItem',
      path: '/cart/mine/items/:item_id',
      isAdmin: false,
      method: ['DELETE']
    });
    // Order statuses come from the oms bootstrap, the cart's fields from
    // checkout's, tax's and promotion's (the totals after discount)
    const { default: omsBootstrap } = await import('../../../oms/bootstrap.js');
    await omsBootstrap();
    const { default: checkoutBootstrap } = await import('../../bootstrap.js');
    await checkoutBootstrap();
    const { default: taxBootstrap } = await import('../../../tax/bootstrap.js');
    await taxBootstrap();
    const { default: promotionBootstrap } = await import(
      '../../../promotion/bootstrap.js'
    );
    await promotionBootstrap();
    ({ getCart } = (await import('../../services/cart/Cart.js')) as unknown as {
      getCart: typeof getCart;
    });
    ({ createOrder } = (await import(
      '../../services/orderCreator.js'
    )) as unknown as { createOrder: typeof createOrder });
  });

  afterAll(async () => {
    await scratch?.close();
  });

  it('accepts 5 of 20 checkouts at the same moment for 5 in stock', async () => {
    const product = await createProduct(5);
    const carts = await Promise.all(
      Array.from({ length: 20 }, () => loadCart([product, 1]))
    );
    // Every cart passed the cart's own stock check
    expect(carts.filter(({ cart }) => cart.hasError())).toHaveLength(0);

    const { accepted, errors } = await placeAll(carts);

    expect({ accepted, stock: await stockOf(product) }).toEqual({
      accepted: 5,
      stock: 0
    });
    expect(errors).toEqual(Array(15).fill('We do not have enough stock'));
  });

  it('takes no stock and keeps the cart when one of the products is short', async () => {
    const plenty = await createProduct(10);
    const last = await createProduct(1);
    const winner = await loadCart([last, 1]);
    const loser = await loadCart([plenty, 2], [last, 1]);
    await createOrder(winner.cart);

    await expect(createOrder(loser.cart)).rejects.toThrow(
      'We do not have enough stock'
    );
    expect(await stockOf(plenty)).toBe(10);
    expect(await stockOf(last)).toBe(0);
    const { rows } = await db.query(
      'SELECT status FROM cart WHERE cart_id = $1',
      [loser.cartId]
    );
    expect(rows[0].status).toBe(true);
  });

  it('counts the lines of the same product together', async () => {
    const product = await createProduct(3);
    const { cart } = await loadCart([product, 2], [product, 2]);

    await expect(createOrder(cart)).rejects.toThrow(
      'We do not have enough stock'
    );
    expect(await stockOf(product)).toBe(3);
  });

  it('does not deadlock carts that hold the same products in another order', async () => {
    const a = await createProduct(20);
    const b = await createProduct(20);
    const carts = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 ? loadCart([a, 1], [b, 1]) : loadCart([b, 1], [a, 1])
      )
    );

    expect(await placeAll(carts)).toEqual({ accepted: 20, errors: [] });
    expect([await stockOf(a), await stockOf(b)]).toEqual([0, 0]);
  });

  it('does not limit a product whose stock is not managed', async () => {
    const product = await createProduct(0, false);
    const carts = await Promise.all(
      Array.from({ length: 5 }, () => loadCart([product, 3]))
    );

    expect(await placeAll(carts)).toEqual({ accepted: 5, errors: [] });
    expect(await stockOf(product)).toBe(0);
  });
});
