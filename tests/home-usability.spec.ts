import { expect, test } from '@playwright/test';
import { demoGames } from '../src/lib/club';
import { enterShelf, openTitleIndex } from './title-index';
import { inspectTitle, shelfCases } from './inspect';
import { startWithMyDemoGames } from './demo-shelf';

// These specs start with your two sample games on your shelf; a fresh preview has none.
test.beforeEach(({ page }) => startWithMyDemoGames(page));

const key = 'game-shelf-demo-v1';
// Your own room: two games, Outer Wilds and Firewatch.
const myGames = demoGames.filter(game => game.contributorId === 'you');
const mayasGames = demoGames.filter(game => game.contributorId === 'maya');
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await enterShelf(page);
  await expect(shelfCases(page)).toHaveCount(myGames.length, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).not.toBeNull();
});

test('collection search and contributor filter narrow a collapsed keyboard index', async ({ page }) => {
  await page.goto('/room/maya');
  await enterShelf(page);
  await expect(shelfCases(page)).toHaveCount(mayasGames.length, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Find a title', exact: true }).click();
  await expect(page.locator('.collection-browse details')).not.toHaveAttribute('open');
  await page.getByLabel('Find a game', { exact: true }).fill('hike');
  await expect(page.locator('.game-index button')).toHaveCount(1);
  await page.getByLabel('Recommended by').selectOption('sam');
  await expect(page.getByText('No titles match. Try another title or clear the filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(mayasGames.length);
  await expect(page.locator('.game-index button[tabindex="0"]')).toHaveCount(1);
  const first = page.locator('.game-index button[tabindex="0"]');
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.game-index button[tabindex="0"]')).toBeFocused();
  await expect(page.locator('.game-index button[tabindex="0"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.sr-only[role="status"][aria-atomic="true"]')).toContainText(`${mayasGames[1].title} selected`);
});

test('draft fields survive browsing, Escape, and route changes; explicit discard clears them', async ({ page }) => {
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await page.getByLabel('Game title', { exact: true }).fill('My recommendation');
  await page.getByLabel('Why you love it').fill('Keep this personal note.');
  await page.getByLabel('Approximate playtime (hours)').fill('7');
  await page.getByRole('checkbox', { name: 'Xbox', exact: true }).check();
  // Browsing to a title closes the form; the draft waits for you.
  await openTitleIndex(page);
  await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  await expect(page.getByLabel('Why you love it')).toHaveValue('Keep this personal note.');
  await expect(page.getByLabel('Approximate playtime (hours)')).toHaveValue('7');
  await expect(page.getByRole('checkbox', { name: 'Xbox', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Continue recommendation', exact: true })).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'Members', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toHaveValue('My recommendation');
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Why you love it')).toHaveValue('');
});

test('retained uploaded artwork is submitted after the form is closed and reopened', async ({ page }) => {
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Artwork keeper');
  await page.getByLabel('Why you love it').fill('My uploaded recommendation.');
  await page.locator('input[name="cover"]').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6gAAAABJRU5ErkJggg==', 'base64') });
  await page.getByRole('button', { name: 'Close submission form' }).click();
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  await expect(page.getByText('Retained box art: cover.png')).toBeVisible();
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.find((g: { title: string }) => g.title === 'Artwork keeper')?.cover, key)).toMatch(/^data:image\/png;base64,/);
});

test('Undo in the notice restores a full nomination, and the notice goes by itself', async ({ page }) => {
  await (await inspectTitle(page, 'Outer Wilds')).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await expect(shelfCases(page)).toHaveCount(myGames.length - 1);
  await expect(page.getByRole('status').filter({ hasText: 'Outer Wilds was taken off your shelf.' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(shelfCases(page)).toHaveCount(myGames.length);
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.find((g: { id: string }) => g.id === 'outer-wilds'), key)).toEqual(demoGames[0]);
  // Only the latest removal can be undone, and only while its notice shows.
  await (await inspectTitle(page, 'Outer Wilds')).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await (await inspectTitle(page, 'Firewatch')).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(shelfCases(page)).toHaveCount(myGames.length - 1);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect(page.locator('.notification-body')).toHaveCount(0, { timeout: 15000 });
});

test('a completed draw locks joining, keeps your shelf editable and links to the saved game', async ({ page }) => {
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await page.getByRole('button', { name: 'Join the draw', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New games draw', exact: true })).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add a game', exact: true })).toBeEnabled();
  await page.getByRole('link', { name: 'See your game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unwrap your game', exact: true })).toBeVisible();
});

test('on a phone a chosen title shows its recommendation and controls meet touch size', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const back = await inspectTitle(page, 'Firewatch');
  await expect(back).toContainText('A long walk in the woods');
  await page.keyboard.press('Escape');
  await openTitleIndex(page);
  const dimensions = await page.locator('.game-index button').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
  expect(dimensions.every(height => height >= 44)).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('Undo goes once something else is put on the shelf, so it cannot create a duplicate', async ({ page }) => {
  await (await inspectTitle(page, 'Outer Wilds')).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Outer Wilds');
  await page.getByLabel('Why you love it').fill('A replacement recommendation.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(page.getByText('Outer Wilds is on your shelf.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.filter((g: { title: string }) => g.title === 'Outer Wilds').length, key)).toBe(1);
});
