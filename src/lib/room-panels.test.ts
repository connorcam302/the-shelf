import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { config as proxyConfig } from '../proxy';
import { safeReturnPath } from './auth/redirect';
import { ROOM_PANELS, ROOM_PANEL_IDS, isPlainClick, panelForPath } from './room-panels';

const root = join(__dirname, '..', '..');
const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
});

test('each panel route maps back to its panel, and other routes to none', () => {
  for (const id of ROOM_PANEL_IDS) assert.equal(panelForPath(ROOM_PANELS[id].href), id);
  for (const path of ['/', '/collection', '/room', '/room/abc', '/login']) assert.equal(panelForPath(path), null);
});

test('each panel still has a working route for direct links and the 2D view', () => {
  const matcher = new RegExp(`^${proxyConfig.matcher[0]}$`);
  for (const { href } of Object.values(ROOM_PANELS)) {
    assert.ok(existsSync(join(root, 'src/app', href, 'page.tsx')), `src/app${href}/page.tsx is missing`);
    assert.equal(safeReturnPath(href), href, `${href} is not an allowed sign-in return path`);
    assert.ok(matcher.test(href), `${href} is not in the proxy matcher`);
  }
});

// Linking straight to a panel's route navigates, which swaps the room behind it. Panels
// must open through PanelLink or openPanel so they pop over the scene already showing.
test('nothing links or navigates straight to a panel route', () => {
  const hrefs = Object.values(ROOM_PANELS).map(panel => panel.href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const direct = new RegExp(`(href=\\{?\\s*|(?:push|replace)\\(\\s*)['"\`](?:${hrefs})(?=['"\`?#])`);
  const allowed = new Set(['src/lib/room-panels.ts']);
  const offenders = [...sourceFiles(join(root, 'src/components')), ...sourceFiles(join(root, 'src/app'))]
    .map(path => relative(root, path)).filter(path => !allowed.has(path))
    .flatMap(path => readFileSync(join(root, path), 'utf8').split('\n').flatMap((line, index) => direct.test(line) ? [`${path}:${index + 1}`] : []));
  assert.deepEqual(offenders, [], `Use <PanelLink panel="…"> or openPanel(…) instead of linking to a panel route:\n${offenders.join('\n')}`);
});

test('only plain left clicks pop a panel over the room', () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(isPlainClick(click), true);
  for (const change of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) assert.equal(isPlainClick({ ...click, ...change }), false);
});
