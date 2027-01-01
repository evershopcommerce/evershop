import { execute } from '@evershop/postgres-query-builder';
import type { PoolClient } from 'pg';

export default async (connection: PoolClient) => {
  await execute(
    connection,
    `CREATE INDEX "IDX_ORDER_CUSTOMER_COUPON" ON "order" ("customer_id", "coupon")
     WHERE "customer_id" IS NOT NULL AND "coupon" IS NOT NULL`
  );
};
