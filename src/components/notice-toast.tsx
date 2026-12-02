'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useClub } from './club-provider';
import { noticeDuration } from '@/lib/notice';

/** Where focus goes when the notice it was on goes away. */
const FOCUS_FALLBACK = '.game-case[tabindex="0"], #add-game-button, .collection-toggle';

/**
 * The one notice over the room. It goes by itself after long enough to read (longer when it
 * offers Undo), and waits while the pointer is over it or a keyboard user is on it.
 * The live region stays mounted so screen readers announce each new notice.
 */
export default function NoticeToast() {
  const { notice, setMessage, undoRemoval, busy } = useClub();
  const box = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(0);
  const shownId = useRef<number | null>(null);

  const close = () => {
    const hadFocus = !!box.current?.contains(document.activeElement);
    setMessage(''); setHovered(false); setFocused(false);
    if (hadFocus) requestAnimationFrame(() => document.querySelector<HTMLElement>(FOCUS_FALLBACK)?.focus({ preventScroll: true }));
  };
  const closeLatest = useRef(close);
  useEffect(() => { closeLatest.current = close; });

  useEffect(() => {
    if (!notice) { shownId.current = null; return; }
    if (shownId.current !== notice.id) { shownId.current = notice.id; remaining.current = noticeDuration(notice.text, notice.undo); }
    if (hovered || focused) return;
    const started = Date.now();
    const timer = setTimeout(() => closeLatest.current(), remaining.current);
    return () => { clearTimeout(timer); remaining.current = Math.max(1500, remaining.current - (Date.now() - started)); };
  }, [notice, hovered, focused]);

  useEffect(() => {
    if (!notice) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && box.current?.contains(document.activeElement)) closeLatest.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [notice]);

  const undo = async () => {
    if (await undoRemoval()) requestAnimationFrame(() => document.querySelector<HTMLElement>(FOCUS_FALLBACK)?.focus({ preventScroll: true }));
  };

  return <div ref={box} className={`notification ${notice ? 'visible' : ''}`} role="status" aria-live="polite"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }}
    onPointerLeave={() => setHovered(false)}
    // Only keyboard focus holds the notice: focus moved here for a mouse user (after Take off shelf) shouldn't keep it up forever.
    onFocus={event => setFocused(event.target.matches(':focus-visible'))}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
    {notice && <div key={notice.id} className="notification-body">
      <span>{notice.text}</span>
      {notice.undo && <button id="undo-removal-button" type="button" className="text-button notification-action" disabled={busy} onClick={undo}>Undo</button>}
      <button type="button" className="icon-button" aria-label="Dismiss notification" onClick={close}><X size={17} /></button>
    </div>}
  </div>;
}
