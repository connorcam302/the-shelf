import { expect, test } from '@playwright/test';
import { openTitleIndex } from './title-index';
import { startWithMyDemoGames } from './demo-shelf';

// These specs start with your two sample games on your shelf; a fresh preview has none.
test.beforeEach(({ page }) => startWithMyDemoGames(page));

test('camera follows page-wide mouse input after the shelf has settled', async ({ page }) => {
  test.setTimeout(60_000);
  // Your own room has Firewatch on its game shelf.
  await page.goto('/room');
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  const transform = () => page.locator('.scene-wrap .box-back').first().evaluate(element =>
    (element.parentElement?.parentElement?.parentElement as HTMLElement)?.style.transform || '');
  await expect.poll(transform).toContain('matrix3d');
  const cameraX = async () => Number((await transform()).match(/matrix3d\(([^)]+)\)/)?.[1].split(',')[12]);
  await page.mouse.move(page.viewportSize()!.width / 2, 20);
  await expect.poll(cameraX).toBe(0);
  const orientation = async () => (await transform()).match(/matrix3d\(([^)]+)\)/)![1].split(',').slice(0, 12).map(Number);
  const neutralOrientation = await orientation();
  const width = page.viewportSize()!.width;
  // Moving over the header must still pan the shelf below it.
  await page.mouse.move(20, 20);
  await expect.poll(cameraX, { timeout: 15_000 }).toBeGreaterThan(0.2);
  (await orientation()).forEach((value, index) => expect(value).toBeCloseTo(neutralOrientation[index], 10));
  await page.mouse.move(width - 20, 20);
  await expect.poll(cameraX, { timeout: 15_000 }).toBeLessThan(-0.2);
  (await orientation()).forEach((value, index) => expect(value).toBeCloseTo(neutralOrientation[index], 10));
  await page.screenshot({ path: '.impeccable/review/camera-page-wide.png', fullPage: true });
  await openTitleIndex(page);
  await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
  await expect(page.locator('.box-back[data-game-id="firewatch"]')).toBeVisible();
  const locked = await transform();
  await page.mouse.move(20, 20);
  await page.waitForTimeout(250);
  expect(await transform()).toBe(locked);
});
