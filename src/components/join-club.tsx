'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import GoogleSignIn from './google-sign-in';
import { formatJoinCode, normalizeJoinCode, PLATFORMS } from '@/lib/club-api';

const STORAGE_KEY = 'the-shelf-join-code';

export default function JoinClub({ state, googleEnabled, name }: { state: 'preview' | 'member' | 'signed-in' | 'signed-out'; googleEnabled: boolean; name: string }) {
  const [code, setCode] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [platforms, setPlatforms] = useState<string[]>(['PC']);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // A join link carries the code in its fragment. Keep it in this tab's session so it
    // survives the Google sign-in round trip, and tidy the address bar.
    let found = normalizeJoinCode(decodeURIComponent(window.location.hash.slice(1)));
    try {
      if (found) sessionStorage.setItem(STORAGE_KEY, found);
      else found = normalizeJoinCode(sessionStorage.getItem(STORAGE_KEY));
    } catch { /* The fragment still works for this page view. */ }
    if (window.location.hash) history.replaceState(null, '', '/join');
    if (found) setCode(formatJoinCode(found));
    setLoaded(true);
  }, []);

  function forget() { try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* Nothing stored. */ } }

  async function join(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!normalizeJoinCode(code)) { setError('Enter the 8-character join code, like K7QM-3XPD.'); return; }
    if (!platforms.length) { setError('Choose at least one platform you can play on.'); return; }
    setPending(true); setError('');
    try {
      const response = await fetch('/api/join', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, platforms }) });
      const result = await response.json().catch(() => ({})) as { status?: string; error?: string };
      if (response.ok) { forget(); window.location.assign('/'); return; }
      if (result.status === 'invalid') forget();
      setError(result.error || 'You couldn’t join just now. Please try again.');
    } catch { setError('The club couldn’t be reached. Check your connection and try again.'); }
    setPending(false);
  }

  if (state === 'preview') return <p>Joining a club needs Google sign-in and the shared database. This local preview uses sample data instead. <Link href="/">Explore the preview</Link>.</p>;
  if (state === 'member') return <><p>You’re already in a club. Each account belongs to one club for now.</p><Link className="button primary" href="/" onClick={forget}>Go to the shelf</Link></>;
  if (!loaded) return <p>Checking your join code…</p>;
  if (state === 'signed-out') return <>
    <p>{code ? `You’ve been invited to join a club with the code ${code}. Sign in with Google to join. The code is kept in this tab while you sign in.`
      : 'Sign in with Google, then enter the join code a club organizer gave you.'}</p>
    <GoogleSignIn enabled={googleEnabled} next="/join" initialError="" />
  </>;
  return <form className="invite-form" onSubmit={join} noValidate>
    <p>Welcome{name ? `, ${name}` : ''}. Joining adds this Google account to the club as a member.</p>
    <div className="join-code-field">
      <label htmlFor="join-code">Join code</label>
      <input id="join-code" className="join-code-input" value={code} onChange={event => setCode(event.target.value)} placeholder="XXXX-XXXX"
        autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={32} required aria-invalid={!!error && !normalizeJoinCode(code)} />
    </div>
    <fieldset className="invite-platforms"><legend>Which platforms can you play on?</legend>
      {PLATFORMS.map(platform => <label key={platform}><input type="checkbox" checked={platforms.includes(platform)} onChange={event => setPlatforms(previous => event.target.checked ? [...previous, platform] : previous.filter(item => item !== platform))} /> {platform}</label>)}
    </fieldset>
    <button className="button primary" disabled={pending}>{pending ? 'Joining…' : 'Join club'}</button>
    {error && <p className="auth-error" role="alert">{error}</p>}
  </form>;
}
