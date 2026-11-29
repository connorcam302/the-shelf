import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from '@/auth';
import { getPool } from '@/server/database';
import { getGoogleAuthConfig, isAuthRequired } from './config';
import { safeReturnPath } from './redirect';
import { toAuthUser, type AuthUser } from './user';

/**
 * The verified Better Auth session for this request, or null. sessionToken is the
 * database session token (never sent to the browser in responses); the database
 * resolves club members from it, so a forged or revoked session maps to nobody.
 */
export const getVerifiedSession = cache(async (): Promise<{ user: AuthUser; sessionToken: string } | null> => {
  if (!getGoogleAuthConfig() || !process.env.DATABASE_URL) return null;
  try {
    const auth = await getAuth();
    // RSC cannot write cookies. The browser's /get-session request renews them.
    const session = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } });
    if (!session?.user.emailVerified || !session.session.token) return null;
    // The verified Google subject identifies the account. It is not a club member
    // UUID and grants no club permission on its own.
    const { rows } = await getPool().query<{ accountId: string }>(
      'SELECT "accountId" FROM game_shelf_auth.account WHERE "userId" = $1 AND "providerId" = $2',
      [session.user.id, 'google'],
    );
    if (rows.length !== 1) return null;
    return { user: toAuthUser({ ...session.user, id: rows[0].accountId }), sessionToken: session.session.token };
  } catch {
    // Database outages and invalid runtime roles must never bypass authentication.
    return null;
  }
});

export const getAuthUser = cache(async () => (await getVerifiedSession())?.user ?? null);

export async function requireAuth(returnTo = '/') {
  const user = await getAuthUser();
  if (!user && isAuthRequired()) redirect(`/login?next=${encodeURIComponent(safeReturnPath(returnTo))}`);
  return user;
}
