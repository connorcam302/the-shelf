import { expect, test } from '@playwright/test';

const storageKey = 'game-shelf-demo-v1';

test('a fresh preview starts you with an empty room, and you add the shelves you want', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  // Nothing stands in a new room: every shelf is offered, none is in the room yet.
  const addGames = page.getByRole('button', { name: 'Add a games shelf', exact: true });
  await expect(addGames).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Add a film shelf', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a music shelf', exact: true })).toBeVisible();
  await expect(page.locator('.game-case')).toHaveCount(0);

  // Adding one stands it in the room, saves the room and opens the form to fill it.
  await addGames.click();
  await expect(page.getByText('A games shelf added to your room.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add a game', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').design?.shelves, storageKey)).toEqual({ game: 0 });
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').design, storageKey);
  expect([saved.furniture.length, saved.decor.length]).toEqual([0, 0]);
});

test('the editor adds and takes out shelves, and empties the room', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click({ timeout: 30_000 });
  const add = page.getByRole('group', { name: 'Add shelves' });
  await add.getByRole('button', { name: 'Films shelves', exact: true }).click();
  const films = page.getByRole('button', { name: /^Films shelves, / });
  await expect(films).toBeFocused();
  await expect(add.getByRole('button', { name: 'Films shelves', exact: true })).toHaveCount(0);
  // Delete takes a shelf back out; what's on it stays on your shelf.
  await page.keyboard.press('Delete');
  await expect(films).toHaveCount(0);
  await expect(add.getByRole('button', { name: 'Films shelves', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add armchair' }).click();
  await page.getByRole('button', { name: 'Empty the room', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Armchair\. / })).toHaveCount(0);
});
