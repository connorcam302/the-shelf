import { expect, test, type Page } from '@playwright/test';
import { OrthographicCamera, Vector3 } from 'three';

test.use({ viewport: { width: 1440, height: 1050 }, timezoneId: 'Europe/London' });
test.setTimeout(90_000);

async function openShelf(page: Page) {
  await page.goto('/collection');
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
  await expect(page.locator('[data-shelf-layout]')).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
}

async function hoverProp(page: Page, position: [number, number, number]) {
  const bounds = (await page.locator('.scene-wrap canvas').boundingBox())!;
  const camera = new OrthographicCamera(-bounds.width / 2, bounds.width / 2, bounds.height / 2, -bounds.height / 2, 0.1, 100);
  camera.position.set(1.6, 4.4, 12);
  camera.lookAt(0, 1.83, 0);
  camera.zoom = Math.min(bounds.width / 10.8, bounds.height / 5.05);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const point = new Vector3(...position).project(camera);
  await page.mouse.move(bounds.x + (point.x + 1) * bounds.width / 2, bounds.y + (1 - point.y) * bounds.height / 2);
}

test('random artwork survives scene remounts and each shelf prop responds to hover', async ({ page }) => {
  await openShelf(page);
  const shelf = page.locator('[data-shelf-layout]');
  const artwork = await shelf.getAttribute('data-wall-art');
  expect(artwork).toBeTruthy();
  expect(await shelf.getAttribute('data-wall-art-cover')).toMatch(/^\/covers\/.+\.jpg$/);
  const canvas = page.locator('.scene-wrap canvas');
  for (const [name, position] of [
    ['controller', [2.63, 2.635, 0.23]],
    ['books', [2.64, 2.18, 0.26]],
    ['plant', [2.70, 0.79, 0.23]],
  ] as const) {
    await hoverProp(page, [...position]);
    await expect(canvas).toHaveAttribute('data-hovered-prop', name);
    await page.waitForTimeout(800);
    await expect(canvas).toHaveAttribute('data-hovered-prop', name);
    await page.locator('.shelf-room').screenshot({ path: `.impeccable/review/live-details-hover-${name}.png` });
    await page.mouse.move(720, 20);
    await expect(canvas).not.toHaveAttribute('data-hovered-prop');
  }
  await page.getByRole('button', { name: 'Simple view', exact: true }).click();
  await expect(shelf).toHaveCount(0);
  await page.getByRole('button', { name: '3D shelf', exact: true }).click();
  await expect(shelf).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
  await expect(shelf).toHaveAttribute('data-wall-art', artwork!);
});

test('wall clock rolls into the next local hour without reloading', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-06T10:58:00Z') });
  await openShelf(page);
  const canvas = page.locator('.scene-wrap canvas');
  await page.clock.pauseAt(new Date('2026-10-06T10:59:59Z'));
  await expect(canvas).toHaveAttribute('data-clock-time', '11:59');
  await page.clock.runFor(1100);
  await expect(canvas).toHaveAttribute('data-clock-time', '12:00');
  // A returning tab re-reads wall time immediately instead of replaying ticks.
  await page.clock.fastForward('10:00');
  await expect(canvas).toHaveAttribute('data-clock-time', '12:10');
});
