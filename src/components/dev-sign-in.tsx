'use client';

import { useActionState } from 'react';
import { signInAsDevUser } from '@/app/auth/actions';
import { toAuthUser } from '@/lib/auth/user';

type DevAccount = { id: string; name: string; email: string; description: string };

/** Development-only account picker shown on /login while DEV_LOGIN=true. */
export default function DevSignIn({ accounts, next, initialError }: { accounts: DevAccount[]; next: string; initialError: string }) {
  const [state, action, pending] = useActionState(signInAsDevUser, { error: '' });
  const error = state.error || initialError;
  return <form action={action} className="login-form dev-sign-in" aria-describedby={error ? 'login-error' : undefined}>
    <input type="hidden" name="next" value={next} />
    <p className="dev-sign-in-label"><span className="dev-sign-in-badge">Dev login</span> Choose a dummy account</p>
    {accounts.length ? <ul className="dev-sign-in-list">
      {accounts.map(account => <li key={account.id}>
        <button type="submit" name="userId" value={account.id} className="dev-sign-in-option" disabled={pending}>
          <span className="avatar" aria-hidden="true">{toAuthUser(account).initials}</span>
          <span className="dev-sign-in-text">
            <strong>{account.name}</strong>
            <span>{account.description}</span>
          </span>
        </button>
      </li>)}
    </ul> : <p className="login-setup">No dummy accounts yet. Run <code>bun run db:seed</code> with <code>DEV_LOGIN=true</code>, then reload.</p>}
    {error && <p id="login-error" className="auth-error" role="alert">{error}</p>}
  </form>;
}
