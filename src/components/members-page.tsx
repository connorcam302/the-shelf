'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf } from '@/lib/media';
import { formatJoinCode, joinLink } from '@/lib/club-api';
import type { Member } from '@/lib/club';

/** Organizers: the club's permanent join code, its link, and replacing it. */
function JoinCode() {
  const { snapshot, resetJoinCode, busy, setMessage } = useClub();
  const [confirming, setConfirming] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const code = snapshot?.joinCode;
  if (!code) return null;
  const link = origin ? joinLink(origin, code) : '';

  async function copy(value: string, what: string) {
    try { await navigator.clipboard.writeText(value); setMessage(`${what} copied.`); }
    catch { setMessage(`Copy the ${what.toLowerCase()} from the box below.`); }
  }
  async function reset() {
    setConfirming(false);
    if (await resetJoinCode()) setMessage('New join code made. The old code and links no longer work.');
  }

  return <section className="member-invites" aria-labelledby="join-code-title">
    <div className="member-invites-heading">
      <div>
        <h2 id="join-code-title">Invite people</h2>
        <p>Anyone with this code or link can join, as many people as you like, and it doesn’t expire. Share it with people you want in the club.</p>
      </div>
    </div>
    <div className="join-code">
      <span className="join-code-label" id="join-code-label">Join code</span>
      <output className="join-code-value" aria-labelledby="join-code-label">{formatJoinCode(code)}</output>
      <button className="button secondary" onClick={() => copy(formatJoinCode(code), 'Join code')}>Copy code</button>
    </div>
    {link && <div className="invitation-link">
      <label htmlFor="join-link">Join link</label>
      <div><input id="join-link" readOnly value={link} onFocus={event => event.currentTarget.select()} /><button className="button primary" onClick={() => copy(link, 'Join link')}>Copy link</button></div>
    </div>}
    <div className="join-code-reset">
      {confirming ? <>
        <span role="alert">Make a new code? The current code and every link with it stop working.</span>
        <button className="text-button" disabled={busy} onClick={reset}>Make new code</button>
        <button className="text-button" onClick={() => setConfirming(false)}>Cancel</button>
      </> : <button className="text-button" disabled={busy} onClick={() => setConfirming(true)}>Make a new code</button>}
    </div>
  </section>;
}

export default function MembersPage() {
  const { shelves, mediaType, changeMediaType, setShowForm, members, meId, preview, isOrganizer, snapshot } = useClub();
  // You come first, then everyone else in the order the club lists them.
  const ordered = [...members.filter(member => member.id === meId), ...members.filter(member => member.id !== meId)];

  const shelfSummary = (member: Member) => {
    const counts = MEDIA_TYPES.flatMap(type => {
      const count = shelves.filter(item => item.contributorId === member.id && mediaTypeOf(item) === type).length;
      return count ? [`${count} ${count === 1 ? MEDIA_UNITS[type].singular : MEDIA_UNITS[type].countLabel}`] : [];
    });
    return counts.length ? counts.join(' · ') : member.id === meId ? 'Your shelves are empty' : 'Nothing on their shelves yet';
  };
  // Open the room on a shelf that has something on it, so the visit doesn't land on an empty unit.
  const prepareVisit = (member: Member) => {
    const owned = shelves.filter(item => item.contributorId === member.id);
    if (owned.length && !owned.some(item => mediaTypeOf(item) === mediaType)) changeMediaType(mediaTypeOf(owned[0]));
    setShowForm(false);
  };

  return <section className="members-section">
    <p className="members-intro">{preview ? 'Sample members, for the local preview.' : `${members.length} ${members.length === 1 ? 'member' : 'members'} of ${snapshot?.club.name}`}</p>
    <ul className="member-list">{ordered.map(member => {
      const you = member.id === meId;
      return <li key={member.id}>
        <Link className="member-card" href={`/room/${encodeURIComponent(member.id)}`} onClick={() => prepareVisit(member)}
          aria-label={you ? `${member.name} (you): open your room` : `${member.name}: visit their room`}>
          <span className="friend-avatar large" aria-hidden="true">{member.initials}</span>
          <span className="member-card-body">
            <span className="member-card-name">{member.name}{you && <span className="member-you">You</span>}</span>
            {member.platforms.length > 0 && <span className="member-platforms">{member.platforms.join(' · ')}</span>}
            <span className="member-shelf">{shelfSummary(member)}</span>
          </span>
          <ArrowRight className="member-card-arrow" size={16} aria-hidden="true" />
        </Link>
      </li>;
    })}</ul>
    {!preview && isOrganizer && <JoinCode />}
  </section>;
}
