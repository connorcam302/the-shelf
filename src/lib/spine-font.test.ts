import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { SPINE_FONT_RANGES, spineFontCovers } from './spine-font';

/** The printable code points in a WOFF font's character map (its format 4 subtables). */
function fontCodePoints(path: string) {
  const font = readFileSync(path), codes = new Set<number>();
  for (let entry = 44; entry < 44 + font.readUInt16BE(12) * 20; entry += 20) {
    if (font.toString('latin1', entry, entry + 4) !== 'cmap') continue;
    const offset = font.readUInt32BE(entry + 4), packed = font.readUInt32BE(entry + 8), full = font.readUInt32BE(entry + 12);
    const data = font.subarray(offset, offset + packed), cmap = packed < full ? inflateSync(data) : data;
    for (let index = 0; index < cmap.readUInt16BE(2); index++) {
      const table = cmap.subarray(cmap.readUInt32BE(8 + index * 8));
      if (table.readUInt16BE(0) !== 4) continue;
      const segments = table.readUInt16BE(6);
      for (let at = 0; at < segments; at += 2) {
        for (let code = table.readUInt16BE(16 + segments + at); code <= table.readUInt16BE(14 + at); code++) codes.add(code);
      }
    }
  }
  return [...codes].filter(code => code >= 0x20 && code !== 0xffff).sort((a, b) => a - b);
}

test('the listed ranges are exactly what the spine font contains', () => {
  const listed = SPINE_FONT_RANGES.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, index) => first + index));
  assert.deepEqual(listed, fontCodePoints('public/fonts/dm-sans-latin-600-normal.woff'));
});

test('titles outside the spine font are recognised', () => {
  for (const title of ['Firewatch', 'Pokémon™ Let’s Go', 'Lumines — Arise…']) assert.equal(spineFontCovers(title), true, title);
  // The second is MusicBrainz's typographic hyphen, not the keyboard's.
  for (const title of ['Ōkami', 'Spider\u2010Man', '東京', 'Game 😀', 'Zero\u200bwidth']) assert.equal(spineFontCovers(title), false, title);
});
