import { expect, test } from '@playwright/test';
import { openTitleIndex } from './title-index';
import { startWithMyDemoGames } from './demo-shelf';

// These specs start with your two sample games on your shelf; a fresh preview has none.
test.beforeEach(({ page }) => startWithMyDemoGames(page));

test('scene progress waits for assets, fits phones, and completes with a missing cover', async ({ page }) => {
  test.setTimeout(90_000);
  let releaseCover!: () => void;
  let coverGate = new Promise<void>(resolve => { releaseCover = resolve; });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/covers/firewatch.jpg', async route => { await coverGate; await route.continue(); });
  await page.route('**/covers/outer-wilds.jpg', route => route.abort());
  try {
    await page.setViewportSize({ width: 1440, height: 1050 });
    // Your room: Firewatch's cover is held back and Outer Wilds' is missing.
    await page.goto('/room', { waitUntil: 'domcontentloaded' });
    const bar = page.getByRole('progressbar', { name: 'Loading the shelf' });
    await expect(bar).toBeVisible();
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(Number(await bar.getAttribute('aria-valuenow'))).toBeLessThan(100);
    await expect(page.locator('.scene-wrap canvas')).toBeHidden();
    await page.locator('.shelf-room').screenshot({ path: '.impeccable/review/scene-loading-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(bar).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.locator('.shelf-room').screenshot({ path: '.impeccable/review/scene-loading-mobile.png' });
    await page.setViewportSize({ width: 1440, height: 1050 });
    releaseCover();
    await expect(bar).toHaveCount(0, { timeout: 60_000 });
    await expect(page.locator('.scene-wrap canvas')).toBeVisible();
    await expect(page.locator('[data-shelf-layout]')).toHaveAttribute('aria-busy', 'false');
    await openTitleIndex(page);
    await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
    await expect(page.getByRole('article', { name: 'Firewatch box details' })).toBeVisible();
    // The reveal is staged in the room that is already loaded. Hold the cover
    // again: if the reveal waited on artwork a second time, Unwrap would stay disabled.
    coverGate = new Promise<void>(resolve => { releaseCover = resolve; });
    await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
    await page.getByRole('button', { name: 'Join the draw', exact: true }).click();
    await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
    await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
    const unwrap = page.getByRole('button', { name: 'Unwrap your game', exact: true });
    await expect(unwrap).toBeEnabled({ timeout: 30_000 });
    await expect(bar).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally { releaseCover(); }
});
