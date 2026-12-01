import { expect, test } from '@playwright/test';
import { demoGames } from '../src/lib/club';
import { openTitleIndex } from './title-index';
import { previewMonth } from './preview-month';

const key = 'game-shelf-demo-v1';
// Your own room: two games, Outer Wilds and Firewatch.
const myGames = demoGames.filter(game => game.contributorId === 'you');
const mayasGames = demoGames.filter(game => game.contributorId === 'maya');
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await expect(page.locator('.game-case')).toHaveCount(myGames.length);
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).not.toBeNull();
});

test('collection search and contributor filter narrow a collapsed keyboard index', async ({ page }) => {
  await page.goto('/room/maya');
  await expect(page.locator('.game-case')).toHaveCount(mayasGames.length);
  await expect(page.locator('.collection-browse details')).not.toHaveAttribute('open');
  await expect(page.locator('.game-case[tabindex="0"]')).toHaveCount(1);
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
  await expect(page.getByRole('heading', { name: mayasGames[1].title, exact: true })).toBeVisible();
  await expect(page.locator('.sr-only[role="status"][aria-atomic="true"]')).toContainText(`${mayasGames[1].title} selected`);
});

test('draft fields survive browsing, Escape, and route changes; explicit discard clears them', async ({ page }) => {
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await page.getByLabel('Game title', { exact: true }).fill('My recommendation');
  await page.getByLabel('Why you love it').fill('Keep this personal note.');
  await page.getByLabel('Approximate playtime (hours)').fill('7');
  await page.getByRole('checkbox', { name: 'Xbox', exact: true }).check();
  await page.getByRole('button', { name: 'Select Firewatch', exact: true }).click();
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  await expect(page.getByLabel('Why you love it')).toHaveValue('Keep this personal note.');
  await expect(page.getByLabel('Approximate playtime (hours)')).toHaveValue('7');
  await expect(page.getByRole('checkbox', { name: 'Xbox', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Continue recommendation', exact: true })).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'Our people', exact: true }).click();
  // Wait for the route change to land: leaving your own room closes the form, so
  // reopening it before /people commits would be closed again as the route arrives.
  await expect(page).toHaveURL('/people');
  await page.getByRole('button', { name: 'Continue recommendation', exact: true }).click();
  // Continuing from someone else's page takes you back to your own room to finish.
  await expect(page).toHaveURL('/room');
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

test('Undo restores a full nomination after reload and can recover multiple removals', async ({ page }) => {
  await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await expect(page.locator('.game-case')).toHaveCount(myGames.length - 1);
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').removedNominations?.length, key)).toBe(1);
  await page.reload();
  await page.getByRole('button', { name: 'Undo removal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Outer Wilds', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.find((g: { id: string }) => g.id === 'outer-wilds'), key)).toEqual(demoGames[0]);
  await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Undo removal', exact: true }).click();
  await page.getByRole('button', { name: 'Undo removal', exact: true }).click();
  await expect(page.locator('.game-case')).toHaveCount(myGames.length);
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).not.toBeNull();
});

test('a completed draw locks joining, keeps your shelf editable and links to the saved game', async ({ page }) => {
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await page.getByRole('button', { name: 'Join the games draw', exact: true }).click();
  await page.getByRole('button', { name: 'Run the games draw', exact: true }).click();
  await expect(page.getByText(`${previewMonth}’s games draw is complete.`, { exact: true })).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add a game', exact: true })).toBeEnabled();
  await page.getByRole('link', { name: 'See your game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unwrap your game', exact: true })).toBeVisible();
});

test('phone recommendation link directs focus to details and controls meet touch size', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Select Firewatch', exact: true }).click();
  await expect(page.getByText('Tap a cover to choose a title')).toBeVisible();
  await page.getByRole('link', { name: 'Read Firewatch’s recommendation', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Firewatch', exact: true })).toBeFocused();
  await openTitleIndex(page);
  const dimensions = await page.locator('.game-index button').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
  expect(dimensions.every(height => height >= 44)).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('Undo does not create a duplicate when a removed title has been nominated again', async ({ page }) => {
  await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Outer Wilds');
  await page.getByLabel('Why you love it').fill('A replacement recommendation.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Undo removal', exact: true }).click();
  await expect(page.getByText('Outer Wilds is already on your shelf. The original recommendation is still kept for Undo.', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.filter((g: { title: string }) => g.title === 'Outer Wilds').length, key)).toBe(1);
});
