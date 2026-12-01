import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

const query = jest.fn();

jest.unstable_mockModule('../../../../../lib/postgres/connection.js', () => ({
  pool: { query }
}));

const { ensureLinkTokenSecret, bootstrapLinkTokenSecrets } = await import(
  '../../linkTokenSecrets.js'
);

const ENV_VAR = 'TEST_LINK_TOKEN_SECRET';
const SETTING_NAME = 'testLinkTokenSecret';

type QueryResult = { rows: { value?: unknown }[] };

function result(rows: { value?: unknown }[]): QueryResult {
  return { rows };
}

describe('link token secret bootstrap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env[ENV_VAR];
    delete process.env.ORDER_TRACKING_TOKEN_SECRET;
    delete process.env.CART_RECOVERY_TOKEN_SECRET;
  });

  afterAll(() => {
    delete process.env[ENV_VAR];
    delete process.env.ORDER_TRACKING_TOKEN_SECRET;
    delete process.env.CART_RECOVERY_TOKEN_SECRET;
  });

  it('leaves a configured environment variable untouched and does not query the database', async () => {
    process.env[ENV_VAR] = 'configured-secret';

    await ensureLinkTokenSecret(ENV_VAR, SETTING_NAME);

    expect(process.env[ENV_VAR]).toBe('configured-secret');
    expect(query).not.toHaveBeenCalled();
  });

  it('creates and persists a random secret when neither the environment nor the setting has one', async () => {
    query
      .mockResolvedValueOnce(result([]))
      .mockImplementationOnce((_sql, values) =>
        Promise.resolve(result([{ value: values?.[1] }]))
      );

    await ensureLinkTokenSecret(ENV_VAR, SETTING_NAME);

    expect(process.env[ENV_VAR]).toMatch(/^[0-9a-f]{64}$/);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][1]).toEqual([SETTING_NAME]);
    expect(query.mock.calls[1][1]).toEqual([
      SETTING_NAME,
      process.env[ENV_VAR]
    ]);
    expect(query.mock.calls[1][0]).toContain('ON CONFLICT ("name") DO NOTHING');
  });

  it('uses an existing setting row without changing it', async () => {
    query.mockResolvedValueOnce(result([{ value: 'stored-secret' }]));

    await ensureLinkTokenSecret(ENV_VAR, SETTING_NAME);

    expect(process.env[ENV_VAR]).toBe('stored-secret');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('reads the winning secret when another process wins the insert race', async () => {
    query
      .mockResolvedValueOnce(result([]))
      .mockResolvedValueOnce(result([]))
      .mockResolvedValueOnce(result([{ value: 'winning-secret' }]));

    await ensureLinkTokenSecret(ENV_VAR, SETTING_NAME);

    expect(process.env[ENV_VAR]).toBe('winning-secret');
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('bootstraps both link token secrets from their setting names', async () => {
    query.mockImplementation((_sql, values) =>
      Promise.resolve(result([{ value: `stored-${String(values?.[0])}` }]))
    );

    await bootstrapLinkTokenSecrets({ command: 'start' });

    expect(process.env.ORDER_TRACKING_TOKEN_SECRET).toBe(
      'stored-orderTrackingTokenSecret'
    );
    expect(process.env.CART_RECOVERY_TOKEN_SECRET).toBe(
      'stored-cartRecoveryTokenSecret'
    );
  });

  it('does not touch the database during a build', async () => {
    await bootstrapLinkTokenSecrets({ command: 'build' });

    expect(query).not.toHaveBeenCalled();
    expect(process.env.ORDER_TRACKING_TOKEN_SECRET).toBeUndefined();
    expect(process.env.CART_RECOVERY_TOKEN_SECRET).toBeUndefined();
  });
});
