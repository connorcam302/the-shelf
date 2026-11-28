import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

await mkdir('.impeccable/review', { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:3000/collection', { waitUntil: 'networkidle' });
    await page.locator('.game-index button').first().waitFor();
    if (name === 'desktop') {
      const button = page.getByRole('button', { name: '3D shelf', exact: true });
      if (await button.isEnabled()) await button.click();
      await page.locator('canvas').waitFor();
      await page.waitForTimeout(2000);
    }
    await page.screenshot({ path: `.impeccable/review/${name}.png`, fullPage: true });
    console.log(JSON.stringify({ name, errors, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), canvases: await page.locator('canvas').count() }));
    await page.close();
  }
} finally { await browser.close(); }
