'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Disc3, Film, Gamepad2, Link2 } from 'lucide-react';
import { MonthlyReveal } from './monthly-reveal';
import Cover from './cover';
import { RoomPresentation } from './club-scene';
import { useClub, type DrawView } from './club-provider';
import { DRAW_SHARE_MAXIMUM, DRAW_SHARE_MINIMUM, PROGRESS_STATES, drawJoinLink, parseJoinParam } from '@/lib/club-api';
import { MEDIA_TYPES, MEDIA_UNITS, mediaDuration, mediaTypeOf, type MediaType } from '@/lib/media';
import { baseShare } from '@/lib/communal-shelf';

export const NOUN: Record<MediaType, { one: string; a: string; many: string; consumed: string; icon: typeof Gamepad2 }> = {
  game: { one: 'game', a: 'a game', many: 'games', consumed: 'played', icon: Gamepad2 },
  film: { one: 'film', a: 'a film', many: 'films', consumed: 'seen', icon: Film },
  music: { one: 'album', a: 'an album', many: 'albums', consumed: 'heard', icon: Disc3 },
};
/** Progress is stored with the game words; films and albums read naturally. */
const PROGRESS_LABEL: Record<MediaType, Record<string, string>> = {
  game: {},
  film: { Playing: 'Watching', Finished: 'Watched' },
  music: { Playing: 'Listening', Finished: 'Listened' },
};
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;
const formatDay = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/** The draw a shared link points at (`/draws?join=<id>`), read once on arrival. */
function useJoinTarget() {
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => { setTarget(parseJoinParam(new URLSearchParams(window.location.search).get('join'))); }, []);
  return target;
}

/** Self-declared: they must already have consumed it. The replacement comes from the same person. */
function SwapAssignment({ draw, title, contributor }: { draw: DrawView; title: string; contributor: string }) {
  const { rejectAssignment, busy, setMessage } = useClub();
  const [confirmed, setConfirmed] = useState(false);
  const noun = NOUN[draw.mediaType];
  return <details className="swap-assignment"><summary>Already {noun.consumed} it?</summary>
    <p>If you’ve already {noun.consumed} {title}, you can swap it for another {noun.one} from {contributor}. It won’t come back to you in a later draw.</p>
    <label className="swap-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I’ve already {noun.consumed} {title}</label>
    <button className="button secondary" disabled={!confirmed || busy} onClick={async () => {
      if (await rejectAssignment(draw.mediaType)) { setConfirmed(false); setMessage(`Swapped. Here’s another ${noun.one} from ${contributor}.`); }
    }}>Swap for another from {contributor}</button>
  </details>;
}

