'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { signOut } from '@/app/auth/actions';
import type { AuthUser } from '@/lib/auth/user';

export default function AccountControl({ user, pathname, isAdmin = false }: { user: AuthUser | null; pathname: string; isAdmin?: boolean }) {
  const [state, action, pending] = useActionState(signOut, { error: '' });
  if (!user) return <Link className="button secondary account-sign-in" href={`/login?next=${encodeURIComponent(pathname)}`}>Sign in</Link>;
  return <div className="account-control">
    <span className="avatar" title={`Signed in as ${user.name}${user.email ? ` (${user.email})` : ''}`} aria-label={`Signed in as ${user.name}`}>{user.initials}</span>
    <span className="account-name">{user.name}</span>
    {isAdmin && <Link className="text-button account-admin" href="/admin">Admin</Link>}
    <form action={action}>
      <button type="submit" className="text-button account-sign-out" disabled={pending}>{pending ? 'Signing out…' : 'Sign out'}</button>
      {state.error && <span className="account-error" role="alert">{state.error}</span>}
    </form>
  </div>;
}
