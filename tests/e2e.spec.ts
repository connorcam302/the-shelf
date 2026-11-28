import { shelfLayout } from '../src/lib/shelf-layout';
import { expect, test, type Page } from '@playwright/test';
import { OrthographicCamera, Vector3 } from 'three';
import { demoGames, DEMO_SEED_VERSION } from '../src/lib/club';

const seedCount = demoGames.length;

const storageKey = 'game-shelf-demo-v1';
async function waitForSaved(page: Page, field: string, expected: unknown) {
  await expect.poll(async () => page.evaluate(({ key, field }) => {
    return JSON.parse(localStorage.getItem(key) || '{}')[field];
  }, { key: storageKey, field })).toEqual(expected);
}

test('existing shelves receive the larger collection once and retain saved activity', async ({ page }) => {
  const customGame = { ...demoGames[0], id: 'custom-recommendation', title: 'My own recommendation', cover: '' };
  const saved = {
    games: [...demoGames.slice(1, 8), customGame], joined: true,
    assignments: [{ recipientId: 'you', contributorId: 'maya', gameId: 'a-short-hike' }],
    revealed: true, progress: 'Playing', reflections: ['Keeping my old note.'],
  };
  await page.addInitScript(({ key, saved }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(saved));
    localStorage.setItem('game-shelf-view', '2d');
  }, { key: storageKey, saved });
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount);
  await expect(page.locator('.game-index').getByRole('button', { name: 'Outer Wilds', exact: true })).toHaveCount(0);
  await expect(page.locator('.game-index').getByRole('button', { name: customGame.title, exact: true })).toBeVisible();
  await waitForSaved(page, 'seedVersion', DEMO_SEED_VERSION);
  await waitForSaved(page, 'assignments', saved.assignments);
  await waitForSaved(page, 'progress', saved.progress);
  await waitForSaved(page, 'reflections', saved.reflections);
  await page.reload();
  if (await page.locator('.collection-browse summary').count()) await page.locator('.collection-browse summary').click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount);
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toHaveText('A Short Hike');
  await expect(page.getByLabel('How’s it going?')).toHaveValue('Playing');
  await expect(page.locator('.reflection')).toContainText(saved.reflections[0]);
});

