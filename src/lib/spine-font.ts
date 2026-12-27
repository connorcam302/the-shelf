/**
 * The code points in public/fonts/dm-sans-latin-600-normal.woff, as inclusive ranges. For anything
 * else the 3D text library fetches a fallback font from a CDN, which our CSP blocks, and then never
 * says it's finished. spine-font.test.ts checks these against the font file.
 */
export const SPINE_FONT_RANGES: readonly (readonly [number, number])[] = [
  [0x20, 0x7e], [0xa0, 0xac], [0xae, 0xff], [0x102, 0x102], [0x131, 0x131], [0x152, 0x153], [0x2c6, 0x2c6],
  [0x2da, 0x2da], [0x2dc, 0x2dc], [0x300, 0x301], [0x303, 0x304], [0x308, 0x308], [0x2013, 0x2014],
  [0x2018, 0x201a], [0x201c, 0x201e], [0x2022, 0x2022], [0x2026, 0x2026], [0x2039, 0x203a], [0x2044, 0x2044],
  [0x20ac, 0x20ac], [0x2122, 0x2122], [0x2191, 0x2191], [0x2193, 0x2193], [0x2212, 0x2212], [0x2215, 0x2215],
];

/** Whether the 3D text library can set this title from the spine font alone. */
export const spineFontCovers = (title: string) => Array.from(title).every(character => {
  const code = character.codePointAt(0)!;
  return SPINE_FONT_RANGES.some(([first, last]) => code >= first && code <= last);
});
