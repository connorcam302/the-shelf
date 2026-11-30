import { expect, test, type Locator, type Page } from '@playwright/test';
import { demoGames, demoMembers, type Game } from '../src/lib/club';
import { MEDIA_TYPES, upgradeMediaCollection, type MediaType } from '../src/lib/media';
import { REVIEW_AMOUNTS, playTargetHours, playTargetText, ratingLabel } from '../src/lib/reviews';
import { joinRunAndUnwrap, saved, storageKey, unwrapButton } from './preview-state';

// The "finished it" review on this month's assignment, in the browser-local preview.

const progress = (page: Page) => page.getByLabel('How’s it going?');
const reviewDialog = (page: Page) => page.getByRole('dialog');
const ratingRadio = (dialog: Locator, rating: number) => dialog.getByRole('radio', { name: ratingLabel(rating), exact: true });
/** The half-star radios are visually hidden under the stars, so they're chosen like a screen reader would. */
const rate = (dialog: Locator, rating: number) => ratingRadio(dialog, rating).check({ force: true });

/** Fills everything but the hours, so a test can check what the hours do. */
async function fillReview(dialog: Locator, type: MediaType, { rating, body, recommend = true }: { rating: number; body: string; recommend?: boolean }) {
  await rate(dialog, rating);
  await dialog.getByRole('radio', { name: REVIEW_AMOUNTS[type][0].label, exact: true }).check();
  await dialog.getByRole('textbox').fill(body);
  await dialog.getByRole('radio', { name: recommend ? 'Yes' : 'No', exact: true }).check();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('finishing a game asks for a review that needs hours, notes the play target, and can be edited', async ({ page }) => {
  await page.goto('/month');
  const { item } = await joinRunAndUnwrap(page, 'game');
  const target = playTargetHours(item.hours);
  // The reveal states the club's play target for this game.
  await expect(page.getByText(playTargetText(item.hours))).toBeVisible();
  // Before any review, an already-played assignment can still be swapped.
  await expect(page.locator('.swap-assignment')).toHaveCount(1);

  await progress(page).selectOption('Finished');
  const dialog = reviewDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading')).toContainText(item.title);
  await expect(dialog).toContainText(playTargetText(item.hours));

  // Nothing filled in: the form explains what is missing and saves nothing.
  const save = dialog.getByRole('button', { name: 'Save review', exact: true });
  await save.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(await saved(page, 'reviews.game')).toBeFalsy();

  // A game review needs the hours played.
  await fillReview(dialog, 'game', { rating: 3.5, body: 'A gentle, clever little game.' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText(/hours/i);
  expect(await saved(page, 'reviews.game')).toBeFalsy();

  // Under the target it says how far short, but still saves.
  const hours = dialog.getByRole('spinbutton');
  const short = target - 1;
  await hours.fill(String(short));
  await expect(dialog).toContainText(`${target - short} short`);
  await hours.fill(String(target));
  await expect(dialog).not.toContainText(/\d+ short/);
  await hours.fill(String(short));
  await expect(dialog).toContainText(`${target - short} short`);
  await dialog.getByRole('checkbox').check();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => saved(page, 'reviews.game')).toMatchObject({ rating: 3.5, hoursPlayed: short, amount: REVIEW_AMOUNTS.game[0].value,
    body: 'A gentle, clever little game.', recommend: true, spoiler: true, pickId: item.id, reviewerId: 'you' });

  // The saved review shows on the assignment; once reviewed it can't be swapped.
  await expect(page.getByText('A gentle, clever little game.')).toBeVisible();
  await expect(page.getByRole('img', { name: `${ratingLabel(3.5)} out of 5` })).toBeVisible();
  await expect(page.locator('.swap-assignment')).toHaveCount(0);
  const edit = page.getByRole('button', { name: 'Edit your review', exact: true });
  await expect(edit).toBeVisible();
  // Reviewed titles are never drawn for you again.
  await expect.poll(() => saved(page, 'consumed.game')).toHaveLength(1);

  // Editing opens the form with the saved answers.
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(ratingRadio(dialog, 3.5)).toBeChecked();
  await expect(dialog.getByRole('spinbutton')).toHaveValue(String(short));
  await expect(dialog.getByRole('textbox')).toHaveValue('A gentle, clever little game.');
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  await rate(dialog, 5);
  await dialog.getByRole('spinbutton').fill(String(target + 3));
  await dialog.getByRole('textbox').fill('Grew on me. Stayed up to finish it.');
  await dialog.getByRole('radio', { name: 'No', exact: true }).check();
  await dialog.getByRole('checkbox').uncheck();
  await dialog.getByRole('button', { name: 'Update review', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => saved(page, 'reviews.game')).toMatchObject({ rating: 5, hoursPlayed: target + 3, body: 'Grew on me. Stayed up to finish it.', recommend: false, spoiler: false });

  await page.reload();
  await expect(page.getByText('Grew on me. Stayed up to finish it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit your review', exact: true })).toBeVisible();
  await expect(page.locator('.swap-assignment')).toHaveCount(0);
});

test('stopping part way also opens the review, and Later leaves a reminder', async ({ page }) => {
  await page.goto('/month');
  await joinRunAndUnwrap(page, 'game');
  await progress(page).selectOption('Stopped');
  const dialog = reviewDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(progress(page)).toHaveValue('Stopped');
  // Not reviewed yet: the assignment asks for one, and the swap is still offered.
  await page.getByRole('button', { name: 'Write your review', exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Write your review', exact: true })).toBeVisible();
  // Going back to playing asks for nothing.
  await progress(page).selectOption('Playing');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Write your review', exact: true })).toHaveCount(0);
});

test('star ratings go in half stars by keyboard and by pointer', async ({ page }) => {
  await page.goto('/month');
  await joinRunAndUnwrap(page, 'game');
  await progress(page).selectOption('Finished');
  const dialog = reviewDialog(page);
  await expect(dialog).toBeVisible();

  // Keyboard: the stars are one radio group.
  await ratingRadio(dialog, 3).focus();
  await page.keyboard.press('Space');
  await expect(ratingRadio(dialog, 3)).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(ratingRadio(dialog, 3.5)).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(ratingRadio(dialog, 2.5)).toBeChecked();
  await expect(dialog.getByRole('img', { name: `${ratingLabel(2.5)} out of 5` })).toBeVisible();

  // Pointer: each star's left half is the half-star rating; hovering previews it.
  const stars = dialog.locator('.star-rating-stars');
  const box = (await stars.boundingBox())!;
  const at = (halfStars: number) => ({ x: box.x + box.width * (halfStars - 0.5) / 10, y: box.y + box.height / 2 });
  await page.mouse.move(at(9).x, at(9).y);
  await expect(dialog.getByRole('img', { name: `${ratingLabel(4.5)} out of 5` })).toBeVisible();
  await page.mouse.move(at(2).x, at(2).y);
  await expect(dialog.getByRole('img', { name: `${ratingLabel(1)} out of 5` })).toBeVisible();
  await page.mouse.click(at(3).x, at(3).y);
  await expect(ratingRadio(dialog, 1.5)).toBeChecked();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 60);
  await expect(dialog.getByRole('img', { name: `${ratingLabel(1.5)} out of 5` })).toBeVisible();
  await page.mouse.click(at(10).x, at(10).y);
  await expect(ratingRadio(dialog, 5)).toBeChecked();

  // No stars is a real rating too.
  await dialog.getByRole('radio', { name: ratingLabel(0), exact: true }).check();
  await dialog.getByRole('radio', { name: REVIEW_AMOUNTS.game[1].label, exact: true }).check();
  await dialog.getByRole('spinbutton').fill('40');
  await dialog.getByRole('textbox').fill('Not for me.');
  await dialog.getByRole('radio', { name: 'No', exact: true }).check();
  await dialog.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => saved(page, 'reviews.game')).toMatchObject({ rating: 0, hoursPlayed: 40, recommend: false, spoiler: false });
});

for (const type of ['film', 'music'] as const) {
  test(`a ${type} review asks for no hours`, async ({ page }) => {
    await page.goto('/month');
    const { item } = await joinRunAndUnwrap(page, type);
    // Only games have a play target.
    await expect(page.getByText(playTargetText(item.hours))).toHaveCount(0);
    await progress(page).selectOption('Finished');
    const dialog = reviewDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('spinbutton')).toHaveCount(0);
    await fillReview(dialog, type, { rating: 4, body: `Lovely ${type}.` });
    await dialog.getByRole('button', { name: 'Save review', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => saved(page, `reviews.${type}`)).toMatchObject({ rating: 4, hoursPlayed: null, amount: REVIEW_AMOUNTS[type][0].value, pickId: item.id });
    await expect(page.getByText(`Lovely ${type}.`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit your review', exact: true })).toBeVisible();
    await expect(page.locator('.swap-assignment')).toHaveCount(0);
  });
}

test.describe('in the 3D room', () => {
  // A games draw already run and unwrapped: you received Maya's A Short Hike and finished it.
  const games = upgradeMediaCollection(demoGames);
  const item = games.find(game => game.id === 'a-short-hike') as Game;
  const ring: [string, string][] = [['you', 'maya'], ['maya', 'sam'], ['sam', 'alex'], ['alex', 'you']];
  const firstOf = (owner: string) => games.find(game => game.contributorId === owner && (game.mediaType ?? 'game') === 'game')!;
  const assignments = ring.map(([recipientId, contributorId]) => ({ recipientId, contributorId, gameId: contributorId === 'maya' ? item.id : firstOf(contributorId).id }));
  const open = { participantIds: ['maya', 'sam', 'alex'], perMember: 3, pickIds: [], status: 'open', assignments: [] };
  const state = { roomsVersion: 1, games, removedNominations: [], design: null, notes: {}, consumed: {}, reviews: {},
    draws: Object.fromEntries(MEDIA_TYPES.map(type => [type, type === 'game'
      ? { participantIds: demoMembers.map(member => member.id), perMember: 1, pickIds: assignments.map(entry => entry.gameId), status: 'drawn', assignments }
      : open])),
    progress: { game: 'Finished' }, unwrapped: { game: true } };

  test('Escape closes only the review dialog, not the panel over the room', async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(({ key, state }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state)); }, { key: storageKey, state });
    await page.goto('/collection');
    await expect(page.locator('.room-world [data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'This month', exact: true }).click();
    const panelTitle = page.locator('#room-panel-title');
    await expect(panelTitle).toBeFocused();
    await expect(unwrapButton(page, 'game')).toHaveCount(0);
    await expect(page.locator('.assignment-reveal h3')).toHaveText(item.title);
    await page.getByRole('button', { name: 'Write your review', exact: true }).click();
    const dialog = reviewDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox').fill('Half written.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(panelTitle).toBeVisible();
    await expect(page.getByRole('button', { name: 'Write your review', exact: true })).toBeVisible();
    expect(await saved(page, 'reviews.game')).toBeFalsy();
    // The unwrapped case is still presented in the room: that Escape didn't reach it either.
    const returnToShelf = page.locator('.monthly-reveal').getByRole('button', { name: 'Return to shelf', exact: true });
    await expect(returnToShelf).toBeVisible();
    // Without the dialog, Escape returns the case to the shelf, then closes the panel.
    await page.keyboard.press('Escape');
    await expect(returnToShelf).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panelTitle).toHaveCount(0);
  });
});
