'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useClub } from './club-provider';
import { SceneBoundary, ShelfScene } from './club-scene';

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
  const { collection, mediaType, selectedId, setSelectedId, inspectedId, setInspectedId, boxFace, setBoxFace, setTravelling, showForm, ownRoom, removeNomination, scenePresentation, changeView, labels, roomDesign, editingDesign, sceneInsets } = useClub();
  const shelfRoute = pathname === '/collection' || pathname === '/room' || pathname.startsWith('/room/');
  const dismiss = useCallback(() => {
    setInspectedId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.collection-toggle')?.focus({ preventScroll: true }));
  }, [setInspectedId]);
  const select = useCallback((id: string) => {
    setSelectedId(id); setInspectedId(id); setBoxFace('back');
  }, [setSelectedId, setInspectedId, setBoxFace]);
  const remove = useCallback((id: string) => {
    void removeNomination(id); setInspectedId(null);
    requestAnimationFrame(() => document.getElementById('undo-removal-button')?.focus({ preventScroll: true }));
  }, [removeNomination, setInspectedId]);

  useEffect(() => { setInspectedId(null); }, [pathname, showForm, !!editingDesign, setInspectedId]);

  // While a reveal's back is being read on a phone, the month panel shrinks to its
  // controls (see .is-reading-back), so the case can use the height it frees.
  const readingBack = !!scenePresentation?.inspectedId && scenePresentation.face === 'back';
  const inspectionInsets = useMemo<readonly [number, number, number, number]>(() => mobile
    ? [128, 12, scenePresentation ? (readingBack ? 160 : 330) : 148, 12]
    : [162, 28, 148, scenePresentation ? 416 : 28], [mobile, !!scenePresentation, readingBack]);

  return <div className="room-world" aria-label={shelfRoute && pathname !== '/collection' ? 'A member’s room' : 'The communal room'}>
    <div className="scene-wrap">
      <SceneBoundary onError={() => changeView('2d')} fallback={<p className="scene-fallback-message">The room couldn’t load. Your recommendations are still available in the accessible shelf.</p>}>
        <ShelfScene labels={labels} design={roomDesign} {...(scenePresentation ?? {
          games: collection, activeMediaType: mediaType, selectedId, inspectedId, face: boxFace,
          onSelect: select, onDismiss: dismiss, onRemove: remove, canRemove: ownRoom,
          overview: pathname === '/' || !!editingDesign, interactive: shelfRoute && !showForm && !editingDesign, onTravelChange: setTravelling,
          // While customising, the room is framed beside the panel and can be zoomed and panned.
          ...(editingDesign ? { overviewInsets: sceneInsets ?? undefined, explore: true } : {}),
        })} inspectionInsets={inspectionInsets} />
      </SceneBoundary>
    </div>
  </div>;
}
