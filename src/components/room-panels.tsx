'use client';

import type { ComponentType } from 'react';
import MonthPage from './month-page';
import PeoplePage from './people-page';
import HistoryPage from './history-page';
import type { RoomPanelId } from '@/lib/room-panels';

export { PanelLink } from './panel-link';

/** What each panel shows; the shell renders it in the room and its route renders it otherwise. */
export const PANEL_CONTENT: Record<RoomPanelId, ComponentType> = { month: MonthPage, people: PeoplePage, history: HistoryPage };
