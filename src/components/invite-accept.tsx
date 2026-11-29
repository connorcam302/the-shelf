'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import GoogleSignIn from './google-sign-in';
import { PLATFORMS } from '@/lib/club-api';

const STORAGE_KEY = 'the-shelf-invitation';

export default function InviteAccept({ state, googleEnabled, name }: { state: 'preview' | 'member' | 'signed-in' | 'signed-out'; googleEnabled: boolean; name: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [platforms, setPlatforms] = useState<string[]>(['PC']);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // Move the token out of the address bar (and history) into this tab's session,
    // so it survives the Google sign-in round trip without reaching any server log.
    let found = window.location.hash.slice(1);
    try {
      if (found) sessionStorage.setItem(STORAGE_KEY, found);
      else found = sessionStorage.getItem(STORAGE_KEY) || '';
    } catch { /* The fragment still works for this page view. */ }
    if (window.location.hash) history.replaceState(null, '', '/invite');
    setToken(found || null);
    setLoaded(true);
  }, []);

  function forget() { try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* Nothing stored. */ } }

  async function accept(event: React.FormEvent) {
    event.preventDefault();
    if (!token || pending) return;
    if (!platforms.length) { setError('Choose at least one platform you can play on.'); return; }
    setPending(true); setError('');
    try {
      const response = await fetch('/api/invitations/accept', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, platforms }) });
      const result = await response.json().catch(() => ({})) as { status?: string; error?: string };
      if (response.ok) { forget(); window.location.assign('/'); return; }
      if (['invalid', 'expired', 'used'].includes(result.status || '')) forget();
      setError(result.error || 'The invitation couldn’t be accepted. Please try again.');
    } catch { setError('The club couldn’t be reached. Check your connection and try again.'); }
    setPending(false);
  }

  if (state === 'preview') return <p>Invitations need Google sign-in and the shared database. This local preview uses sample data instead. <Link href="/">Explore the preview</Link>.</p>;
  if (state === 'member') return <><p>You’re already a member of the club.</p><Link className="button primary" href="/" onClick={forget}>Go to the shelf</Link></>;
  if (!loaded) return <p>Checking your invitation…</p>;
  if (!token) return <p>Open the invitation link you were sent. It’s private to you and works once. If it doesn’t work, ask the organizer for a new one.</p>;
  if (state === 'signed-out') return <>
    <p>You’ve been invited to a private monthly game club. Sign in with Google to accept. Your invitation is kept in this tab while you sign in.</p>
    <GoogleSignIn enabled={googleEnabled} next="/invite" initialError="" />
  </>;
  return <form className="invite-form" onSubmit={accept}>
    <p>Welcome{name ? `, ${name}` : ''}. Accepting adds this Google account to the club. The link then stops working for anyone else.</p>
    <fieldset className="invite-platforms"><legend>Which platforms can you play on?</legend>
      {PLATFORMS.map(platform => <label key={platform}><input type="checkbox" checked={platforms.includes(platform)} onChange={event => setPlatforms(previous => event.target.checked ? [...previous, platform] : previous.filter(item => item !== platform))} /> {platform}</label>)}
    </fieldset>
    <button className="button primary" disabled={pending}>{pending ? 'Joining…' : 'Accept invitation'}</button>
    {error && <p className="auth-error" role="alert">{error}</p>}
  </form>;
}
