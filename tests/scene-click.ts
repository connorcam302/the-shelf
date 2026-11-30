import type { Page } from '@playwright/test';
import { OrthographicCamera, Vector3 } from 'three';
import type { MediaType } from '../src/lib/media';
import { shelfLayout } from '../src/lib/shelf-layout';

// Mirrors the settled, unzoomed shelf camera in src/components/shelf-scene.tsx.
const CAMERA_POSITION = [1.6, 4.4, 12] as const;
const CAMERA_TARGET = [0, 1.83, 0] as const;
const SPINE_OFFSET: Record<MediaType, number> = { game: 0.522, film: 0.522, music: 0.531 };

/**
 * Click the spine of the case at `index` on the unit at `unitX`.
 *
 * The camera pans toward a mouse pointer, so a mouse click would race that pan.
 * Settle the camera at centre, then click with a pen pointer, which the scene
 * handles like any click but the camera ignores.
 */
export async function clickCaseSpine(page: Page, { type, count, unitX = 0, index = 0 }: { type: MediaType; count: number; unitX?: number; index?: number }) {
  const canvas = page.locator('.scene-wrap canvas');
  await canvas.scrollIntoViewIfNeeded();
  const viewport = page.viewportSize()!;
  await page.mouse.move(viewport.width / 2, 20);
  // The pan eases at a rate of 7/s; after 1.5 s it is within a pixel of centre.
  await page.waitForTimeout(1500);
  const bounds = (await canvas.boundingBox())!;
  const { scale, placements } = shelfLayout(count, type);
  const [x, y, z] = placements[index].position;
  const camera = new OrthographicCamera(-bounds.width / 2, bounds.width / 2, bounds.height / 2, -bounds.height / 2, 0.1, 40);
  camera.position.set(CAMERA_POSITION[0] + unitX, CAMERA_POSITION[1], CAMERA_POSITION[2]);
  camera.lookAt(CAMERA_TARGET[0] + unitX, CAMERA_TARGET[1], CAMERA_TARGET[2]);
  camera.zoom = Math.min(bounds.width / 10.8, bounds.height / 5.05);
  camera.updateMatrixWorld(); camera.updateProjectionMatrix();
  const point = new Vector3(unitX + x, y, z + SPINE_OFFSET[type] * scale).project(camera);
  const clientX = bounds.x + (point.x + 1) * bounds.width / 2;
  const clientY = bounds.y + (1 - point.y) * bounds.height / 2;
  await canvas.evaluate((element, { clientX, clientY }) => {
    const init = { bubbles: true, cancelable: true, composed: true, clientX, clientY, pointerId: 7, pointerType: 'pen', isPrimary: true, button: 0 };
    element.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 0 }));
    element.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
    element.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));
  }, { clientX, clientY });
}
