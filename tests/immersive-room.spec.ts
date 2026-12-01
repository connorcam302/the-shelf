import { expect, test } from '@playwright/test';
import { startWithMyDemoGames } from './demo-shelf';

// These specs start with your two sample games on your shelf; a fresh preview has none.
test.beforeEach(({ page }) => startWithMyDemoGames(page));

test('one full-screen room persists through panels and the monthly reveal', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/room');
  await expect(page.getByRole('heading', { name: 'The shelf', exact: true })).toHaveCount(1);
  const scene = page.locator('.room-world [data-shelf-layout]');
  await expect(scene).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  const canvas = await page.locator('.room-world canvas').elementHandle();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page.locator('#room-panel-title')).toBeFocused();
  expect(await canvas!.evaluate(element => element === document.querySelector('canvas'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/collection');
  // Firewatch is on your own shelf, in your room.
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page).toHaveURL('/room');
  await page.getByRole('button', { name: 'Find a title', exact: true }).click();
  await expect(page.getByLabel('Find a game', { exact: true })).toBeFocused();
  await page.getByLabel('Find a game', { exact: true }).fill('Firewatch');
  await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Firewatch box details', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Find a title', exact: true })).toBeFocused();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Draws', exact: true }).click();
  await page.getByRole('button', { name: 'Join the draw', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
  const unwrap = page.getByRole('button', { name: 'Unwrap your game', exact: true });
  await expect(unwrap).toBeEnabled({ timeout: 60_000 });
  await unwrap.click();
  await page.getByRole('button', { name: 'Skip animation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show back', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show back', exact: true }).click();
  await expect(scene).toHaveAttribute('aria-busy', 'false');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/draws');
  await expect(page.getByRole('button', { name: 'Show your game', exact: true })).toBeVisible();
  expect(await canvas!.evaluate(element => element === document.querySelector('canvas'))).toBe(true);
  await expect(page.locator('canvas')).toHaveCount(1);
});

test('phones use the room by default and retain scrollable panels', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/members');
  await expect(page.locator('.room-world [data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.locator('.room-panel')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a game', exact: true })).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toBeVisible();
  await page.getByLabel('Why you love it').fill('A draft kept while moving through the room.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Continue recommendation', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveCount(0);
  await expect(page.locator('.room-world')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
