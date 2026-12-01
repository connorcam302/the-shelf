import { expect, test, type Page } from '@playwright/test';
import { FURNITURE_CATALOGUE, FURNITURE_KINDS } from '../src/lib/room-design';

const storageKey = 'game-shelf-demo-v1';
const savedDesign = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}').design, storageKey);
const status = (page: Page) => page.locator('.room-editor [role="status"]');

test('the floor plan moves, turns and recolours with the keyboard, and the room keeps it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customise your room', exact: true })).toBeFocused();
  const armchair = page.getByRole('button', { name: /^Armchair\. / });
  await armchair.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  // Turns go in 15° steps so pieces can line up with the walls.
  await page.keyboard.press('q');
  await expect(armchair).toHaveAttribute('aria-label', /turned 15°/);
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await expect(armchair).toHaveAttribute('aria-label', /turned -15°/);
  await expect(page.getByText('· turned -15°')).toBeVisible();
  // A piece can't be pushed onto the games shelves.
  const plant = page.getByRole('button', { name: /^Fiddle-leaf fig\. / });
  await plant.focus();
  for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowRight');
  await expect(status(page)).toContainText('games shelves');
  await page.getByRole('button', { name: 'Add floor lamp' }).click();
  await expect(page.getByRole('button', { name: /^Floor lamp\. / })).toHaveCount(2);

  // Walls: a paint and wallpaper for the back wall, and something hung on it.
  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  await page.getByRole('group', { name: /^Paint/ }).getByRole('button', { name: 'Sage', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Paint/ })).toContainText('Paint · Sage');
  await page.getByRole('radio', { name: 'Stripes', exact: true }).click();
  await page.getByRole('button', { name: 'Hang a poster' }).click();
  await expect(status(page)).toContainText('Poster hung');
  await page.getByRole('button', { name: 'Save your room', exact: true }).click();
  await expect(page.getByText('Your room is saved. Friends see it when they visit.')).toBeVisible();
  await expect.poll(async () => (await savedDesign(page))?.walls.back).toEqual({ paint: '#b8c2ae', pattern: 'stripes' });
  const saved = await savedDesign(page);
  expect(saved.furniture.filter((piece: { kind: string }) => piece.kind === 'lamp')).toHaveLength(2);
  expect(saved.decor.some((piece: { kind: string }) => piece.kind === 'poster')).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Paint/ })).toContainText('Paint · Sage');
  await expect(page.getByRole('radio', { name: 'Stripes', exact: true })).toHaveAttribute('aria-checked', 'true');
  // Discarding leaves the saved room alone.
  await page.getByRole('button', { name: 'Reset to the original room', exact: true }).click();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Customise your room', exact: true })).toBeFocused();
  expect((await savedDesign(page)).walls.back.paint).toBe('#b8c2ae');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('shelves slide along the back wall, and the door and window move along theirs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  const music = page.getByRole('button', { name: /^Music shelves, / });
  const before = await music.getAttribute('aria-label');
  await music.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(music).not.toHaveAttribute('aria-label', before!);
  for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowLeft');
  await expect(status(page)).toContainText('doorway');

  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  // The music shelves now sit close to the door, so it can't open onto them.
  const door = page.getByRole('button', { name: /^Doorway, / });
  await door.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(status(page)).toContainText('music shelves');
  await page.getByRole('radio', { name: 'Window wall', exact: true }).click();
  const window = page.getByRole('button', { name: /^Window, / });
  const placed = await window.getAttribute('aria-label');
  await window.focus();
  await page.keyboard.press('ArrowRight');
  await expect(window).not.toHaveAttribute('aria-label', placed!);
  await page.getByRole('button', { name: 'Save your room', exact: true }).click();
  await expect.poll(async () => (await savedDesign(page))?.openings.window).toBeLessThan(11);
  expect((await savedDesign(page)).shelves.music).toBeLessThan(38);
});

test('you choose each frame’s picture from your own shelves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  await page.getByRole('button', { name: /^Framed print\. / }).first().click();
  const picker = page.locator('.picture-picker');
  await expect(picker.locator('legend')).toContainText('chosen for you');
  // Your own covers only: the preview's "you" has two games, two films and an album.
  await expect(picker.getByRole('button', { name: 'Firewatch', exact: true })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'A Short Hike', exact: true })).toHaveCount(0);
  await picker.getByRole('radio', { name: /^Films/ }).click();
  await picker.getByLabel('Find a picture').fill('moon');
  await picker.getByRole('button', { name: 'Moonlight', exact: true }).click();
  await expect(picker.locator('legend')).toContainText('Moonlight');
  await expect(picker.getByRole('button', { name: 'Moonlight', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Save your room', exact: true }).click();
  await expect.poll(async () => (await savedDesign(page))?.decor.find((piece: { kind: string }) => piece.kind === 'print')?.art).toBe('film-moonlight');
  // Back to an automatic choice.
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  await page.getByRole('button', { name: /^Framed print\. / }).first().click();
  await page.getByRole('button', { name: 'Choose one for me instead', exact: true }).click();
  await expect(page.locator('.picture-picker legend')).toContainText('chosen for you');
});

test('snapping can be turned off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  const snap = page.getByRole('checkbox', { name: 'Snap to line things up', exact: true });
  await expect(snap).toBeChecked();
  await snap.uncheck();
  await expect(snap).not.toBeChecked();
  await page.getByRole('tab', { name: 'Walls', exact: true }).click();
  await expect(snap).not.toBeChecked();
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

test('customising frames the room beside the panel, with furniture pictures and zoom and pan', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  // The 3D room (reduced motion opens the flat view instead).
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/room');
  await page.getByRole('button', { name: 'Customise your room', exact: true }).click();
  // Each piece of furniture is shown with a picture drawn from its model.
  await expect(page.getByRole('button', { name: 'Add armchair' }).locator('img')).toHaveAttribute('src', /^data:image\/png/, { timeout: 20_000 });
  // One card per catalogue piece (the catalogue grew from six to twelve in 412064c).
  await expect(page.getByRole('button', { name: /^Add / })).toHaveCount(FURNITURE_KINDS.length);
  for (const kind of FURNITURE_KINDS) {
    await expect(page.getByRole('button', { name: `Add ${FURNITURE_CATALOGUE[kind].label.toLowerCase()}`, exact: true })).toBeVisible();
  }

  // The view buttons sit in the free space left of the panel.
  const canvas = page.locator('canvas[data-explore="true"]');
  await expect(canvas).toHaveCount(1);
  const panel = await page.locator('.room-editor-layout').boundingBox();
  const controls = page.getByRole('group', { name: 'Look around the room' });
  await expect(controls).toBeVisible();
  const box = await controls.boundingBox();
  expect(box!.x + box!.width).toBeLessThan(panel!.x);

  await controls.getByRole('button', { name: 'Zoom in' }).click();
  await controls.getByRole('button', { name: 'Zoom in' }).click();
  await expect(canvas).toHaveAttribute('data-view-zoom', '1.82');
  await controls.getByRole('button', { name: 'Look left' }).click();
  await controls.getByRole('button', { name: 'Show the whole room' }).click();
  await expect(canvas).toHaveAttribute('data-view-zoom', '1.00');
  // The mouse wheel zooms too.
  const area = await canvas.boundingBox();
  await page.mouse.move(area!.x + 300, area!.y + area!.height / 2);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => Number(await canvas.getAttribute('data-view-zoom'))).toBeGreaterThan(1.5);

  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(controls).toHaveCount(0);
  await expect(page.locator('canvas[data-explore]')).toHaveCount(0);
});
