import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { demoGames } from './club';
import { additionalDemoMedia, demoMedia, originalDemoMedia } from './media-catalog';
import { COLLECTION_SEED_VERSION, MIN_SHELF_ITEMS, cameraJourney, mediaDuration, mediaTypeOf, shelfTooShortMessage, startingDemoCollection, upgradeMediaCollection } from './media';

test('legacy collections keep edits and receive other media once', () => {
  const custom = { ...demoGames[0], id: 'custom', title: 'A custom recommendation' };
  const saved = [custom, ...demoGames.slice(1)];
  const upgraded = upgradeMediaCollection(saved);
  assert.equal(mediaTypeOf(custom), 'game');
  assert.ok(upgraded.includes(custom));
  assert.ok(!upgraded.some(item => item.id === 'outer-wilds'));
  // Seeds only add the friends' films and albums; yours start empty.
  const friends = (type: string) => demoMedia.filter(item => item.mediaType === type && item.contributorId !== 'you').length;
  assert.equal(upgraded.filter(item => item.mediaType === 'film').length, friends('film'));
  assert.equal(upgraded.filter(item => item.mediaType === 'music').length, friends('music'));
  const removed = upgraded.filter(item => item.id !== demoMedia[0].id);
  assert.equal(upgradeMediaCollection(removed, COLLECTION_SEED_VERSION), removed);
  assert.deepEqual(upgradeMediaCollection(upgraded), upgraded);
});

test('the expanded seed preserves version-one removals and existing edits', () => {
  const edited = { ...additionalDemoMedia[0], note: 'My own recommendation' };
  const saved = [...demoGames, ...originalDemoMedia.filter(item => item.id !== 'film-arrival' && item.id !== 'music-dummy'), edited];
  const upgraded = upgradeMediaCollection(saved, 1);
  assert.ok(upgraded.includes(edited));
  assert.ok(!upgraded.some(item => item.id === 'film-arrival' || item.id === 'music-dummy'));
  assert.equal(upgraded.filter(item => item.id === edited.id).length, 1);
  assert.equal(upgraded.filter(item => item.mediaType === 'film').length, demoGames.length - 1);
  assert.equal(upgraded.filter(item => item.mediaType === 'music').length, demoGames.length - 1);
  const removed = upgraded.filter(item => item.id !== additionalDemoMedia.at(-1)!.id);
  assert.equal(upgradeMediaCollection(removed, COLLECTION_SEED_VERSION), removed);
});

test('media seed has valid local covers, durations and media-specific facts', () => {
  for (const item of demoMedia) {
    assert.ok(existsSync(new URL(`../../public${item.cover}`, import.meta.url)));
    assert.ok(item.creator && item.note && item.hours > 0);
    assert.equal(item.platforms.length, 0);
    assert.match(mediaDuration(item), /^\d+ min$/);
  }
  assert.equal(new Set(demoMedia.map(item => item.id)).size, demoMedia.length);
});

test('camera journey pulls back before panning and zooms in only after arrival', () => {
  assert.deepEqual(cameraJourney(0, 0, 10), { x: 0, zoom: 1, phase: 'zoom-out' });
  assert.equal(cameraJourney(0.2, 0, 10).x, 0);
  assert.equal(cameraJourney(0.25, 0, 10).zoom, 0.66);
  assert.deepEqual(cameraJourney(0.5, 0, 10), { x: 5, zoom: 0.66, phase: 'pan' });
  assert.equal(cameraJourney(0.8, 0, 10).x, 10);
  assert.deepEqual(cameraJourney(1, 0, 10), { x: 10, zoom: 1, phase: 'settled' });
  assert.equal(cameraJourney(0.5, 20, 0).x, 10);
});

test('the demo club starts you with empty shelves and the friends with full ones', () => {
  const collection = startingDemoCollection(demoGames);
  assert.equal(collection.filter(item => item.contributorId === 'you').length, 0);
  for (const friend of ['maya', 'sam', 'alex']) for (const type of ['game', 'film', 'music'] as const) {
    assert.ok(collection.filter(item => item.contributorId === friend && mediaTypeOf(item) === type).length >= MIN_SHELF_ITEMS, `${friend}'s ${type} shelf counts`);
  }
  // Upgrading a saved collection never puts sample items on your shelves either.
  assert.equal(upgradeMediaCollection([], 0).filter(item => item.contributorId === 'you').length, 0);
});

test('a short shelf says how many more it needs', () => {
  assert.equal(shelfTooShortMessage('game', 0), 'Put 5 games on your shelf to join this draw.');
  assert.equal(shelfTooShortMessage('music', 3), 'Put 5 albums on your shelf to join this draw. Add 2 more.');
  assert.equal(shelfTooShortMessage('music', 0, 1), 'Put an album on your shelf to join this draw.');
});
