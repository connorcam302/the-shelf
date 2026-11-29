'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useClub } from './club-provider';
import { mediaTypeOf } from '@/lib/media';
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

export default function PeoplePage() {
  const router = useRouter();
  const { collection: games, mediaType, changeMediaType, setSelectedId, setShowForm, members, meId, preview, isOrganizer, snapshot } = useClub();

  return <section className="people-section"><p>{preview ? 'These member profiles and recommendations are sample data.' : `${members.length} ${members.length === 1 ? 'member' : 'members'} of ${snapshot?.club.name}.`}</p><div className="people-list">{members.map(member => <article key={member.id}><span className="friend-avatar large">{member.initials}</span><div><h3>{member.name}{member.id === meId ? ' (you)' : ''}</h3><p>{member.platforms.join(' · ')}</p><span>{games.filter(g => g.contributorId === member.id).length} recommendations</span></div><button className="text-button" onClick={() => { const game = games.find(g => g.contributorId === member.id && mediaTypeOf(g) === mediaType) ?? games.find(g => g.contributorId === member.id); if (game) { changeMediaType(mediaTypeOf(game)); setSelectedId(game.id); setShowForm(false); router.push('/collection'); } }} disabled={!games.some(g => g.contributorId === member.id)}>Visit shelf</button></article>)}</div>
    {!preview && isOrganizer && <Invitations />}
  </section>;
}
