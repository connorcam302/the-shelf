import type { MediaType } from './media';

// Preserve the original readable case sizes; furnishings adapt around them.
export const caseDepth = (type: MediaType) => type === 'music' ? 0.12 : 0.20;
export const caseHeight = (type: MediaType) => type === 'music' ? 1.04 : 1.47;
export const CASE_ROW_RIGHT = { game: 2.0, film: 1.10, music: 1.09 };

/** Fit the complete tilted silhouette, inside the case bay. Equipment keeps its own space even as rows fill up. */
export function shelfLayout(count: number, type: MediaType) {
  const columns = Math.max(type === 'music' ? 3 : 4, Math.ceil(count / 2));
  const caseWidth = type === 'music' ? 0.14 : 0.22;
  const spacing = Math.min(type === 'music' ? 0.17 : 0.28, (type === 'game' ? 5.12 : 3.95) / columns);
  const preferredScale = Math.min(1, spacing / caseWidth);
  const halfHeight = caseHeight(type) / 2;
  const halfWidth = caseWidth / 2;
  const step = type === 'game' ? Math.min(spacing / preferredScale, 0.21) : spacing / preferredScale;
  const raw: { x: number; row: number; lean: number; extentX: number; extentY: number }[] = [];
  for (let index = 0; index < count; index++) {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const rowCount = Math.min(columns, count - row * columns);
    const leaningCount = rowCount >= 6 ? (row === 0 ? 3 : 2) : rowCount >= 3 ? 1 : 0;
    const firstLeaning = rowCount - leaningCount;
    const lean = column >= firstLeaning ? (row === 0 ? 0.16 : 0.19) : 0;
    const extentX = halfWidth * Math.cos(lean) + halfHeight * Math.sin(lean);
    const extentY = halfHeight * Math.cos(lean) + halfWidth * Math.sin(lean);
    let x = column * step;
    if (lean) x = raw[index - 1].x + (column === firstLeaning
      ? halfWidth * (1 + Math.cos(lean)) + halfHeight * Math.sin(lean)
      : 2 * halfWidth / Math.cos(lean));
    raw.push({ x, row, lean, extentX, extentY });
  }
  const left = type === 'game' ? -3.12 : -3.08;
  const min = -halfWidth;
  const max = Math.max(halfWidth, ...raw.map(item => item.x + item.extentX));
  const scale = Math.min(preferredScale, (CASE_ROW_RIGHT[type] - left) / (max - min));
  return { columns, scale, spacing: step * scale, placements: raw.map(item => ({
    position: [left + (item.x - min) * scale, (item.row === 0 ? 2.015 : 0.255) + item.extentY * scale, 0.24] as [number, number, number],
    lean: item.lean,
  })) };
}
