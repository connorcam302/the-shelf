'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Closing whatever pops over the room (a room panel, Find a title, the add form) when you click
 * outside it: the one mechanism every such overlay shares.
 *
 * - Only the most recently opened overlay closes; one opened over another closes first.
 * - A press on the room behind it only closes the overlay: the press, its release and its click
 *   are kept from the 3D scene, so it never also picks a case or moves the camera.
 * - A press on another control (a header link, a button) closes the overlay and still does what
 *   that control does. `ignore` names controls that toggle the overlay themselves, so their
 *   click isn't undone by the close.
 * - Notices and the intro guide sit alongside overlays, so pressing them closes nothing.
 * - Native pickers (file choosers, select menus) and the overlay's own contents never close it.
 * - When it closes, focus goes back to where it was when it opened, if nothing else took it.
 */
export function useOutsideDismiss(ref: RefObject<HTMLElement | null>, onDismiss: () => void, { enabled = true, ignore }: { enabled?: boolean; ignore?: string } = {}) {
  const latest = useRef(onDismiss);
  useLayoutEffect(() => { latest.current = onDismiss; });
  useLayoutEffect(() => {
    if (!enabled) return;
    const active = document.activeElement;
    const origin = active instanceof HTMLElement && active !== document.body && !ref.current?.contains(active) ? active : null;
    const layer: Layer = { element: () => ref.current, ignore, dismiss: () => latest.current() };
    layers.push(layer);
    if (layers.length === 1) window.addEventListener('pointerdown', pressOutside, true);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) window.removeEventListener('pointerdown', pressOutside, true);
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (origin?.isConnected && origin.getClientRects().length && (!now || now === document.body)) origin.focus({ preventScroll: true });
      });
    };
  }, [enabled, ignore, ref]);
}

type Layer = { element: () => HTMLElement | null; ignore?: string; dismiss: () => void };
/** Open overlays, oldest first. */
const layers: Layer[] = [];
/** Notices and the intro guide sit beside overlays rather than under them, so pressing them closes nothing. */
const ALONGSIDE = '.notification, .intro-tour, .intro-tour-pill';
/** Presses on these do their own thing as well as closing the overlay. */
const CONTROL = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="tab"], [contenteditable="true"]';

function pressOutside(event: PointerEvent) {
  const layer = layers.at(-1);
  if (!layer || !event.isPrimary || event.button !== 0) return;
  const element = layer.element();
  if (!element || event.composedPath().includes(element)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(ALONGSIDE) || (layer.ignore && target?.closest(layer.ignore))) return;
  layer.dismiss();
  if (target?.closest(CONTROL)) return;
  // Over the room: keep the whole press from the scene behind.
  event.preventDefault();
  event.stopPropagation();
  swallowRestOfPress(event.pointerId);
}

let endSwallow: (() => void) | null = null;
/** Stops the release and click that finish a press, so the scene never sees half a click. */
function swallowRestOfPress(pointerId: number) {
  endSwallow?.();
  const stop = (event: Event) => { event.stopPropagation(); event.preventDefault(); };
  const release = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    stop(event);
    // The click follows the release in the same turn; anything later belongs to a new press.
    if (event.type === 'pointerup') window.setTimeout(end, 0); else end();
  };
  const click = (event: MouseEvent) => { stop(event); end(); };
  const end = () => {
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('mouseup', stop, true);
    window.removeEventListener('click', click, true);
    if (endSwallow === end) endSwallow = null;
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('mouseup', stop, true);
  window.addEventListener('click', click, true);
  endSwallow = end;
}
