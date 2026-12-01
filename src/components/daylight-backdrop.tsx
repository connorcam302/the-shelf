'use client';

import { useEffect } from 'react';
import { BACKDROP_KEYS, currentHours, paintBackdrop } from '@/lib/daylight';

/**
 * Keeps the page behind the room, and the text drawn on it, in step with the time of day,
 * re-read on each minute boundary like the room's own light. The layout's
 * inline script sets the first colour before paint.
 */
export default function DaylightBackdrop() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      paintBackdrop(BACKDROP_KEYS, currentHours(), document.documentElement);
      timer = setTimeout(update, 60_000 - (Date.now() % 60_000) + 5);
    };
    document.addEventListener('visibilitychange', update);
    update();
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return null;
}
