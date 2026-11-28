import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { demoGames } from './club';
import { additionalDemoMedia, demoMedia, originalDemoMedia } from './media-catalog';
import { COLLECTION_SEED_VERSION, cameraJourney, mediaDuration, mediaTypeOf, upgradeMediaCollection } from './media';

test('legacy collections keep edits and receive other media once', () => {
  const custom = { ...demoGames[0], id: 'custom', title: 'A custom recommendation' };
  const saved = [custom, ...demoGames.slice(1)];
  const upgraded = upgradeMediaCollection(saved);
  assert.equal(mediaTypeOf(custom), 'game');
  assert.ok(upgraded.includes(custom));
  assert.ok(!upgraded.some(item => item.id === 'outer-wilds'));
  assert.equal(upgraded.filter(item => item.mediaType === 'film').length, demoGames.length);
  assert.equal(upgraded.filter(item => item.mediaType === 'music').length, demoGames.length);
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
