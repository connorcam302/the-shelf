'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Disc3, Film, Gamepad2, Link2, Star } from 'lucide-react';
import { MonthlyReveal } from './monthly-reveal';
import Cover from './cover';
import { RoomPresentation } from './club-scene';
import { useClub, type DrawReview, type DrawView } from './club-provider';
import { DRAW_SHARE_MAXIMUM, DRAW_SHARE_MINIMUM, COMPLETED_PROGRESS, PROGRESS_STATES, RATING_MAX, RATING_MIN, REVIEWABLE_PROGRESS, REVIEW_MAX_LENGTH, drawJoinLink, parseJoinParam, type Progress } from '@/lib/club-api';
import { MEDIA_TYPES, MEDIA_UNITS, mediaDuration, mediaTypeOf, type MediaType } from '@/lib/media';
import { baseShare } from '@/lib/communal-shelf';
import type { Game } from '@/lib/club';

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
export const progressLabel = (type: MediaType, status: string) => PROGRESS_LABEL[type][status] ?? status;
const reviewable = (progress: string) => REVIEWABLE_PROGRESS.includes(progress as Progress);
/** Every rating a member can give: one to five stars, in halves. */
const RATINGS = Array.from({ length: (RATING_MAX - RATING_MIN) * 2 + 1 }, (_, index) => RATING_MIN + index / 2);
const ratingText = (rating: number) => `${rating} out of ${RATING_MAX} star${rating === 1 ? '' : 's'}`;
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

/** One star, filled from the left by `fill` (0–1). */
function StarGlyph({ fill, size }: { fill: number; size: number }) {
  return <span className="star-glyph" style={{ width: size, height: size }} aria-hidden="true">
    <Star size={size} strokeWidth={1.6} className="star-empty" />
    <span className="star-fill" style={{ width: `${Math.max(0, Math.min(1, fill)) * 100}%` }}><Star size={size} strokeWidth={1.6} /></span>
  </span>;
}

/** A rating, read-only. */
export function Stars({ rating, size = 15 }: { rating: number; size?: number }) {
  return <span className="stars" role="img" aria-label={ratingText(rating)}>
    {Array.from({ length: RATING_MAX }, (_, index) => <StarGlyph key={index} fill={rating - index} size={size} />)}
  </span>;
}

/**
 * Picks a rating from one to five stars in halves. Each star after the first has two targets, its
 * left half and the whole star; underneath it's one radio group, so arrow keys step by a half.
 */
