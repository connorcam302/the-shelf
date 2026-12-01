/** Shared plumbing for the film and album catalogue clients (TMDB and MusicBrainz). */

/** A catalogue failure whose message is safe to show members. */
export class CatalogError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

/** A small expiring cache that drops its oldest entry once full. */
export class TtlCache<T> {
  private entries = new Map<string, { value: T; expires: number }>();
  constructor(private ttlMs: number, private max = 100) {}
  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry && entry.expires > Date.now()) return entry.value;
    this.entries.delete(key);
    return undefined;
  }
  set(key: string, value: T) {
    this.entries.delete(key);
    if (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, expires: Date.now() + this.ttlMs });
  }
}

/**
 * Spaces requests to an upstream service at least `spacingMs` apart, across concurrent searches.
 * A request that would wait longer than `maxWaitMs` is refused as busy rather than queued.
 */
export function requestSpacer(spacingMs: number, maxWaitMs: number, busyMessage: string) {
  let next = 0;
  return async () => {
    // Reserve the slot synchronously so concurrent callers queue behind each other.
    const slot = Math.max(Date.now(), next);
    if (slot - Date.now() > maxWaitMs) throw new CatalogError(busyMessage, 429);
    next = slot + spacingMs;
    await new Promise(resolve => setTimeout(resolve, Math.max(0, slot - Date.now())));
  };
}

/** The year from an ISO-ish date such as 1997, 1997-05 or 1997-05-21. */
export const yearOf = (date: unknown) => typeof date === 'string' && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : undefined;

/** Trims to the database's 100-character limit for titles and creators. */
export const clip = (value: string, max = 100) => value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
