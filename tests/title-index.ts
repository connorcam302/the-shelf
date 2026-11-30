import type { Page } from '@playwright/test';

// The shelf enters the room after hydration unless reduced motion or missing
// WebGL requires the automatic accessible fallback.
async function expects3d(page: Page) {
  return page.evaluate(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return !!document.createElement('canvas').getContext('webgl2') && !reduced;
  });
}

// In the 3D room the title index lives behind "Find a title", which closes
// again whenever a title is chosen. The accessible fallback shows it directly.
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
