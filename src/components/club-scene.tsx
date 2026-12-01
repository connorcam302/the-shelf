'use client';

import dynamic from 'next/dynamic';
import { Component, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { MEDIA_TYPES, mediaTypeOf } from '@/lib/media';import { useClub } from './club-provider';
import type { ShelfProps } from './shelf-scene';
import SceneLoading from './scene-loading';

export const ShelfScene = dynamic(() => import('./shelf-scene'), {
  ssr: false,
  loading: () => <SceneLoading />,
});

export class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError?.(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}


/**
 * Route-owned choreography drives the shell's existing room instead of a second canvas.
 * It is only staged on the communal shelf (see YourItem): it shows the draw's own picks
 * on that draw's shelf, so the teased cases are the ones in the scene.
 */
export function RoomPresentation(props: ShelfProps) {
  const { setScenePresentation, draws, labels } = useClub();
  const { games, selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady } = props;
  const type = mediaTypeOf(games.find(item => item.id === selectedId) ?? games[0] ?? { mediaType: 'game' });
  const shown = useMemo(() => [...MEDIA_TYPES.filter(other => other !== type).flatMap(other => draws[other].picks), ...games], [draws, games, type]);
  useLayoutEffect(() => {
    setScenePresentation({ games: shown, activeMediaType: type,selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady, labels });
    return () => setScenePresentation(null);
  }, [setScenePresentation, shown, type, selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady, labels]);
  return null;
}
