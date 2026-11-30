import { expect, test } from '@playwright/test';
import { previewMonth } from './preview-month';

const routes = [
  { path: '/collection', label: 'Communal shelf', heading: 'The communal shelf', title: 'The communal shelf | The Shelf' },
  { path: '/room', label: 'Your room', heading: 'Your room', title: 'Your room | The Shelf' },
  { path: '/month', label: 'This month', heading: 'This month', title: 'This month | The Shelf' },
  { path: '/people', label: 'Our people', heading: 'Our people', title: 'Our people | The Shelf' },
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
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page).toHaveURL('/month');
  await expect(page.getByRole('button', { name: 'Run the games draw', exact: true })).toBeEnabled();
  await page.getByRole('navigation').getByRole('link', { name: 'Our people', exact: true }).click();
  await expect(page).toHaveURL('/people');
  await expect(page.locator('.people-list article')).toHaveCount(4);
  await page.goBack();
  await expect(page).toHaveURL('/month');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Run the games draw', exact: true })).toBeEnabled();
  await page.goForward();
  await expect(page).toHaveURL('/people');
  await page.reload();
  await expect(page.getByRole('button', { name: 'You’re in for games', exact: true })).toBeVisible();
  await page.locator('.people-list article').filter({ has: page.getByRole('heading', { name: 'Maya', exact: true }) }).getByRole('button', { name: 'Visit room', exact: true }).click();
  await expect(page).toHaveURL('/room/maya');
  await expect(page.getByRole('heading', { name: 'Maya’s room', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: 'A Short Hike', exact: true })).toBeVisible();
  await page.getByRole('link', { name: `See ${previewMonth}’s games draw`, exact: true }).click();
  await expect(page).toHaveURL('/month');
  await page.getByRole('button', { name: 'Run the games draw', exact: true }).click();
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  const game = await page.locator('.assignment-reveal h3').innerText();
  await page.getByRole('link', { name: 'Take a closer look', exact: true }).click();
  await expect(page).toHaveURL('/collection');
  await expect(page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: game, exact: true })).toBeVisible();
});

test('add a game from another page opens the shelf submission form', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/people');
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await expect(page).toHaveURL('/room');
  await expect(page.getByRole('heading', { name: 'Add a game', exact: true })).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page).toHaveURL('/month');
  await page.getByRole('navigation').getByRole('link', { name: 'Your room', exact: true }).click();
  await expect(page.getByLabel('Game title', { exact: true })).toHaveCount(0);
});
