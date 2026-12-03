import { expect, test, type Page } from '@playwright/test';
import { demoGames } from '../src/lib/club';
import { clickCaseSpine } from './scene-click';
import { enterShelf, openTitleIndex } from './title-index';
import { inspectTitle, inspectedBack, shelfCases } from './inspect';
import { myFullGameShelf, startWithMyDemoGames } from './demo-shelf';

// These specs start with a games shelf full enough to join the draw: your two sample games
// (Outer Wilds, Firewatch) and test games up to the minimum. A fresh preview has none.
const myGames = myFullGameShelf;
test.beforeEach(({ page }) => startWithMyDemoGames(page, myGames));

const storageKey = 'game-shelf-demo-v1';
/** Reads a path such as 'draws.game.assignments' from the saved preview state. */
async function saved(page: Page, path: string) {
  return page.evaluate(({ key, path }) => path.split('.').reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part],
    JSON.parse(localStorage.getItem(key) || '{}')), { key: storageKey, path });
}
async function waitForSaved(page: Page, path: string, expected: unknown) {
  await expect.poll(() => saved(page, path)).toEqual(expected);
}

/** Clicks the half or whole star that gives this rating, as a person would. */
async function rateStars(page: Page, rating: string) {
  const radio = page.getByRole('radio', { name: rating, exact: true });
  await page.locator('label.star-hit', { has: radio }).click();
  await expect(radio).toBeChecked();
}