/** The member's item from the latest started draw: unwrapped here, then tracked with progress and notes. */
function YourItem({ draw }: { draw: DrawView }) {
  const { preview, members, meId, reveal: unwrap, setProgress, addNote, setSelectedId, changeMediaType, setShowForm, setMessage, busy, view, webgl, reducedMotion, roomOwnerId, openPanel, unwrapOnArrival, setUnwrapOnArrival } = useClub();
  const [reflection, setReflection] = useState('');
  const [revealSession, setRevealSession] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef(false);
  const type = draw.mediaType, noun = NOUN[type];
  const me = members.find(member => member.id === meId);
  const picks = draw.started?.picks ?? [];
  const item = picks.find(pick => pick.id === draw.assignment?.gameId);
  const contributor = members.find(member => member.id === item?.contributorId)?.name ?? 'a friend';
  const canAnimate = view === '3d' && webgl && !reducedMotion;
  // The draw's cases live on the communal shelf, so that's where they're pulled out. Over a
  // member's room the panel shows the plain card, and unwrapping walks to the communal shelf.
  const animated = canAnimate && !roomOwnerId;

  useLayoutEffect(() => () => { setRevealSession(previous => previous + 1); pendingFocus.current = false; }, []);
  useEffect(() => {
    if (draw.unwrapped && pendingFocus.current) { pendingFocus.current = false; heading.current?.focus({ preventScroll: true }); }
  }, [draw.unwrapped]);

  if (!draw.assignment || !item) return null;
  const assignment = draw.assignment;

  function reveal() {
    pendingFocus.current = true;
    unwrap(type); setSelectedId(item!.id); setMessage('');
  }
  function unwrapAtCommunalShelf() {
    setUnwrapOnArrival(type); openPanel('draws', { atCommunalShelf: true });
  }
  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    const body = reflection.trim();
    if (body && await addNote(body, type)) { setReflection(''); setMessage('Your note was saved.'); }
  }

  return <section className="your-item" aria-label={`Your ${noun.one}`}>
    {animated && me && <MonthlyReveal key={`${item.id}-${revealSession}`} games={picks} winner={item} revealed={draw.unwrapped} onReveal={reveal}
      autoStart={unwrapOnArrival === type} onStart={() => setUnwrapOnArrival(null)} recipient={me} noun={noun.one} renderScene={props => <RoomPresentation {...props} />} />}
    {!draw.unwrapped && !animated && <div className="reveal-area"><h3>Your {noun.one} is ready</h3>
      <p>The {MEDIA_UNITS[type].label.toLowerCase()} draw has started{draw.started?.drawnAt ? ` (${formatDay(draw.started.drawnAt)})` : ''}. Unwrap it to see what you got.</p>
      <button className="button primary" onClick={canAnimate ? unwrapAtCommunalShelf : reveal}>Unwrap your {noun.one}</button></div>}
    {draw.unwrapped && <div className="assignment-reveal"><Cover game={item} /><div>
      <p className="your-item-eyebrow">Your {noun.one}</p>
      <h3 ref={heading} tabIndex={-1}>{item.title}</h3>
      <p>From {contributor}’s shelf · {mediaDuration(item).toLowerCase()}</p><blockquote>“{item.note}”</blockquote>
      <label className="progress-label">How’s it going?<select value={assignment.progress} disabled={busy} onChange={event => void setProgress(event.target.value, type)}>{PROGRESS_STATES.map(status => <option key={status} value={status}>{PROGRESS_LABEL[type][status] ?? status}</option>)}</select></label>
      <Link className="text-button" href="/collection" onClick={() => { setShowForm(false); changeMediaType(type); setSelectedId(item.id); }}>Take a closer look</Link>
      {assignment.canSwap && <SwapAssignment key={item.id} draw={draw} title={item.title} contributor={contributor} />}
      <details className="draw-notes" open={assignment.notes.length > 0 || undefined}><summary>Your notes{assignment.notes.length ? ` (${assignment.notes.length})` : ''}</summary>
        <p>Keep these spoiler-free. {preview ? 'Preview notes stay on this device.' : 'Only you can see them.'}</p>
        <form onSubmit={saveNote}><label className="sr-only" htmlFor={`reflection-${type}`}>Your note</label>
          <textarea id={`reflection-${type}`} value={reflection} onChange={event => setReflection(event.target.value)} required maxLength={1000} placeholder={`What did you think of ${item.title}?`} />
          <button className="button secondary" disabled={busy}>Save a note</button></form>
        {assignment.notes.map(note => <div className="reflection" key={note.id}><span className="mini-avatar">{me?.initials}</span><p>{note.body}</p></div>)}
      </details>
    </div></div>}
  </section>;
}

/** Anyone can pass on the link; it only works for signed-in club members. */
function CopyLink({ drawId }: { drawId: string }) {
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState('');
  useEffect(() => setLink(drawJoinLink(window.location.origin, drawId)), [drawId]);
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(false), 2500); return () => window.clearTimeout(timer); }, [copied]);
  return <div className="draw-link">
    <label className="sr-only" htmlFor={`draw-link-${drawId}`}>Invite link</label>
    <input id={`draw-link-${drawId}`} readOnly value={link} onFocus={event => event.currentTarget.select()} />
    <button type="button" className="button secondary" onClick={async () => {
      try { await navigator.clipboard.writeText(link); setCopied(true); }
      catch { document.getElementById(`draw-link-${drawId}`)?.focus(); }
    }}>{copied ? <><Check size={15} aria-hidden="true" />Copied</> : <><Link2 size={15} aria-hidden="true" />Copy link</>}</button>
    <span className="sr-only" role="status" aria-live="polite">{copied ? 'Invite link copied.' : ''}</span>
  </div>;
}

