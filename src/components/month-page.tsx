'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Disc3, Film, Gamepad2, History } from 'lucide-react';
import { MonthlyReveal } from './monthly-reveal';
import Cover from './cover';
import { RoomPresentation } from './club-scene';
import { useClub, type DrawView } from './club-provider';
import { MAX_PAIRING_WINDOW, MAX_PER_MEMBER, PROGRESS_STATES } from '@/lib/club-api';
import { MEDIA_TYPES, MEDIA_UNITS, mediaDuration, mediaTypeOf, type MediaType } from '@/lib/media';
import { baseShare } from '@/lib/communal-shelf';
import { needsReview, playTargetText } from '@/lib/reviews';
import { ReviewCard, ReviewDialog } from './review-form';
import { PanelLink } from './panel-link';
import { LocalTime } from './local-time';

const TIME: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' };
const Time = ({ value }: { value: string }) => <LocalTime value={value} options={TIME} />;
const pad = (value: number) => String(value).padStart(2, '0');
const localInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export const NOUN: Record<MediaType, { one: string; a: string; many: string; consumed: string; icon: typeof Gamepad2 }> = {
  game: { one: 'game', a: 'a game', many: 'games', consumed: 'played', icon: Gamepad2 },
  film: { one: 'film', a: 'a film', many: 'films', consumed: 'seen', icon: Film },
  music: { one: 'album', a: 'an album', many: 'albums', consumed: 'heard', icon: Disc3 },
};
/** Progress is stored with the game words; films and albums read naturally. */
export const PROGRESS_LABEL: Record<MediaType, Record<string, string>> = {
  game: {},
  film: { Playing: 'Watching', Finished: 'Watched' },
  music: { Playing: 'Listening', Finished: 'Listened' },
};

/** Organizer only. The server and database check the role again. */
function OpenRoundForm({ draws }: { draws: Record<MediaType, DrawView> }) {
  const { round, openRound, busy, setMessage } = useClub();
  const { currentMonth } = useClub();
  const next = (() => {
    if (!round) return currentMonth.slice(0, 7);
    const [year, month] = round.month.split('-').map(Number);
    return month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
  })();
  const [month, setMonth] = useState(next);
  const [deadline, setDeadline] = useState('');
  const [reveal, setReveal] = useState('');
  // Suggested times are in the organizer's own time zone, which only the browser knows.
  useEffect(() => {
    const suggested = new Date(Date.now() + 7 * 86400000); suggested.setHours(20, 0, 0, 0);
    setDeadline(previous => previous || localInput(suggested));
    setReveal(previous => previous || localInput(new Date(suggested.getTime() + 86400000)));
  }, []);
  const [shares, setShares] = useState<Record<MediaType, number>>(() => Object.fromEntries(MEDIA_TYPES.map(type => [type, draws[type].perMember])) as Record<MediaType, number>);
  const skipped = MEDIA_TYPES.filter(type => draws[type].status === 'closed');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const submissionDeadline = new Date(deadline), revealAt = new Date(reveal);
    if (Number.isNaN(submissionDeadline.getTime()) || Number.isNaN(revealAt.getTime())) { setMessage('Choose a submission deadline and reveal time.'); return; }
    await openRound({ month, submissionDeadline: submissionDeadline.toISOString(), revealAt: revealAt.toISOString(), perMember: shares });
  }

  return <form className="open-round" onSubmit={submit} aria-labelledby="open-round-title">
    <h3 id="open-round-title">{round ? 'Open the next round' : 'Open the first round'}</h3>
    <p>Each round has a games, films and music draw. Members join the ones they want until the deadline. You run each draw; assignments stay hidden until the reveal time.</p>
    {skipped.length > 0 && <p className="form-limit">Opening the next round closes {skipped.map(type => MEDIA_UNITS[type].label.toLowerCase()).join(' and ')} without a draw.</p>}
    <label>Month<input type="month" required value={month} min={next} onChange={event => setMonth(event.target.value)} /></label>
    <label>Joining closes<input type="datetime-local" required value={deadline} onChange={event => setDeadline(event.target.value)} /></label>
    <label>Reveal assignments<input type="datetime-local" required value={reveal} min={deadline} onChange={event => setReveal(event.target.value)} /></label>
    <fieldset><legend>Items each member puts on the communal shelf</legend><div className="share-options">{MEDIA_TYPES.map(type => <label key={type}>{MEDIA_UNITS[type].label}
      <input type="number" min={1} max={MAX_PER_MEMBER} required value={shares[type]} onChange={event => setShares(previous => ({ ...previous, [type]: Number(event.target.value) }))} /></label>)}</div></fieldset>
    <button className="button primary" disabled={busy}>Open the round</button>
  </form>;
}

