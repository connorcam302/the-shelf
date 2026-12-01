import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKDROP_KEYS, BACKDROP_SCRIPT, daylightAt, mixColor, paintBackdrop } from './daylight';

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

test('the backdrop is deep blue at night and warm by day', () => {
  const channels = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const [night, dawn, noon, dusk] = [0, 6.5, 13, 18.5].map(hour => channels(daylightAt(hour).backdrop));
  assert.ok(Math.max(...night) < 70, 'night is dark');
  assert.ok(night[2] > night[0], 'night is cool');
  for (const warm of [dawn, noon, dusk]) assert.ok(Math.min(...warm) > 130 && warm[0] > warm[2], 'day is light and warm');
});

const paint = (hour: number) => {
  const props: Record<string, string> = {};
  const light = paintBackdrop(BACKDROP_KEYS, hour, { style: { setProperty: (name, value) => { props[name] = value; } } });
  return { light, props };
};

test('text on the backdrop turns light at night and stays readable all day', () => {
  assert.equal(paint(0).light, true);
  assert.equal(paint(13).light, false);
  const luminance = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
  // Neither text colour reaches 4.5:1 while the backdrop passes through mid-tones at
  // dawn and dusk; that changeover stays brief and above 3:1, the large-text minimum.
  let below = 0;
  for (let minute = 0; minute < 24 * 60; minute++) {
    const { light, props } = paint(minute / 60);
    const a = luminance(props['--room-wall']), b = luminance(light ? '#f3ede2' : '#263128');
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    assert.ok(ratio >= 3, `contrast ${ratio.toFixed(2)} at ${(minute / 60).toFixed(2)}`);
    if (ratio < 4.5) below++;
  }
  assert.ok(below <= 45, `${below} minutes a day below 4.5:1`);
});

test('the painted backdrop and the pre-paint script both match daylightAt', () => {
  for (const hour of [0, 3.2, 6, 7.75, 12, 17, 18.9, 19.4, 21, 23.5]) {
    assert.equal(paint(hour).props['--room-wall'], daylightAt(hour).backdrop, `paint at ${hour}`);
    const props: Record<string, string> = {};
    new Function('location', 'document', BACKDROP_SCRIPT)({ search: `?hour=${hour}` }, { documentElement: { style: { setProperty: (name: string, value: string) => { props[name] = value; } } } });
    assert.deepEqual(props, paint(hour).props, `script at ${hour}`);
  }
});
