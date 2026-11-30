'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useClub } from './club-provider';
import Cover from './cover';
import { LocalTime } from './local-time';
import { NOUN, PROGRESS_LABEL } from './month-page';
import { ReviewCard, ReviewDialog } from './review-form';
import { PROGRESS_STATES } from '@/lib/club-api';
import type { Member } from '@/lib/club';
import { historyMonthName, type HistoryAssignment, type HistoryDraw, type HistoryRound } from '@/lib/history';
import { MEDIA_UNITS } from '@/lib/media';
import { needsReview } from '@/lib/reviews';

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
const assignmentAnchor = (id: string) => `past-assignment-${id}`;

/** One person's assignment in a past draw: what, from whom, how far they got and their review. */
function PastAssignment({ draw, assignment, nameOf, memberOf }: { draw: HistoryDraw; assignment: HistoryAssignment; nameOf: (id: string) => string; memberOf: (id: string) => Member | undefined }) {
  const { meId, busy, setPastProgress, savePastReview } = useClub();
  const [reviewing, setReviewing] = useState(false);
  const item = draw.picks.find(pick => pick.id === assignment.pickId);
  const review = draw.reviews.find(entry => entry.assignmentId === assignment.id) ?? null;
  const mine = assignment.recipientId === meId;
  const type = draw.mediaType;
  const progressLabel = PROGRESS_LABEL[type][assignment.progress] ?? assignment.progress;
  const progressId = useId();
  if (!item) return null;

  async function changeProgress(next: string) {
    // Finishing or stopping asks for the review, as it does on this month's page.
    if (await setPastProgress(assignment.id, next) && needsReview(next, review)) setReviewing(true);
  }

  return <li id={assignmentAnchor(assignment.id)} tabIndex={-1} className={`past-assignment ${mine ? 'is-mine' : ''}`}>
    {/* The title is in the text beside it. */}
    <span className={`past-cover media-${type}`} aria-hidden="true"><Cover game={item} /></span>
    <div className="past-assignment-body">
      <p className="past-assignment-heading"><strong>{mine ? 'You' : nameOf(assignment.recipientId)}</strong> {mine ? 'were' : 'was'} given <em>{item.title}</em> from {assignment.contributorId === meId ? 'your' : `${nameOf(assignment.contributorId)}’s`} shelf</p>
      {mine
        ? <label className="progress-label" htmlFor={progressId}>How did it go?<select id={progressId} value={assignment.progress} disabled={busy} onChange={event => void changeProgress(event.target.value)}>
            {PROGRESS_STATES.map(status => <option key={status} value={status}>{PROGRESS_LABEL[type][status] ?? status}</option>)}</select></label>
        : <p className="past-assignment-progress">Progress: {progressLabel}</p>}
      {review
        ? <ReviewCard review={review} reviewer={memberOf(review.reviewerId)} own={mine} />
        : <p className="past-assignment-empty">{mine
          ? needsReview(assignment.progress, null) ? `You haven’t reviewed ${item.title} yet.` : `Mark it ${type === 'game' ? 'finished' : PROGRESS_LABEL[type].Finished.toLowerCase()} or stopped to review it.`
          : 'No review yet.'}</p>}
      {mine && needsReview(assignment.progress, review) && <button className="button secondary" onClick={() => setReviewing(true)}>Write your review</button>}
      {mine && review && <button className="text-button" onClick={() => setReviewing(true)}>Edit your review</button>}
    </div>
    {reviewing && <ReviewDialog mediaType={type} item={item} existing={review} onClose={() => setReviewing(false)}
      onSave={input => savePastReview(assignment.id, type, input)} />}
  </li>;
}

function PastDraw({ draw, nameOf, memberOf }: { draw: HistoryDraw; nameOf: (id: string) => string; memberOf: (id: string) => Member | undefined }) {
  const { meId } = useClub();
  const headingId = useId();
  const unit = MEDIA_UNITS[draw.mediaType], noun = NOUN[draw.mediaType], Icon = noun.icon;
  // The member's own first, then everyone else in the order they joined.
  const order = (assignment: HistoryAssignment) => assignment.recipientId === meId ? -1 : draw.participantIds.indexOf(assignment.recipientId);
  const assignments = [...draw.assignments].sort((a, b) => order(a) - order(b));
  const people = draw.participantIds.length;
  const summary = draw.status === 'skipped' || draw.status === 'open'
    ? `Closed without a draw${people ? ` · ${people} ${people === 1 ? 'person' : 'people'} had joined` : ''}`
    : !draw.revealed ? 'Drawn, but not revealed yet'
    : `${people} ${people === 1 ? 'person' : 'people'} · ${draw.picks.length} on the communal shelf`;

  return <section className="past-draw" aria-labelledby={headingId}>
    <h3 id={headingId}><Icon size={16} aria-hidden="true" />{unit.label}<span className="past-draw-summary">{summary}</span></h3>
    {draw.revealed && assignments.length > 0 && <ul className="past-assignments" aria-label={`Who received which ${noun.one}`}>
      {assignments.map(assignment => <PastAssignment key={assignment.id} draw={draw} assignment={assignment} nameOf={nameOf} memberOf={memberOf} />)}</ul>}
    {draw.picks.length > 0 && <details className="past-shelf"><summary>The communal shelf ({draw.picks.length} {draw.picks.length === 1 ? noun.one : noun.many})</summary>
      <ul>{draw.picks.map(pick => <li key={pick.id}><span className="past-shelf-title">{pick.title}</span><span className="past-shelf-from">from {pick.contributorId === meId ? 'you' : nameOf(pick.contributorId)}</span></li>)}</ul>
    </details>}
  </section>;
}

