import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

await mkdir('.impeccable/review', { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:3000/collection', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '3D shelf', exact: true }).click();
    await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
    await page.getByRole('navigation').getByRole('link', { name: 'This month', exact: true }).click();
    await page.getByRole('button', { name: 'Run October’s draw', exact: true }).click();
    const shelf = page.locator('.monthly-reveal');
    await shelf.locator('canvas').waitFor();
    await page.waitForTimeout(900);
    await shelf.screenshot({ path: `.impeccable/review/draw-idle-${name}.png` });
    await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
    await page.waitForTimeout(230);
    await shelf.screenshot({ path: `.impeccable/review/draw-tease-${name}.png` });
    await page.locator('.assignment-reveal h3').waitFor();
    await page.waitForTimeout(300);
    await shelf.screenshot({ path: `.impeccable/review/draw-winner-${name}.png` });
    await shelf.getByRole('button', { name: 'Show back', exact: true }).click();
    await shelf.getByRole('article').waitFor();
    await page.waitForTimeout(1000);
    await shelf.screenshot({ path: `.impeccable/review/draw-back-${name}.png` });
    console.log(JSON.stringify({ name, errors, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth) }));
    await page.close();
  }
} finally { await browser.close(); }
