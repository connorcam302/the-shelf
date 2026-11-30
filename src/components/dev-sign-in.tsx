'use client';

import { startTransition, useActionState } from 'react';
import { RotateCcw } from 'lucide-react';
import { resetDevUser, signInAsDevUser } from '@/app/auth/actions';
import { toAuthUser } from '@/lib/auth/user';

type DevAccount = { id: string; name: string; email: string; description: string; resettable: boolean };

/** Development-only account picker shown on /login while DEV_LOGIN=true. */
export default function DevSignIn({ accounts, next, initialError }: { accounts: DevAccount[]; next: string; initialError: string }) {
  const [state, action, pending] = useActionState(signInAsDevUser, { error: '' });
  const [reset, resetAction, resetting] = useActionState(resetDevUser, { error: '', done: '' });
  const error = state.error || reset.error || initialError;
  return <form action={action} className="login-form dev-sign-in">
    <input type="hidden" name="next" value={next} />
    <p className="dev-sign-in-label"><span className="dev-sign-in-badge">Dev login</span> Choose a dummy account</p>
    {accounts.length ? <ul className="dev-sign-in-list">
      {accounts.map(account => <li key={account.id} className="dev-sign-in-row">
        <button type="submit" name="userId" value={account.id} className="dev-sign-in-option" disabled={pending || resetting}>
          <span className="avatar" aria-hidden="true">{toAuthUser(account).initials}</span>
          <span className="dev-sign-in-text">
            <strong>{account.name}</strong>
            <span>{account.description}</span>
          </span>
        </button>
        {account.resettable && <button type="button" onClick={() => { const form = new FormData(); form.set('userId', account.id); startTransition(() => resetAction(form)); }} className="dev-sign-in-reset"
          disabled={pending || resetting} aria-label={`Reset ${account.name} to a brand-new member`} title="Empty shelves, leave open draws, default room, show the intro again">
          <RotateCcw size={15} aria-hidden="true" /><span>Reset</span>
        </button>}
      </li>)}
    </ul> : <p className="login-setup">No dummy accounts yet. Run <code>bun run db:seed</code> with <code>DEV_LOGIN=true</code>, then reload.</p>}
    {reset.done && !error && <p className="dev-sign-in-done" role="status">{reset.done}</p>}
    {error && <p id="login-error" className="auth-error" role="alert">{error}</p>}
  </form>;
}