function PastRound({ round, open, onToggle, nameOf, memberOf }: { round: HistoryRound; open: boolean; onToggle: (open: boolean) => void; nameOf: (id: string) => string; memberOf: (id: string) => Member | undefined }) {
  // The server's month for this request, so the year is dropped the same way in both renders.
  const { currentMonth } = useClub();
  const today = new Date(`${currentMonth}T12:00:00Z`);
  const ran = round.draws.filter(draw => draw.status === 'drawn' || draw.status === 'archived');
  const reviews = round.draws.reduce((total, draw) => total + draw.reviews.length, 0);
  return <li className="past-round">
    <details open={open} onToggle={event => onToggle(event.currentTarget.open)}>
      <summary><h2>{historyMonthName(round.month, today)}</h2>
        <span className="past-round-summary">{ran.length ? `${ran.map(draw => MEDIA_UNITS[draw.mediaType].label.toLowerCase()).join(', ')} · ${reviews} ${reviews === 1 ? 'review' : 'reviews'}` : 'No draws ran'}</span></summary>
      <p className="past-round-meta">{round.title} · Revealed <LocalTime value={round.revealAt} options={DATE} /></p>
      {round.draws.map(draw => <PastDraw key={draw.id} draw={draw} nameOf={nameOf} memberOf={memberOf} />)}
    </details>
  </li>;
}

/** Past months: earlier rounds' draws, newest first. Loaded on first view; the month page stays small. */
export default function HistoryPage() {
  const { preview, history, historyStatus, loadHistory, members, formerMembers, meId, historyTarget, setHistoryTarget, reducedMotion } = useClub();
  const [openRounds, setOpenRounds] = useState<Set<string>>(new Set());
  const initialised = useRef(false);

  useEffect(() => {
    if (!history && historyStatus !== 'loading' && historyStatus !== 'error') void loadHistory();
  }, [history, historyStatus, loadHistory]);

  /** The month holding a reminder's target assignment, if it is loaded. */
  const targetRound = historyTarget ? history?.rounds.find(round => round.draws.some(draw => draw.assignments.some(entry => entry.id === historyTarget))) : undefined;

  // The latest past month starts open; a reminder's target opens its month.
  useEffect(() => {
    if (!history) return;
    if (!initialised.current && history.rounds[0]) { initialised.current = true; setOpenRounds(previous => new Set([...previous, history.rounds[0].id])); }
    if (targetRound) setOpenRounds(previous => previous.has(targetRound.id) ? previous : new Set([...previous, targetRound.id]));
    // Not loaded (or no longer there): forget it rather than jump later.
    else if (historyTarget && historyStatus !== 'loading') setHistoryTarget(null);
  }, [history, historyTarget, historyStatus, targetRound, setHistoryTarget]);

  // Then, with its month open, bring the target into view and focus it.
  useEffect(() => {
    if (!historyTarget || !targetRound || !openRounds.has(targetRound.id)) return;
    const element = document.getElementById(assignmentAnchor(historyTarget));
    if (!element) return;
    element.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
    element.focus({ preventScroll: true });
    setHistoryTarget(null);
  }, [historyTarget, targetRound, openRounds, reducedMotion, setHistoryTarget]);

  const memberOf = (id: string) => members.find(member => member.id === id);
  // Members an administrator removed keep their name here, marked as former members.
  const nameOf = (id: string) => {
    if (id === meId) return 'you';
    const current = memberOf(id)?.name;
    if (current) return current;
    const former = formerMembers.find(member => member.id === id)?.name;
    return former ? `${former} (former member)` : 'A former member';
  };
  const rounds = history?.rounds ?? [];

  return <section className="history-section">
    <p className="history-intro">{preview ? 'Sample past months, saved on this device. ' : ''}Every month the club has shared, newest first: who gave what to whom, how far they got and what they thought. Assignments appear here once they were revealed.</p>
    <p className="sr-only" role="status">{historyStatus === 'loading' ? 'Loading past months…' : ''}</p>
    {!history && historyStatus === 'loading' && <p className="history-empty" aria-hidden="true">Loading past months…</p>}
    {historyStatus === 'error' && <div className="history-empty" role="alert"><p>Past months couldn’t be loaded. Check your connection and try again.</p>
      <button className="button secondary" onClick={() => void loadHistory(!!history)}>Try again</button></div>}
    {history && !rounds.length && <div className="history-empty"><h2>No past months yet</h2>
      <p>When the organizer opens the next round, this month moves here, with what everyone received and their reviews.</p></div>}
    {rounds.length > 0 && <ol className="past-rounds" aria-label="Past months, newest first">
      {rounds.map(round => <PastRound key={round.id} round={round} open={openRounds.has(round.id)} nameOf={nameOf} memberOf={memberOf}
        onToggle={open => setOpenRounds(previous => { const next = new Set(previous); if (open) next.add(round.id); else next.delete(round.id); return next; })} />)}
    </ol>}
    {history?.hasMore && <button className="button secondary history-more" disabled={historyStatus === 'loading'} onClick={() => void loadHistory(true)}>
      {historyStatus === 'loading' ? 'Loading earlier months…' : 'Show earlier months'}</button>}
  </section>;
}
