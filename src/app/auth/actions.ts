'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuth } from '@/auth';
import { getGoogleAuthConfig } from '@/lib/auth/config';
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

export async function signOut(_state: AuthActionState): Promise<AuthActionState> {
  try {
    const auth = await getAuth();
    await auth.api.signOut({ headers: await headers() });
  } catch { return { error: 'We couldn’t sign you out. Please try again.' }; }
  redirect('/login');
}
