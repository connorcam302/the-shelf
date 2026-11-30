import type { Page } from '@playwright/test';
import { demoGames } from '../src/lib/club';

const storageKey = 'game-shelf-demo-v1';
/** The two games these specs give the preview's "you": Outer Wilds and Firewatch. */
export const myDemoGames = demoGames.filter(game => game.contributorId === 'you');

/**
 * The preview starts "you" with an empty room, like a new account. Specs about your own shelf
 * start from a saved preview with your two sample games instead. Saved before rooms, so the
 * friends' films and albums are added on load; later saves in the test are kept across reloads.
 */
export async function startWithMyDemoGames(page: Page) {
  await page.addInitScript(({ key, games }) => {
    try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ games, seedVersion: 99, collectionSeedVersion: 0 })); }
    catch { /* Storage unavailable: the spec fails on its own expectations. */ }
  }, { key: storageKey, games: demoGames });
}
