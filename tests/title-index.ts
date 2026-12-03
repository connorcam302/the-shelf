import { expect, type Page } from '@playwright/test';

type Unit = 'game' | 'film' | 'music';

/**
 * A member's room opens on the whole room; its floor labels take you up to a shelf.
 * Goes up to that shelf (games by default). Does nothing when a shelf is already showing.
 */
export async function enterShelf(page: Page, unit: Unit = 'game') {
  const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
  const shelves = page.locator('.room-shelves');
  await expect(toggle.or(shelves).first()).toBeVisible({ timeout: 30_000 });
  if (await toggle.isVisible()) return;
  await shelves.locator(`button[data-unit="${unit}"]`).click();
  await toggle.waitFor();
}

// The title index lives behind "Find a title", which closes again whenever a
// title is chosen. Safe to call when the index is already open, and from the
// whole-room view of a member's room (it goes up to the games shelf first).
export async function openTitleIndex(page: Page) {
  await enterShelf(page);
  const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const browse = page.locator('.collection-browse details');
  await browse.waitFor();
  if (await browse.getAttribute('open') === null) await page.locator('.collection-browse summary').click();
}
