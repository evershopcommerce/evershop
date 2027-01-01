import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import {
  createOrder,
  openScratchDb,
  type ScratchDb
} from '../../../oms/tests/unit/helpers/orderScratchDb.js';

jest.setTimeout(60000);

const scratch = await openScratchDb('evershop_coupon_usage_scratch_test');
const describeDb = scratch ? describe : describe.skip;

afterAll(async () => {
  await scratch?.close();
});

describeDb('per-customer coupon limits (#1104)', () => {
  const db = scratch?.db as ScratchDb['db'];

  beforeAll(async () => {
    const { default: registerPromotion } = await import('../../bootstrap.js');
    const { default: createCoupon } = await import(
      '../../services/coupon/createCoupon.js'
    );
    registerPromotion();
    const data = {
      status: 1 as const,
      description: 'Test coupon',
      discount_amount: 5,
      discount_type: 'percentage_discount_to_entire_order',
      condition: {},
      user_condition: {}
    };
    await createCoupon({
      ...data,
      coupon: 'TWICE',
      max_uses_time_per_customer: '2'
    });
    await createCoupon({
      ...data,
      coupon: 'ONCE',
      max_uses_time_per_customer: '1'
    });
    await createCoupon({
      ...data,
      coupon: 'GLOBAL',
      max_uses_time_per_customer: '2',
      max_uses_time_per_coupon: '1'
    });
  });

  async function canApply(code: string, customerId: number | null) {
    const { validateCoupon } = await import(
      '../../services/couponValidator.js'
    );
    const cart = {
      getData: (key: string) => (key === 'customer_id' ? customerId : null),
      getItems: () => []
    };
    return validateCoupon(cart, code);
  }

  it('allows a first use and stops at the configured limit', async () => {
    const order = { customer_id: 1, coupon: 'TWICE' };
    expect(await canApply('TWICE', 1)).toBe(true);
    await createOrder(db, order);
    expect(await canApply('TWICE', 1)).toBe(true);
    await createOrder(db, order);
    expect(await canApply('TWICE', 1)).toBe(false);
  });

  it('counts only orders for the same customer and coupon', async () => {
    await createOrder(db, { customer_id: 2, coupon: 'ONCE' });
    await createOrder(db, { customer_id: 3, coupon: 'OTHER' });
    expect(await canApply('ONCE', 2)).toBe(false);
    expect(await canApply('ONCE', 3)).toBe(true);
    expect(await canApply('ONCE', null)).toBe(true);
  });

  it('still enforces the global limit for other customers and guests', async () => {
    await createOrder(db, { customer_id: 4, coupon: 'GLOBAL' });
    expect(await canApply('GLOBAL', 5)).toBe(false);
    expect(await canApply('GLOBAL', null)).toBe(false);
  });
});
