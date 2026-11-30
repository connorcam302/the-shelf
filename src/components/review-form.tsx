'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Star, X } from 'lucide-react';
import { useClub } from './club-provider';
import type { Game, Member } from '@/lib/club';
import type { MediaType } from '@/lib/media';
import { MAX_HOURS_PLAYED, MAX_RATING, REVIEW_AMOUNTS, REVIEW_MAX_LENGTH, amountLabel, parseReview, ratingLabel,
  type ClubReview, type ReviewAmount, type ReviewInput, playTargetHours, playTargetText } from '@/lib/reviews';

const VERB: Record<MediaType, { did: string; consumed: string }> = {
  game: { did: 'play', consumed: 'played' },
  film: { did: 'watch', consumed: 'watched' },
  music: { did: 'listen to', consumed: 'heard' },
};
const HALF_STARS = Array.from({ length: MAX_RATING * 2 }, (_, index) => (index + 1) / 2);

/** A read-only row of five stars, filled to the rating in half stars. */
export function Stars({ rating }: { rating: number }) {
  return <span className="stars" role="img" aria-label={`${ratingLabel(rating)} out of ${MAX_RATING}`}>
    <span className="stars-empty" aria-hidden="true">{HALF_STARS.filter(value => value % 1 === 0).map(value => <Star key={value} size={16} />)}</span>
    <span className="stars-filled" aria-hidden="true" style={{ width: `${(rating / MAX_RATING) * 100}%` }}>{HALF_STARS.filter(value => value % 1 === 0).map(value => <Star key={value} size={16} />)}</span>
  </span>;
}

/** Radios for 0 to 5 in half stars, drawn as stars: each star's left half is the half-star rating. */
function StarRating({ value, onChange }: { value: number | null; onChange: (value: number) => void }) {
  const name = useId();
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return <fieldset className="star-rating">
    <legend>Your rating <span>(required)</span></legend>
    <div className="star-rating-row">
      <div className="star-rating-stars" onMouseLeave={() => setHover(null)}>
        <Stars rating={shown} />
        <div className="star-rating-hits">{HALF_STARS.map(rating => <label key={rating} title={ratingLabel(rating)} onMouseEnter={() => setHover(rating)}>
          <input className="sr-only" type="radio" name={name} value={rating} checked={value === rating} onChange={() => onChange(rating)} />
          <span className="sr-only">{ratingLabel(rating)}</span>
        </label>)}</div>
      </div>
      <label className="star-rating-zero"><input type="radio" name={name} value={0} checked={value === 0} onChange={() => onChange(0)} />No stars</label>
    </div>
    <p className="star-rating-value" aria-hidden="true">{value === null ? 'Not rated yet' : `${ratingLabel(value)} out of ${MAX_RATING}`}</p>
  </fieldset>;
}

/**
 * The "finished it" form, in a modal dialog over whatever is showing. Saving records the title as
 * consumed, so it won't be drawn for the member again; saving again edits the review. It opens when
 * mounted: render it only while the member is reviewing.
 */
