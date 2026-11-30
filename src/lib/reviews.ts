import type { MediaType } from './media';

// The "finished it" review a member writes about their assignment (migration 009). Submitting
// one also records the title as consumed, so the member is never drawn it again. Shared by the
// review form, the member API and ClubProvider; the database checks the same rules.

/** How much of it they got through, in words that suit each media type. Stored as the key. */
export const REVIEW_AMOUNTS = {
  game: [
    { value: 'finished', label: 'Finished it' },
    { value: 'most', label: 'Most of it' },
    { value: 'half', label: 'About half' },
    { value: 'little', label: 'A little' },
    { value: 'barely', label: 'Barely started' },
  ],
  film: [
    { value: 'all', label: 'Watched it all' },
    { value: 'most', label: 'Most of it' },
    { value: 'part', label: 'Part of it' },
    { value: 'barely', label: 'Only the start' },
  ],
  music: [
    { value: 'many', label: 'Listened several times' },
    { value: 'once', label: 'Once all the way through' },
    { value: 'some', label: 'A few tracks' },
  ],
} as const satisfies Record<MediaType, readonly { value: string; label: string }[]>;

export type ReviewAmount = typeof REVIEW_AMOUNTS[MediaType][number]['value'];
const ALL_AMOUNTS = new Set<string>(Object.values(REVIEW_AMOUNTS).flatMap(options => options.map(option => option.value)));

export const MAX_RATING = 5;
export const REVIEW_MAX_LENGTH = 600;
export const MAX_HOURS_PLAYED = 5000;

export type ReviewInput = {
  /** 0 to 5 in half stars. 0 is a real rating. */
  rating: number;
  body: string;
  amount: ReviewAmount;
  /** Games only, optional: whole hours. */
  hoursPlayed: number | null;
  /** Would they put it in front of the rest of the club? */
  recommend: boolean;
  /** The review gives something away; others see it only when they choose to. */
  spoiler: boolean;
};

/** A review as members read it. pickId is the item reviewed. */
export type ClubReview = ReviewInput & { assignmentId: string; reviewerId: string; pickId: string; mediaType: MediaType; updatedAt: string };

/** Progress states that ask for a review: finishing, and stopping part way. */
export const REVIEWABLE_PROGRESS: readonly string[] = ['Finished', 'Stopped'];
export const needsReview = (progress: string, review: unknown) => REVIEWABLE_PROGRESS.includes(progress) && !review;

export const amountLabel = (mediaType: MediaType, amount: string) =>
  (REVIEW_AMOUNTS[mediaType] as readonly { value: string; label: string }[]).find(option => option.value === amount)?.label ?? amount;

export const validRating = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_RATING && Number.isInteger(value * 2);

/** "3½ stars", "No stars", "1 star". */
export function ratingLabel(rating: number): string {
  if (rating === 0) return 'No stars';
  const whole = Math.floor(rating), half = rating % 1 ? '½' : '';
  return `${whole || ''}${half} ${rating <= 1 ? 'star' : 'stars'}`;
}

const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

/**
 * Validates a review. Without `mediaType` the amount only has to be one of any media type's
 * (the API's shape check); the server checks it again against the assignment's media type.
 */
export function parseReview(value: unknown, mediaType?: MediaType): ReviewInput | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'Fill in your review.';
  const input = value as Record<string, unknown>;
  if (!validRating(input.rating)) return 'Choose a rating from 0 to 5 stars, in half stars.';
  const body = typeof input.body === 'string' && !CONTROL.test(input.body) ? input.body.trim() : '';
  if (!body || body.length > REVIEW_MAX_LENGTH) return `Write a short review of up to ${REVIEW_MAX_LENGTH} characters.`;
  const amounts = mediaType ? new Set<string>(REVIEW_AMOUNTS[mediaType].map(option => option.value)) : ALL_AMOUNTS;
  if (typeof input.amount !== 'string' || !amounts.has(input.amount)) {
    return mediaType === 'film' ? 'Say how much of it you watched.' : mediaType === 'music' ? 'Say how much of it you listened to.' : 'Say how much of it you played.';
  }
  let hoursPlayed: number | null = null;
  if (input.hoursPlayed !== undefined && input.hoursPlayed !== null && input.hoursPlayed !== '') {
    if (mediaType && mediaType !== 'game') return 'Hours played are for games only.';
    if (typeof input.hoursPlayed !== 'number' || !Number.isInteger(input.hoursPlayed) || input.hoursPlayed < 0 || input.hoursPlayed > MAX_HOURS_PLAYED) {
      return `Enter whole hours played, up to ${MAX_HOURS_PLAYED}, or leave it blank.`;
    }
    hoursPlayed = input.hoursPlayed;
  }
  if (typeof input.recommend !== 'boolean') return 'Say whether you’d recommend it.';
  if (input.spoiler !== undefined && typeof input.spoiler !== 'boolean') return 'Say whether your review has spoilers.';
  return { rating: input.rating, body, amount: input.amount as ReviewAmount, hoursPlayed, recommend: input.recommend, spoiler: input.spoiler === true };
}
