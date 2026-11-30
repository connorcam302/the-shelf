import { expect, test, type Page } from '@playwright/test';
import { canReceive, demoGames, demoMembers, normalizeTitle, type Game } from '../src/lib/club';
import { isFairSplit } from '../src/lib/communal-shelf';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, upgradeMediaCollection, type MediaType } from '../src/lib/media';
import { chooseDraw, joinButton, joinRunAndUnwrap, leaveButton, runButton, saved, storageKey, unwrapButton, type SavedAssignment } from './preview-state';

// The pairing-first draw in the browser-local preview: the communal shelf is a fair share of
// everyone's shelf, chosen so that each person gets something from someone else they can receive.

const member = (id: string) => demoMembers.find(entry => entry.id === id)!;

/** Checks the saved communal shelf of a draw is a fair split of the participants' own shelves. */
async function expectFairShelf(page: Page, type: MediaType) {
  // The preview saves once it has loaded.
  await expect.poll(() => saved(page, `draws.${type}.pickIds`)).toBeDefined();
  const participantIds = await saved(page, `draws.${type}.participantIds`) as string[];
  const perMember = await saved(page, `draws.${type}.perMember`) as number;
  const pickIds = await saved(page, `draws.${type}.pickIds`) as string[];
  const games = await saved(page, 'games') as Game[];
  const sizes = Object.fromEntries(participantIds.map(id => [id, games.filter(item => item.contributorId === id && mediaTypeOf(item) === type).length]));
  const counts = Object.fromEntries(participantIds.map(id => [id, 0]));
  for (const id of pickIds) {
    const item = games.find(game => game.id === id)!;
    expect(mediaTypeOf(item)).toBe(type);
    expect(participantIds).toContain(item.contributorId);
    counts[item.contributorId] += 1;
  }
  expect(new Set(pickIds).size).toBe(pickIds.length);
  expect(isFairSplit(sizes, counts, perMember), `fair split of ${JSON.stringify(sizes)}: ${JSON.stringify(counts)}`).toBe(true);
  // Everyone with enough on their shelf gives exactly their share.
  for (const id of participantIds) if (sizes[id] >= perMember) expect(counts[id]).toBeGreaterThanOrEqual(perMember);
  return { participantIds, pickIds, counts, games };
}

/** Every assignment goes to someone else's item from the communal shelf, receivable by its recipient. */
async function expectValidAssignments(page: Page, type: MediaType, consumed: string[] = []) {
  const assignments = await saved(page, `draws.${type}.assignments`) as SavedAssignment[];
  const pickIds = await saved(page, `draws.${type}.pickIds`) as string[];
  const games = await saved(page, 'games') as Game[];
  const participantIds = await saved(page, `draws.${type}.participantIds`) as string[];
  expect(assignments.map(entry => entry.recipientId).sort()).toEqual([...participantIds].sort());
  for (const assignment of assignments) {
    const item = games.find(game => game.id === assignment.gameId)!;
    expect(pickIds).toContain(item.id);
    expect(item.contributorId).toBe(assignment.contributorId);
    expect(assignment.contributorId).not.toBe(assignment.recipientId);
    expect(canReceive(member(assignment.recipientId), item, type, new Set(assignment.recipientId === 'you' ? consumed : []))).toBe(true);
  }
  // A different item, and a different giver, for everyone.
  expect(new Set(assignments.map(entry => entry.gameId)).size).toBe(assignments.length);
  expect(new Set(assignments.map(entry => entry.contributorId)).size).toBe(assignments.length);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const type of MEDIA_TYPES) {
  test(`joining and running the ${MEDIA_UNITS[type].label.toLowerCase()} draw gives you someone else’s item from a fair shelf`, async ({ page }) => {
    await page.goto('/month');
    await chooseDraw(page, type);
    await joinButton(page, type).click();
    await expect(leaveButton(page, type)).toBeVisible();
    const { counts } = await expectFairShelf(page, type);
    // All of your own shelf goes in when it's shorter than the share.
    const yours = upgradeMediaCollection(demoGames).filter(item => item.contributorId === 'you' && mediaTypeOf(item) === type).length;
    expect(counts.you).toBe(Math.min(yours, await saved(page, `draws.${type}.perMember`) as number));
    await runButton(page, type).click();
    await unwrapButton(page, type).click();
    await expect.poll(() => saved(page, `draws.${type}.status`)).toBe('drawn');
    await expectValidAssignments(page, type);
    const assignments = await saved(page, `draws.${type}.assignments`) as SavedAssignment[];
    const games = await saved(page, 'games') as Game[];
    const mine = games.find(game => game.id === assignments.find(entry => entry.recipientId === 'you')!.gameId)!;
    expect(mine.contributorId).not.toBe('you');
    await expect(page.locator('.assignment-reveal h3')).toHaveText(mine.title);
    await expect(page.locator('.assignment-reveal')).toContainText(member(mine.contributorId).name);
  });
}