/** Organizer only: how many items each participant gives this draw's communal shelf. */
function ShareSize({ draw }: { draw: DrawView }) {
  const { setDrawSize, busy, setMessage } = useClub();
  const [value, setValue] = useState(draw.perMember);
  useEffect(() => setValue(draw.perMember), [draw.perMember]);
  const noun = NOUN[draw.mediaType];
  return <form className="share-size" onSubmit={async event => {
    event.preventDefault();
    if (await setDrawSize(draw.mediaType, value)) setMessage(`Each member now puts ${value} ${value === 1 ? noun.one : noun.many} on the communal shelf. It has been reshuffled.`);
  }}>
    <label>{noun.many[0].toUpperCase() + noun.many.slice(1)} from each member<input type="number" min={1} max={MAX_PER_MEMBER} value={value} onChange={event => setValue(Number(event.target.value))} /></label>
    <button className="button secondary" disabled={busy || value === draw.perMember || value < 1 || value > MAX_PER_MEMBER}>Update and reshuffle</button>
  </form>;
}

/** Organizer only: how many earlier rounds the draw avoids repeating who-gives-to-whom from. */
function PairingWindow() {
  const { pairingWindow, setPairingWindow, busy, setMessage } = useClub();
  const [value, setValue] = useState(pairingWindow);
  useEffect(() => setValue(pairingWindow), [pairingWindow]);
  const valid = Number.isInteger(value) && value >= 0 && value <= MAX_PAIRING_WINDOW;
  return <details className="pairing-window"><summary>Draw settings</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (await setPairingWindow(value)) setMessage(value ? `Draws now avoid repeating pairings from the last ${value} ${value === 1 ? 'round' : 'rounds'}.` : 'Draws no longer look at earlier pairings.');
    }}>
      <label>Avoid repeat pairings for<input type="number" min={0} max={MAX_PAIRING_WINDOW} value={value} onChange={event => setValue(Number(event.target.value))} /> rounds</label>
      <p>Avoid giving someone a person they’ve received from in the last {valid ? value : 'N'} {value === 1 ? 'round' : 'rounds'}. When there’s no other way, the draw repeats as few as it can. 0 turns this off.</p>
      <button className="button secondary" disabled={busy || !valid || value === pairingWindow}>Save</button>
    </form>
  </details>;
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

