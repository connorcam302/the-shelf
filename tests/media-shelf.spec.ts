import { expect, test } from '@playwright/test';
import { inspectTitle } from './inspect';
import { enterShelf, openTitleIndex } from './title-index';
import { demoGames } from '../src/lib/club';
import { clickCaseSpine } from './scene-click';
import { MEDIA_UNITS, mediaTypeOf, upgradeMediaCollection } from '../src/lib/media';
import { startWithMyDemoGames } from './demo-shelf';

// These specs start with your two sample games on your shelf; a fresh preview has none.
test.beforeEach(({ page }) => startWithMyDemoGames(page));

// Maya's room: her shelves start with Arrival (films) and Dummy (albums).
const mayas = (type: string) => upgradeMediaCollection(demoGames).filter(item => item.contributorId === 'maya' && mediaTypeOf(item) === type).length;

test('one scene travels through all three units and inspects film and album backs', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/room/maya');
  const scene = page.locator('.scene-wrap [data-unit-count="3"]');
  await expect(scene).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  const canvas = await page.locator('.scene-wrap canvas').elementHandle();
  const room = (await page.locator('.shelf-room').boundingBox())!;
  for (const button of await page.getByRole('navigation', { name: 'Shelving units' }).getByRole('button').all()) {
    const bounds = (await button.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(room.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(room.x + room.width);
    expect(bounds.y).toBeGreaterThanOrEqual(room.y);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(room.y + room.height);
  }
  await page.getByRole('button', { name: 'Next: Films', exact: true }).click();
  // The journey advances by clamped frame deltas, so software rendering under load stretches it.
  const phase = { timeout: 20_000 };
  await expect(scene).toHaveAttribute('data-camera-phase', 'zoom-out', phase);
  await expect.poll(async () => Number(await scene.getAttribute('data-camera-zoom')), phase).toBeLessThan(0.9);
  await expect(scene).toHaveAttribute('data-camera-phase', 'pan', phase);
  expect(Number(await scene.getAttribute('data-camera-zoom'))).toBeCloseTo(0.66);
  await expect(scene).toHaveAttribute('data-camera-phase', 'zoom-in', phase);
  expect(Number(await scene.getAttribute('data-camera-x'))).toBe(MEDIA_UNITS.film.x);
  await expect(scene).toHaveAttribute('data-camera-phase', 'settled', phase);
  await expect(page.locator('.game-index button')).toHaveCount(mayas('film'));
  await clickCaseSpine(page, { type: 'film', count: mayas('film'), unitX: MEDIA_UNITS.film.x });
  const film = page.getByRole('article', { name: 'Arrival box details', exact: true });
  await expect(film).toBeVisible();
  await expect(film).toContainText('Denis Villeneuve');
  await expect(film).toContainText('116 min');
  await page.getByRole('button', { name: 'Next: Music', exact: true }).click();
  await expect(scene).toHaveAttribute('data-camera-x', String(MEDIA_UNITS.music.x), { timeout: 15_000 });
  await expect(scene).toHaveAttribute('data-camera-phase', 'settled', phase);
  await clickCaseSpine(page, { type: 'music', count: mayas('music'), unitX: MEDIA_UNITS.music.x });
  const album = page.getByRole('article', { name: 'Dummy box details', exact: true });
  await expect(album).toBeVisible();
  await expect(album).toContainText('Portishead');
  await page.keyboard.press('Escape');
  await expect(album).toBeHidden();
  await page.getByRole('button', { name: 'Next: Games', exact: true }).click();
  await expect(scene).toHaveAttribute('data-camera-x', '0', { timeout: 15_000 });
  await expect(scene).toHaveAttribute('data-camera-phase', 'settled');
  expect(await canvas?.evaluate(element => element === document.querySelector('.scene-wrap canvas'))).toBe(true);
  expect(errors).toEqual([]);
});

test('film and music drafts stay separate, save correctly, and survive a reload', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await enterShelf(page);
  const units = page.getByRole('navigation', { name: 'Shelving units' });
  await units.getByRole('button', { name: /^Films/ }).click();
  await page.getByRole('button', { name: 'Add a film', exact: true }).click();
  await page.getByLabel('Film title', { exact: true }).fill('My film');
  await page.getByLabel('Director', { exact: true }).fill('Film director');
  await page.getByLabel('Runtime (minutes)', { exact: true }).fill('118');
  await page.getByLabel('Why you love it').fill('A film worth sharing.');
  await units.getByRole('button', { name: /^Music/ }).click();
  await expect(page.getByLabel('Album title', { exact: true })).toHaveValue('');
  await page.getByLabel('Album title', { exact: true }).fill('My album');
  await page.getByLabel('Artist', { exact: true }).fill('Album artist');
  await page.getByLabel('Album length (minutes)', { exact: true }).fill('43');
  await page.getByLabel('Why you love it').fill('An album for a quiet evening.');
  await units.getByRole('button', { name: /^Films/ }).click();
  await expect(page.getByLabel('Film title', { exact: true })).toHaveValue('My film');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(await inspectTitle(page, 'My film')).toContainText('118 min');
  await page.keyboard.press('Escape');
  await units.getByRole('button', { name: /^Music/ }).click();
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  await expect(page.getByLabel('Album title', { exact: true })).toHaveValue('My album');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await page.reload();
  await enterShelf(page);
  await units.getByRole('button', { name: /^Music/ }).click();
  const album = await inspectTitle(page, 'My album');
  await expect(album).toContainText('43 min');
  // The album back keeps settling in the scene, so Playwright never sees it as stable.
  await album.getByRole('button', { name: 'Take off shelf', exact: true }).click({ force: true });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await openTitleIndex(page);
  await expect(page.locator('.game-index').getByRole('button', { name: 'My album', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await units.getByRole('button', { name: /^Films/ }).click();
  await openTitleIndex(page);
  await expect(page.locator('.game-index').getByRole('button', { name: 'My film', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
