import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from '@/auth';
import { getPool } from '@/server/database';
import { getGoogleAuthConfig, isAuthRequired } from './config';
import { safeReturnPath } from './redirect';
import { toAuthUser } from './user';

export const getAuthUser = cache(async () => {
  if (!getGoogleAuthConfig() || !process.env.DATABASE_URL) return null;
  try {
    const auth = await getAuth();
    // RSC cannot write cookies. The browser's /get-session request renews them.
    const session = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } });
    if (!session?.user.emailVerified) return null;
    // Keep the verified Google subject used by existing browser-local shelf data.
    // This is an account identity, not a game_shelf member UUID or club permission.
    const { rows } = await getPool().query<{ accountId: string }>(
      'SELECT "accountId" FROM game_shelf_auth.account WHERE "userId" = $1 AND "providerId" = $2',
      [session.user.id, 'google'],
    );
    if (rows.length !== 1) return null;
    return toAuthUser({ ...session.user, id: rows[0].accountId });
  } catch {
    // Database outages and invalid runtime roles must never bypass authentication.
    return null;
  }
});

export async function requireAuth(returnTo = '/') {
  const user = await getAuthUser();
  if (!user && isAuthRequired()) redirect(`/login?next=${encodeURIComponent(safeReturnPath(returnTo))}`);
  return user;
}
