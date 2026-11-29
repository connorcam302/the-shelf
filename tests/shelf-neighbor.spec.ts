import { expect, test, type Page } from '@playwright/test';

// In the 3D room the title index lives behind "Find a title", which closes
// again whenever a title is chosen.
async function openTitleIndex(page: Page) {
  const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const browse = page.locator('.collection-browse details');
  if (await browse.getAttribute('open') === null) await page.locator('.collection-browse summary').click();
}

test('the right neighbor leans into a viewed case gap and restores its original lean', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/collection');
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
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
  await expect.poll(() => lean('firewatch')).toBeCloseTo(0, 2);
  await select('Outer Wilds');
  await expect(page.getByRole('article', { name: 'Outer Wilds box details' })).toBeVisible();
  await expect.poll(() => lean('firewatch')).toBeGreaterThan(0.1);
  await page.locator('.scene-wrap canvas').screenshot({ path: '.impeccable/review/gap-neighbor-lean.png' });
  await page.keyboard.press('Escape');
  await expect.poll(() => lean('firewatch')).toBeCloseTo(0, 2);
  await select('Hyper Light Drifter');
  await expect.poll(() => lean('sea-of-stars')).toBeGreaterThan(0.29);
  // Selecting the adjacent case restores the former neighbor, which is now inspected.
  await select('Sea of Stars');
  await expect(page.getByRole('article', { name: 'Sea of Stars box details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => lean('sea-of-stars')).toBeCloseTo(0.19, 2);
  // The final case on the upper row must not tilt the first case on the lower row.
  await select('OMORI');
  await expect(page.getByRole('article', { name: 'OMORI box details' })).toBeVisible();
  await expect.poll(() => lean('chicory')).toBeCloseTo(0, 2);
});
