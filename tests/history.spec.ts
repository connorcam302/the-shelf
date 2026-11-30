import { expect, test, type Page } from '@playwright/test';
import { demoMembers, normalizeTitle } from '../src/lib/club';
import { demoHistory } from '../src/lib/demo-history';
import { historyMonthName, reviewsDue } from '../src/lib/history';
import { REVIEW_AMOUNTS, ratingLabel } from '../src/lib/reviews';
import { currentMonth } from '../src/lib/club-api';
import { saved, waitForSaved } from './preview-state';

// Past months in the browser-local preview: the sample history from src/lib/demo-history.ts,
// where you finished last month's game without reviewing it.

// The preview builds its history relative to the server's current month (UTC).
const history = demoHistory(currentMonth());
const [lastMonth, monthBefore] = history.rounds;
const gameDraw = lastMonth.draws.find(draw => draw.mediaType === 'game')!;
const due = reviewsDue(history.rounds, 'you')[0];
const myAssignment = gameDraw.assignments.find(entry => entry.recipientId === 'you')!;
const titleOf = (pickId: string) => gameDraw.picks.find(pick => pick.id === pickId)!.title;
const nameOf = (id: string) => demoMembers.find(member => member.id === id)!.name;
const reviewOf = (recipientId: string) => gameDraw.reviews.find(review => review.reviewerId === recipientId);

const reminderLink = (page: Page) => page.getByRole('link', { name: new RegExp(`^Review ${due.title}`) });
const pastAssignment = (page: Page, id: string) => page.locator(`#past-assignment-${id}`);

test('past months show who got what from whom, and a past review can be written from the reminder', async ({ page }) => {
  expect(due.assignmentId).toBe(myAssignment.id);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/month');
  await expect(reminderLink(page)).toBeVisible();
  await reminderLink(page).click();
  await expect(page).toHaveURL('/history');
  await expect(page.getByRole('heading', { name: 'Past months', exact: true, level: 1 })).toBeVisible();
  // The reminder brings you to your assignment.
  const mine = pastAssignment(page, myAssignment.id);
  await expect(mine).toBeFocused();
  await expect(mine).toContainText(titleOf(myAssignment.pickId));
  await expect(mine).toContainText(nameOf(myAssignment.contributorId));
  await expect(mine.getByRole('combobox')).toHaveValue('Finished');

  // Newest first; the latest month starts open.
  const months = page.getByRole('list', { name: 'Past months, newest first' });
  await expect(months.getByRole('heading', { level: 2 })).toHaveText(history.rounds.map(round => historyMonthName(round.month)));
  const month = (index: number) => months.locator(':scope > li > details').nth(index);
  const [latest, earlier] = [month(0), month(1)];
  await expect(latest).toHaveAttribute('open', '');
  await expect(earlier).not.toHaveAttribute('open', '');

  // Everyone's assignment: what, from whom, how far they got and their review.
  for (const assignment of gameDraw.assignments.filter(entry => entry.recipientId !== 'you')) {
    const entry = pastAssignment(page, assignment.id);
    await expect(entry).toContainText(nameOf(assignment.recipientId));
    await expect(entry).toContainText(titleOf(assignment.pickId));
    if (assignment.contributorId !== 'you') await expect(entry).toContainText(nameOf(assignment.contributorId));
    await expect(entry).toContainText(assignment.progress);
    const review = reviewOf(assignment.recipientId);
    if (!review) continue;
    await expect(entry.getByRole('img', { name: `${ratingLabel(review.rating)} out of 5` })).toBeVisible();
    if (!review.spoiler) { await expect(entry.getByText(review.body)).toBeVisible(); continue; }
    // Spoilers stay folded until someone chooses to read them.
    await expect(entry.getByText(review.body)).toBeHidden();
    await entry.locator('details summary').click();
    await expect(entry.getByText(review.body)).toBeVisible();
  }
  expect(gameDraw.reviews.some(review => review.spoiler)).toBe(true);

  // The earlier month opens on request and shows the draws that didn't run.
  await earlier.locator(':scope > summary').click();
  await expect(earlier).toHaveAttribute('open', '');
  const earlierGame = monthBefore.draws.find(draw => draw.mediaType === 'game')!;
  await expect(pastAssignment(page, earlierGame.assignments.find(entry => entry.recipientId === 'you')!.id)).toBeVisible();

  // Write the missing review.
  await mine.getByRole('button', { name: 'Write your review', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: ratingLabel(4), exact: true }).check({ force: true });
  await dialog.getByRole('radio', { name: REVIEW_AMOUNTS.game[0].label, exact: true }).check();
  await dialog.getByRole('spinbutton').fill('12');
  await dialog.getByRole('textbox').fill('Late, but worth every hour.');
  await dialog.getByRole('radio', { name: 'Yes', exact: true }).check();
  await dialog.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(mine.getByText('Late, but worth every hour.')).toBeVisible();
  await expect(mine.getByRole('button', { name: 'Edit your review', exact: true })).toBeVisible();
  await expect.poll(() => saved(page, `past.reviews.${myAssignment.id}`)).toMatchObject({ rating: 4, hoursPlayed: 12, recommend: true, reviewerId: 'you' });

  // It persists, and the reminder is gone.
  await page.reload();
  await expect(pastAssignment(page, myAssignment.id).getByText('Late, but worth every hour.')).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
  await expect(page).toHaveURL('/month');
  await expect(page.getByRole('navigation', { name: 'Choose a draw' })).toBeVisible();
  await expect(reminderLink(page)).toHaveCount(0);
  // Its title now counts as played, so it won't be drawn for you again.
  await waitForSaved(page, 'consumed.game', [normalizeTitle(titleOf(myAssignment.pickId))]);
});

test('the reminder pops Past months over the room without reloading the scene', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/collection');
  await expect(page.locator('.room-world [data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  const canvas = await page.locator('.room-world canvas').elementHandle();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'This month', exact: true }).click();
  const panelTitle = page.locator('#room-panel-title');
  await expect(panelTitle).toBeFocused();
  await reminderLink(page).click();
  await expect(panelTitle).toHaveText('Past months');
  const mine = pastAssignment(page, myAssignment.id);
  await expect(mine).toBeFocused();
  // The panel came over the scene already showing: same place, same canvas.
  await expect(page).toHaveURL('/collection');
  expect(await canvas!.evaluate(element => element === document.querySelector('.room-world canvas'))).toBe(true);
  await expect(page.locator('canvas')).toHaveCount(1);

  // Escape closes the review dialog only; the next one closes the panel.
  await mine.getByRole('button', { name: 'Write your review', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(panelTitle).toHaveText('Past months');
  await page.keyboard.press('Escape');
  await expect(panelTitle).toHaveCount(0);
  await expect(page).toHaveURL('/collection');
  expect(await canvas!.evaluate(element => element === document.querySelector('.room-world canvas'))).toBe(true);
});

test('Past months opens directly as a panel in the room and survives reload', async ({ page }) => {
  test.setTimeout(90_000);
  const response = await page.goto('/history');
  expect(response?.status()).toBe(200);
  await expect(page.locator('.room-world [data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.locator('#room-panel-title')).toHaveText('Past months');
  await expect(page.getByRole('list', { name: 'Past months, newest first' }).getByRole('heading', { level: 2 })).toHaveCount(history.rounds.length);
  await page.reload();
  await expect(page.locator('#room-panel-title')).toHaveText('Past months');
  // The preview's sample history is complete, so there is nothing earlier to load.
  expect(history.hasMore).toBe(false);
  await expect(page.getByRole('button', { name: 'Show earlier months', exact: true })).toHaveCount(0);
});