export function ReviewDialog({ onClose, mediaType, item, existing, onSave }: { onClose: () => void; mediaType: MediaType; item: Game; existing: ClubReview | null;
  /** Saves somewhere other than this month's assignment of `mediaType` (a past month's, from history). */
  onSave?: (review: ReviewInput) => Promise<boolean> }) {
  const { saveReview, busy, setMessage } = useClub();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [rating, setRating] = useState<number | null>(existing?.rating ?? null);
  const [amount, setAmount] = useState<ReviewAmount | ''>(existing?.amount ?? '');
  const [hours, setHours] = useState(existing?.hoursPlayed?.toString() ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [recommend, setRecommend] = useState<boolean | null>(existing?.recommend ?? null);
  const [spoiler, setSpoiler] = useState(existing?.spoiler ?? false);
  const [error, setError] = useState('');
  const verb = VERB[mediaType];
  const target = playTargetHours(item.hours);
  const belowTarget = mediaType === 'game' && hours.trim() !== '' && Number.isInteger(Number(hours)) && Number(hours) < target;

  useEffect(() => {
    const element = dialog.current;
    // No close() on cleanup: its close event would arrive after a Strict Mode remount and shut it again.
    if (element && !element.open) element.showModal();
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const review = parseReview({ rating, body, amount, hoursPlayed: hours.trim() === '' ? null : Number(hours), recommend, spoiler }, mediaType);
    if (typeof review === 'string') { setError(review); return; }
    setError('');
    if (await (onSave ? onSave(review) : saveReview(review, mediaType))) {
      onClose();
      setMessage(existing ? 'Your review was updated.' : `Thanks. Your review is saved, and ${item.title} won’t be drawn for you again.`);
    }
  }

  return <dialog ref={dialog} className="review-dialog" aria-labelledby={titleId} onClose={onClose}
    // The room closes its panel on Escape; here Escape closes only the dialog.
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <form onSubmit={submit} noValidate>
      <div className="review-dialog-heading"><h2 id={titleId}>How was {item.title}?</h2>
        <button type="button" className="icon-button" aria-label="Close without saving" onClick={onClose}><X size={20} /></button></div>
      <p className="form-intro">Your review is shared with the club. Saving it records that you’ve {verb.consumed} {item.title}, so it won’t be drawn for you again.</p>
      <StarRating value={rating} onChange={setRating} />
      <fieldset className="review-choices"><legend>How much did you {verb.did} it? <span>(required)</span></legend>
        {REVIEW_AMOUNTS[mediaType].map(option => <label key={option.value}><input type="radio" name="amount" value={option.value} checked={amount === option.value} onChange={() => setAmount(option.value)} />{option.label}</label>)}
      </fieldset>
      {mediaType === 'game' && <label className="review-field review-hours"><span className="review-field-label">Hours played <span>(required, roughly)</span></span>
        <input type="number" inputMode="numeric" required min={0} max={MAX_HOURS_PLAYED} step={1} value={hours} onChange={event => setHours(event.target.value)} aria-describedby={`${titleId}-target`} />
        <span id={`${titleId}-target`} className="review-target">{playTargetText(item.hours)}{belowTarget ? ` You’re ${target - Number(hours)} short of that. You can still save your review.` : ''}</span></label>}
      <label className="review-field"><span className="review-field-label">Your review <span>(required, up to {REVIEW_MAX_LENGTH} characters)</span></span>
        <textarea required maxLength={REVIEW_MAX_LENGTH} value={body} onChange={event => setBody(event.target.value)} placeholder={`What did you make of ${item.title}?`} />
        <span className="review-count" aria-live="polite">{body.trim().length} / {REVIEW_MAX_LENGTH}</span></label>
      <fieldset className="review-choices inline"><legend>Would you recommend it to the club? <span>(required)</span></legend>
        <label><input type="radio" name="recommend" checked={recommend === true} onChange={() => setRecommend(true)} />Yes</label>
        <label><input type="radio" name="recommend" checked={recommend === false} onChange={() => setRecommend(false)} />No</label>
      </fieldset>
      <label className="swap-confirm"><input type="checkbox" checked={spoiler} onChange={event => setSpoiler(event.target.checked)} />My review has spoilers. Hide it until people choose to read it.</label>
      {error && <p className="review-error" role="alert">{error}</p>}
      <div className="review-actions"><button className="button primary" disabled={busy}>{existing ? 'Update review' : 'Save review'}</button>
        <button type="button" className="button secondary" onClick={onClose}>{existing ? 'Cancel' : 'Later'}</button></div>
    </form>
  </dialog>;
}

/** One member's review, with spoilers folded away. */
export function ReviewCard({ review, reviewer, item, own = false }: { review: ClubReview; reviewer?: Member; item?: Game; own?: boolean }) {
  const amount = amountLabel(review.mediaType, review.amount);
  return <article className="review-card">
    <span className="mini-avatar" aria-hidden="true">{reviewer?.initials}</span>
    <div>
      <p className="review-card-heading"><strong>{own ? 'Your review' : reviewer?.name ?? 'A friend'}</strong>{item && !own && <> on <em>{item.title}</em></>}</p>
      <p className="review-card-meta"><Stars rating={review.rating} /><span>{amount}{review.hoursPlayed !== null ? ` · ${review.hoursPlayed} ${review.hoursPlayed === 1 ? 'hour' : 'hours'}` : ''}</span>
        <span>{review.recommend ? 'Recommends it' : 'Wouldn’t recommend it'}</span></p>
      {review.spoiler && !own ? <details className="review-spoiler"><summary>Contains spoilers. Show the review</summary><p className="review-body">{review.body}</p></details>
        : <p className="review-body">{review.spoiler && <span className="review-spoiler-tag">Spoilers · </span>}{review.body}</p>}
    </div>
  </article>;
}
