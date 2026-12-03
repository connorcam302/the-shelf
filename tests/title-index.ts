import type { Page } from '@playwright/test';

// The title index lives behind "Find a title", which closes again whenever a
// title is chosen. Safe to call when the index is already open.
export async function openTitleIndex(page: Page) {
  const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
  await toggle.waitFor();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const browse = page.locator('.collection-browse details');
  await browse.waitFor();
  if (await browse.getAttribute('open') === null) await page.locator('.collection-browse summary').click();
}
