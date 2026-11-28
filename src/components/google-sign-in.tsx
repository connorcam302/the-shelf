'use client';

import { useActionState } from 'react';
import { signInWithGoogle } from '@/app/auth/actions';

export default function GoogleSignIn({ enabled, next, initialError }: { enabled: boolean; next: string; initialError: string }) {
  const [state, action, pending] = useActionState(signInWithGoogle, { error: '' });
  const error = state.error || initialError;
  return <form action={action} className="login-form">
    <input type="hidden" name="next" value={next} />
    <button className="button secondary google-sign-in" type="submit" disabled={!enabled || pending} aria-describedby={error ? 'login-error' : !enabled ? 'login-setup' : undefined}>
      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#4285F4" d="M43.6 24.46c0-1.36-.12-2.66-.35-3.92H24v7.42h11a9.41 9.41 0 0 1-4.08 6.17v5h6.6c3.86-3.55 6.08-8.78 6.08-14.67Z" />
        <path fill="#34A853" d="M24 44c5.5 0 10.12-1.82 13.5-4.95l-6.6-5c-1.82 1.22-4.15 1.95-6.9 1.95-5.32 0-9.84-3.59-11.45-8.42H5.73v5.14A20 20 0 0 0 24 44Z" />
        <path fill="#FBBC05" d="M12.55 27.58a12 12 0 0 1 0-7.16v-5.14H5.73a20 20 0 0 0 0 17.44l6.82-5.14Z" />
        <path fill="#EA4335" d="M24 12c3 0 5.68 1.03 7.79 3.05l5.84-5.84C34.1 5.94 29.5 4 24 4A20 20 0 0 0 5.73 15.28l6.82 5.14C14.16 15.59 18.68 12 24 12Z" />
      </svg>
      {pending ? 'Opening Google…' : 'Continue with Google'}
    </button>
    {error && <p id="login-error" className="auth-error" role="alert">{error}</p>}
    {!enabled && <p id="login-setup" className="login-setup">Google sign-in is being set up. Please check back soon.</p>}
  </form>;
}
