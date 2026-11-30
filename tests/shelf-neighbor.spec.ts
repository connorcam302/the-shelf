import { expect, test } from '@playwright/test';
import { openTitleIndex } from './title-index';

test('the right neighbor leans into a viewed case gap and restores its original lean', async ({ page }) => {
  test.setTimeout(90_000);
  // Maya's 21 games: two rows of 11 and 10, each ending in leaning cases.
  await page.goto('/room/maya');
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  const lean = async (id: string) => page.locator(`.box-back[data-game-id="${id}"]`).evaluate(element => {
    const transform = (element.parentElement?.parentElement as HTMLElement)?.style.transform || '';
    const values = transform.match(/matrix3d\(([^)]+)\)/)?.[1].split(',').map(Number);
    return values ? Math.atan2(values[4], -values[5]) : NaN;
  });
  const select = async (title: string) => {
    await openTitleIndex(page);
    await page.locator('.game-index').getByRole('button', { name: title, exact: true }).click();
  };
  await expect.poll(() => lean('spiritfarer')).toBeCloseTo(0, 2);
  await select('A Short Hike');
  await expect(page.getByRole('article', { name: 'A Short Hike box details' })).toBeVisible();
  await expect.poll(() => lean('spiritfarer')).toBeGreaterThan(0.1);
  await page.locator('.scene-wrap canvas').screenshot({ path: '.impeccable/review/gap-neighbor-lean.png' });
  await page.keyboard.press('Escape');
  await expect.poll(() => lean('spiritfarer')).toBeCloseTo(0, 2);
  await select('Portal 2');
  await expect.poll(() => lean('baba-is-you')).toBeGreaterThan(0.29);
  // Selecting the adjacent case restores the former neighbor, which is now inspected.
  await select('Baba Is You');
  await expect(page.getByRole('article', { name: 'Baba Is You box details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => lean('baba-is-you')).toBeCloseTo(0.19, 2);
  // The final case on the upper row must not tilt the first case on the lower row.
  await select('Chicory: A Colorful Tale');
  await expect(page.getByRole('article', { name: 'Chicory: A Colorful Tale box details' })).toBeVisible();
  await expect.poll(() => lean('coffee-talk')).toBeCloseTo(0, 2);
});