test('nominations, monthly reveal, progress and notes survive reload', async ({ page }) => {
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await expect(page.getByRole('heading', { name: 'The shelf' })).toBeVisible();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount);
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: 'Firewatch', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
  await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
  await page.getByLabel('Game title', { exact: true }).fill('The Test Adventure');
  await expect(page.getByRole('checkbox', { name: 'PC', exact: true })).toBeChecked();
  await page.getByLabel('Approximate playtime (hours)').fill('7');
  await page.getByLabel('Why you love it').fill('An evening adventure with lovely little discoveries.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount + 1);
  await expect(page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: 'The Test Adventure' })).toBeVisible();
  await waitForSaved(page, 'joined', true);
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').games?.filter((item: { mediaType?: string }) => !item.mediaType || item.mediaType === 'game').length, storageKey)).toBe(seedCount + 1);
  await page.reload();
  if (await page.locator('.collection-browse summary').count()) await page.locator('.collection-browse summary').click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount + 1);
  await expect(page.getByRole('button', { name: 'You’re in for October', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await page.getByRole('button', { name: 'Run October’s draw', exact: true }).click();
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const assignedTitle = await page.locator('.assignment-reveal h3').innerText();
  expect(assignedTitle.length).toBeGreaterThan(0);
  expect(['Outer Wilds', 'Firewatch', 'The Test Adventure']).not.toContain(assignedTitle);
  await page.getByLabel('How’s it going?').selectOption('Playing');
  await page.getByLabel('Your playthrough note').fill('Found my first favourite moment.');
  await page.getByRole('button', { name: 'Save a note', exact: true }).click();
  await expect(page.locator('.reflection')).toContainText('Found my first favourite moment.');
  await waitForSaved(page, 'progress', 'Playing');
  await waitForSaved(page, 'reflections', ['Found my first favourite moment.']);
  await page.reload();
  if (await page.locator('.collection-browse summary').count()) await page.locator('.collection-browse summary').click();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toHaveText(assignedTitle);
  await expect(page.getByLabel('How’s it going?')).toHaveValue('Playing');
  await expect(page.locator('.reflection')).toContainText('Found my first favourite moment.');
  await page.getByRole('button', { name: 'Reset demo draw', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run October’s draw', exact: true })).toBeEnabled();
  await waitForSaved(page, 'assignments', []);
  await page.getByRole('navigation').getByRole('link', { name: 'The shelves', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount + 1);
  if (await page.locator('.collection-browse details').getAttribute('open') === null) await page.locator('.collection-browse summary').click();
  await expect(page.locator('.game-index').getByRole('button', { name: 'The Test Adventure', exact: true })).toBeVisible();
});

test('joining with no nominations prevents the draw', async ({ page }) => {
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
  for (const title of ['Outer Wilds', 'Firewatch']) {
    await page.locator('.game-index').getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('button', { name: 'Remove', exact: true }).click();
  }
  await expect(page.locator('.game-index button')).toHaveCount(seedCount - 2);
  await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run October’s draw', exact: true })).toBeDisabled();
  await expect(page.getByText('Add at least one recommendation before the draw.', { exact: true })).toBeVisible();
});

test('game index supports keyboard selection and wrapping', async ({ page }) => {
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
  const index = page.locator('.game-index');
  const outerWilds = index.getByRole('button', { name: 'Outer Wilds', exact: true });
  const firewatch = index.getByRole('button', { name: 'Firewatch', exact: true });
  const lastGame = index.getByRole('button', { name: demoGames.at(-1)!.title, exact: true });
  await outerWilds.focus();
  await page.keyboard.press('ArrowRight');
  await expect(firewatch).toBeFocused();
  await expect(firewatch).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: 'Firewatch', exact: true })).toBeVisible();
  await page.keyboard.press('End');
  await expect(lastGame).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(outerWilds).toBeFocused();
  await expect(outerWilds).toHaveAttribute('aria-pressed', 'true');
});

test('reduced motion uses the simple shelf on a desktop', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '3D shelf', exact: true })).toBeDisabled();
  await expect(page.locator('.simple-shelf')).toBeVisible();
  await expect(page.locator('.scene-wrap')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.getByRole('button', { name: '3D shelf', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '3D shelf', exact: true })).toBeDisabled();
  await expect(page.locator('.scene-wrap')).toHaveCount(0);
});

