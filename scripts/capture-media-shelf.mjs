import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

await mkdir('.impeccable/review', { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
const results = [];
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:3000/collection', { waitUntil: 'domcontentloaded' });
    const scene = page.locator('.scene-wrap [data-unit-count="3"]');
    if (name === 'desktop') await scene.locator('canvas').waitFor({ timeout: 60_000 });
    else await page.locator('.simple-shelf').waitFor();
    for (const [unit, targetX, next] of [['game', 0, 'Films'], ['film', 12, 'Music'], ['music', 24, 'Games']]) {
      if (name === 'desktop') {
        await page.waitForFunction(x => document.querySelector('.scene-wrap [data-camera-phase="settled"]')?.getAttribute('data-camera-x') === String(x), targetX, { timeout: 30_000 });
        await page.locator('.scene-wrap [aria-busy="false"]').waitFor({ timeout: 60_000 });
        await page.mouse.move(width / 2, 20);
        await page.waitForTimeout(300);
      } else {
        await page.locator('.simple-shelf img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => {}))));
      }
      const path = `.impeccable/review/media-${name}-${unit}.png`;
      await page.screenshot({ path, fullPage: true });
      results.push({ name, unit, path, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), errors: [...errors] });
      if (name === 'desktop' && unit !== 'game') {
        await page.locator('.collection-browse summary').click();
        const title = unit === 'film' ? 'Arrival' : 'Dummy';
        await page.locator('.game-index').getByRole('button', { name: title, exact: true }).click();
        await page.getByRole('article', { name: `${title} box details`, exact: true }).waitFor();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `.impeccable/review/media-${unit}-inspection.png`, fullPage: true });
        await page.keyboard.press('Escape');
        await page.locator('.collection-browse summary').click();
      }
      await page.getByRole('button', { name: `Next: ${next}`, exact: true }).click();
    }
    await page.close();
  }
  for (const [name, width, height, spatial] of [['phone-3d', 390, 844, true], ['small-phone', 320, 740, false], ['tablet', 820, 1180, true]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:3000/collection', { waitUntil: 'domcontentloaded' });
    if (spatial) await page.getByRole('button', { name: '3D shelf', exact: true }).click();
    const units = page.getByRole('navigation', { name: 'Shelving units' });
    await units.getByRole('button', { name: /^Music/ }).click();
    if (spatial) {
      await page.locator('.scene-wrap [aria-busy="false"]').waitFor({ timeout: 60_000 });
      await page.waitForFunction(() => document.querySelector('.scene-wrap [data-camera-phase="settled"]')?.getAttribute('data-camera-x') === '24', null, { timeout: 30_000 });
    }
    await page.evaluate(() => scrollTo(0, 0));
    const path = `.impeccable/review/media-${name}-music.png`;
    await page.screenshot({ path, fullPage: true });
    const navBounds = await units.getByRole('button').evaluateAll(buttons => buttons.map(button => {
      const { x, y, width, height } = button.getBoundingClientRect(); return { x, y, width, height };
    }));
    results.push({ name, unit: 'music', path, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), navBounds, errors });
    await page.close();
  }
  await writeFile('.impeccable/review/media-layout-results.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally { await browser.close(); }
