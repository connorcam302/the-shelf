import { expect, test, type Page } from '@playwright/test';

const storageKey = 'game-shelf-demo-v1';
const savedDesign = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').design, storageKey);

test('the floor plan moves and recolours the room with the keyboard, and the room keeps it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customise your room', exact: true })).toBeFocused();
  const armchair = page.getByRole('button', { name: /^Armchair\. / });
  const before = await armchair.getAttribute('aria-label');
  await armchair.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('e');
  await expect(armchair).not.toHaveAttribute('aria-label', before!);
  await expect(page.locator('.room-editor [role="status"]')).toContainText('Armchair');
  // A piece can't be pushed onto the fixed games cabinet.
  const plant = page.getByRole('button', { name: /^Fiddle-leaf fig\. / });
  await plant.focus();
  for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.room-editor [role="status"]')).toContainText('games cabinet');
  await page.getByRole('group', { name: /^Walls/ }).getByRole('button', { name: 'Sage', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Walls/ })).toContainText('Walls · Sage');
  await page.getByRole('button', { name: 'Floor lamp', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Floor lamp\. / })).toHaveCount(2);
  await page.getByRole('button', { name: 'Save your room', exact: true }).click();
  await expect(page.getByText('Your room is saved. Friends see it when they visit.')).toBeVisible();
  await expect.poll(async () => (await savedDesign(page))?.palette.wall).toBe('#b8c2ae');
  const moved = await savedDesign(page);
  expect(moved.furniture.filter((piece: { kind: string }) => piece.kind === 'lamp')).toHaveLength(2);

  await page.reload();
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Walls/ })).toContainText('Walls · Sage');
  await expect(page.getByRole('button', { name: /^Floor lamp\. / })).toHaveCount(2);
  // Discarding leaves the saved room alone.
  await page.getByRole('button', { name: 'Reset to the original room', exact: true }).click();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Customise your room', exact: true })).toBeFocused();
  expect((await savedDesign(page)).palette.wall).toBe('#b8c2ae');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('only your own room can be customised', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room/maya');
  await expect(page.getByRole('heading', { name: 'Maya’s room', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Customise your room', exact: true })).toHaveCount(0);
});

test('joining a draw reshuffles the communal shelf to include your share', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/collection');
  const titles = () => page.locator('.game-case .case-title').allInnerTexts();
  await expect.poll(async () => (await titles()).length).toBe(9);
  expect(await titles()).not.toContain('Outer Wilds');
  await page.getByRole('button', { name: 'Join the games draw', exact: true }).click();
  // Three each from four people; your two games are both on it, and your shortfall spills over.
  await expect.poll(async () => (await titles()).length).toBe(12);
  expect(await titles()).toEqual(expect.arrayContaining(['Outer Wilds', 'Firewatch']));
});
