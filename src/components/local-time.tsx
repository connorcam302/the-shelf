'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/** False during the server render and hydration, true once the page is running in the browser. */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

/**
 * A date and time in the viewer's time zone. The server can't know that zone, so the server render
 * and the browser's first render both use UTC (and so hydrate cleanly); the local time follows at once.
 */
export function LocalTime({ value, options }: { value: string; options: Intl.DateTimeFormatOptions }) {
  const hydrated = useHydrated();
  return <time dateTime={value}>{new Date(value).toLocaleString('en-GB', hydrated ? options : { ...options, timeZone: 'UTC' })}</time>;
}
