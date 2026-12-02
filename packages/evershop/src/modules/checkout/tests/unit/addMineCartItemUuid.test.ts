process.env.ALLOW_CONFIG_MUTATIONS = 'true';

import { describe, expect, it, jest } from '@jest/globals';
import { validate as isUuid } from 'uuid';
import {
  createFakeDb,
  createFakeQueryBuilder
} from '../../../customer/tests/unit/fakeQueryBuilder.js';
import { products } from '../products.js';

/**
 * `POST /api/cart/mine/items` creates a guest cart when the visitor has none.
 * Its answer must name that cart in the canonical UUID form accepted by the
 * `/api/carts/:cart_id/*` routes. `cart.uuid` is a PostgreSQL `uuid` column,
 * which reads back with dashes; the in-memory cart used to answer with the
 * dashless hexadecimal form it generated, and those routes rejected it.
 *
 * The real handler, cart fields, add-item service and saveCart run here over
 * the in-memory query builder. No PostgreSQL server is needed.
 */

const db = createFakeDb({
  product: [{ ...products[0], status: 1 }],
  setting: [],
  cart: [],
  cart_item: []
});
const qb = createFakeQueryBuilder(db);

class SelectQuery {}
class UpdateQuery {}
class InsertQuery {}
class InsertOnUpdateQuery {}
class DeleteQuery {}
class Pool {}

jest.unstable_mockModule('@evershop/postgres-query-builder', () => ({
  select: (...args: unknown[]) =>
    (qb.select as (...a: unknown[]) => unknown)(...args),
  insert: (...args: unknown[]) =>
    (qb.insert as (...a: unknown[]) => unknown)(...args),
  update: (...args: unknown[]) =>
    (qb.update as (...a: unknown[]) => unknown)(...args),
  del: (...args: unknown[]) =>
    (qb.del as (...a: unknown[]) => unknown)(...args),
  insertOnUpdate: () => {
    throw new Error(
      'insertOnUpdate is not implemented by the fake query builder'
    );
  },
  node: () => {
    throw new Error('node is not implemented by the fake query builder');
  },
  getConnection: async () => qb.connection,
  startTransaction: async () => qb.startTransaction(),
  commit: async () => qb.commit(),
  rollback: async () => qb.rollback(),
  release: async () => undefined,
  execute: async () => undefined,
  sql: (value: unknown) => ({ value, isSQL: true }),
  value: (value: unknown) => ({ value, isSQL: false }),
  SelectQuery,
  UpdateQuery,
  InsertQuery,
  InsertOnUpdateQuery,
  DeleteQuery,
  Pool
}));

jest.unstable_mockModule('../../../../lib/postgres/connection.js', () => ({
  pool: qb.pool,
  getConnection: async () => qb.connection
}));

await import('../basicSetup.js');
const { default: addMineCartItem } = await import(
  '../../api/addMineCartItem/addItemToCart.js'
);

describe('POST /api/cart/mine/items for a visitor without a cart', () => {
  it('answers with the canonical dashed cart UUID that is saved', async () => {
    const response: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.jsonBody = payload;
        return this;
      }
    };
    const next = jest.fn();

    await addMineCartItem(
      {
        locals: { sessionID: 'guest-session' },
        body: { sku: products[0].sku, qty: 1 }
      } as never,
      response,
      next
    );

    expect(next).toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    const cartId = response.$body.data.cartId;
    expect(cartId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(isUuid(cartId)).toBe(true);
    expect(db.tables.cart).toHaveLength(1);
    expect(db.tables.cart[0].uuid).toBe(cartId);
  });
});