function StarRating({ value, onChange, name, legend }: { value: number; onChange: (rating: number) => void; name: string; legend: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value;
  return <fieldset className="star-rating">
    <legend>{legend}</legend>
    <div className="star-row" onPointerLeave={() => setHover(null)}>
      {Array.from({ length: RATING_MAX }, (_, index) => {
        const star = index + 1;
        return <span className="star" key={star}>
          <StarGlyph fill={shown - index} size={30} />
          {RATINGS.filter(rating => rating > index && rating <= star).map(rating => (
            <label key={rating} className={`star-hit ${rating < star ? 'is-half' : star === RATING_MIN ? 'is-whole' : 'is-full'}`} onPointerEnter={() => setHover(rating)}>
              <input type="radio" className="sr-only" name={name} value={rating} checked={value === rating} onChange={() => onChange(rating)} />
              <span className="sr-only">{ratingText(rating)}</span>
            </label>))}
        </span>;
      })}
      <span className="star-readout" aria-hidden="true">{shown ? `${shown} / ${RATING_MAX}` : 'Tap a star'}</span>
    </div>
  </fieldset>;
}

/**
 * The member's rating and review of their item, shared with the club. Opens as a form once
 * they've finished or stopped it, and reads back as their review once shared.
 */
function YourReview({ draw, item, contributor, focusOnOpen }: { draw: DrawView; item: Game; contributor: string; focusOnOpen: boolean }) {
  const { saveReview, removeReview, busy, setMessage, preview } = useClub();
  const review = draw.assignment!.review;
  const [editing, setEditing] = useState(!review);
  const [rating, setRating] = useState(review?.rating ?? 0);
  const [body, setBody] = useState(review?.body ?? '');
  const [spoiler, setSpoiler] = useState(review?.spoiler ?? false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const type = draw.mediaType;
  useEffect(() => { if (focusOnOpen) heading.current?.focus({ preventScroll: false }); }, [focusOnOpen]);

  function edit() {
    setRating(review?.rating ?? 0); setBody(review?.body ?? ''); setSpoiler(review?.spoiler ?? false);
    setConfirmRemove(false); setEditing(true);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!rating) return;
    if (await saveReview({ rating, body: body.trim(), spoiler }, type)) {
      setEditing(false);
      setMessage(review ? 'Your review was updated.' : preview ? 'Your review was saved on this device.' : 'Your review was shared with the club.');
    }
  }
  async function remove() {
    if (await removeReview(type)) { setRating(0); setBody(''); setSpoiler(false); setConfirmRemove(false); setEditing(true); setMessage('Your review was taken down.'); }
  }

  if (review && !editing) return <section className="your-review is-shared" aria-labelledby={`your-review-${type}`}>
    <div className="your-review-top">
      <h4 id={`your-review-${type}`} ref={heading} tabIndex={-1}>Your review</h4>
      <button type="button" className="text-button" onClick={edit}>Edit</button>
    </div>
    <Stars rating={review.rating} size={18} />
    {review.body && <p className="your-review-body">{review.body}</p>}
    <p className="your-review-hint">{review.spoiler ? 'Marked as containing spoilers. ' : ''}{preview ? 'Preview reviews stay on this device.' : 'Shared with the club.'}</p>
  </section>;

  return <form className="your-review" onSubmit={submit} aria-labelledby={`your-review-${type}`}>
    <h4 id={`your-review-${type}`} ref={heading} tabIndex={-1}>{review ? 'Edit your review' : 'How was it?'}</h4>
    <p className="your-review-hint">{preview ? 'In a club, your rating and review are shared with everyone, including ' : 'Your rating and review are shared with the club, including '}{contributor}, who recommended it.</p>
    <StarRating name={`rating-${type}`} legend={`Your rating for ${item.title}`} value={rating} onChange={setRating} />
    <label className="your-review-text" htmlFor={`review-${type}`}>Your review <span>(optional)</span></label>
    <textarea id={`review-${type}`} value={body} onChange={event => setBody(event.target.value)} maxLength={REVIEW_MAX_LENGTH}
      placeholder={`What did you make of ${item.title}?`} />
    <label className="swap-confirm"><input type="checkbox" checked={spoiler} onChange={event => setSpoiler(event.target.checked)} />Contains spoilers: hide it until someone chooses to read it</label>
    <div className="draw-actions">
      <button className="button primary" disabled={!rating || busy}>{review ? 'Save changes' : preview ? 'Save review' : 'Share with the club'}</button>
      {review && <button type="button" className="text-button" onClick={() => setEditing(false)}>Cancel</button>}
    </div>
    {!rating && <p className="your-review-hint">Choose a rating to share your review.</p>}
    {review && (confirmRemove
      ? <p className="draw-confirm draw-cancel">Take your review down? The club won’t see it any more.
        <button type="button" className="text-button danger" disabled={busy} onClick={() => void remove()}>Take it down</button>
        <button type="button" className="text-button" onClick={() => setConfirmRemove(false)}>Keep it</button></p>
      : <button type="button" className="text-button muted draw-cancel" onClick={() => setConfirmRemove(true)}>Take your review down…</button>)}
  </form>;
}

/** Other members' reviews of the item you were drawn, if anyone else has reviewed it. */
function ClubReviews({ draw }: { draw: DrawView }) {
  const { members, meId } = useClub();
  const type = draw.mediaType;
  const gameId = draw.assignment?.gameId;
  const item = draw.started?.picks.find(pick => pick.id === gameId);
  const reviews = draw.reviews.filter(review => review.gameId === gameId && review.authorId !== meId);
  if (!item || !reviews.length) return null;
  return <section className="club-reviews" aria-labelledby={`club-reviews-${type}`}>
    <h3 id={`club-reviews-${type}`}>What others thought of <cite>{item.title}</cite></h3>
    <ul>{reviews.map((review: DrawReview) => {
      const author = members.find(member => member.id === review.authorId);
      return <li key={review.assignmentId}>
        <span className="friend-avatar" aria-hidden="true">{author?.initials ?? '?'}</span>
        <div>
          <p className="club-review-head"><strong>{author?.name ?? 'Someone'}</strong></p>
          <Stars rating={review.rating} />
          {review.body && (review.spoiler
            ? <details className="club-review-spoiler"><summary>Contains spoilers. Show the review</summary><p>{review.body}</p></details>
            : <p className="club-review-body">{review.body}</p>)}
        </div>
      </li>;
    })}</ul>
  </section>;
}

/**
 * Once the member has finished or stopped their item: whether to put them in the next draw of its
 * type (030). Only people who completed the last one can be in it, and a new draw starts with those who said yes. If the
 * next draw is already open, yes puts them in now.
 */
function NextDrawChoice({ draw }: { draw: DrawView }) {
  const { setEnrolNext, busy, setMessage, meId } = useClub();
  const assignment = draw.assignment!;
  const unit = MEDIA_UNITS[draw.mediaType].label.toLowerCase();
  const open = draw.status === 'open';
  // Already in the open draw: nothing to ask.
  if (open && draw.participantIds.includes(meId)) return null;
  async function choose(enrol: boolean) {
    if (!await setEnrolNext(enrol, draw.mediaType)) return;
    setMessage(!enrol ? `You won’t be put in the next ${unit} draw. You can still join it yourself.`
      : open ? `You’re in the ${unit} draw.` : `You’ll be put in the next ${unit} draw when it opens.`);
  }
  if (assignment.enrolNext === null) return <section className="your-review next-draw-choice" aria-labelledby={`next-draw-${draw.mediaType}`}>
    <h4 id={`next-draw-${draw.mediaType}`}>Want to be in the next {unit} draw?</h4>
    <p className="your-review-hint">{open ? `There’s one open now. Say yes and you’re in.` : `Say yes and you’ll be put in as soon as it opens.`} You can leave before it starts.</p>
    <div className="draw-actions">
      <button type="button" className="button primary" disabled={busy} onClick={() => void choose(true)}>Yes, put me in</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void choose(false)}>Not this time</button>
    </div>
  </section>;
  return <p className="draw-hint next-draw-choice">
    {assignment.enrolNext ? `You’ll be put in the next ${unit} draw when it opens. ` : `You won’t be put in the next ${unit} draw automatically. `}
    <button type="button" className="text-button" disabled={busy} onClick={() => void choose(!assignment.enrolNext)}>
      {assignment.enrolNext ? 'Leave me out' : open ? 'Join it now' : 'Put me in'}</button>
  </p>;
}