async function joinAndRunGamesDraw(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await page.getByRole('button', { name: 'Join the draw', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Leave the draw', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
}

test('shelves saved before rooms upgrade once and keep game-draw participation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const customGame = { ...demoGames[0], id: 'custom-recommendation', title: 'My own recommendation', cover: '' };
  const legacy = { games: [...demoGames.slice(1, 8), customGame], joined: true, assignments: [], revealed: false, progress: 'Not started', reflections: [] };
  // Replaces the beforeEach seed once; the tab's session flag keeps the upgraded save across the reload.
  await page.addInitScript(({ key, legacy }) => {
    if (sessionStorage.getItem('legacy-seeded')) return;
    localStorage.setItem(key, JSON.stringify(legacy));
    sessionStorage.setItem('legacy-seeded', '1');
  }, { key: storageKey, legacy });
  await page.goto('/room');
  await openTitleIndex(page);
  // Outer Wilds was removed before the upgrade; the custom game is still on the shelf.
  await expect(page.locator('.game-index').getByRole('button', { name: 'Outer Wilds', exact: true })).toHaveCount(0);
  await expect(page.locator('.game-index').getByRole('button', { name: customGame.title, exact: true })).toBeVisible();
  await waitForSaved(page, 'roomsVersion', 2);
  await expect.poll(() => saved(page, 'draws.game.participantIds')).toContain('you');
  await page.reload();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Leave the draw', exact: true })).toBeVisible();
});

test('your shelf, a games draw, the reveal, progress and notes survive reload', async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await openTitleIndex(page);
  await expect(page.getByRole('heading', { name: 'Your room' })).toBeVisible();
  await expect(page.locator('.game-index button')).toHaveCount(myGames.length);
  await inspectTitle(page, 'Firewatch');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
  await page.getByLabel('Game title', { exact: true }).fill('The Test Adventure');
  await expect(page.getByRole('checkbox', { name: 'PC', exact: true })).toBeChecked();
  await page.getByLabel('Approximate playtime (hours)').fill('7');
  await page.getByLabel('Why you love it').fill('An evening adventure with lovely little discoveries.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(myGames.length + 1);
  await expect(shelfCases(page)).toHaveCount(myGames.length + 1);
  await page.reload();
  await openTitleIndex(page);
  await expect(page.locator('.game-index button')).toHaveCount(myGames.length + 1);
  // Close Find a title: it stays open over the Draws panel otherwise.
  await page.keyboard.press('Escape');

  await joinAndRunGamesDraw(page);
  await waitForSaved(page, 'draws.game.status', 'drawn');
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const assignedTitle = await page.locator('.assignment-reveal h3').innerText();
  expect([...myGames.map(game => game.title), 'The Test Adventure']).not.toContain(assignedTitle);
  await page.getByRole('radio', { name: 'Playing', exact: true }).check();
  await expect(page.getByRole('heading', { name: 'How was it?' })).toHaveCount(0);
  await page.getByText('Private notes', { exact: true }).click();
  await page.getByLabel('Your note').fill('Found my first favourite moment.');
  await page.getByRole('button', { name: 'Save a note', exact: true }).click();
  await expect(page.locator('.reflection')).toContainText('Found my first favourite moment.');
  await waitForSaved(page, 'progress.game', 'Playing');
  await waitForSaved(page, 'notes.game', ['Found my first favourite moment.']);
  await page.reload();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toHaveText(assignedTitle);
  await expect(page.getByRole('radio', { name: 'Playing', exact: true })).toBeChecked();
  await expect(page.locator('.reflection')).toContainText('Found my first favourite moment.');
  await page.getByRole('button', { name: 'Open a draw', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start the draw…', exact: true })).toBeEnabled();
  await waitForSaved(page, 'draws.game.assignments', []);
});

test('finishing your game opens a rating and review that the club section shows', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await joinAndRunGamesDraw(page);
  await waitForSaved(page, 'draws.game.status', 'drawn');
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const assignedTitle = await page.locator('.assignment-reveal h3').innerText();

  await page.getByRole('radio', { name: 'Finished', exact: true }).check();
  const review = page.getByRole('heading', { name: 'How was it?' });
  await expect(review).toBeFocused();
  await expect(page.getByRole('button', { name: 'Save review', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Rate it', exact: false })).toBeVisible();
  await rateStars(page, '3.5 out of 5 stars');
  await page.getByLabel('Your review').fill('A slow start, then it clicked.');
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await waitForSaved(page, 'reviews.game.rating', 3.5);

  await expect(page.getByRole('heading', { name: 'Your review' })).toBeVisible();
  const clubReviews = page.getByRole('region', { name: 'What the club thought' });
  await expect(clubReviews).toContainText(`You on ${assignedTitle}`);
  await expect(clubReviews.getByRole('img', { name: '3.5 out of 5 stars' })).toBeVisible();
  await expect(clubReviews).toContainText('A slow start, then it clicked.');
  await expect(page.getByRole('button', { name: 'Rate it', exact: false })).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await rateStars(page, '5 out of 5 stars');
  await page.getByLabel('Contains spoilers', { exact: false }).check();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await waitForSaved(page, 'reviews.game.spoiler', true);
  await expect(clubReviews.getByText('Contains spoilers. Show the review')).toBeVisible();
  await expect(clubReviews.getByText('A slow start, then it clicked.')).toBeHidden();

  await page.reload();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Finished', exact: true })).toBeChecked();
  await expect(page.getByRole('region', { name: 'Your review' }).getByRole('img', { name: '5 out of 5 stars' })).toBeVisible();
});

test('an already-played assignment swaps for another game from the same person', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/draws');
  await page.getByRole('button', { name: 'Join the draw', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const first = await page.locator('.assignment-reveal h3').innerText();
  const fromLine = page.locator('.assignment-reveal p').filter({ hasText: /^From .+’s shelf/ });
  const from = /From (.+?)’s shelf/.exec(await fromLine.innerText())![1];
  await page.getByText('Already played it?', { exact: true }).click();
  const swap = page.getByRole('button', { name: /^Swap for another from / });
  await expect(swap).toBeDisabled();
  await page.getByLabel(`I’ve already played ${first}`).check();
  await swap.click();
  await expect(page.locator('.assignment-reveal h3')).not.toHaveText(first);
  await expect(fromLine).toContainText(`From ${from}’s shelf`);
  await expect(page.getByText(`Swapped. Here’s another game from ${from}.`, { exact: true })).toBeVisible();
  await expect.poll(() => saved(page, 'consumed.game')).toHaveLength(1);
});

test('an empty shelf can’t join that draw', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await openTitleIndex(page);
  test.setTimeout(60_000);
  for (const [index, { title }] of myGames.entries()) {
    // The back keeps settling in the scene, so Playwright never sees it as stable.
    await (await inspectTitle(page, title)).getByRole('button', { name: 'Take off shelf', exact: true }).click({ force: true });
    await expect(shelfCases(page)).toHaveCount(myGames.length - index - 1);
  }
  await openTitleIndex(page);
  await expect(page.locator('.game-index button')).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Join the draw', exact: true })).toBeDisabled();
  await expect(page.getByText('on your shelf in your room to join.')).toBeVisible();
});

test('game index supports keyboard selection and wrapping', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room/maya');
  await openTitleIndex(page);
  const index = page.locator('.game-index');
  const mayas = demoGames.filter(game => game.contributorId === 'maya');
  const [first, second] = [index.getByRole('button', { name: mayas[0].title, exact: true }), index.getByRole('button', { name: mayas[1].title, exact: true })];
  const last = index.getByRole('button', { name: mayas.at(-1)!.title, exact: true });
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('End');
  await expect(last).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  // Enter brings the chosen case forward to read.
  await page.keyboard.press('Enter');
  await expect(inspectedBack(page).getByRole('heading', { name: mayas[0].title, exact: true })).toBeVisible({ timeout: 15_000 });
  // A friend's room is for browsing: nothing can be taken off it.
  await expect(page.getByRole('button', { name: 'Take off shelf', exact: true })).toHaveCount(0);
});

test('reduced motion keeps the 3D room', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  await openTitleIndex(page);
  // Turning the preference on or off mid-visit never swaps the room out.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('.scene-wrap canvas')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.scene-wrap canvas')).toBeVisible();
  await expect(page.locator('.scene-fallback-message')).toHaveCount(0);
});

test('a browser without WebGL2 is told how to open the room', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext;
  });
  await page.goto('/collection');
  await expect(page.getByRole('alert').filter({ hasText: 'This browser can’t show the room.' })).toBeVisible();
  await expect(page.locator('.scene-wrap canvas')).toHaveCount(0);
  // Panels still open over it.
  await page.getByRole('navigation').getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
});

