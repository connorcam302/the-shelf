import type { Page } from '@playwright/test';
import { demoGames, type Game } from '../src/lib/club';
import { MIN_SHELF_ITEMS } from '../src/lib/media';

const storageKey = 'game-shelf-demo-v1';
/** The preview's two sample games for "you": Outer Wilds and Firewatch. */
export const myDemoGames = demoGames.filter(game => game.contributorId === 'you');

/**
 * Your two sample games, topped up with plain test games so the shelf holds `MIN_SHELF_ITEMS`
 * and "you" can join the games draw. The sample games come first, so they keep their places.
 */
export const myFullGameShelf: Game[] = [
  ...myDemoGames,
  ...Array.from({ length: Math.max(0, MIN_SHELF_ITEMS - myDemoGames.length) }, (_, index): Game => ({
    ...myDemoGames[index % myDemoGames.length],
    id: `test-shelf-game-${index + 1}`,
    title: `Test Shelf Game ${index + 1}`,
    note: 'A test game that fills your shelf so you can join the draw.',
  })),
];

/**
 * The preview starts "you" with an empty room, like a new account. Specs about your own shelf
 * start from a saved preview with your games instead: by default your two sample games, or
 * `myGames` (such as `myFullGameShelf`) in place of them. Saved before rooms, so the friends'
 * films and albums are added on load; later saves in the test are kept across reloads.
 */
export async function startWithMyDemoGames(page: Page, myGames: Game[] = myDemoGames) {
  const games = [...myGames, ...demoGames.filter(game => game.contributorId !== 'you')];
  await page.addInitScript(({ key, games }) => {
    try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ games, seedVersion: 99, collectionSeedVersion: 0 })); }
    catch { /* Storage unavailable: the spec fails on its own expectations. */ }
  }, { key: storageKey, games });
}