/** "Saturday 19 December at 14:05", in the reader's own time zone. */
const formatMoment = (value: string) => new Date(value).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Once 65% of the latest started draw are done, the next one starts on its own three days later (029). */
function NextDrawCountdown({ draw }: { draw: DrawView }) {
  const at = draw.started?.nextDrawAt;
  if (!at) return null;
  const unit = MEDIA_UNITS[draw.mediaType], noun = NOUN[draw.mediaType];
  const progress = draw.assignment?.progress;
  return <p className="draw-hint draw-countdown" role="status">
    Most of the club has finished, so the next {unit.label.toLowerCase()} draw starts automatically on <time dateTime={at}>{formatMoment(at)}</time>.
    {progress && !reviewable(progress) ? ` You have until then to finish your ${noun.one}.` : ''}
  </p>;
}

/** The member's item from the latest started draw: unwrapped here, then tracked with progress and notes. */
function YourItem({ draw }: { draw: DrawView }) {
  const { preview, members, meId, reveal: unwrap, setProgress, addNote, setSelectedId, changeMediaType, setShowForm, setMessage, busy, webgl, reducedMotion, roomOwnerId, openPanel, unwrapOnArrival, setUnwrapOnArrival } = useClub();
  const [reflection, setReflection] = useState('');
  const [revealSession, setRevealSession] = useState(0);
  /** Just marked finished or stopped: the review opens and takes focus. */
  const [focusReview, setFocusReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef(false);
  const type = draw.mediaType, noun = NOUN[type];
  const me = members.find(member => member.id === meId);
  const picks = draw.started?.picks ?? [];
  const item = picks.find(pick => pick.id === draw.assignment?.gameId);
  const contributor = members.find(member => member.id === item?.contributorId)?.name ?? 'a friend';
  const canAnimate = webgl && !reducedMotion;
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
  async function chooseProgress(next: Progress) {
    setFocusReview(false);
    if (!await setProgress(next, type)) return;
    const label = progressLabel(type, next).toLowerCase();
    if (reviewable(next) && !assignment.review) { setFocusReview(true); setMessage(`Marked as ${label}. Rate it below when you’re ready.`); }
    else setMessage(`Marked as ${label}.`);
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
    {draw.unwrapped && <><div className="assignment-reveal"><Cover game={item} /><div>
      <p className="your-item-eyebrow">Your {noun.one}</p>
      <h3 ref={heading} tabIndex={-1}>{item.title}</h3>
      <p>From {contributor}’s shelf · {mediaDuration(item).toLowerCase()}</p><blockquote>“{item.note}”</blockquote>
      <Link className="text-button" href="/collection" onClick={() => { setShowForm(false); changeMediaType(type); setSelectedId(item.id); }}>Take a closer look</Link>
    </div></div>
    <div className="your-item-follow-up">
      <fieldset className="progress-choices" disabled={busy}>
        <legend>How’s it going?</legend>
        <div className="progress-options">{PROGRESS_STATES.map(status => <label key={status} className={assignment.progress === status ? 'is-checked' : ''}>
          <input type="radio" name={`progress-${type}`} value={status} checked={assignment.progress === status} onChange={() => void chooseProgress(status)} />
          {assignment.progress === status && <Check size={14} aria-hidden="true" />}{progressLabel(type, status)}</label>)}</div>
      </fieldset>
      {COMPLETED_PROGRESS.includes(assignment.progress as Progress) && <NextDrawChoice draw={draw} />}
      {(reviewable(assignment.progress) || assignment.review) && <YourReview key={`${assignment.id}-${item.id}`} draw={draw} item={item} contributor={contributor} focusOnOpen={focusReview} />}
      <details className="draw-notes" open={assignment.notes.length > 0 || undefined}><summary>Private notes{assignment.notes.length ? ` (${assignment.notes.length})` : ''}</summary>
        <p>{preview ? 'Preview notes stay on this device.' : 'Only you can see these.'} Jot things down as you go; your review is what the club sees.</p>
        <form onSubmit={saveNote}><label className="sr-only" htmlFor={`reflection-${type}`}>Your note</label>
          <textarea id={`reflection-${type}`} value={reflection} onChange={event => setReflection(event.target.value)} required maxLength={1000} placeholder={`What did you think of ${item.title}?`} />
          <button className="button secondary" disabled={busy}>Save a note</button></form>
        {assignment.notes.map(note => <div className="reflection" key={note.id}><span className="mini-avatar">{me?.initials}</span><p>{note.body}</p></div>)}
      </details>
      {assignment.canSwap && <SwapAssignment key={item.id} draw={draw} title={item.title} contributor={contributor} />}
    </div></>}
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
  /** Hasn't finished what they were drawn last time, so can't join (030). */
  const unfinished = draw.unfinishedIds.includes(meId);
  const participants = members.filter(member => draw.participantIds.includes(member.id));
  const leftOut = participants.filter(member => draw.unfinishedIds.includes(member.id));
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
      <button className={`button ${joined ? 'secondary' : 'primary'}`} disabled={busy || (!joined && (ownCount < minShelfItems || unfinished))} onClick={() => void toggleJoin()}>
        {joined ? 'Leave the draw' : 'Join the draw'}</button>
      {(preview || isOrganizer) && (confirmStart
        ? <span className="draw-confirm">Start now? Joining closes and everyone gets their {noun.one}.
          <button className="button primary" disabled={!canStart || busy} onClick={async () => { if (await runDraw(type)) setConfirmStart(false); }}>Start the draw</button>
          <button type="button" className="text-button" onClick={() => setConfirmStart(false)}>Not yet</button></span>
        : <button className="button primary" disabled={!canStart || busy} onClick={() => setConfirmStart(true)}>Start the draw…</button>)}
    </div>
    {!joined && unfinished && <p className="draw-hint">Only people who finished or stopped what they got in the last {unit.label.toLowerCase()} draw can be in this one. Mark your {noun.one} as {progressLabel(type, 'Finished').toLowerCase()} or stopped above to join.</p>}
    {!joined && !unfinished && ownCount < minShelfItems && <p className="draw-hint">Put {minShelfItems - ownCount} more {minShelfItems - ownCount === 1 ? noun.one : noun.many} on your shelf in <Link href={myRoomHref}>your room</Link> to join.</p>}
    {participants.length < 2 && <p className="draw-hint">It can start once two people are in.</p>}
    {joined && !isOrganizer && <p className="draw-hint">The organizer starts it when everyone’s in. You’ll see your {noun.one} next time you visit. Once you’ve finished or stopped your {noun.one}, you can choose to stay in for the next one.</p>}
    {leftOut.length > 0 && <p className="draw-hint">Still going with the last {unit.label.toLowerCase()} draw: {leftOut.map(member => member.id === meId ? 'you' : member.name).join(', ')}. Anyone who hasn’t finished or stopped theirs by the time it starts sits this one out.</p>}
    {shortMembers.length > 0 && <p className="draw-hint">{shortMembers.map(member => member.id === meId ? 'You have' : `${member.name} has`).join(', ')} fewer than {draw.perMember}, so the rest is shared out among the others.</p>}

    {!preview && draw.openId && <CopyLink drawId={draw.openId} />}
    {isOrganizer && !preview && <CancelDraw draw={draw} />}
  </section>;
}

/** A draw that started without the member: they can still join it, and get something straight away (034). */
function JoinLate({ draw, invited }: { draw: DrawView; invited: boolean }) {
  const { joinStartedDraw, members, busy, shelves, meId, minShelfItems, myRoomHref, setMessage } = useClub();
  const heading = useRef<HTMLHeadingElement>(null);
  const type = draw.mediaType, noun = NOUN[type], unit = MEDIA_UNITS[type].label.toLowerCase();
  const started = draw.started!;
  const participants = members.filter(member => started.participantIds.includes(member.id));
  const missing = minShelfItems - shelves.filter(item => item.contributorId === meId && mediaTypeOf(item) === type).length;
  const sittingOut = draw.lateJoin === 'sitting-out';
  useEffect(() => { if (invited) heading.current?.focus({ preventScroll: false }); }, [invited]);

  return <section className={`draw-card ${invited ? 'is-invited' : ''}`} aria-labelledby={`late-draw-${type}`}>
    <div className="draw-card-top">
      <h3 id={`late-draw-${type}`} ref={heading} tabIndex={-1}>{sittingOut ? `You’re sitting out this ${unit} draw` : `Join the ${unit} draw late`}</h3>
      <span className="draw-badge">Started</span>
    </div>
    <p className="draw-summary">{sittingOut
      ? `You didn’t finish or stop what you got in the draw before it. You can join the next one when it opens.`
      : `It started${started.drawnAt ? ` on ${formatDay(started.drawnAt)}` : ''} without you, but there’s still room. You’ll get ${noun.a} from someone in it straight away, and nobody else’s changes.`}</p>
    <div className="draw-people">
      <ul aria-label={`In the ${unit} draw`}>{participants.map(member => <li key={member.id} title={member.name}><span className="friend-avatar" aria-hidden="true">{member.initials}</span><span className="sr-only">{member.name}</span></li>)}</ul>
      <span>{count(participants.length, 'person', 'people')} in</span>
    </div>
    {!sittingOut && <>
      <div className="draw-actions">
        <button type="button" className="button primary" disabled={busy || missing > 0} onClick={async () => {
          if (await joinStartedDraw(type)) setMessage(`You’re in the ${unit} draw. Your ${noun.one} is ready to unwrap.`);
        }}>Join the draw</button>
      </div>
      {missing > 0 && <p className="draw-hint">Put {missing} more {missing === 1 ? noun.one : noun.many} on your shelf in <Link href={myRoomHref}>your room</Link> to join.</p>}
      <p className="draw-hint">{started.nextDrawAt ? `The next draw starts on ${formatMoment(started.nextDrawAt)}. ` : ''}You’ll need to finish or stop your {noun.one} before the next draw starts to be in that one.</p>
    </>}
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
    <p className="draw-summary">Open a draw, share its link, and start it once everyone’s in. Everyone in puts one {noun.one} per person in the draw ({DRAW_SHARE_MINIMUM}–{DRAW_SHARE_MAXIMUM}) on the communal shelf, and gets {noun.a} from someone else.</p>
    <div className="draw-actions">
      <button className="button primary" disabled={busy}>Open a draw</button>
    </div>
    <p className="draw-hint">Anyone who finished or stopped their last {noun.one} and asked to stay in starts in it. Anyone still going sits this one out.</p>
  </form>;
}

export default function DrawsPage() {
  const { preview, draws, mediaType, changeMediaType, meId, isOrganizer, snapshot, myRoomHref } = useClub();
  const joinTarget = useJoinTarget();
  const invitedType = joinTarget ? MEDIA_TYPES.find(type => draws[type].openId === joinTarget || (draws[type].lateJoin && draws[type].started?.id === joinTarget)) ?? null : null;
  // A shared link opens on its draw.
  useEffect(() => { if (invitedType) changeMediaType(invitedType); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [invitedType]);
  const draw = draws[mediaType];
  const unit = MEDIA_UNITS[mediaType], noun = NOUN[mediaType];
  // Someone already in the draw a link points at has nothing to join, but the link isn't out of date.
  const linkedStarted = !!joinTarget && MEDIA_TYPES.some(type => draws[type].started?.id === joinTarget && draws[type].assignment);
  const staleLink = !!joinTarget && !invitedType && !linkedStarted && !!snapshot;

  return <section className="draws-layout">
    <nav className="draw-choices" aria-label="Choose a draw">{MEDIA_TYPES.map(type => {
      const Icon = NOUN[type].icon, entry = draws[type];
      const state = entry.assignment && !entry.unwrapped ? 'New'
        : entry.assignment && reviewable(entry.assignment.progress) && !entry.assignment.review ? 'Rate it'
        : entry.status === 'open' ? (entry.participantIds.includes(meId) ? 'You’re in' : 'Open') : entry.lateJoin === 'open' ? 'Join late' : '';
      return <button key={type} aria-pressed={mediaType === type} onClick={() => changeMediaType(type)}><Icon size={16} aria-hidden="true" /><span>{MEDIA_UNITS[type].label}</span>{state && <span className="draw-choice-state">{state}</span>}</button>;
    })}</nav>

    {staleLink && <p className="draw-hint draw-stale">That draw link has expired: the draw was cancelled, or a later one has opened.</p>}

    <div className="draws-main" key={mediaType}>
      <NextDrawCountdown draw={draw} />
      <YourItem draw={draw} />
      <ClubReviews draw={draw} />
      {draw.lateJoin && <JoinLate draw={draw} invited={invitedType === mediaType} />}
      {draw.status === 'open'
        ? <OpenDraw draw={draw} invited={invitedType === mediaType} />
        : isOrganizer
          ? <NewDraw type={mediaType} />
          : !draw.assignment && !draw.lateJoin && <div className="draw-empty"><h3>No {unit.label.toLowerCase()} draw right now</h3>
            <p>When the organizer opens one, they’ll share a link. Meanwhile, keep your {noun.one} shelf full in <Link href={myRoomHref}>your room</Link>.</p></div>}
      {draw.status === 'drawn' && !draw.assignment && !draw.lateJoin && draw.started && !preview && <p className="draw-hint">You weren’t in the last {unit.label.toLowerCase()} draw{draw.started.drawnAt ? `, started ${formatDay(draw.started.drawnAt)}` : ''}.</p>}
    </div>
  </section>;
}
