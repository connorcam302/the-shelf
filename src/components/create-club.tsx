'use client';

import { useState } from 'react';
import { PLATFORMS } from '@/lib/club-api';

/** For someone signed in without a club: starts one with them as its organizer. */
export default function CreateClub() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [platforms, setPlatforms] = useState<string[]>(['PC']);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!name.trim()) { setError('Give the club a name.'); return; }
    if (!platforms.length) { setError('Choose at least one platform you can play on.'); return; }
    setPending(true); setError('');
    try {
      const response = await fetch('/api/clubs', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), platforms }) });
      const result = await response.json().catch(() => ({})) as { status?: string; error?: string };
      // Already in a club (another tab, say) lands in that club too. A full load picks up the new membership.
      if (response.ok || result.status === 'already_member') { window.location.assign('/'); return; }
      setError(result.error || 'The club couldn’t be created. Please try again.');
    } catch { setError('The club couldn’t be reached. Check your connection and try again.'); }
    setPending(false);
  }

  if (!open) return <button type="button" id="start-club-button" className="button secondary" onClick={() => setOpen(true)}>Start a club</button>;
  return <form className="invite-form create-club-form" onSubmit={create} aria-labelledby="create-club-title">
    <h2 id="create-club-title">Start a club</h2>
    <p>You’ll be its organizer: you share the club’s join code from Members and open each draw.</p>
    <label className="create-club-name">Club name
      <input value={name} onChange={event => setName(event.target.value)} maxLength={100} required autoFocus autoComplete="off" />
    </label>
    <fieldset className="invite-platforms"><legend>Which platforms can you play on?</legend>
      {PLATFORMS.map(platform => <label key={platform}><input type="checkbox" checked={platforms.includes(platform)} onChange={event => setPlatforms(previous => event.target.checked ? [...previous, platform] : previous.filter(item => item !== platform))} /> {platform}</label>)}
    </fieldset>
    <div className="create-club-actions">
      <button className="button primary" disabled={pending}>{pending ? 'Creating…' : 'Create club'}</button>
      <button type="button" className="text-button" disabled={pending} onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
    </div>
    {error && <p className="auth-error" role="alert">{error}</p>}
  </form>;
}