test('3D boxes come forward, show details on the back, flip, and return', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/room');
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.details-panel')).toHaveCount(0);
  // Every back is mounted before selection, rather than appearing after the spin.
  await expect(page.locator('.box-back.media-game')).toHaveCount(myGames.length);
  const back = page.locator('.box-back[data-game-id="firewatch"]');
  const preloadedBack = await back.elementHandle();
  await expect(back).toContainText('A long walk in the woods');
  await expect(back).toHaveCSS('background-image', /firewatch\.jpg/);
  await expect(back).toHaveAttribute('inert', '');
  await expect(page.locator('.scene-loading-overlay')).toBeHidden({ timeout: 30_000 });
  await enterShelf(page);
  await expect(page.locator('.scene-wrap [data-camera-phase]')).toHaveAttribute('data-camera-phase', 'settled', { timeout: 20_000 });
  // The title index stays closed here: its panel covers the left of the shelf.
  await clickCaseSpine(page, { type: 'game', count: myGames.length });
  await expect(page.getByRole('article', { name: 'Outer Wilds box details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('article')).toHaveCount(0);
  await openTitleIndex(page);
  const index = page.locator('.game-index');
  await index.getByRole('button', { name: 'Firewatch', exact: true }).click();
  await expect(back).toBeVisible();
  expect(await preloadedBack?.evaluate(element => element.isConnected)).toBe(true);
  await expect(back).toHaveAttribute('aria-hidden', 'false');
  await expect(back.getByRole('heading', { name: 'Firewatch' })).toBeVisible();
  await expect(back).toContainText('About 5 hours');
  await expect(back).toContainText('On your shelf');
  await page.getByRole('button', { name: 'Show cover', exact: true }).click();
  await expect(back).toBeHidden();
  expect(await preloadedBack?.evaluate(element => element.isConnected)).toBe(true);
  await page.getByRole('button', { name: 'Show back', exact: true }).click();
  await expect(back).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(back).toHaveAttribute('inert', '');
  await expect(back).toBeHidden();
  // Choosing a title closes the room's index, so focus returns to its toggle.
  await expect(page.getByRole('button', { name: 'Find a title', exact: true })).toBeFocused();
  await openTitleIndex(page);
  await index.getByRole('button', { name: 'Outer Wilds', exact: true }).click();
  const next = page.locator('.box-back[data-game-id="outer-wilds"]');
  await expect(next).toBeVisible();
  await next.getByRole('button', { name: 'Return to shelf', exact: true }).click();
  await expect(next).toBeHidden();
  await openTitleIndex(page);
  await index.getByRole('button', { name: 'Outer Wilds', exact: true }).click();
  await expect(next).toBeVisible();
  await next.getByRole('button', { name: 'Take off shelf', exact: true }).click();
  await openTitleIndex(page);
  await expect(index.getByRole('button', { name: 'Outer Wilds', exact: true })).toHaveCount(0);
  await expect(page.locator('.box-back.media-game')).toHaveCount(myGames.length - 1);
  await expect(page.getByRole('article')).toHaveCount(0);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('shelf, your room and the monthly draws fit without document overflow', async ({ page }) => {
    await page.goto('/collection');
    await openTitleIndex(page);
    await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveCount(0);
    const hasOverflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await expect.poll(hasOverflow).toBe(false);
    await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
    await expect(page).toHaveURL(/\/room(\/you)?$/, { timeout: 15_000 });
    await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
    await expect(page.getByLabel('Game title', { exact: true })).toBeVisible();
    await expect.poll(hasOverflow).toBe(false);
    await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Draws', exact: true })).toBeVisible();
    await expect.poll(hasOverflow).toBe(false);
  });
});

async function prepareAnimatedDraw(page: Page) {
  test.setTimeout(60_000);
  await page.goto('/collection');
  await joinAndRunGamesDraw(page);
  // The reveal is staged in the room's one scene; its controls stay in the month panel.
  await expect(page.locator('.monthly-reveal')).toBeVisible();
  await expect(page.locator('.room-world canvas')).toBeVisible({ timeout: 30_000 });
  const picks = await saved(page, 'draws.game.pickIds') as string[];
  await expect(page.locator('.room-world .box-back.media-game')).toHaveCount(picks.length);
  await expect(page.getByRole('button', { name: 'Unwrap your game', exact: true })).toBeEnabled({ timeout: 60_000 });
  const assignments = await saved(page, 'draws.game.assignments') as { recipientId: string; gameId: string }[];
  expect(assignments).toHaveLength(4);
  return assignments;
}

test('monthly reveal teases spine-out cases and reveals the saved assignment', async ({ page }) => {
  const assignments = await prepareAnimatedDraw(page);
  const winnerId = assignments.find(assignment => assignment.recipientId === 'you')!.gameId;
  const shelf = page.locator('.monthly-reveal');
  const scene = page.locator('.room-world [data-shelf-layout]');
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'idle');
  await expect(scene).toHaveAttribute('data-shelf-layout', 'spines');
  await shelf.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'anticipation');
  await expect.poll(() => scene.getAttribute('data-tease-id')).not.toBe('');
  const firstTease = await scene.getAttribute('data-tease-id');
  expect(firstTease).not.toBe(winnerId);
  await expect.poll(() => scene.getAttribute('data-tease-id')).not.toBe(firstTease);
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'complete', { timeout: 7000 });
  await expect(page.locator('.assignment-reveal h3')).toBeFocused();
  await expect(page.locator('.assignment-reveal h3')).toBeVisible();
  await waitForSaved(page, 'draws.game.assignments', assignments);
  await waitForSaved(page, 'unwrapped.game', true);
  await shelf.getByRole('button', { name: 'Show back', exact: true }).click();
  await expect(page.locator(`.room-world .box-back[data-game-id="${winnerId}"]`)).toBeVisible();
  await shelf.getByRole('button', { name: 'Show cover', exact: true }).click();
  await expect(page.locator(`.room-world .box-back[data-game-id="${winnerId}"]`)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(shelf.getByRole('button', { name: 'Show your game', exact: true })).toBeFocused();
});

