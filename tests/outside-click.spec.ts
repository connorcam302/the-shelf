import { expect, test, type Page } from '@playwright/test';
import { demoGames } from '../src/lib/club';
import { clickCaseSpine } from './scene-click';
import { startWithMyDemoGames } from './demo-shelf';
import { enterShelf } from './title-index';

// Overlays that pop over the room close when you click the room beside them, like their close
// buttons, without the click also reaching the 3D scene behind.

const header = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' });
/** A press on the room, left of the room panels and below the shelf toolbar. */
const clickRoomBeside = (page: Page) => page.mouse.click(120, page.viewportSize()!.height - 160);

test('clicking the room beside the Draws panel closes it without touching the scene', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await enterShelf(page);
  const canvas = await page.locator('.scene-wrap canvas').elementHandle();
  const draws = header(page).getByRole('link', { name: 'Draws', exact: true });
  await draws.click();
  const heading = page.getByRole('heading', { name: 'Draws', exact: true });
  await expect(heading).toBeFocused();

  // Presses inside the panel, on its controls and its empty space, leave it open.
  await page.getByRole('navigation', { name: 'Choose a draw' }).getByRole('button', { name: /Films/ }).click();
  await page.locator('.draws-panel').click({ position: { x: 12, y: 80 } });
  await expect(heading).toBeVisible();

  await clickRoomBeside(page);
  await expect(heading).toHaveCount(0);
  await expect(page).toHaveURL('/collection');
  await expect(draws).toBeFocused();
  // Same room, same canvas: closing never swaps the scene, and nothing was picked up.
  expect(await canvas!.evaluate(element => element.isConnected)).toBe(true);
  await expect(page.getByRole('button', { name: 'Return to shelf', exact: true })).toHaveCount(0);

  // Escape still closes it too.
  await draws.click();
  await expect(heading).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(heading).toHaveCount(0);
});

test('clicking outside Members closes it, and another header link still works', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await enterShelf(page);
  await header(page).getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page.locator('.member-list li')).toHaveCount(4);
  await clickRoomBeside(page);
  await expect(page.locator('.members-panel')).toHaveCount(0);

  // A press on another panel's link closes this one and opens that one.
  await header(page).getByRole('link', { name: 'Members', exact: true }).click();
  await header(page).getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page.locator('.members-panel')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Draws', exact: true })).toBeVisible();
});

test('an outside click closes Find a title instead of picking a case behind it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await enterShelf(page);
  const toggle = page.getByRole('button', { name: 'Find a title', exact: true });
  const search = page.locator('#collection-search-panel');
  await toggle.click();
  await expect(search).toBeVisible();
  // Its own select and toggle behave as before.
  await search.getByLabel('Recommended by').selectOption({ index: 1 });
  await expect(search).toBeVisible();
  await toggle.click();
  await expect(search).toBeHidden();
  await toggle.click();
  await expect(search).toBeVisible();

  const count = demoGames.filter(game => (game.mediaType ?? 'game') === 'game').length;
  await clickCaseSpine(page, { type: 'game', count });
  await expect(search).toBeHidden();
  await expect(page.getByRole('button', { name: 'Return to shelf', exact: true })).toHaveCount(0);
  // With nothing open, the same click picks the case up.
  await clickCaseSpine(page, { type: 'game', count });
  await expect(page.getByRole('button', { name: 'Return to shelf', exact: true }).first()).toBeVisible();
});

test('clicking outside the add form closes it and keeps the draft', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startWithMyDemoGames(page);
  await page.goto('/room');
  await enterShelf(page);
  const add = page.getByRole('button', { name: 'Add a game', exact: true });
  await add.click();
  const form = page.getByRole('complementary', { name: 'Add your recommendation' });
  await expect(page.getByRole('heading', { name: 'Add a game', exact: true })).toBeFocused();
  await form.getByLabel('Why you love it').fill('A quiet favourite.');
  await form.getByRole('checkbox', { name: 'PC' }).check();
  await expect(form).toBeVisible();

  await clickRoomBeside(page);
  await expect(form).toHaveCount(0);
  const resume = page.getByRole('button', { name: 'Continue recommendation', exact: true });
  await expect(resume).toBeFocused();
  await resume.click();
  await expect(form.getByLabel('Why you love it')).toHaveValue('A quiet favourite.');
});
