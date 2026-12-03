import { expect, test } from '@playwright/test';

test('the home room shows every shelf, enters the selected unit and keeps one canvas', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  const scene = page.locator('.room-world [data-shelf-layout]');
  await expect(scene).toHaveAttribute('aria-busy', 'false', { timeout: 60000 });
  await expect(scene).toHaveAttribute('data-camera-phase', 'overview');
  await expect(scene).toHaveAttribute('data-unit-count', '3');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Our games, films & music.');
  const canvas = await page.locator('canvas').elementHandle();
  await page.getByRole('navigation', { name: 'Explore the shelves' }).getByRole('link', { name: 'Music' }).click();
  await expect(page).toHaveURL('/collection');
  await expect(scene).toHaveAttribute('data-active-unit', 'music');
  await expect(scene).toHaveAttribute('data-camera-phase', 'settled', { timeout: 15000 });
  expect(await canvas!.evaluate(element => element === document.querySelector('canvas'))).toBe(true);
  await page.getByRole('link', { name: 'The Shelf home', exact: true }).click();
  await expect(scene).toHaveAttribute('data-camera-phase', 'overview');
  await page.getByRole('button', { name: 'Join the game swap' }).click();
  await expect(page).toHaveURL('/draws');
  await expect(page.getByRole('button', { name: 'Leave the draw' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Leave the draw' })).toBeVisible();
});

test('reduced motion keeps the room, its shelves and the swap on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Join the game swap' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('navigation', { name: 'Explore the shelves' }).getByRole('link', { name: 'Films' }).click();
  await page.getByRole('button', { name: 'Find a title', exact: true }).click();
  await expect(page.getByLabel('Find a film', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a film', exact: true })).toHaveCount(0);
});
