'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf } from '@/lib/media';
import { INVITATION_DAYS } from '@/lib/club-api';

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Invitations() {
  const { snapshot, members, createInvitation, revokeInvitation, busy, setMessage } = useClub();
  const [link, setLink] = useState('');
  const invitations = snapshot?.invitations ?? [];
  const pendingInvitations = invitations.filter(invitation => invitation.status === 'pending');

  async function invite() {
    const url = await createInvitation();
    if (url) { setLink(url); setMessage('Invitation link created. Copy it now; it is only shown once.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(link); setMessage('Invitation link copied.'); }
    catch { setMessage('Copy the link from the box below.'); }
  }

  return <section className="invitations" aria-labelledby="invitations-title">
    <h3 id="invitations-title">Invite a friend</h3>
    <p>Each link works once, for one Google account, and expires after {INVITATION_DAYS} days. Send it privately.</p>
    <button className="button secondary" onClick={invite} disabled={busy}>Create invitation link</button>
    {link && <div className="invitation-link"><label htmlFor="invitation-link">New invitation link</label><input id="invitation-link" readOnly value={link} onFocus={event => event.currentTarget.select()} /><button className="button primary" onClick={copy}>Copy link</button></div>}
    {invitations.length > 0 && <ul className="invitation-list" aria-label="Recent invitations">{invitations.map(invitation => <li key={invitation.id}>
      <span>Created {formatDate(invitation.createdAt)}</span>
      <span className={`invitation-status ${invitation.status}`}>{invitation.status === 'pending' ? `Pending · expires ${formatDate(invitation.expiresAt)}`
        : invitation.status === 'accepted' ? `Accepted${invitation.acceptedBy ? ` by ${members.find(member => member.id === invitation.acceptedBy)?.name ?? 'a member'}` : ''}`
        : invitation.status === 'revoked' ? 'Revoked' : 'Expired'}</span>
      {invitation.status === 'pending' && <button className="text-button" disabled={busy} onClick={async () => { if (await revokeInvitation(invitation.id)) setMessage('Invitation revoked.'); }}>Revoke</button>}
    </li>)}</ul>}
    {!pendingInvitations.length && !link && <p className="invitation-empty">No invitations are waiting.</p>}
  </section>;
}

/** `onVisit` lets the shell close its pop-over panel once a room has been chosen. */
export default function PeoplePage({ onVisit }: { onVisit?: () => void } = {}) {
  const router = useRouter();
  const { shelves, mediaType, changeMediaType, setShowForm, members, meId, preview, isOrganizer, snapshot } = useClub();
  const counts = (memberId: string) => MEDIA_TYPES.map(type => {
    const count = shelves.filter(item => item.contributorId === memberId && mediaTypeOf(item) === type).length;
    return `${count} ${count === 1 ? MEDIA_UNITS[type].singular : MEDIA_UNITS[type].countLabel}`;
  }).join(' · ');

  return <section className="people-section"><p>{preview ? 'These member profiles and rooms are sample data.' : `${members.length} ${members.length === 1 ? 'member' : 'members'} of ${snapshot?.club.name}.`}</p><div className="people-list">{members.map(member => <article key={member.id}><span className="friend-avatar large">{member.initials}</span><div><h3>{member.name}{member.id === meId ? ' (you)' : ''}</h3><p>{member.platforms.join(' · ')}</p><span>{counts(member.id)}</span></div><button className="text-button" onClick={() => {
    const owned = shelves.filter(item => item.contributorId === member.id);
    if (!owned.some(item => mediaTypeOf(item) === mediaType) && owned.length) changeMediaType(mediaTypeOf(owned[0]));
    setShowForm(false); onVisit?.(); router.push(member.id === meId ? '/room' : `/room/${member.id}`);
  }}>{member.id === meId ? 'Your room' : 'Visit room'}</button></article>)}</div>
    {!preview && isOrganizer && <Invitations />}
  </section>;
}
