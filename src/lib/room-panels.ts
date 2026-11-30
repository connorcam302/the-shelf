/**
 * Panels that open over the 3D room: the one place a new panel is declared.
 *
 * In the room a panel pops over whatever scene is showing (Our people over a friend's
 * room, This month over the overview), so opening one never navigates or reloads the
 * scene behind it. Each panel still has its own route for direct links, new tabs and
 * the 2D view. Open them with `PanelLink` or `openPanel` from the club, never with a
 * plain `<Link href>` or `router.push` to the panel's route.
 */
export const ROOM_PANELS = {
  month: { href: '/month', title: 'This month', className: 'month-panel' },
  people: { href: '/people', title: 'Our people', className: 'people-panel' },
  history: { href: '/history', title: 'Past months', className: 'history-panel' },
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
