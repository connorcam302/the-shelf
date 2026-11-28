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
    await page.locator('.game-index button').last().waitFor();
    if (name === 'desktop') {
      await page.locator('.scene-wrap canvas').waitFor();
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `.impeccable/review/expanded-3d-${name}.png`, fullPage: true });
    }
    await page.getByRole('button', { name: 'Simple view', exact: true }).click();
    await page.locator('.simple-shelf').waitFor();
    await page.locator('.simple-shelf img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => {}))));
    await page.screenshot({ path: `.impeccable/review/expanded-simple-${name}.png`, fullPage: true });
    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      games: document.querySelectorAll('.game-index button').length,
      brokenCovers: [...document.querySelectorAll('.simple-shelf img')].filter(img => !img.complete || !img.naturalWidth).length,
      rows: [...document.querySelectorAll('.case-row')].map(row => {
        row.scrollLeft = row.scrollWidth;
        const last = row.lastElementChild.getBoundingClientRect();
        const bounds = row.getBoundingClientRect();
        return { scrolls: row.scrollWidth > row.clientWidth, lastCoverReachable: last.right <= bounds.right && last.left >= bounds.left };
      }),
    }));
    await page.locator('.game-index').getByRole('button', { name: 'Sea of Stars', exact: true }).click();
    await page.getByRole('complementary', { name: 'Selected game details' }).getByRole('heading', { name: 'Sea of Stars', exact: true }).waitFor();
    console.log(JSON.stringify({ name, errors, ...layout }));
    await page.close();
  }
} finally { await browser.close(); }
