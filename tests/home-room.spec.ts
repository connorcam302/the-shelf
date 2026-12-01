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
  // The camera departs before it reaches the overview; software rendering stretches the journey.
  await expect(scene).toHaveAttribute('data-camera-phase', 'overview', { timeout: 15000 });
  // The month panel pops over the home room: the URL and the scene stay put.
  await page.getByRole('button', { name: `Join ${previewMonth}’s games draw` }).click();
  await expect(page.locator('#room-panel-title')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Leave the games draw' })).toBeVisible();
  await expect(page).toHaveURL('/');
  await expect(scene).toHaveAttribute('data-camera-phase', 'overview');
  expect(await canvas!.evaluate(element => element === document.querySelector('canvas'))).toBe(true);
  // Joining is saved: after a reload the call to action says so and the panel still shows it.
  await page.reload();
  await page.getByRole('button', { name: `You’re in. See ${previewMonth}’s draws` }).click();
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
