import { expect, type Page } from '@playwright/test';
import type { Game } from '../src/lib/club';
import { MEDIA_UNITS, type MediaType } from '../src/lib/media';

// The browser-local preview saves everything under one key; these read it back the way
// tests/e2e.spec.ts does, so tests can check what the UI saved without a database.

export const storageKey = 'game-shelf-demo-v1';

/** Reads a path such as 'draws.game.assignments' from the saved preview state. */
export async function saved(page: Page, path: string) {
  return page.evaluate(({ key, path }) => path.split('.').reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part],
    JSON.parse(localStorage.getItem(key) || '{}')), { key: storageKey, path });
}
export async function waitForSaved(page: Page, path: string, expected: unknown) {
  await expect.poll(() => saved(page, path)).toEqual(expected);
}

export type SavedAssignment = { recipientId: string; contributorId: string; gameId: string };

/** The preview member's ("you") assignment in a drawn draw, and the item it points to. */
export async function myAssignment(page: Page, type: MediaType) {
  await expect.poll(() => saved(page, `draws.${type}.status`)).toBe('drawn');
  const assignments = await saved(page, `draws.${type}.assignments`) as SavedAssignment[];
  const games = await saved(page, 'games') as Game[];
  const mine = assignments.find(assignment => assignment.recipientId === 'you')!;
  return { assignment: mine, item: games.find(game => game.id === mine.gameId)!, assignments, games };
}

/** Picks a media type's draw on the month page. The button's name also carries its state. */
export async function chooseDraw(page: Page, type: MediaType) {
  await page.getByRole('navigation', { name: 'Choose a draw' }).getByRole('button', { name: new RegExp(`^${MEDIA_UNITS[type].label}`) }).click();
}

const noun = (type: MediaType) => MEDIA_UNITS[type].label.toLowerCase();
export const joinButton = (page: Page, type: MediaType) => page.getByRole('button', { name: `Join the ${noun(type)} draw`, exact: true });
export const leaveButton = (page: Page, type: MediaType) => page.getByRole('button', { name: `Leave the ${noun(type)} draw`, exact: true });
export const runButton = (page: Page, type: MediaType) => page.getByRole('button', { name: `Run the ${noun(type)} draw`, exact: true });
export const unwrapButton = (page: Page, type: MediaType) => page.getByRole('button', { name: `Unwrap your ${MEDIA_UNITS[type].singular}`, exact: true });

/** On the month page (2D): joins a draw, runs it and unwraps the preview member's item. */
export async function joinRunAndUnwrap(page: Page, type: MediaType) {
  await chooseDraw(page, type);
  await joinButton(page, type).click();
  await expect(leaveButton(page, type)).toBeVisible();
  await runButton(page, type).click();
  await unwrapButton(page, type).click();
  const result = await myAssignment(page, type);
  await expect(page.locator('.assignment-reveal h3')).toHaveText(result.item.title);
  return result;
}
