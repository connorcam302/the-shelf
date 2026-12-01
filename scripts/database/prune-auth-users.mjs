// Owner-run: deletes Better Auth users that never joined the club. Anyone with a Google account
// can sign in, which creates game_shelf_auth user, account and session rows even if they are never
// invited. This removes those that are older than --days (default 30), have no Google subject
// linked to a club user (game_shelf_private.identities) or on the admin allowlist, and haven't
// had a session created or refreshed in that time. Their accounts and sessions cascade.
// Members' sign-ins are never touched. A pruned person who signs in again simply gets new rows.
//   bun run db:prune-auth-users [--days 30] [--dry-run]
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';

// Users created before the cutoff whose Google subjects are neither linked nor admins, and with
// no session activity since the cutoff. A user without a Google account (none are created today)
// counts as not joined.
const CANDIDATES = `
  SELECT u.id FROM game_shelf_auth."user" u
  WHERE u."createdAt" < now() - make_interval(days => $1)
    AND NOT EXISTS (SELECT FROM game_shelf_auth.account a WHERE a."userId" = u.id AND a."providerId" = 'google' AND (
      EXISTS (SELECT FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = a."accountId")
      OR EXISTS (SELECT FROM game_shelf_private.admin_accounts x WHERE x.provider = 'google' AND x.subject = a."accountId")))
    AND NOT EXISTS (SELECT FROM game_shelf_auth.session s WHERE s."userId" = u.id
      AND greatest(s."createdAt", s."updatedAt") >= now() - make_interval(days => $1))`;

/**
 * Returns the numbers of users, accounts and sessions that are (or with dryRun, would be) deleted.
 * Runs in one transaction, so the counts match what was deleted.
 */
export async function pruneAuthUsers(connectionString, { days = 30, dryRun = false } = {}) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('--days must be a whole number from 1 to 3650.');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query('BEGIN');
    // Locking the users holds off new sessions and accounts for them (their foreign keys need the row).
    const { rows } = await client.query(`${CANDIDATES} ORDER BY u.id ${dryRun ? '' : 'FOR UPDATE OF u'}`, [days]);
    const ids = rows.map(row => row.id);
    const { rows: [counts] } = await client.query(`SELECT cardinality($1::text[]) AS users,
      (SELECT count(*) FROM game_shelf_auth.account WHERE "userId" = ANY($1::text[]))::int AS accounts,
      (SELECT count(*) FROM game_shelf_auth.session WHERE "userId" = ANY($1::text[]))::int AS sessions`, [ids]);
    if (!dryRun && ids.length) await client.query('DELETE FROM game_shelf_auth."user" WHERE id = ANY($1::text[])', [ids]);
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  const { values } = parseArgs({ options: { days: { type: 'string', default: '30' }, 'dry-run': { type: 'boolean', default: false } } });
  const days = /^\d+$/.test(values.days) ? Number(values.days) : NaN;
  const dryRun = values['dry-run'];
  pruneAuthUsers(process.env.MIGRATION_DATABASE_URL, { days, dryRun })
    .then(({ users, accounts, sessions }) => console.log(`${dryRun ? 'Dry run: would delete' : 'Deleted'} ${users} sign-in${users === 1 ? '' : 's'} that never joined `
      + `(older than ${days} days): ${accounts} account${accounts === 1 ? '' : 's'}, ${sessions} session${sessions === 1 ? '' : 's'}.`))
    .catch(error => { console.error(`Pruning sign-ins failed: ${error.code || error.message}`); process.exitCode = 1; });
}