/** Organizer only: cancelling, behind a confirmation. The server and database check the role again. */
function CancelDraw({ draw }: { draw: DrawView }) {
  const { cancelDraw, busy, setMessage } = useClub();
  const [confirming, setConfirming] = useState(false);
  return confirming
    ? <p className="draw-confirm draw-cancel">Cancel this draw? Nobody gets anything and the link stops working.
      <button type="button" className="text-button danger" disabled={busy} onClick={async () => { if (await cancelDraw(draw.mediaType)) setMessage(`The ${MEDIA_UNITS[draw.mediaType].label.toLowerCase()} draw was cancelled.`); }}>Cancel the draw</button>
      <button type="button" className="text-button" onClick={() => setConfirming(false)}>Keep it</button></p>
    : <button type="button" className="text-button muted draw-cancel" onClick={() => setConfirming(true)}>Cancel this draw…</button>;
}

/** The open draw: who's in, joining, the invite link, and (for the organizer) starting it. */
function OpenDraw({ draw, invited }: { draw: DrawView; invited: boolean }) {
  const { preview, members, meId, setJoined, runDraw, isOrganizer, busy, shelves, minShelfItems, myRoomHref } = useClub();
  const [notice, setNotice] = useState('');
  const [confirmStart, setConfirmStart] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const type = draw.mediaType, noun = NOUN[type], unit = MEDIA_UNITS[type];
  const joined = draw.participantIds.includes(meId);
  const participants = members.filter(member => draw.participantIds.includes(member.id));
  const ownCount = shelves.filter(item => item.contributorId === meId && mediaTypeOf(item) === type).length;
  const canStart = (preview ? joined : isOrganizer) && participants.length >= 2;
  const shortMembers = participants.filter(member => baseShare(shelves.filter(item => item.contributorId === member.id && mediaTypeOf(item) === type).length, draw.perMember) < draw.perMember);
  useEffect(() => { if (invited) heading.current?.focus({ preventScroll: false }); }, [invited]);

  async function toggleJoin() {
    const next = !joined;
    if (await setJoined(next, type)) setNotice(next ? `You’re in the ${unit.label.toLowerCase()} draw.` : `You’ve left the ${unit.label.toLowerCase()} draw.`);
  }

  return <section className={`draw-card ${invited ? 'is-invited' : ''}`} aria-labelledby={`open-draw-${type}`}>
    <p className="sr-only" role="status" aria-live="polite">{notice}</p>
    <div className="draw-card-top">
      <h3 id={`open-draw-${type}`} ref={heading} tabIndex={-1}>{invited && !joined ? `You’re invited to the ${unit.label.toLowerCase()} draw` : `${unit.label} draw`}</h3>
      <span className="draw-badge">Open</span>
    </div>
    <p className="draw-summary">Everyone in puts {count(draw.perMember, noun.one, noun.many)} from their shelf on the communal shelf (one for each person in the draw, at least {DRAW_SHARE_MINIMUM} and at most {DRAW_SHARE_MAXIMUM}), and gets {noun.a} from someone else{type === 'game' ? ' on a platform they play' : ''}.</p>

    <div className="draw-people">
      {participants.length > 0 && <ul aria-label={`In the ${unit.label.toLowerCase()} draw`}>{participants.map(member => <li key={member.id} title={member.name}><span className="friend-avatar" aria-hidden="true">{member.initials}</span><span className="sr-only">{member.name}{member.id === meId ? ' (you)' : ''}</span></li>)}</ul>}
      <span>{participants.length ? `${count(participants.length, 'person', 'people')} in${joined ? ', including you' : ''}` : 'Nobody’s in yet'}</span>
    </div>

    <div className="draw-actions">
      <button className={`button ${joined ? 'secondary' : 'primary'}`} disabled={busy || (!joined && ownCount < minShelfItems)} onClick={() => void toggleJoin()}>
        {joined ? 'Leave the draw' : 'Join the draw'}</button>
      {(preview || isOrganizer) && (confirmStart
        ? <span className="draw-confirm">Start now? Joining closes and everyone gets their {noun.one}.
          <button className="button primary" disabled={!canStart || busy} onClick={async () => { if (await runDraw(type)) setConfirmStart(false); }}>Start the draw</button>
          <button type="button" className="text-button" onClick={() => setConfirmStart(false)}>Not yet</button></span>
        : <button className="button primary" disabled={!canStart || busy} onClick={() => setConfirmStart(true)}>Start the draw…</button>)}
    </div>
    {!joined && ownCount < minShelfItems && <p className="draw-hint">Put {minShelfItems - ownCount} more {minShelfItems - ownCount === 1 ? noun.one : noun.many} on your shelf in <Link href={myRoomHref}>your room</Link> to join.</p>}
    {participants.length < 2 && <p className="draw-hint">It can start once two people are in.</p>}
    {joined && !isOrganizer && <p className="draw-hint">The organizer starts it when everyone’s in. You’ll see your {noun.one} next time you visit. You’ll stay in for the next {unit.label.toLowerCase()} draw too, unless you leave.</p>}
    {shortMembers.length > 0 && <p className="draw-hint">{shortMembers.map(member => member.id === meId ? 'You have' : `${member.name} has`).join(', ')} fewer than {draw.perMember}, so the rest is shared out among the others.</p>}

    {!preview && draw.openId && <CopyLink drawId={draw.openId} />}
    {isOrganizer && !preview && <CancelDraw draw={draw} />}
  </section>;
}

