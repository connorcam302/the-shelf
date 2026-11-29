'use client';

import dynamic from 'next/dynamic';
import { Component, useLayoutEffect, type ReactNode } from 'react';
import { useClub } from './club-provider';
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


/** Route-owned choreography drives the shell's existing room instead of a second canvas. */
export function RoomPresentation(props: ShelfProps) {
  const { setScenePresentation, collection, labels } = useClub();
  const { games, selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady } = props;
  useLayoutEffect(() => {
    setScenePresentation({ games: collection, activeMediaType: 'game', selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady, labels });
    return () => setScenePresentation(null);
  }, [setScenePresentation, collection, games, selectedId, inspectedId, face, teasedId, interactive, onSelect, onDismiss, onRemove, canRemove, onReady, labels]);
  return null;
}