function DrawPanel({ draw }: { draw: DrawView }) {
  const { preview, members, memberOf, nameOf, meId, setJoined, runDraw, resetDraw, reveal: unwrap, setProgress, addNote, setSelectedId, changeMediaType, setShowForm, setMessage,
    round, roundName, isOrganizer, busy, view, webgl, reducedMotion, shelves } = useClub();
  const [reflection, setReflection] = useState('');
  const [revealSession, setRevealSession] = useState(0);
  // Joining changes the panel in place; announcing it here keeps a toast off the Run button.
  const [joinNotice, setJoinNotice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const assignmentHeading = useRef<HTMLHeadingElement>(null);
  const pendingRevealFocus = useRef(false);
  const type = draw.mediaType, noun = NOUN[type], unit = MEDIA_UNITS[type];
  const me = members.find(member => member.id === meId);
  const joined = draw.participantIds.includes(meId);
  const participants = members.filter(member => draw.participantIds.includes(member.id));
  const myItem = draw.picks.find(pick => pick.id === draw.assignment?.gameId);
  // A contributor an administrator removed after the draw is named as a former member.
  const contributor = nameOf(myItem?.contributorId);
  const animatedReveal = view === '3d' && webgl && !reducedMotion;
  const ownCount = shelves.filter(item => item.contributorId === meId && mediaTypeOf(item) === type).length;
  const canDraw = preview ? joined && participants.length >= 2 : isOrganizer && participants.length >= 2;
  const shortMembers = participants.filter(member => baseShare(shelves.filter(item => item.contributorId === member.id && mediaTypeOf(item) === type).length, draw.perMember) < draw.perMember);

  useLayoutEffect(() => () => { setRevealSession(previous => previous + 1); pendingRevealFocus.current = false; }, []);
  useEffect(() => {
    if (draw.unwrapped && pendingRevealFocus.current) { pendingRevealFocus.current = false; assignmentHeading.current?.focus({ preventScroll: true }); }
  }, [draw.unwrapped]);

  function reveal() {
    if (!myItem) return;
    pendingRevealFocus.current = true;
    unwrap(type); setSelectedId(myItem.id); setMessage('');
  }
  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    const body = reflection.trim();
    if (!body) return;
    if (await addNote(body, type)) { setReflection(''); setMessage('Your note was saved.'); }
  }
  async function changeProgress(next: string) {
    // Finishing, or stopping part way, asks for the review that records it as consumed.
    if (await setProgress(next, type) && needsReview(next, draw.assignment?.review)) setReviewing(true);
  }
  async function toggleJoin() {
    const next = !joined;
    if (await setJoined(next, type)) setJoinNotice(next ? `You’re in ${roundName}’s ${unit.label.toLowerCase()} draw. The communal shelf has been reshuffled.` : `You’ve left ${roundName}’s ${unit.label.toLowerCase()} draw. Your shelf is unchanged.`);
  }

  const statusLabel = draw.status === 'drawn' ? 'Saved' : draw.status === 'none' ? 'No round yet' : draw.status === 'closed' ? 'Closed, not drawn' : 'Not drawn';
  let main;
  if (draw.status === 'none') {
    main = isOrganizer ? null : <div className="draw-area"><h3>No round yet</h3><p>The organizer hasn’t opened this month’s round. You’ll be able to join its draws once they do.</p></div>;
  } else if (draw.status !== 'drawn') {
    main = <div className="draw-area"><h3>{joined ? `You’re in the ${unit.label.toLowerCase()} draw` : `Join ${roundName}’s ${unit.label.toLowerCase()} draw`}</h3>
      <p>{draw.status === 'open' ? `Everyone in puts ${draw.perMember} ${draw.perMember === 1 ? noun.one : noun.many} from their own shelf on the communal shelf, picked at random and reshuffled whenever someone joins or leaves. You’ll receive ${noun.a} from someone else.` : 'Joining has closed.'}
        {!preview && round && <>{draw.status === 'open' && <> Joining closes <Time value={round.submissionDeadline} />.</>} Assignments are revealed <Time value={round.revealAt} />.</>}</p>
      {shortMembers.length > 0 && <p className="share-note">{shortMembers.map(member => member.id === meId ? 'You have' : `${member.name} has`).join(', ')} fewer than {draw.perMember}, so the rest is shared out evenly among the others.</p>}
      <div className="draw-actions">
        {draw.status === 'open' && <button className={`button ${joined ? 'secondary joined' : 'primary'}`} disabled={busy || (!joined && !ownCount)} onClick={() => void toggleJoin()}>{joined ? `Leave the ${unit.label.toLowerCase()} draw` : `Join the ${unit.label.toLowerCase()} draw`}</button>}
        {(preview || isOrganizer) && <button className="button primary" onClick={() => void runDraw(type)} disabled={!canDraw || busy}>Run the {unit.label.toLowerCase()} draw</button>}
      </div>
      {draw.status === 'open' && !joined && !ownCount && <p>Put {noun.a} on your shelf in <Link href="/room">your room</Link> to join this draw.</p>}
      {participants.length < 2 && <p>At least two members need to join before the draw.</p>}
      {!preview && !isOrganizer && <p>The organizer runs the draw after joining closes.</p>}
      {isOrganizer && draw.status === 'open' && <ShareSize draw={draw} />}
    </div>;
  } else if (draw.revealPending) {
    main = <div className="reveal-area"><h3>Your {roundName} {noun.one}</h3><p>The draw is saved. Assignments are revealed {round ? <Time value={round.revealAt} /> : 'soon'}. Check back then to unwrap your {noun.one}.</p></div>;
  } else if (!draw.assignment) {
    main = <div className="reveal-area"><h3>{roundName}’s {unit.label.toLowerCase()} draw is complete</h3><p>You weren’t part of this draw. Join next month’s to receive {noun.a}.</p></div>;
  } else if (!draw.unwrapped) {
    main = !animatedReveal && <div className="reveal-area"><h3>Your {roundName} {noun.one}</h3><p>The draw is saved. Reveal your assigned {noun.one}.</p><button className="button primary" onClick={reveal}>Unwrap your {noun.one}</button></div>;
  } else {
    main = myItem && <div className="assignment-reveal"><Cover game={myItem} /><div><h3 ref={assignmentHeading} tabIndex={-1}>{myItem.title}</h3>
      <p>{roundName} · From {contributor}’s shelf · {mediaDuration(myItem).toLowerCase()}</p><blockquote>“{myItem.note}”</blockquote>
      {type === 'game' && <p className="play-target">{playTargetText(myItem.hours)} If you don’t own it, it’s yours to buy.</p>}
      <label className="progress-label">How’s it going?<select value={draw.assignment.progress} disabled={busy} onChange={event => void changeProgress(event.target.value)}>{PROGRESS_STATES.map(status => <option key={status} value={status}>{PROGRESS_LABEL[type][status] ?? status}</option>)}</select></label>
      {needsReview(draw.assignment.progress, draw.assignment.review) && <div className="review-reminder"><p>You’ve {draw.assignment.progress === 'Finished' ? 'finished' : 'stopped'} {myItem.title}. How was it? A quick review lets the club know, and makes sure it’s never drawn for you again.</p>
        <button className="button secondary" onClick={() => setReviewing(true)}>Write your review</button></div>}
      {draw.assignment.review && <div className="own-review"><ReviewCard review={draw.assignment.review} reviewer={me} own />
        <button className="text-button" onClick={() => setReviewing(true)}>Edit your review</button></div>}
      <Link className="text-button" href="/collection" onClick={() => { setShowForm(false); changeMediaType(type); setSelectedId(myItem.id); }}>Take a closer look</Link>
      {draw.assignment.canSwap && <SwapAssignment key={myItem.id} draw={draw} title={myItem.title} contributor={contributor} />}</div></div>;
  }

  return <div className="round-main">
    <p className="sr-only" role="status" aria-live="polite">{joinNotice}</p>
    <ul className="round-status" aria-label={`${roundName} ${unit.label.toLowerCase()} draw status`}>
      <li><strong>Participation</strong><span>{joined ? 'Joined' : 'Not joined'}</span><p>{joined
        ? `${draw.picks.filter(pick => pick.contributorId === meId).length} of yours on the communal shelf, picked at random.`
        : `${draw.perMember} from your shelf, picked at random, once you join.`}</p></li>
      <li><strong>Draw</strong><span>{statusLabel}</span><p>A different {noun.one} and person for everyone.</p></li>
      <li><strong>Your {noun.one}</strong><span>{draw.unwrapped ? 'Revealed' : 'Not revealed'}</span><p>Enjoy it, then compare notes.</p></li>
    </ul>
    {draw.status === 'drawn' && !draw.revealPending && myItem && animatedReveal && me && <MonthlyReveal key={`${myItem.id}-${revealSession}`} games={draw.picks} winner={myItem} revealed={draw.unwrapped} onReveal={reveal} recipient={me} roundName={roundName} noun={noun.one} renderScene={props => <RoomPresentation {...props} />} />}
    {main}
    {reviewing && draw.assignment && myItem && <ReviewDialog key={myItem.id} mediaType={type} item={myItem} existing={draw.assignment.review} onClose={() => setReviewing(false)} />}
    {draw.unwrapped && myItem && <section className="discussion"><h3>Your notes</h3><p>Keep these spoiler-free. {preview ? 'Your preview notes are private to this device.' : 'Your notes are private to you.'}</p><form onSubmit={saveNote}><label className="sr-only" htmlFor={`reflection-${type}`}>Your note</label><textarea id={`reflection-${type}`} value={reflection} onChange={event => setReflection(event.target.value)} required maxLength={1000} placeholder={`What did you think of ${myItem.title}?`} /><button className="button secondary" disabled={busy}>Save a note</button></form>{draw.assignment!.notes.map(note => <div className="reflection" key={note.id}><span className="mini-avatar">{me?.initials}</span><p>{note.body}</p></div>)}</section>}
    {draw.status === 'drawn' && !draw.revealPending && draw.reviews.some(review => review.reviewerId !== meId) && <section className="club-reviews" aria-labelledby={`club-reviews-${type}`}>
      <h3 id={`club-reviews-${type}`}>What the club thought</h3>
      {draw.reviews.filter(review => review.reviewerId !== meId).map(review => <ReviewCard key={review.assignmentId} review={review}
        reviewer={memberOf(review.reviewerId)} item={draw.picks.find(pick => pick.id === review.pickId)} />)}
    </section>}
    {preview && draw.status === 'drawn' && <button className="text-button reset-button" onClick={() => resetDraw(type)}>Reset demo {unit.label.toLowerCase()} draw</button>}
  </div>;
}

