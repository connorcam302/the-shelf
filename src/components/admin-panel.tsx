'use client';

import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, CalendarDays, Check, CircleUserRound, Copy, KeyRound, LayoutDashboard, Link2, Plus, RefreshCw, Settings2, UserMinus, UserRoundPlus, UsersRound } from 'lucide-react';
import type { AuthUser } from '@/lib/auth/user';
import type { AdminFormerMember, AdminMember, AdminSnapshot } from '@/server/admin-repository';

type View = 'overview' | 'people' | 'rounds';
const platformOptions = ['PC', 'Switch', 'PlayStation', 'Xbox'];
const invitationState = (invitation: AdminSnapshot['invitations'][number]) => invitation.acceptedAt ? 'accepted' : invitation.revokedAt ? 'revoked' : Date.parse(invitation.expiresAt) <= Date.now() ? 'expired' : 'pending';
const monthLabel = (value: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 7)}-01T12:00:00Z`));
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
type Mutate = (payload: Record<string, unknown>, success: string) => Promise<{ invitationUrl?: string; linked?: boolean } | null>;

function PlatformFields({ defaults = ['PC'] }: { defaults?: string[] }) {
  return <fieldset className="admin-platforms"><legend>Platforms</legend>{platformOptions.map(platform =>
    <label key={platform}><input type="checkbox" name="platforms" value={platform} defaultChecked={defaults.includes(platform)} /> {platform}</label>)}</fieldset>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="admin-field"><span>{label}</span>{children}</label>;
}

export default function AdminPanel({ initialData, user }: { initialData: AdminSnapshot; user: AuthUser }) {
  const [data, setData] = useState(initialData);
  const [view, setView] = useState<View>('overview');
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [invitationUrl, setInvitationUrl] = useState('');
  const club = data.clubs[0] ?? null;
  const members = club ? data.members.filter(member => member.clubId === club.id) : [];
  const formerMembers = club ? (data.formerMembers ?? []).filter(member => member.clubId === club.id) : [];
  const rounds = club ? data.rounds.filter(round => round.clubId === club.id) : [];
  const currentRound = rounds[0] ?? null;
  const unlinkedAccounts = data.accounts.filter(account => !account.linkedMemberId);
  const invitations = club ? data.invitations.filter(invitation => invitation.clubId === club.id) : [];
  const attention = useMemo(() => {
    const items: { title: string; detail: string; view: View }[] = [];
    const unlinkedMembers = members.filter(member => !member.accountId);
    if (unlinkedMembers.length) items.push({ title: `${unlinkedMembers.length} member${unlinkedMembers.length === 1 ? '' : 's'} need an account link`, detail: 'They can’t open the club until a verified Google sign-in is linked, or they accept an invitation.', view: 'people' });
    if (!currentRound) items.push({ title: 'No round is scheduled', detail: 'Create the next month before members start adding recommendations.', view: 'rounds' });
    else if (currentRound.status === 'open' && currentRound.participantCount < 2) items.push({ title: 'The current round needs more participants', detail: `${currentRound.participantCount} joined · at least 2 are needed for a draw.`, view: 'rounds' });
    else if (currentRound.status === 'open' && currentRound.nominationCount < currentRound.participantCount) items.push({ title: 'The game shelf is not ready', detail: `${currentRound.nominationCount} games on the communal shelf for ${currentRound.participantCount} participants.`, view: 'rounds' });
    return items;
  }, [currentRound, members]);

  async function send(payload: Record<string, unknown>, success: string) {
    setPending(String(payload.action)); setMessage('');
    try {
      const response = await fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({})) as { snapshot?: AdminSnapshot; invitationUrl?: string; linked?: boolean; error?: string };
      if (result.snapshot) setData(result.snapshot);
      if (!response.ok) throw new Error(result.error || 'The change could not be saved.');
      setMessage(success); return result;
    } catch (error) { setMessage(error instanceof Error ? error.message : 'The change could not be saved.'); return null; }
    finally { setPending(''); }
  }
  /** Saves a change; a club-wide invitation link it returns is shown under "Invite by link". */
  async function mutate(payload: Record<string, unknown>, success: string) {
    const result = await send(payload, success);
    if (result?.invitationUrl) setInvitationUrl(result.invitationUrl);
    return !!result;
  }
  async function restore(member: AdminFormerMember) {
    const result = await send({ action: 'restore-member', clubId: member.clubId, memberId: member.id }, `${member.displayName} is back in the club.`);
    if (result && !result.linked) setMessage(`${member.displayName} is back in the club, with their past months. Their Google sign-in was unlinked when they were removed: open their row to link the account they sign in with, or create a sign-in link for them.`);
  }

  function memberPayload(form: HTMLFormElement) {
    const values = new FormData(form);
    return {
      clubId: values.get('clubId'), memberId: values.get('memberId'), displayName: values.get('displayName'),
      initials: values.get('initials'), role: values.get('role'), platforms: values.getAll('platforms'),
    };
  }

  return <div className="admin-shell">
    <aside className="admin-rail">
      <Link className="admin-brand" href="/"><span>The Shelf</span><small>Club administration</small></Link>
      <nav aria-label="Admin sections">
        <button className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}><LayoutDashboard size={18} /> Overview</button>
        <button className={view === 'people' ? 'active' : ''} onClick={() => setView('people')}><UsersRound size={18} /> People <span>{members.length}</span></button>
        <button className={view === 'rounds' ? 'active' : ''} onClick={() => setView('rounds')}><CalendarDays size={18} /> Rounds <span>{rounds.length}</span></button>
      </nav>
      <div className="admin-rail-foot"><span className="avatar">{user.initials}</span><div><strong>{user.name}</strong><small>Administrator</small></div><Link href="/" aria-label="Back to the club"><ArrowLeft size={17} /></Link></div>
    </aside>

    <main className="admin-main">
      <header className="admin-topbar"><h1>{view === 'overview' ? club?.name || 'Club setup' : view === 'people' ? 'People & access' : 'Monthly rounds'}</h1><div className="admin-live"><span /> Restricted admin session</div></header>
      {message && <div className="admin-message" role="status">{message}</div>}

      {view === 'overview' && <>
        <section className="admin-metrics" aria-label="Club status">
          <article><span>Members</span><strong>{members.length}</strong><small>{members.filter(member => member.accountId).length} account-linked</small></article>
          <article><span>Current round</span><strong>{currentRound ? monthLabel(currentRound.month) : 'None'}</strong><small>{currentRound ? `${currentRound.status} · ${currentRound.participantCount} joined` : 'Needs scheduling'}</small></article>
          <article><span>Recommendations</span><strong>{currentRound?.nominationCount ?? 0}</strong><small>{currentRound ? `${currentRound.maxNominations} each on the game shelf` : 'No active pool'}</small></article>
        </section>
        <div className="admin-overview-grid">
          <section className="admin-card admin-attention"><div className="admin-section-heading"><h2>Needs attention</h2><span className="admin-count">{attention.length}</span></div>
            {attention.length ? <ul>{attention.map(item => <li key={item.title}><AlertCircle size={18} /><div><strong>{item.title}</strong><p>{item.detail}</p></div><button onClick={() => setView(item.view)}>Review</button></li>)}</ul> : <div className="admin-clear"><Check size={22} /><div><strong>Everything is in order</strong><p>No access or round blockers need attention right now.</p></div></div>}
          </section>
          <section className="admin-card admin-round-summary"><div className="admin-section-heading"><h2>{currentRound ? `${currentRound.title} readiness` : 'Round readiness'}</h2><CalendarDays size={21} /></div>
            {currentRound ? <><div className="admin-readiness-label"><span>Playable nomination pool</span><strong>{currentRound.nominationCount} of {currentRound.participantCount || 2} needed</strong></div><div className="admin-progress" role="progressbar" aria-label="Playable nomination pool readiness" aria-valuemin={0} aria-valuemax={Math.max(currentRound.participantCount, 2)} aria-valuenow={Math.min(currentRound.nominationCount, Math.max(currentRound.participantCount, 2))}><span style={{ width: `${Math.min(100, currentRound.participantCount ? (currentRound.nominationCount / currentRound.participantCount) * 100 : 0)}%` }} /></div><div className="admin-statline"><span><strong>{currentRound.participantCount}</strong> joined</span><span><strong>{currentRound.nominationCount}</strong> nominations</span><span><strong>{currentRound.assignmentCount}</strong> assignments</span></div><p>Submissions close {dateLabel(currentRound.submissionDeadline)}.</p><button className="text-button" onClick={() => setView('rounds')}>Open round controls</button></> : <><p>Create a round to open participation and recommendations for the club.</p><button className="button primary" onClick={() => setView('rounds')}>Create a round</button></>}
          </section>
          <section className="admin-card admin-roster-preview"><div className="admin-section-heading"><h2>People & access</h2><button className="text-button" onClick={() => setView('people')}>Manage all</button></div>
            <div className="admin-access-preview">{members.map(member => <div key={member.id}><span className="admin-avatar">{member.initials}</span><div><strong>{member.displayName}</strong><small>{member.email || 'No verified sign-in linked'}</small></div><span className={`admin-status ${member.accountId ? 'linked' : 'attention'}`}>{member.accountId ? member.role : 'Needs link'}</span><button onClick={() => setView('people')}>Manage</button></div>)}</div>
          </section>
        </div>
      </>}

      {view === 'people' && <div className="admin-content-grid">
        <section className="admin-card admin-register"><div className="admin-section-heading"><h2>{members.length} club members</h2><KeyRound size={21} /></div>
          <div className="admin-member-list">{members.map(member => <MemberRow key={member.id} member={member} accounts={data.accounts} pending={pending} mutate={mutate} send={send} memberPayload={memberPayload} />)}</div>
          {formerMembers.length > 0 && <section className="admin-former-members" aria-labelledby="former-members-title">
            <div className="admin-section-heading"><h2 id="former-members-title">Former members</h2><span className="admin-count">{formerMembers.length}</span></div>
            <p>Removed members keep their past months. Restoring one makes them a member again under the same record, with their shelves and room; they rejoin this month’s draws themselves.</p>
            <ul>{formerMembers.map(member => <li key={member.id}><span className="admin-avatar">{member.initials}</span>
              <div><strong>{member.displayName}</strong><small>Removed {dateLabel(member.leftAt)} · {member.email || 'Sign-in unlinked'}</small></div>
              <button className="button secondary" disabled={pending === 'restore-member'} onClick={() => void restore(member)}><UserRoundPlus size={15} /> Restore</button></li>)}</ul>
          </section>}
        </section>
        <aside className="admin-card admin-form-card"><div className="admin-section-heading"><h2>Add a member</h2><Plus size={21} /></div>
          <p>Create their club identity now, then link their Google account after they have signed in once. Or send an invitation link below and let them join themselves.</p>
          <form onSubmit={event => { event.preventDefault(); const form = event.currentTarget; mutate({ action: 'create-member', ...memberPayload(form) }, 'Member added.').then(saved => { if (saved) form.reset(); }); }}>
            <input type="hidden" name="clubId" value={club?.id || ''} />
            <Field label="Full name"><input name="displayName" maxLength={80} required /></Field>
            <div className="admin-form-row"><Field label="Initials"><input name="initials" maxLength={4} required /></Field><Field label="Role"><select name="role"><option value="member">Member</option><option value="organizer">Organizer</option></select></Field></div>
            <PlatformFields />
            <button className="button primary" disabled={pending === 'create-member' || !club}><Plus size={16} /> {pending === 'create-member' ? 'Adding…' : 'Add member'}</button>
          </form>
          <div className="admin-account-note"><CircleUserRound size={18} /><div><strong>{unlinkedAccounts.length} unlinked sign-in{unlinkedAccounts.length === 1 ? '' : 's'}</strong><p>Verified accounts appear in each member’s access menu.</p></div></div>
          <div className="admin-section-heading admin-invite-heading"><h2>Invite by link</h2><Link2 size={21} /></div>
          <p>A single-use link lets a friend join with their own Google account and choose their platforms. Only its hash is stored.</p>
          <form onSubmit={event => { event.preventDefault(); const values = new FormData(event.currentTarget); setInvitationUrl(''); mutate({ action: 'create-invitation', clubId: club?.id, role: values.get('role'), days: Number(values.get('days')) }, 'Invitation link created. Copy it now; it is shown only once.'); }}>
            <div className="admin-form-row"><Field label="Joins as"><select name="role"><option value="member">Member</option><option value="organizer">Organizer</option></select></Field><Field label="Valid for (days)"><input type="number" name="days" min="1" max="30" defaultValue="7" required /></Field></div>
            <button className="button secondary" disabled={pending === 'create-invitation' || !club}><Link2 size={16} /> {pending === 'create-invitation' ? 'Creating…' : 'Create invitation link'}</button>
          </form>
          {invitationUrl && <div className="admin-invite-link"><Field label="New invitation link"><input readOnly value={invitationUrl} onFocus={event => event.currentTarget.select()} /></Field><button className="button primary" onClick={() => { navigator.clipboard.writeText(invitationUrl).then(() => setMessage('Invitation link copied.'), () => setMessage('Copy the link from the box.')); }}><Copy size={16} /> Copy link</button></div>}
          {invitations.length > 0 && <ul className="admin-invitations" aria-label="Recent invitations">{invitations.slice(0, 8).map(invitation => { const state = invitationState(invitation); return <li key={invitation.id}>
            <div><strong>{invitation.forUserId ? `Sign-in link for ${[...members, ...formerMembers].find(member => member.id === invitation.forUserId)?.displayName ?? 'a member'}` : `${invitation.role === 'organizer' ? 'Organizer' : 'Member'} link`}</strong><small>{state === 'accepted' ? `Accepted by ${[...members, ...formerMembers].find(member => member.id === invitation.acceptedBy)?.displayName ?? 'a member'}` : state === 'pending' ? `Expires ${dateLabel(invitation.expiresAt)}` : `Created ${dateLabel(invitation.createdAt)}`}</small></div>
            <span className={`admin-status ${state === 'pending' ? 'attention' : state === 'accepted' ? 'linked' : 'archived'}`}>{state}</span>
            {state === 'pending' && <button className="text-button" disabled={pending === 'revoke-invitation'} onClick={() => mutate({ action: 'revoke-invitation', invitationId: invitation.id }, 'Invitation revoked.')}>Revoke</button>}
          </li>; })}</ul>}
        </aside>
      </div>}

      {view === 'rounds' && <div className="admin-content-grid">
        <section className="admin-card admin-register"><div className="admin-section-heading"><h2>Club rounds</h2><CalendarDays size={21} /></div>
          <div className="admin-round-list">{rounds.map(round => <article key={round.id}><div className="admin-round-date"><span>{monthLabel(round.month).split(' ')[0]}</span><strong>{round.month.slice(0, 4)}</strong></div><div className="admin-round-body"><div><h3>{round.title}</h3><span className={`admin-status ${round.status}`}>{round.status}</span></div><p>Submissions close {dateLabel(round.submissionDeadline)} · Reveal {dateLabel(round.revealAt)}</p><div className="admin-statline"><span><strong>{round.participantCount}</strong> joined</span><span><strong>{round.nominationCount}</strong> on the game shelf</span><span><strong>{round.assignmentCount}</strong> assignments</span></div></div>{round.status === 'open' && <button className="button secondary" disabled={pending === 'draw' || round.participantCount < 2} onClick={() => mutate({ action: 'draw', roundId: round.id }, 'Draw saved. Assignments stay hidden until the reveal time.')}>{pending === 'draw' ? <RefreshCw size={16} className="spin" /> : <Settings2 size={16} />} Run game draw</button>}</article>)}</div>
        </section>
        <aside className="admin-card admin-form-card"><div className="admin-section-heading"><h2>Create a round</h2><Plus size={21} /></div>
          <p>Opening a round lets members join and add recommendations until the deadline.</p>
          <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const form = event.currentTarget; const values = new FormData(form); const monthValue = String(values.get('month')); mutate({ action: 'create-round', clubId: club?.id, title: values.get('title'), month: `${monthValue}-01`, submissionDeadline: new Date(String(values.get('submissionDeadline'))).toISOString(), revealAt: new Date(String(values.get('revealAt'))).toISOString(), maxNominations: Number(values.get('maxNominations')) }, 'Round created.').then(saved => { if (saved) form.reset(); }); }}>
            <Field label="Round title"><input name="title" maxLength={100} placeholder="December 2026" required /></Field>
            <Field label="Month"><input type="month" name="month" required /></Field>
            <Field label="Submission deadline"><input type="datetime-local" name="submissionDeadline" required /></Field>
            <Field label="Reveal time"><input type="datetime-local" name="revealAt" required /></Field>
            <Field label="Recommendations per member"><input type="number" name="maxNominations" min="1" max="10" defaultValue="3" required /></Field>
            <button className="button primary" disabled={pending === 'create-round' || !club}><Plus size={16} /> {pending === 'create-round' ? 'Creating…' : 'Open new round'}</button>
          </form>
        </aside>
      </div>}
    </main>
  </div>;
}

function MemberRow({ member, accounts, pending, mutate, send, memberPayload }: {
  member: AdminMember; accounts: AdminSnapshot['accounts']; pending: string;
  mutate: (payload: Record<string, unknown>, success: string) => Promise<boolean>;
  send: Mutate;
  memberPayload: (form: HTMLFormElement) => Record<string, unknown>;
}) {
  const linked = accounts.find(account => account.accountId === member.accountId);
  const [signInUrl, setSignInUrl] = useState('');
  return <details className="admin-member">
    <summary><span className="admin-avatar">{member.initials}</span><div><strong>{member.displayName}</strong><small>{member.email || 'No account linked'}</small></div><span className={`admin-status ${member.accountId ? 'linked' : 'attention'}`}>{member.accountId ? member.role : 'Needs link'}</span><Settings2 size={17} /></summary>
    <div className="admin-member-edit">
      <form onSubmit={event => { event.preventDefault(); mutate({ action: 'update-member', ...memberPayload(event.currentTarget) }, `${member.displayName} updated.`); }}>
        <input type="hidden" name="clubId" value={member.clubId} /><input type="hidden" name="memberId" value={member.id} />
        <div className="admin-form-row"><Field label="Name"><input name="displayName" defaultValue={member.displayName} maxLength={80} required /></Field><Field label="Initials"><input name="initials" defaultValue={member.initials} maxLength={4} required /></Field></div>
        <Field label="Role"><select name="role" defaultValue={member.role}><option value="member">Member</option><option value="organizer">Organizer</option></select></Field>
        <PlatformFields defaults={member.platforms} />
        <button className="button secondary" disabled={pending === 'update-member'}>Save profile</button>
      </form>
      <form className="admin-link-form" onSubmit={event => { event.preventDefault(); const accountId = new FormData(event.currentTarget).get('accountId'); mutate({ action: 'link-member', memberId: member.id, accountId: accountId || null }, accountId ? 'Account linked.' : 'Account unlinked.'); }}>
        <Field label="Verified sign-in"><select name="accountId" defaultValue={member.accountId || ''}><option value="">No linked account</option>{linked && <option value={linked.accountId}>{linked.email}</option>}{accounts.filter(account => !account.linkedMemberId).map(account => <option key={account.accountId} value={account.accountId}>{account.email}</option>)}</select></Field>
        <button className="button secondary" disabled={pending === 'link-member'}><KeyRound size={15} /> Save access</button>
      </form>
      {!member.accountId && <div className="admin-member-signin">
        <p>Not signed in yet? A single-use sign-in link joins the Google account they open it with to {member.displayName}, keeping their history.</p>
        <button className="button secondary" disabled={pending === 'create-member-invitation'} onClick={async () => {
          setSignInUrl('');
          const result = await send({ action: 'create-member-invitation', clubId: member.clubId, memberId: member.id, days: 7 }, 'Sign-in link created. Copy it now; it is shown only once.');
          if (result?.invitationUrl) setSignInUrl(result.invitationUrl);
        }}><Link2 size={15} /> Create a sign-in link</button>
        {signInUrl && <Field label={`Sign-in link for ${member.displayName}`}><input readOnly value={signInUrl} onFocus={event => event.currentTarget.select()} /></Field>}
      </div>}
      {!member.isSelf && <RemoveMember member={member} pending={pending} mutate={mutate} />}
    </div>
  </details>;
}

/**
 * Ends a membership (admin_remove_member, 012). Asks first. Their past months stay as they were;
 * they lose access straight away, leave this month's draws and their sign-in is unlinked.
 */
function RemoveMember({ member, pending, mutate }: {
  member: AdminMember; pending: string; mutate: (payload: Record<string, unknown>, success: string) => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) return <div className="admin-remove-member">
    <button className="text-button" onClick={() => setConfirming(true)}><UserMinus size={15} /> Remove from club…</button>
  </div>;
  return <div className="admin-remove-member" role="group" aria-labelledby={`remove-${member.id}`}>
    <p id={`remove-${member.id}`}><strong>Remove {member.displayName} from the club?</strong> They lose access straight away, leave any draw that hasn’t been run (its communal shelf is reshuffled) and their sign-in is unlinked. Past months keep what they gave, received and reviewed, shown as a former member. To bring them back, restore them from Former members.</p>
    <div className="admin-form-row">
      <button className="button primary" disabled={pending === 'remove-member'} onClick={async () => {
        if (!await mutate({ action: 'remove-member', clubId: member.clubId, memberId: member.id }, `${member.displayName} was removed from the club.`)) setConfirming(false);
      }}><UserMinus size={15} /> {pending === 'remove-member' ? 'Removing…' : `Yes, remove ${member.displayName}`}</button>
      <button className="button secondary" onClick={() => setConfirming(false)}>Cancel</button>
    </div>
  </div>;
}
