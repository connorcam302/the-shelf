'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuth } from '@/auth';
import { getGoogleAuthConfig } from '@/lib/auth/config';
import { isDevLoginEnabled } from '@/lib/auth/dev-login';
import { safeReturnPath } from '@/lib/auth/redirect';

export type AuthActionState = { error: string };

export async function signInWithGoogle(_state: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const config = getGoogleAuthConfig();
  if (!config || !process.env.DATABASE_URL) return { error: 'Google sign-in isn’t connected yet. Please try again once it’s set up.' };
  let providerUrl: string;
  try {
    const auth = await getAuth();
    const result = await auth.api.signInSocial({
      headers: await headers(),
      body: {
        provider: 'google',
        callbackURL: new URL(safeReturnPath(formData.get('next')), config.origin).toString(),
        errorCallbackURL: `${config.origin}/login`,
        disableRedirect: true,
      },
    });
    if (!result.url) return { error: 'Google sign-in is temporarily unavailable. Please try again.' };
    providerUrl = result.url;
  } catch { return { error: 'Google sign-in is temporarily unavailable. Please try again.' }; }
  redirect(providerUrl);
}

/** Development only: sign in as a seeded dummy account chosen on /login. */
export async function signInAsDevUser(_state: AuthActionState, formData: FormData): Promise<AuthActionState> {
  if (!isDevLoginEnabled() || !process.env.DATABASE_URL) return { error: 'Dev login is turned off.' };
  const userId = formData.get('userId');
  if (typeof userId !== 'string' || !userId) return { error: 'Choose an account to sign in as.' };
  try {
    const auth = await getAuth();
    if (!('devLoginSignIn' in auth.api)) return { error: 'Dev login is turned off.' };
    await auth.api.devLoginSignIn({ headers: await headers(), body: { userId } });
  } catch { return { error: 'We couldn’t sign you in as that account. Try running bun run db:seed again.' }; }
  redirect(safeReturnPath(formData.get('next')));
}

export type DevResetState = { error: string; done: string };

/** Development only: makes a dummy member brand new again, to practise the intro walkthrough. */
export async function resetDevUser(_state: DevResetState, formData: FormData): Promise<DevResetState> {
  if (!isDevLoginEnabled() || !process.env.MIGRATION_DATABASE_URL) return { error: 'Resetting needs dev login and MIGRATION_DATABASE_URL in .env.local.', done: '' };
  const userId = formData.get('userId');
  if (typeof userId !== 'string' || !userId) return { error: 'Choose an account to reset.', done: '' };
  try {
    const { resetDevLoginAccount } = await import('@/server/dev-login');
    const name = await resetDevLoginAccount(userId);
    return { error: '', done: `${name} is a new member again: empty shelves, out of open draws, default room, and the intro will start on sign-in.` };
  } catch { return { error: 'We couldn’t reset that account. Check the database is running.', done: '' }; }
}

export async function signOut(_state: AuthActionState): Promise<AuthActionState> {
  try {
    const auth = await getAuth();
    await auth.api.signOut({ headers: await headers() });
  } catch { return { error: 'We couldn’t sign you out. Please try again.' }; }
  redirect('/login');
}