test('skipping and leaving a reveal never rerolls the draw', async ({ page }) => {
  const assignments = await prepareAnimatedDraw(page);
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Common room', exact: true }).click();
  await expect(page.locator('.monthly-reveal')).toBeHidden();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  // Leaving mid-sequence normally returns to an unopened reveal, but a slow route
  // change can let the sequence finish first. Either way the saved draw must hold.
  const reveal = page.locator('.monthly-reveal');
  await expect(reveal).toHaveAttribute('data-reveal-phase', /^(idle|complete)$/);
  if (await reveal.getAttribute('data-reveal-phase') === 'idle') {
    await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
    await page.getByRole('button', { name: 'Skip animation', exact: true }).click();
  }
  await expect(reveal).toHaveAttribute('data-reveal-phase', 'complete');
  const title = await page.locator('.assignment-reveal h3').innerText();
  await waitForSaved(page, 'draws.game.assignments', assignments);
  await waitForSaved(page, 'unwrapped.game', true);
  await page.reload();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toHaveText(title);
  await expect(page.getByRole('button', { name: 'Unwrap your game', exact: true })).toHaveCount(0);
});

test('reduced-motion monthly draw reveals directly without the 3D sequence', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await joinAndRunGamesDraw(page);
  await expect(page.locator('.monthly-reveal')).toHaveCount(0);
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toBeVisible();
  // The room behind keeps its canvas; the reveal is never staged in it.
  await expect(page.locator('.monthly-reveal')).toHaveCount(0);
});

