import { expect, test } from '@playwright/test';

test('the dressed shelf stays inside its render budget and stops drawing when settled', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1050 });
  // Keep a legitimate minute-boundary clock update outside the idle sample.
  await page.clock.setFixedTime(new Date('2026-10-06T10:00:00Z'));
  await page.addInitScript(() => {
    const stats = { draws: 0, triangles: 0, frames: {} as Record<number, number>, stamp: 0 };
    Object.assign(window, { sceneRenderBudget: stats });
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => raf.call(window, stamp => { stats.stamp = stamp; callback(stamp); });
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const) {
      const original = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args: number[]) {
        stats.draws++;
        const vertices = name.includes('Elements') ? args[1] : args[2];
        const instances = name.endsWith('Instanced') ? args[name.includes('Elements') ? 4 : 3] : 1;
        if (args[0] === 4) stats.triangles += vertices / 3 * instances;
        stats.frames[stats.stamp] = (stats.frames[stats.stamp] || 0) + 1;
        return Reflect.apply(original, this, args);
      };
    }
  });
  const read = () => page.evaluate(() => (window as unknown as { sceneRenderBudget: {
    draws: number; triangles: number; frames: Record<number, number>;
  } }).sceneRenderBudget);
  // The fullest shelf in the preview: Maya's room (no route shows all 64 sample games any more).
  await page.goto('/room/maya');
  await expect(page.locator('[data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(page.locator('.game-index button')).toHaveCount(21);
  await page.mouse.move(720, 20);
  const settled = async () => {
    const before = (await read()).draws;
    await page.waitForTimeout(600);
    return (await read()).draws === before;
  };
  await expect.poll(settled, { timeout: 20_000 }).toBe(true);
  await page.evaluate(() => {
    const stats = (window as unknown as { sceneRenderBudget: { draws: number; triangles: number; frames: object } }).sceneRenderBudget;
    Object.assign(stats, { draws: 0, triangles: 0, frames: {} });
  });
  await page.mouse.move(30, 20);
  await expect.poll(async () => (await read()).draws).toBeGreaterThan(0);
  await expect.poll(settled, { timeout: 20_000 }).toBe(true);
  const stats = await read();
  const frames = Object.keys(stats.frames).length;
  // Includes visible cover/spine meshes and the new scenery; leaves room for
  // small refinements while preventing the former 809 calls / 193k triangles.
  expect(stats.draws / frames).toBeLessThan(500);
  expect(stats.triangles / frames).toBeLessThan(60_000);
  const idle = stats.draws;
  await page.waitForTimeout(1200);
  expect((await read()).draws).toBe(idle);
});