test('3D boxes come forward, show details on the back, flip, and return', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
  await expect(page.locator('.scene-wrap canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.details-panel')).toHaveCount(0);
  // Every back is mounted before selection, rather than appearing after the spin.
  await expect(page.locator('.box-back.media-game')).toHaveCount(seedCount);
  const back = page.locator('.box-back[data-game-id="firewatch"]');
  const preloadedBack = await back.elementHandle();
  await expect(back).toContainText('A long walk in the woods');
  await expect(back).toHaveCSS('background-image', /firewatch\.jpg/);
  await expect(back).toHaveAttribute('inert', '');
  const canvas = page.locator('.scene-wrap canvas');
  await expect(page.locator('.scene-loading-overlay')).toBeHidden({ timeout: 30_000 });
  await canvas.scrollIntoViewIfNeeded();
  // The preceding view-toggle click pans the page-wide pointer camera. Settle
  // it at neutral before projecting a particular narrow spine for raycasting.
  await page.mouse.move(page.viewportSize()!.width / 2, 20);
  await expect.poll(async () => {
    const transform = await back.evaluate(element => (element.parentElement?.parentElement?.parentElement as HTMLElement)?.style.transform || '');
    return Number(transform.match(/matrix3d\(([^)]+)\)/)?.[1].split(',')[12]);
  }, { timeout: 15_000 }).toBe(0);
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('The 3D canvas has no bounds.');
  const camera = new OrthographicCamera(-bounds.width / 2, bounds.width / 2, bounds.height / 2, -bounds.height / 2, 0.1, 40);
  camera.position.set(1.6, 4.4, 12);
  camera.zoom = Math.min(bounds.width / 10.8, bounds.height / 5.05);
  camera.lookAt(0, 1.83, 0);
  camera.updateMatrixWorld(); camera.updateProjectionMatrix();
  const columns = Math.max(4, Math.ceil(seedCount / 2));
  const { scale, placements } = shelfLayout(demoGames.length, 'game');
  const [x, y, z] = placements[0].position;
  const spine = new Vector3(x, y, z + 0.522 * scale).project(camera);
  await page.mouse.click(bounds.x + (spine.x + 1) * bounds.width / 2, bounds.y + (1 - spine.y) * bounds.height / 2);
  await expect(page.getByRole('article', { name: 'Outer Wilds box details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('article')).toHaveCount(0);
  const index = page.locator('.game-index');
  await index.getByRole('button', { name: 'Firewatch', exact: true }).click();
  await expect(back).toBeVisible();
  expect(await preloadedBack?.evaluate(element => element.isConnected)).toBe(true);
  await expect(back).toHaveAttribute('aria-hidden', 'false');
  await expect(back.getByRole('heading', { name: 'Firewatch' })).toBeVisible();
  await expect(back).toContainText('About 5 hours');
  await expect(back).toContainText('A long walk in the woods');
  await page.getByRole('button', { name: 'Show cover', exact: true }).click();
  await expect(back).toBeHidden();
  expect(await preloadedBack?.evaluate(element => element.isConnected)).toBe(true);
  await page.getByRole('button', { name: 'Show back', exact: true }).click();
  await expect(back).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(back).toHaveAttribute('inert', '');
  await expect(back).toBeHidden();
  await expect(index.getByRole('button', { name: 'Firewatch', exact: true })).toBeFocused();
  await index.getByRole('button', { name: 'Outer Wilds', exact: true }).click();
  const next = page.locator('.box-back[data-game-id="outer-wilds"]');
  await expect(next).toBeVisible();
  await next.getByRole('button', { name: 'Return to shelf', exact: true }).click();
  await expect(next).toBeHidden();
  await index.getByRole('button', { name: 'Outer Wilds', exact: true }).click();
  await expect(next).toBeVisible();
  await next.getByRole('button', { name: 'Remove nomination', exact: true }).click();
  await expect(index.getByRole('button', { name: 'Outer Wilds', exact: true })).toHaveCount(0);
  await expect(page.locator('.box-back.media-game')).toHaveCount(seedCount - 1);
  await expect(page.getByRole('article')).toHaveCount(0);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('shelf and monthly draw fit without document overflow', async ({ page }) => {
    await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
    await expect(page.getByRole('button', { name: 'Simple view', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.game-index button')).toHaveCount(seedCount);
    const hasOverflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await expect.poll(hasOverflow).toBe(false);
    await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
    await expect(page.getByLabel('Game title', { exact: true })).toBeVisible();
    await expect.poll(hasOverflow).toBe(false);
    await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'October’s game swap', exact: true })).toBeVisible();
    await expect.poll(hasOverflow).toBe(false);
  });
});

async function prepareAnimatedDraw(page: Page) {
  test.setTimeout(60_000);
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
  await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await page.getByRole('button', { name: 'Run October’s draw', exact: true }).click();
  await expect(page.locator('.monthly-reveal canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.monthly-reveal .box-back')).toHaveCount(seedCount);
  const assignments = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').assignments, storageKey);
  expect(assignments).toHaveLength(4);
  return assignments;
}

test('monthly reveal teases spine-out cases and reveals the saved assignment', async ({ page }) => {
  const assignments = await prepareAnimatedDraw(page);
  const winnerId = assignments.find((assignment: { recipientId: string }) => assignment.recipientId === 'you').gameId;
  const shelf = page.locator('.monthly-reveal');
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'idle');
  await expect(shelf.locator('[data-shelf-layout]')).toHaveAttribute('data-shelf-layout', 'spines');
  await shelf.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'anticipation');
  await expect.poll(() => shelf.locator('[data-tease-id]').getAttribute('data-tease-id')).not.toBe('');
  const firstTease = await shelf.locator('[data-tease-id]').getAttribute('data-tease-id');
  expect(firstTease).not.toBe(winnerId);
  await expect.poll(() => shelf.locator('[data-tease-id]').getAttribute('data-tease-id')).not.toBe(firstTease);
  await expect(shelf).toHaveAttribute('data-reveal-phase', 'complete', { timeout: 7000 });
  await expect(page.locator('.assignment-reveal h3')).toBeFocused();
  await expect(page.locator('.assignment-reveal h3')).toBeVisible();
  await waitForSaved(page, 'assignments', assignments);
  await waitForSaved(page, 'revealed', true);
  await shelf.getByRole('button', { name: 'Show back', exact: true }).click();
  await expect(shelf.locator(`.box-back[data-game-id="${winnerId}"]`)).toBeVisible();
  await shelf.getByRole('button', { name: 'Show cover', exact: true }).click();
  await expect(shelf.locator(`.box-back[data-game-id="${winnerId}"]`)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(shelf.getByRole('button', { name: 'Show your game', exact: true })).toBeFocused();
});