/** Organizer only: opens a new draw to share. */
function NewDraw({ type }: { type: MediaType }) {
  const { createDraw, busy, setMessage, preview } = useClub();
  const noun = NOUN[type], unit = MEDIA_UNITS[type];
  return <form className="draw-card draw-new" onSubmit={async event => {
    event.preventDefault();
    if (await createDraw(type)) setMessage(preview ? 'A new preview draw is open.' : `The ${unit.label.toLowerCase()} draw is open. Copy its link and share it with everyone.`);
  }}>
    <h3>New {unit.label.toLowerCase()} draw</h3>
    <p className="draw-summary">Open a draw, share its link, and start it whenever everyone’s in. Everyone from the last {unit.label.toLowerCase()} draw is already in, and can leave before it starts. Everyone in puts one {noun.one} from their shelf for each person in the draw, at least {DRAW_SHARE_MINIMUM} and at most {DRAW_SHARE_MAXIMUM}, then gets {noun.a} from someone else’s shelf.</p>
    <div className="draw-actions">
      <button className="button primary" disabled={busy}>Open a draw</button>
    </div>
  </form>;
}

export default function DrawsPage() {
  const { preview, draws, mediaType, changeMediaType, meId, isOrganizer, snapshot, myRoomHref } = useClub();
  const joinTarget = useJoinTarget();
  const invitedType = joinTarget ? MEDIA_TYPES.find(type => draws[type].openId === joinTarget) ?? null : null;
  // A shared link opens on its draw.
  useEffect(() => { if (invitedType) changeMediaType(invitedType); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [invitedType]);
  const draw = draws[mediaType];
  const unit = MEDIA_UNITS[mediaType], noun = NOUN[mediaType];
  const staleLink = !!joinTarget && !invitedType && !!snapshot;

  return <section className="draws-layout">
    <nav className="draw-choices" aria-label="Choose a draw">{MEDIA_TYPES.map(type => {
      const Icon = NOUN[type].icon, entry = draws[type];
      const state = entry.assignment && !entry.unwrapped ? 'New' : entry.status === 'open' ? (entry.participantIds.includes(meId) ? 'You’re in' : 'Open') : '';
      return <button key={type} aria-pressed={mediaType === type} onClick={() => changeMediaType(type)}><Icon size={16} aria-hidden="true" /><span>{MEDIA_UNITS[type].label}</span>{state && <span className="draw-choice-state">{state}</span>}</button>;
    })}</nav>

    {staleLink && <p className="draw-hint draw-stale">That draw link has expired: the draw has already started or was cancelled.</p>}

    <div className="draws-main" key={mediaType}>
      <YourItem draw={draw} />
      {draw.status === 'open'
        ? <OpenDraw draw={draw} invited={invitedType === mediaType} />
        : isOrganizer
          ? <NewDraw type={mediaType} />
          : !draw.assignment && <div className="draw-empty"><h3>No {unit.label.toLowerCase()} draw right now</h3>
            <p>When the organizer opens one, they’ll share a link. Meanwhile, keep your {noun.one} shelf full in <Link href={myRoomHref}>your room</Link>.</p></div>}
      {draw.status === 'drawn' && !draw.assignment && draw.started && !preview && <p className="draw-hint">You weren’t in the last {unit.label.toLowerCase()} draw{draw.started.drawnAt ? `, started ${formatDay(draw.started.drawnAt)}` : ''}.</p>}
    </div>
  </section>;
}
