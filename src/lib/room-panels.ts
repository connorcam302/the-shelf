/**
 * Panels that open over the 3D room: the one place a new panel is declared.
 *
 * In the room a panel pops over whatever scene is showing (Members over a friend's
 * room, Draws over the overview), so opening one never navigates or reloads the
 * scene behind it. Each panel still has its own route for direct links and new tabs.
 * Open them with `PanelLink` or `openPanel` from the club, never with a
 * plain `<Link href>` or `router.push` to the panel's route.
 */
export const ROOM_PANELS = {
  draws: { href: '/draws', title: 'Draws', className: 'draws-panel' },
  members: { href: '/members', title: 'Members', className: 'members-panel' },
  /** Everything a member was drawn, opened from the cases on top of their cabinets. */
  drawn: { href: '/drawn', title: 'Drawn', className: 'drawn-panel' },
} as const satisfies Record<string, { href: `/${string}`; title: string; className: string }>;

export type RoomPanelId = keyof typeof ROOM_PANELS;
export const ROOM_PANEL_IDS = Object.keys(ROOM_PANELS) as RoomPanelId[];

/** The panel a route renders on its own, if any. */
export function panelForPath(pathname: string): RoomPanelId | null {
  return ROOM_PANEL_IDS.find(id => ROOM_PANELS[id].href === pathname) ?? null;
}

/** Modified and middle clicks keep the browser's own link behaviour (new tab, new window). */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
