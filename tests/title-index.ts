import type { Page } from '@playwright/test';

// The shelf picks 3D or Simple view after hydration (see ClubProvider). Mirror
// that rule so callers wait for the right control instead of racing the switch.
async function expects3d(page: Page) {
  return page.evaluate(() => {
    const saved = localStorage.getItem('game-shelf-view');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return !!document.createElement('canvas').getContext('webgl2') && !reduced && saved !== '2d';
  });
}

// In the 3D room the title index lives behind "Find a title", which closes
// again whenever a title is chosen. Simple view shows the panel directly.
// Safe to call when the index is already open.
export async function openTitleIndex(page: Page) {
  if (await expects3d(page)) {
    const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
    await toggle.waitFor();
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  }
  const browse = page.locator('.collection-browse details');
  await browse.waitFor();
  if (await browse.getAttribute('open') === null) await page.locator('.collection-browse summary').click();
}
