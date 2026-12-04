'use client';

import Link from 'next/link';
import type { ComponentProps, ComponentType } from 'react';
import { useClub } from './club-provider';
import DrawsPage from './draws-page';
import DrawnPage from './drawn-page';
import MembersPage from './members-page';
import { ROOM_PANELS, isPlainClick, type RoomPanelId } from '@/lib/room-panels';

/** What each panel shows; the shell pops it over the room, and its route shows it for direct links. */
export const PANEL_CONTENT: Record<RoomPanelId, ComponentType> = { draws: DrawsPage, members: MembersPage, drawn: DrawnPage };

/** A link to a panel: pops it over the room; modified clicks (new tab) follow its route. */
export function PanelLink({ panel, onClick, ...props }: { panel: RoomPanelId } & Omit<ComponentProps<typeof Link>, 'href'>) {
  const { openPanel } = useClub();
  return <Link {...props} href={ROOM_PANELS[panel].href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || !isPlainClick(event)) return;
    event.preventDefault();
    openPanel(panel);
  }} />;
}