test('leaving and rejoining reshuffles the communal shelf but keeps it fair', async ({ page }) => {
  await page.goto('/month');
  // Before you join, the sample friends' shelf is already fair and has nothing of yours.
  const before = await expectFairShelf(page, 'game');
  expect(before.participantIds).not.toContain('you');
  await joinButton(page, 'game').click();
  await expect(leaveButton(page, 'game')).toBeVisible();
  const joined = await expectFairShelf(page, 'game');
  expect(joined.participantIds).toContain('you');
  expect(joined.counts.you).toBeGreaterThan(0);
  await leaveButton(page, 'game').click();
  await expect(joinButton(page, 'game')).toBeVisible();
  const left = await expectFairShelf(page, 'game');
  expect(left.participantIds).not.toContain('you');
  expect(left.counts.you).toBeUndefined();
  await joinButton(page, 'game').click();
  await expect(leaveButton(page, 'game')).toBeVisible();
  const rejoined = await expectFairShelf(page, 'game');
  expect(rejoined.counts).toEqual(expect.objectContaining({ you: joined.counts.you }));
  // Reshuffled: the same people, but not the same picks in the same order.
  expect(rejoined.pickIds).not.toEqual(joined.pickIds);
  await page.reload();
  await expect(leaveButton(page, 'game')).toBeVisible();
  expect(await saved(page, 'draws.game.pickIds')).toEqual(rejoined.pickIds);
});

test.describe('with platforms and titles you can’t receive', () => {
  // Each friend has just two games you could play: everything else they own is Xbox only, which
  // nobody in the preview has. You've already played the first of each pair.
  const collection = upgradeMediaCollection(demoGames);
  const playable: Record<string, string[]> = {};
  const games = collection.map(item => {
    if (item.contributorId === 'you' || mediaTypeOf(item) !== 'game') return item;
    const pair = playable[item.contributorId] ??= [];
    if (pair.length < 2) { pair.push(item.id); return { ...item, platforms: ['PC'] }; }
    return { ...item, platforms: ['Xbox'] };
  });
  const titleOf = (id: string) => games.find(game => game.id === id)!.title;
  const consumed = Object.values(playable).map(([first]) => normalizeTitle(titleOf(first)));
  const allowed = Object.values(playable).map(([, second]) => second);
  const open = { participantIds: ['maya', 'sam', 'alex'], perMember: 3, pickIds: [], status: 'open', assignments: [] };
  const state = { roomsVersion: 1, games, removedNominations: [], design: null, notes: {}, progress: {}, unwrapped: {}, reviews: {},
    consumed: { game: consumed }, draws: Object.fromEntries(MEDIA_TYPES.map(type => [type, open])) };

  test('every draw gives you a game for your platforms that you haven’t played', async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(({ key, state }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state)); }, { key: storageKey, state });
    await page.goto('/month');
    for (let round = 0; round < 4; round += 1) {
      const { item } = round === 0
        ? await joinRunAndUnwrap(page, 'game')
        : await (async () => {
          await page.getByRole('button', { name: 'Reset demo games draw', exact: true }).click();
          await runButton(page, 'game').click();
          await unwrapButton(page, 'game').click();
          const assignments = await saved(page, 'draws.game.assignments') as SavedAssignment[];
          const mine = assignments.find(entry => entry.recipientId === 'you')!;
          await expect(page.locator('.assignment-reveal h3')).toHaveText(titleOf(mine.gameId));
          return { item: games.find(game => game.id === mine.gameId)! };
        })();
      expect(allowed).toContain(item.id);
      await expectFairShelf(page, 'game');
      await expectValidAssignments(page, 'game', consumed);
    }
  });
});
