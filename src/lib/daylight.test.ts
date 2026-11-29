import assert from 'node:assert/strict';
import test from 'node:test';
import { daylightAt, mixColor } from './daylight';

test('names the phase of the day', () => {
  assert.equal(daylightAt(0).phase, 'night');
  assert.equal(daylightAt(7).phase, 'dawn');
  assert.equal(daylightAt(12).phase, 'day');
  assert.equal(daylightAt(19).phase, 'dusk');
  assert.equal(daylightAt(23).phase, 'night');
});

test('daylight comes through the window by day and the lamp takes over at night', () => {
  const noon = daylightAt(13), midnight = daylightAt(0);
  assert.equal(midnight.sun.opacity, 0);
  assert.ok(noon.sun.opacity > 0.1);
  assert.ok(noon.key.intensity > midnight.key.intensity * 4);
  assert.ok(midnight.lamp.light > noon.lamp.light * 2);
  assert.equal(noon.wall, '#ffffff');
  assert.ok(midnight.stars > 0.9 && noon.stars === 0);
});

test('wraps round midnight and blends smoothly between keyframes', () => {
  assert.deepEqual(daylightAt(24), daylightAt(0));
  assert.deepEqual(daylightAt(-1), daylightAt(23));
  const before = daylightAt(18.49).key.intensity, at = daylightAt(18.5).key.intensity, after = daylightAt(18.51).key.intensity;
  assert.ok(Math.abs(before - at) < 0.01 && Math.abs(after - at) < 0.01);
});

test('mixes hex colours channel by channel', () => {
  assert.equal(mixColor('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixColor('#102030', '#102030', 0.3), '#102030');
});
