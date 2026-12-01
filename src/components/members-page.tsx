'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf } from '@/lib/media';
import { INVITATION_DAYS } from '@/lib/club-api';
import type { Member } from '@/lib/club';

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Invitations() {
  const { snapshot, members, createInvitation, revokeInvitation, busy, setMessage } = useClub();
  const [link, setLink] = useState('');
  const invitations = snapshot?.invitations ?? [];
  const pending = invitations.filter(invitation => invitation.status === 'pending');
  const past = invitations.filter(invitation => invitation.status !== 'pending');

  async function invite() {
    const url = await createInvitation();
    if (url) { setLink(url); setMessage('Invitation link created. Copy it now; it is only shown once.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(link); setMessage('Invitation link copied.'); }
    catch { setMessage('Copy the link from the box below.'); }
  }
  const pastStatus = (invitation: (typeof invitations)[number]) => invitation.status === 'accepted'
    ? `Accepted${invitation.acceptedBy ? ` by ${members.find(member => member.id === invitation.acceptedBy)?.name ?? 'a member'}` : ''}`
    : invitation.status === 'revoked' ? 'Revoked' : 'Expired';

  return <section className="member-invites" aria-labelledby="invitations-title">
    <div className="member-invites-heading">
      <div>
        <h2 id="invitations-title">Invite someone</h2>
        <p>Each link works once, for one Google account, and expires after {INVITATION_DAYS} days. Send it privately.</p>
      </div>
      <button className="button secondary" onClick={invite} disabled={busy}>Create invitation link</button>
    </div>
    {link && <div className="invitation-link">
      <label htmlFor="invitation-link">New invitation link</label>
      <div><input id="invitation-link" readOnly value={link} onFocus={event => event.currentTarget.select()} /><button className="button primary" onClick={copy}>Copy link</button></div>
    </div>}
    {pending.length > 0 && <ul className="invitation-list" aria-label="Waiting invitations">{pending.map(invitation => <li key={invitation.id}>
      <span>Created {formatDate(invitation.createdAt)}</span>
      <span className="invitation-status pending">Waiting · expires {formatDate(invitation.expiresAt)}</span>
      <button className="text-button" disabled={busy} onClick={async () => { if (await revokeInvitation(invitation.id)) setMessage('Invitation revoked.'); }}>Revoke</button>
    </li>)}</ul>}
    {past.length > 0 && <details className="invitation-history">
      <summary>Past invitations ({past.length})</summary>
      <ul className="invitation-list" aria-label="Past invitations">{past.map(invitation => <li key={invitation.id}>
        <span>Created {formatDate(invitation.createdAt)}</span>
        <span className={`invitation-status ${invitation.status}`}>{pastStatus(invitation)}</span>
      </li>)}</ul>
    </details>}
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
        <Link className="member-card" href={you ? '/room' : `/room/${member.id}`} onClick={() => prepareVisit(member)}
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
    {!preview && isOrganizer && <Invitations />}
  </section>;
}
