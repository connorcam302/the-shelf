import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

await mkdir('.impeccable/review', { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.goto('http://localhost:3000/collection', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '3D shelf', exact: true }).click();
    await page.locator('.scene-wrap canvas').waitFor();
    await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
    await page.getByRole('article', { name: 'Firewatch box details' }).waitFor();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `.impeccable/review/inspection-${name}.png`, fullPage: true });
    console.log(JSON.stringify({ name, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth) }));
    await page.getByRole('button', { name: 'Show cover', exact: true }).click();
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `.impeccable/review/case-front-${name}.png`, fullPage: true });
    await page.close();
  }
} finally { await browser.close(); }
