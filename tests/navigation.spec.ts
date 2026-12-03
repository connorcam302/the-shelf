import { expect, test } from '@playwright/test';
import { openTitleIndex } from './title-index';

const routes = [
  { path: '/collection', label: 'Common room', heading: 'The common room', title: 'The common room | The Shelf' },
  { path: '/room', label: 'Your room', heading: 'Your room', title: 'Your room | The Shelf' },
  { path: '/draws', label: 'Draws', heading: 'Draws', title: 'Draws | The Shelf' },
  { path: '/members', label: 'Members', heading: 'Members', title: 'Members | The Shelf' },
];

for (const route of routes) {
  test(`${route.label} opens directly and survives reload`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const response = await page.goto(route.path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(route.title);
    await expect(page.getByRole('heading', { name: route.heading, exact: true })).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: route.label, exact: true })).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(page).toHaveURL(route.path);
    await expect(page.getByRole('heading', { name: route.heading, exact: true })).toBeVisible();
  });
}

test('navigation updates history and shares club activity between pages', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  await page.getByRole('button', { name: 'Join the games draw', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page).toHaveURL('/draws');
  await expect(page.getByRole('button', { name: 'Start the draw…', exact: true })).toBeEnabled();
  await page.getByRole('navigation').getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page).toHaveURL('/members');
  await expect(page.locator('.member-list li')).toHaveCount(4);
  await page.goBack();
  await expect(page).toHaveURL('/draws');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Start the draw…', exact: true })).toBeEnabled();
  await page.goForward();
  await expect(page).toHaveURL('/members');
  await page.reload();
  await expect(page.getByRole('button', { name: 'You’re in for games', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Maya: visit their room', exact: true }).click();
  await expect(page).toHaveURL('/room/maya');
  await expect(page.getByRole('heading', { name: 'Maya’s room', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Maya’s shelves' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a game', exact: true })).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page).toHaveURL('/draws');
  await page.getByRole('button', { name: 'Start the draw…', exact: true }).click();
  await page.getByRole('button', { name: 'Start the draw', exact: true }).click();
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const game = await page.locator('.assignment-reveal h3').innerText();
  await page.getByRole('link', { name: 'Take a closer look', exact: true }).click();
  await expect(page).toHaveURL('/collection');
  // It lands on the communal shelf with that title chosen in Find a title.
  await openTitleIndex(page);
  await expect(page.locator('.game-index').getByRole('button', { name: game, exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('the old Our people address lands on Members', async ({ page }) => {
  await page.goto('/people');
  await expect(page).toHaveURL('/members');
});

test('adding is only offered in your own room', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['/collection', '/members', '/draws']) {
    await page.goto(path);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add a game', exact: true })).toHaveCount(0);
  }
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page).toHaveURL('/room');
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add a game', exact: true })).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'Draws', exact: true }).click();
  await expect(page).toHaveURL('/draws');
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toHaveCount(0);
});
