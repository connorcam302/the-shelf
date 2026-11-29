// Owner-run: grants (or with --revoke, removes) club administration for a verified
// Google account that has signed in at least once. The app can never grant this.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';

export async function grantAdmin(connectionString, email, { revoke = false } = {}) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!email) throw new Error('Usage: bun run db:grant-admin --email person@example.com [--revoke]');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows } = await client.query(`SELECT a."accountId" AS subject
      FROM game_shelf_auth.account a JOIN game_shelf_auth."user" u ON u.id = a."userId"
      WHERE a."providerId" = 'google' AND lower(u.email) = lower($1) AND u."emailVerified"`, [email]);
    if (rows.length !== 1) throw new Error(rows.length ? 'More than one verified Google account matched that email.' : 'No verified Google account matched that email. Sign in once first.');
    if (revoke) await client.query("DELETE FROM game_shelf_private.admin_accounts WHERE provider = 'google' AND subject = $1", [rows[0].subject]);
    else await client.query("INSERT INTO game_shelf_private.admin_accounts (provider, subject) VALUES ('google', $1) ON CONFLICT DO NOTHING", [rows[0].subject]);
    return rows[0].subject;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  const { values } = parseArgs({ options: { email: { type: 'string' }, revoke: { type: 'boolean', default: false } } });
  grantAdmin(process.env.MIGRATION_DATABASE_URL, values.email, { revoke: values.revoke })
    .then(() => console.log(values.revoke ? 'Administrator access removed.' : 'Administrator access granted.'))
    .catch(error => { console.error(`Admin grant failed: ${error.code || error.message}`); process.exitCode = 1; });
}
