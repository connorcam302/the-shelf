import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const output = '.impeccable/review';
const plantOnly = process.argv.includes('--plant');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
const results = [];
try {
  for (const [name, width, height] of [['desktop', 1440, 1050], ['phone', 390, 844], ['tablet', 820, 1180]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Freeze actual rendered journey frames for review without shipping capture
    // controls in the app or replacing the scene with a separately staged view.
    await page.addInitScript(() => {
      const nativeRAF = window.requestAnimationFrame.bind(window);
      const pending = [];
      const capture = { target: null, frozen: false, resumeAt(target = null) {
        this.target = target; this.frozen = false;
        for (const callback of pending.splice(0)) nativeRAF(callback);
      } };
      window.__roomCapture = capture;
      window.requestAnimationFrame = callback => nativeRAF(timestamp => {
        const scene = document.querySelector('[data-camera-phase]');
        if (capture.target !== null && scene?.dataset.cameraPhase === 'pan' && Math.abs(Number(scene.dataset.cameraX) - capture.target) < 0.6) capture.frozen = true;
        if (capture.frozen) pending.push(callback); else callback(timestamp);
      });
    });
    await page.goto('http://localhost:3000/collection', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '3D shelf', exact: true }).click();
    const scene = page.locator('.scene-wrap [data-unit-count="3"]');
    await scene.locator('canvas').waitFor();
    await page.locator('.scene-wrap [aria-busy="false"]').waitFor({ timeout: 60_000 });
    async function settled(x) {
      await page.waitForFunction(x => {
        const scene = document.querySelector('[data-camera-phase]');
        return scene?.dataset.cameraPhase === 'settled' && Number(scene.dataset.cameraX) === x;
      }, x, { timeout: 30_000, polling: 50 });
    }
    async function snap(state) {
      await page.evaluate(() => scrollTo(0, 0));
      const path = `${output}/${plantOnly ? 'plant' : 'room'}-${name}-${state}.png`;
      await page.screenshot({ path, fullPage: true });
      results.push({ name, state, path, cameraX: await scene.getAttribute('data-camera-x'), zoom: await scene.getAttribute('data-camera-zoom'), overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), errors: [...errors] });
    }
    async function freeze(target) {
      await page.evaluate(target => window.__roomCapture.resumeAt(target), target);
      await page.waitForFunction(() => window.__roomCapture.frozen, null, { timeout: 30_000, polling: 50 });
    }
    async function begin(next, target) {
      await page.evaluate(target => window.__roomCapture.resumeAt(target), target);
      await page.getByRole('button', { name: `Next: ${next}`, exact: true }).click();
      await page.waitForFunction(() => window.__roomCapture.frozen, null, { timeout: 30_000, polling: 50 });
    }
    await settled(0);
    await page.mouse.move(width / 2, 20);
    if (plantOnly) {
      await page.getByRole('button', { name: 'Next: Films', exact: true }).click();
      await settled(12);
      if (name === 'desktop') await snap('films');
      await begin('Music', 18);
      await snap('plant-table');
      await page.close();
      continue;
    }
    if (name === 'desktop') await snap('games');
    await begin('Films', name === 'desktop' ? 0 : 6);
    if (name === 'desktop') { await snap('zoom-out'); await freeze(6); }
    await snap('seating');
    await page.evaluate(() => window.__roomCapture.resumeAt());
    await settled(12);
    if (name !== 'tablet') await snap('films');
    await begin('Music', 18);
    await snap('plant-table');
    await page.evaluate(() => window.__roomCapture.resumeAt());
    await settled(24);
    if (name !== 'phone') await snap('music');
    await page.close();
  }
  await writeFile(`${output}/${plantOnly ? 'plant' : 'room'}-layout-results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally { await browser.close(); }
