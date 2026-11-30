import { expect, test } from '@playwright/test';
import { previewMonth } from './preview-month';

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
  await page.getByRole('button', { name: `Join ${previewMonth}’s games draw` }).click();
  await expect(page).toHaveURL('/month');
  await expect(page.getByRole('button', { name: 'Leave the games draw' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Leave the games draw' })).toBeVisible();
});

test('reduced motion retains the whole collection and draw on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.home-mini-shelf')).toHaveCount(3);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Join ${previewMonth}’s games draw` })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('navigation', { name: 'Explore the shelves' }).getByRole('link', { name: 'Films' }).click();
  await expect(page.getByLabel('Find a film', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a film', exact: true })).toBeVisible();
});
