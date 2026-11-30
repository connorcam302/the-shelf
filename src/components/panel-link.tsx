'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';
import { useClub } from './club-provider';
import { ROOM_PANELS, isPlainClick, type RoomPanelId } from '@/lib/room-panels';

/**
 * A link to a panel: pops it over the room in 3D, and is an ordinary link to its route otherwise.
 * Kept apart from the panel registry so panel content can link to other panels without a cycle.
 */
export function PanelLink({ panel, onClick, ...props }: { panel: RoomPanelId } & Omit<ComponentProps<typeof Link>, 'href'>) {
  const { view, openPanel } = useClub();
  return <Link {...props} href={ROOM_PANELS[panel].href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || view !== '3d' || !isPlainClick(event)) return;
    event.preventDefault();
    openPanel(panel);
  }} />;
}
