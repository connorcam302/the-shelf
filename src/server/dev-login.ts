import 'server-only';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { DEV_LOGIN_SUBJECT_PREFIX, devLoginUsers, isDevLoginEnabled } from '@/lib/auth/dev-login';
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

export type DevLoginOption = { id: string; name: string; email: string; description: string };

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
    }));
}
