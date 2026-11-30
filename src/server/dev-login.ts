import 'server-only';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { DEV_LOGIN_SUBJECT_PREFIX, devLoginUsers, isDevLoginEnabled } from '@/lib/auth/dev-login';
import { Client } from 'pg';
import { getPool } from './database';

const bodySchema = {
  '~standard': {
    version: 1 as const,
    vendor: 'the-shelf',
    validate: (value: unknown) => {
      const userId = (value as { userId?: unknown } | null)?.userId;
      return typeof userId === 'string' && userId.length > 0 && userId.length <= 255
        ? { value: { userId } }
        : { issues: [{ message: 'userId is required.' }] };
    },
    types: undefined as unknown as { input: { userId: string }; output: { userId: string } },
  },
};

/**
 * Creates a real Better Auth session for a seeded dummy account. The endpoint is
 * server-only (no HTTP route) and is only registered while dev login is enabled.
 * It refuses any account whose Google subject lacks the dev-login prefix.
 */
export const devLoginPlugin = () => ({
  id: 'the-shelf-dev-login',
  endpoints: {
    devLoginSignIn: createAuthEndpoint.serverOnly({ method: 'POST', body: bodySchema }, async ctx => {
      if (!isDevLoginEnabled()) throw new APIError('NOT_FOUND');
      const { userId } = ctx.body;
      const accounts = await ctx.context.internalAdapter.findAccounts(userId);
      const isDummy = accounts.length === 1 && accounts[0].providerId === 'google' && accounts[0].accountId.startsWith(DEV_LOGIN_SUBJECT_PREFIX);
      const user = isDummy ? await ctx.context.internalAdapter.findUserById(userId) : null;
      if (!user) throw new APIError('FORBIDDEN', { message: 'That is not a dev login account.' });
      const session = await ctx.context.internalAdapter.createSession(user.id);
      if (!session) throw new APIError('INTERNAL_SERVER_ERROR');
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ ok: true });
    }),
  },
}) satisfies BetterAuthPlugin;

/** resettable: the account is a club member, so there is a member's setup to start again. */
export type DevLoginOption = { id: string; name: string; email: string; description: string; resettable: boolean };

/** Seeded dummy accounts, in the order of devLoginUsers. Empty until `bun run db:seed`. */
export async function listDevLoginAccounts(): Promise<DevLoginOption[]> {
  if (!isDevLoginEnabled() || !process.env.DATABASE_URL) return [];
  const { rows } = await getPool().query<{ id: string; name: string; email: string; subject: string }>(
    `SELECT u.id, u.name, u.email, a."accountId" AS subject FROM game_shelf_auth."user" u
     JOIN game_shelf_auth.account a ON a."userId" = u.id AND a."providerId" = 'google'
     WHERE a."accountId" LIKE $1 AND u."emailVerified"`,
    [`${DEV_LOGIN_SUBJECT_PREFIX}%`],
  );
  const order = (subject: string) => devLoginUsers.findIndex(user => `${DEV_LOGIN_SUBJECT_PREFIX}${user.key}` === subject);
  return rows
    .sort((a, b) => (order(a.subject) + 1 || 99) - (order(b.subject) + 1 || 99))
    .map(row => ({
      id: row.id, name: row.name, email: row.email,
      description: devLoginUsers[order(row.subject)]?.description ?? 'Dummy account',
      resettable: devLoginUsers[order(row.subject)]?.member != null,
    }));
}

/**
 * Development only: turns a dummy member back into a brand-new member, so the intro
 * walkthrough and first setup can be practised again. Empties their shelves, takes them
 * out of draws that are still open, puts their room back to the default and clears
 * intro_completed_at. Draws that already ran, and their assignments, are left alone.
 *
 * Like `bun run db:seed`, this uses the owner connection (MIGRATION_DATABASE_URL), which
 * the deployed app never has; it is refused unless dev login is on, and only acts on
 * accounts whose Google subject carries the dev-login prefix. Returns the member's name.
 */
export async function resetDevLoginAccount(userId: string): Promise<string> {
  if (!isDevLoginEnabled() || !process.env.MIGRATION_DATABASE_URL) throw new Error('Dev login reset is unavailable.');
  const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5000, application_name: 'the-shelf-dev-reset' });
  await client.connect();
  try {
    await client.query('BEGIN');
    const { rows: [member] } = await client.query<{ id: string; name: string }>(
      `SELECT i.user_id AS id, u.name FROM game_shelf_auth.account a
       JOIN game_shelf_auth."user" u ON u.id = a."userId"
       JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = a."accountId"
       WHERE a."userId" = $1 AND a."providerId" = 'google' AND a."accountId" LIKE $2`,
      [userId, `${DEV_LOGIN_SUBJECT_PREFIX}%`],
    );
    if (!member) throw new Error('That is not a dev login member.');
    // Leaving an open draw also takes their share off its communal shelf (draw_picks cascade).
    await client.query(`DELETE FROM game_shelf.draw_participants WHERE user_id = $1 AND game_shelf_private.draw_open(draw_id)`, [member.id]);
    await client.query('DELETE FROM game_shelf.shelf_items WHERE owner_id = $1', [member.id]);
    await client.query('DELETE FROM game_shelf.room_layouts WHERE owner_id = $1', [member.id]);
    await client.query('UPDATE game_shelf.memberships SET intro_completed_at = NULL WHERE user_id = $1', [member.id]);
    await client.query('COMMIT');
    return member.name;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { await client.end(); }
}