test('skipping and leaving a reveal never rerolls the draw', async ({ page }) => {
  const assignments = await prepareAnimatedDraw(page);
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'The shelves', exact: true }).click();
  await expect(page.locator('.monthly-reveal')).toBeHidden();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page.locator('.monthly-reveal')).toHaveAttribute('data-reveal-phase', 'idle');
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await page.getByRole('button', { name: 'Skip animation', exact: true }).click();
  await expect(page.locator('.monthly-reveal')).toHaveAttribute('data-reveal-phase', 'complete');
  const title = await page.locator('.assignment-reveal h3').innerText();
  await waitForSaved(page, 'assignments', assignments);
  await waitForSaved(page, 'revealed', true);
  await page.reload();
  if (await page.locator('.collection-browse summary').count()) await page.locator('.collection-browse summary').click();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toHaveText(title);
  await expect(page.getByRole('button', { name: 'Unwrap your game', exact: true })).toHaveCount(0);
});

test('reduced-motion monthly draw reveals directly without the 3D sequence', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await page.getByRole('button', { name: 'Run October’s draw', exact: true }).click();
  await expect(page.locator('.monthly-reveal')).toHaveCount(0);
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await expect(page.locator('.assignment-reveal h3')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
});

for (const width of [390, 320]) {
  test(`printed back text remains readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await prepareAnimatedDraw(page);
    await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
    await page.getByRole('button', { name: 'Skip animation', exact: true }).click();
    await page.locator('.monthly-reveal').getByRole('button', { name: 'Show back', exact: true }).click();
    const back = page.locator('.monthly-reveal').getByRole('article');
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
  await page.route('**/api/games?*', route => route.fulfill({ json: { games: [{ id: 123, title: 'Catalog Adventure', cover: '/covers/celeste.jpg', year: 2020, platforms: ['Switch'], platformNames: ['Nintendo Switch'] }] } }));
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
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
  await page.route('**/api/games?*', route => route.fulfill({ status: 503, json: { error: 'Game search is not connected yet. You can still enter a game manually.' } }));
  await page.goto('/collection');
  await page.locator('.collection-browse summary').click();
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
  await page.getByRole('button', { name: /^(Add a game|Continue recommendation)$/ }).click();
  await page.getByLabel('Game title', { exact: true }).fill('Manual Adventure');
  await expect(page.locator('#game-search-status')).toContainText('not connected');
  await page.getByLabel('Why you love it').fill('Made by a friend.');
  await page.getByRole('button', { name: 'Put it on the shelf', exact: true }).click();
  await expect(page.locator('.game-index button')).toHaveCount(seedCount + 1);
});
