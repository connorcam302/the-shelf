import { expect, test } from '@playwright/test';
import { myDemoGames, startWithMyDemoGames } from './demo-shelf';

const scene = '.scene-wrap [data-unit-count="3"]';

test('titles the spine font can’t set still load the room, without asking a CDN for fonts', async ({ page }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => { if (request.url().includes('jsdelivr')) problems.push(request.url()); });
  // The second has MusicBrainz's typographic hyphen; the last has no cover, so its title is printed on the front too.
  const titles = ['Ōkami', 'Spider\u2010Man', '東京', 'Game 😀'];
  await startWithMyDemoGames(page, titles.map((title, index) => ({ ...myDemoGames[0], id: `unusual-${index}`, title, ...(index === 3 ? { cover: '' } : {}) })));
  await page.goto('/room/you');
  await expect(page.locator(scene)).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.locator('.scene-wrap canvas')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a cover that never arrives doesn’t hold the room behind its loader', async ({ page }) => {
  test.setTimeout(90_000);
  await startWithMyDemoGames(page);
  await page.route('**/covers/firewatch.jpg', () => { /* Never answered. */ });
  await page.goto('/room/you', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(scene)).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.locator('.scene-wrap canvas')).toBeVisible();
});
