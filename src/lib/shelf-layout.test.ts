import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { MEDIA_TYPES } from './media';
import { caseDepth, caseHeight, shelfLayout } from './shelf-layout';

test('media retain their original readable case sizes', () => {
  for (const type of MEDIA_TYPES) for (const count of [1, 8, 32]) {
    assert.equal(shelfLayout(count, type).scale, 1);
  }
  // The established 64-item shelves before the room-furniture changes.
  assert.ok(Math.abs(shelfLayout(64, 'game').scale - 0.7272727272727273) < 1e-12);
  assert.ok(Math.abs(shelfLayout(64, 'film').scale - 0.5610795454545455) < 1e-12);
  assert.ok(Math.abs(shelfLayout(64, 'music').scale - 0.8816964285714285) < 1e-12);
  assert.equal(caseDepth('game'), 0.20);
  assert.equal(caseDepth('film'), 0.20);
  assert.equal(caseDepth('music'), 0.12);
});

test('complete rotated cases stay on their planks and clear the equipment in both rows', () => {
  // Leftmost physical prop bounds: game books, film tins, music jewel-case stack.
  const propLeft = { game: 2.20, film: 1.315, music: 1.29 };
  for (const type of MEDIA_TYPES) for (const count of [1, 5, 14, 64, 65, 128, 256]) {
    const { columns, placements, scale } = shelfLayout(count, type);
    for (const [index, { position, lean }] of placements.entries()) {
      const yaw = Math.PI / 2;
      const matrix = new Matrix4().compose(new Vector3(...position), new Quaternion().setFromEuler(new Euler(0, 0, lean)), new Vector3(scale, scale, scale))
        .multiply(new Matrix4().makeRotationY(yaw));
      const box = new Box3(new Vector3(-0.535, -caseHeight(type) / 2, -(caseDepth(type) + 0.009) / 2), new Vector3(0.535, caseHeight(type) / 2, (caseDepth(type) + 0.009) / 2)).applyMatrix4(matrix);
      const plank = index < columns ? 2.015 : 0.255;
      assert.ok(box.min.x > -3.18, `${type}: side panel collision`);
      assert.ok(box.max.x < propLeft[type] - 0.19, `${type}: equipment collision`);
      assert.ok(box.min.y >= plank - 0.002, `${type}: below plank`);
      assert.ok(box.min.y < plank + 0.004, `${type}: floating above plank`);
      assert.ok(box.min.z > -0.32 && box.max.z < 0.805, `${type}: outside shelf depth`);
    }
  }
});