for (const [width, height] of [[390, 844], [320, 844], [375, 667]]) {
  test(`printed back text remains readable at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareAnimatedDraw(page);
    await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
    await page.getByRole('button', { name: 'Skip animation', exact: true }).click();
    await page.locator('.monthly-reveal').getByRole('button', { name: 'Show back', exact: true }).click();
    const back = page.locator('.room-world').getByRole('article');
    await expect(back).toBeVisible();
    await expect.poll(() => back.evaluate(element => {
      const scale = element.getBoundingClientRect().width / parseFloat(getComputedStyle(element).width);
      return parseFloat(getComputedStyle(element.querySelector('.box-back-meta')!).fontSize) * scale;
    })).toBeGreaterThanOrEqual(16);
    const region = back.locator('.box-back-content');
    await expect(region).toHaveAttribute('tabindex', '0');
    await region.focus();
    await page.keyboard.press('End');
    await expect.poll(() => region.evaluate(element => element.scrollTop + element.clientHeight >= element.scrollHeight - 2)).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.locator('.monthly-reveal').getByRole('button', { name: 'Show cover', exact: true }).click();
    await expect(back).toBeHidden();
  });
}

test('IGDB selection fills cover and platforms and persists the catalog ID', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/games?*', route => route.fulfill({ json: { games: [{ id: 123, title: 'Catalog Adventure', cover: '/covers/celeste.jpg', year: 2020, platforms: ['Switch'], platformNames: ['Nintendo Switch'] }] } }));
  await page.goto('/room');
  await openTitleIndex(page);
  await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Catalog');
  await page.getByRole('button', { name: /Catalog Adventure.*2020/ }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toHaveValue('Catalog Adventure');
  await expect(page.getByRole('checkbox', { name: 'Switch', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'PC', exact: true })).not.toBeChecked();
  await page.getByLabel('Why you love it').fill('A lovely adventure.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.find((g: { igdbId?: number }) => g.igdbId === 123), storageKey)).toMatchObject({ title: 'Catalog Adventure', cover: '/covers/celeste.jpg', platforms: ['Switch'] });
});

test('unavailable IGDB search still allows manual entry', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/games?*', route => route.fulfill({ status: 503, json: { error: 'Game search is not connected yet. You can still enter a game manually.' } }));
  await page.goto('/room');
  await openTitleIndex(page);
  await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Manual Adventure');
  await expect(page.locator('#game-search-status')).toContainText('not connected');
  await page.getByLabel('Why you love it').fill('Made by a friend.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(myGames.length + 1);
});
