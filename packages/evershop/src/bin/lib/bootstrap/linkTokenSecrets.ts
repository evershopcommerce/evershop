import { randomBytes } from 'crypto';
import { pool } from '../../../lib/postgres/connection.js';

const SELECT_SECRET_SQL = 'SELECT "value" FROM "setting" WHERE "name" = $1';
const INSERT_SECRET_SQL = `
  INSERT INTO "setting" ("name", "value", "is_json")
  VALUES ($1, $2, false)
  ON CONFLICT ("name") DO NOTHING
  RETURNING "value"
`;

type SettingRow = {
  value?: unknown;
};

const LINK_TOKEN_SECRETS = [
  {
    envVar: 'ORDER_TRACKING_TOKEN_SECRET',
    settingName: 'orderTrackingTokenSecret'
  },
  {
    envVar: 'CART_RECOVERY_TOKEN_SECRET',
    settingName: 'cartRecoveryTokenSecret'
  }
] as const;

function settingValue(rows: SettingRow[]): string | undefined {
  const value = rows[0]?.value;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Give one email-link signing secret a durable value. An explicitly configured
 * environment variable always wins. Without it, the secret lives in the
 * `setting` table: the first process to boot generates it, every later process
 * reads that same row, and nothing updates it because changing the secret
 * cancels every link already emailed.
 *
 * `ON CONFLICT DO NOTHING` matters for multi-process/multi-server starts: a
 * loser of the insert race must read the winner's value, never overwrite it.
 */
export async function ensureLinkTokenSecret(
  envVar: string,
  settingName: string
): Promise<void> {
  if (process.env[envVar]) {
    return;
  }

  const existing = await pool.query<SettingRow>(SELECT_SECRET_SQL, [
    settingName
  ]);
  let secret = settingValue(existing.rows);

  if (!secret) {
    const generated = randomBytes(32).toString('hex');
    const inserted = await pool.query<SettingRow>(INSERT_SECRET_SQL, [
      settingName,
      generated
    ]);
    secret = settingValue(inserted.rows);

    if (!secret) {
      // Another process inserted the row while this one waited on the unique
      // constraint. Its value is the only one already emailed links may use.
      const concurrent = await pool.query<SettingRow>(SELECT_SECRET_SQL, [
        settingName
      ]);
      secret = settingValue(concurrent.rows);
    }
  }

  if (!secret) {
    throw new Error(
      `Unable to bootstrap ${envVar}: the ${settingName} setting is missing or empty`
    );
  }

  process.env[envVar] = secret;
}

/**
 * Resolve both email-link secrets after migrations and before the cron and
 * subscriber processes are spawned, so those children inherit the same values.
 * Builds load module bootstraps without a database and never call this step.
 */
export async function bootstrapLinkTokenSecrets(context: {
  command?: string;
}): Promise<void> {
  if (context.command === 'build') {
    return;
  }

  for (const secret of LINK_TOKEN_SECRETS) {
    await ensureLinkTokenSecret(secret.envVar, secret.settingName);
  }
}
