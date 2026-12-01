'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useClub } from './club-provider';
import { SceneBoundary, ShelfScene } from './club-scene';
import type { ShelfProps } from './shelf-scene';

/** Stepping out through the doorway: the room pushes in and dims to the wall colour. */
const LEAVE_MS = 320;
/** The longest the veil waits for the next room's cases before lifting onto its loader. */
const ARRIVAL_TIMEOUT_MS = 1600;
type Passage = 'here' | 'leaving' | 'arriving';

/**
 * Moving between places (the communal shelf, your room, a friend's room) walks through the door
 * instead of cutting: the old room keeps showing while it pushes in and fades to the wall colour,
 * the next one is swapped in behind the veil, and once its cases are ready it settles into view.
 * Overview ↔ shelf stays the camera's job; this is only for changing whose room you're in.
 */
function useRoomPassage(place: string, live: ShelfProps) {
  const [shown, setShown] = useState(place);
  const [passage, setPassage] = useState<Passage>('here');
  const [assembling, setAssembling] = useState(false);
  // What the scene showed last while it was settled in a place, held while walking out of it.
  const held = useRef(live);
  useLayoutEffect(() => { if (place === shown) held.current = live; });

  useEffect(() => {
    if (place === shown) { setPassage(current => current === 'leaving' ? 'arriving' : current); return; }
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(place); return; }
    setPassage('leaving');
    const timer = window.setTimeout(() => { setShown(place); setPassage('arriving'); }, LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [place, shown]);

  useEffect(() => {
    if (passage !== 'arriving') return;
    const timeout = window.setTimeout(() => setPassage('here'), ARRIVAL_TIMEOUT_MS);
    if (assembling) return () => window.clearTimeout(timeout);
    // Let the new room paint a frame behind the veil before it lifts.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setPassage('here')); });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timeout); };
  }, [passage, assembling]);

  const scene: ShelfProps = place === shown ? live : { ...held.current, interactive: false };
  return { passage, scene, onLoadingChange: setAssembling };
}

/** The room belongs to the shared shell, so navigation never replaces its Canvas. */
export default function RoomWorld() {
  const pathname = usePathname();
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const screen = window.matchMedia('(max-width: 700px)');
    const update = () => setMobile(screen.matches);
    update(); screen.addEventListener('change', update);
    return () => screen.removeEventListener('change', update);
  }, []);
  const { collection, mediaType, selectedId, setSelectedId, inspectedId, setInspectedId, boxFace, setBoxFace, setTravelling, showForm, ownRoom, removeNomination, scenePresentation, changeView, labels, roomDesign, editingDesign, sceneInsets, roomOwnerId, members, atShelf } = useClub();
  const shelfRoute = pathname === '/collection' || pathname === '/room' || pathname.startsWith('/room/');
  const dismiss = useCallback(() => {
    setInspectedId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.collection-toggle')?.focus({ preventScroll: true }));
  }, [setInspectedId]);
  const select = useCallback((id: string) => {
    setSelectedId(id); setInspectedId(id); setBoxFace('back');
  }, [setSelectedId, setInspectedId, setBoxFace]);
  // removeNomination is a new function on every club render (each keystroke in a form, say);
  // reading it through a ref keeps this callback, and so the memoised scene, stable.
  const removeLatest = useRef(removeNomination);
  useLayoutEffect(() => { removeLatest.current = removeNomination; });
  const remove = useCallback((id: string) => {
    void removeLatest.current(id); setInspectedId(null);
    requestAnimationFrame(() => document.getElementById('undo-removal-button')?.focus({ preventScroll: true }));
  }, [setInspectedId]);

  useEffect(() => { setInspectedId(null); }, [pathname, showForm, !!editingDesign, atShelf, setInspectedId]);
  // A member's room opens on the whole room; its floor labels take you up to a shelf.
  const overview = pathname === '/' || !!editingDesign || (!!roomOwnerId && !atShelf);

  // While a reveal's back is being read on a phone, the month panel shrinks to its
  // controls (see .is-reading-back), so the case can use the height it frees.
  const readingBack = !!scenePresentation?.inspectedId && scenePresentation.face === 'back';
  const inspectionInsets = useMemo<readonly [number, number, number, number]>(() => mobile
    ? [128, 12, scenePresentation ? (readingBack ? 160 : 330) : 148, 12]
    : [162, 28, 148, scenePresentation ? 416 : 28], [mobile, !!scenePresentation, readingBack]);

  const live: ShelfProps = { labels, design: roomDesign, inspectionInsets, ...(scenePresentation ?? {
    // Your own room shows every shelf you've added; in someone else's, only the ones with something on them.
    games: collection, activeMediaType: mediaType, onlyFilledShelves: !!roomOwnerId && !ownRoom, selectedId, inspectedId, face: boxFace,
    onSelect: select, onDismiss: dismiss, onRemove: remove, canRemove: ownRoom,
    overview, interactive: shelfRoute && !overview && !showForm, onTravelChange: setTravelling,
    // While customising, the room is framed beside the panel and can be zoomed and panned.
    ...(editingDesign ? { overviewInsets: sceneInsets ?? undefined, explore: true } : sceneInsets ? { overviewInsets: sceneInsets } : {}),
  }) };
  const { passage, scene, onLoadingChange } = useRoomPassage(roomOwnerId ?? 'communal', live);
  const destination = !roomOwnerId ? 'The communal shelf' : ownRoom ? 'Your room' : `${members.find(member => member.id === roomOwnerId)?.name ?? 'A friend'}’s room`;

  return <div className="room-world" data-passage={passage} aria-label={shelfRoute && pathname !== '/collection' ? 'A member’s room' : 'The communal room'}>
    <div className="scene-wrap">
      <SceneBoundary onError={() => changeView('2d')} fallback={<p className="scene-fallback-message">The room couldn’t load. Your recommendations are still available in the accessible shelf.</p>}>
        <ShelfScene {...scene} onLoadingChange={onLoadingChange} />
      </SceneBoundary>
    </div>
    <div className="room-passage" aria-hidden="true"><span>{destination}</span></div>
  </div>;
}
