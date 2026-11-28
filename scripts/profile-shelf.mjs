import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

// Reproducible render-work counts, not a hardware FPS benchmark. SwiftShader
// is deliberately retained so this can run on machines without a display GPU.
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
const output = '.impeccable/review';
const prefix = process.env.SCENE_PROFILE_PREFIX || 'details';
await mkdir(output, { recursive: true });
const reports = [];
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['mobile', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.__renderStats = { draws: 0, triangles: 0, frames: {}, stamp: 0 };
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = cb => raf.call(window, stamp => { window.__renderStats.stamp = stamp; cb(stamp); });
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
        const original = WebGL2RenderingContext.prototype[name];
        WebGL2RenderingContext.prototype[name] = function (...args) {
          const s = window.__renderStats;
          s.draws++;
          const vertices = name.includes('Elements') ? args[1] : args[2];
          const instances = name.endsWith('Instanced') ? args[name.includes('Elements') ? 4 : 3] : 1;
          if (args[0] === 4) s.triangles += vertices / 3 * instances;
          s.frames[s.stamp] = (s.frames[s.stamp] || 0) + 1;
          return original.apply(this, args);
        };
      }
    });
    await page.goto(new URL('/collection', process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000').href);
    await page.getByRole('button', { name: '3D shelf', exact: true }).click();
    await page.locator('[data-shelf-layout][aria-busy="false"]').waitFor({ timeout: 60000 });
    await page.mouse.move(width / 2, 20);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${output}/${prefix}-${name}.png`, fullPage: true });
    if (name === 'desktop') {
      const room = await page.locator('.shelf-room').boundingBox();
      await page.screenshot({ path: `${output}/${prefix}-shelf.png`, clip: room });
      await page.screenshot({ path: `${output}/${prefix}-props.png`, clip: {
        x: room.x + room.width * 0.66, y: room.y + room.height * 0.23,
        width: room.width * 0.22, height: room.height * 0.70,
      } });
    }
    await page.evaluate(() => { Object.assign(window.__renderStats, { draws: 0, triangles: 0, frames: {} }); });
    await page.mouse.move(30, 20);
    await page.waitForTimeout(3000);
    const report = await page.evaluate(() => {
      const s = window.__renderStats;
      const f = Object.values(s.frames);
      return {
        frames: f.length,
        drawsPerFrame: Math.round(s.draws / f.length),
        trianglesPerFrame: Math.round(s.triangles / f.length),
        minDraws: Math.min(...f), maxDraws: Math.max(...f),
        boxBacks: document.querySelectorAll('.box-back').length,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    await page.waitForTimeout(4000);
    await page.evaluate(() => { Object.assign(window.__renderStats, { draws: 0, triangles: 0, frames: {} }); });
    await page.waitForTimeout(1200);
    report.idleDraws = await page.evaluate(() => window.__renderStats.draws);
    await page.locator('.collection-browse summary').click();
    await page.locator('.game-index').getByRole('button', { name: 'Firewatch', exact: true }).click();
    await page.getByRole('article', { name: 'Firewatch box details' }).waitFor();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${output}/${prefix}-back-${name}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Show cover', exact: true }).click();
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${output}/${prefix}-cover-${name}.png`, fullPage: true });
    reports.push({ name, ...report, errors });
    console.log(JSON.stringify(reports.at(-1)));
    await page.close();
  }
  await writeFile(`${output}/${prefix}-after.json`, JSON.stringify(reports, null, 2));
} finally { await browser.close(); }