/**
 * An earlier month's assignment the member finished or stopped but never reviewed. The month page
 * moves on when a new round opens, so this points back to it in Past months.
 */
function PastReviewReminder() {
  const { pastReviewsDue, setHistoryTarget } = useClub();
  const [first, ...others] = pastReviewsDue;
  if (!first) return null;
  return <aside className="review-reminder past-review-reminder" aria-labelledby="past-review-reminder-title">
    <p id="past-review-reminder-title">You {first.progress === 'Finished' ? 'finished' : 'stopped'} <strong>{first.title}</strong>, your {NOUN[first.mediaType].one} from {first.roundTitle}, but haven’t reviewed it yet.
      {others.length > 0 && ` ${others.length === 1 ? 'One more earlier assignment is' : `${others.length} more earlier assignments are`} waiting too.`} A quick review lets the club know how it went.</p>
    <PanelLink panel="history" className="button secondary" onClick={() => setHistoryTarget(first.assignmentId)}>Review {first.title} in Past months</PanelLink>
  </aside>;
}

export default function MonthPage() {
  const { preview, members, meId, draws, mediaType, changeMediaType, isOrganizer, round, roundName, roundTitle } = useClub();
  const draw = draws[mediaType];
  const unit = MEDIA_UNITS[mediaType];
  const allSettled = MEDIA_TYPES.every(type => draws[type].status !== 'open');

  return <section className="round-layout">
    <div className="round-column">
      <div className="round-title"><div><h2>{round || preview ? `${roundName}’s draws` : 'This month’s draws'}</h2><p>{roundTitle}</p></div>
        {(round || preview) && <PanelLink panel="history" className="button secondary past-months-link"><History size={16} aria-hidden="true" />Past months</PanelLink>}</div>
      <PastReviewReminder />
      <nav className="draw-choices" aria-label="Choose a draw">{MEDIA_TYPES.map(type => {
        const Icon = NOUN[type].icon, entry = draws[type];
        const state = entry.status === 'drawn' ? (entry.assignment ? (needsReview(entry.assignment.progress, entry.assignment.review) ? 'Review it' : 'Yours to open') : 'Drawn') : entry.participantIds.includes(meId) ? 'You’re in' : entry.status === 'open' ? 'Open' : entry.status === 'closed' ? 'Closed' : '';
        return <button key={type} aria-pressed={mediaType === type} onClick={() => changeMediaType(type)}><Icon size={16} aria-hidden="true" /><span>{MEDIA_UNITS[type].label}</span>{state && <span className="draw-choice-state">{state}</span>}</button>;
      })}</nav>
      <DrawPanel key={mediaType} draw={draw} />
      {!preview && isOrganizer && (draw.status === 'none' || allSettled) && <OpenRoundForm draws={draws} />}
      {isOrganizer && <PairingWindow />}
    </div>
    <aside className="round-sidebar"><h3>Who’s in for {unit.label.toLowerCase()}?</h3>
      <p>{draw.participantIds.length} {draw.participantIds.length === 1 ? 'friend' : 'friends'} · {draw.picks.length} on the communal shelf</p>
      <ul>{members.map(member => {
        const isIn = draw.participantIds.includes(member.id);
        const given = draw.picks.filter(pick => pick.contributorId === member.id).length;
        return <li key={member.id}><span className="friend-avatar">{member.initials}</span><div><strong>{member.name}{member.id === meId && ' (you)'}</strong>
          <span>{isIn ? `${given} on the communal shelf` : 'Not in this draw'}</span></div><span className={`participation ${isIn ? 'in' : ''}`}>{isIn ? 'In' : 'Not yet'}</span></li>;
      })}</ul>
      <div className="rules-note"><h4>The house rules</h4><p>Everyone in gives the same number from their own shelf. If someone has fewer, the rest is shared out evenly among the others. You receive {NOUN[mediaType].a} from someone else{mediaType === 'game' ? ', on a platform you can play' : ''}, and each {NOUN[mediaType].one} and person is drawn once.</p></div>
    </aside>
  </section>;
}
