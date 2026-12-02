/** The shortest time a notice stays up, in ms. */
export const MIN_NOTICE_MS = 5000;
/** The longest time a notice stays up, in ms; longer notices can still be paused by hovering or focusing them. */
export const MAX_NOTICE_MS = 12000;
/** Extra time a notice with an action (Undo) stays up, so there's time to reach for it. */
export const ACTION_NOTICE_BONUS_MS = 3000;

/**
 * How long a notice stays before it goes by itself: enough to read it at a relaxed
 * 180 words a minute, plus a moment to act when it offers Undo.
 */
export function noticeDuration(text: string, hasAction = false): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const reading = 1500 + words * (60000 / 180);
  return Math.round(Math.min(MAX_NOTICE_MS, Math.max(MIN_NOTICE_MS, reading) + (hasAction ? ACTION_NOTICE_BONUS_MS : 0)));
}
