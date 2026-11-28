import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const out = '.impeccable/review/home-room';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
const results = [];
try {
  for (const [name, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844], ['compact', 1280, 720]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:3000');
    await page.locator('.room-world [aria-busy="false"]').waitFor({ timeout: 90000 });
    await page.waitForFunction(() => document.querySelector('[data-camera-phase]')?.dataset.cameraPhase === 'overview');
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
    results.push({ name, errors, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), heading: await page.locator('h1').innerText() });
    if (name === 'desktop') {
      const canvas = await page.locator('canvas').elementHandle();
      await page.getByRole('navigation', { name: 'Explore the shelves' }).getByRole('link', { name: 'Films' }).click();
      await page.waitForURL('**/collection');
      await page.waitForFunction(() => { const scene = document.querySelector('[data-camera-phase]'); return scene?.dataset.cameraPhase === 'settled' && scene.dataset.cameraX === '12'; }, null, { timeout: 60000 });
      results.push({ state: 'film collection', sameCanvas: await canvas.evaluate(el => el === document.querySelector('canvas')) });
      await page.screenshot({ path: `${out}/collection.png`, fullPage: true });
      await page.getByRole('link', { name: 'The Shelf home', exact: true }).click();
      await page.getByRole('button', { name: 'Join October’s game swap' }).click();
      await page.waitForURL('**/month');
      results.push({ state: 'joined swap', joined: await page.getByRole('button', { name: 'You’re in for October' }).isVisible() });
    }
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.goto('http://localhost:3000');
  await page.locator('.home-mini-shelf').last().waitFor();
  await page.screenshot({ path: `${out}/simple-mobile.png`, fullPage: true });
  results.push({ state: 'reduced motion', miniShelves: await page.locator('.home-mini-shelf').count(), canvas: await page.locator('canvas').count() });
  await writeFile(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally { await browser.close(); }
