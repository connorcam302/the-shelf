'use client';

import Link from 'next/link';
import type { ComponentProps, ComponentType } from 'react';
import { useClub } from './club-provider';
import DrawsPage from './draws-page';
import MembersPage from './members-page';
import { ROOM_PANELS, isPlainClick, type RoomPanelId } from '@/lib/room-panels';

/** What each panel shows; the shell renders it in the room and its route renders it otherwise. */
export const PANEL_CONTENT: Record<RoomPanelId, ComponentType> = { draws: DrawsPage, members: MembersPage };

/** A link to a panel: pops it over the room in 3D, and is an ordinary link to its route otherwise. */
export function PanelLink({ panel, onClick, ...props }: { panel: RoomPanelId } & Omit<ComponentProps<typeof Link>, 'href'>) {
  const { view, openPanel } = useClub();
  return <Link {...props} href={ROOM_PANELS[panel].href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || view !== '3d' || !isPlainClick(event)) return;
    event.preventDefault();
    openPanel(panel);
  }} />;
}
