import { expect, type Page } from '@playwright/test';
import { openTitleIndex } from './title-index';

/** The printed back of the case being read in the room: its title, recommendation and Take off shelf. */
export const inspectedBack = (page: Page) => page.locator('.box-back[aria-hidden="false"]');

/** Every case on the shelf showing, counted by the backs the room mounts for them. */
export const shelfCases = (page: Page, type: 'game' | 'film' | 'music' = 'game') => page.locator(`.box-back.media-${type}`);

/** Picks a title from Find a title and waits for its case to come forward with its back showing. */
export async function inspectTitle(page: Page, title: string) {
  await openTitleIndex(page);
  await page.locator('.game-index').getByRole('button', { name: title, exact: true }).click();
  const back = inspectedBack(page);
  await expect(back.getByRole('heading', { name: title, exact: true })).toBeVisible({ timeout: 15_000 });
  return back;
}
