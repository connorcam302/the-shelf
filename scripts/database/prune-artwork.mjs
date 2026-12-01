// Owner-run: deletes stored artwork that nothing in the database references.
// Uploads are written to the artwork volume before their artwork_assets record exists, so
// a failed record, an abandoned upload or a crashed write leaves files nobody points at.
// A stored image is kept if any artwork_assets row has its key, or any text column in the
// game_shelf schema (shelf items', nominations' and communal-shelf picks' covers, and any
// later column) contains its /api/artwork/<key>/ URL. Only unreferenced folders older than
// --days (default 7) are deleted, so uploads still being recorded are never touched.
// Needs the owner connection (it reads every club, past RLS) and write access to the volume.
import { lstat, readdir, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';

const KEY = /^[0-9a-f]{64}$/;
const PREFIX = /^[0-9a-f]{2}$/;
const URL_KEY = '/api/artwork/([0-9a-f]{64})/';
const DAY = 86_400_000;
const quote = identifier => `"${identifier.replaceAll('"', '""')}"`;

/** Every storage key the database still refers to, in any club. */
export async function referencedArtworkKeys(client) {
  const keys = new Set((await client.query('SELECT DISTINCT storage_key FROM game_shelf.artwork_assets')).rows.map(row => row.storage_key));
  const { rows: columns } = await client.query(`SELECT c.table_name, c.column_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'game_shelf' AND c.data_type IN ('text', 'character varying', 'json', 'jsonb', 'ARRAY')
    ORDER BY c.table_name, c.ordinal_position`);
  const byTable = Map.groupBy(columns, column => column.table_name);
  for (const [table, tableColumns] of byTable) {
    const text = `concat_ws(' ', ${tableColumns.map(column => `${quote(column.column_name)}::text`).join(', ')})`;
    const { rows } = await client.query(`SELECT DISTINCT (regexp_matches(${text}, $1, 'g'))[1] AS key
      FROM game_shelf.${quote(table)} WHERE ${text} LIKE '%/api/artwork/%'`, [URL_KEY]);
    for (const row of rows) keys.add(row.key);
  }
  return keys;
}

/** The newest modification time of a folder and anything in it. */
async function newestChange(directory) {
  let newest = (await lstat(directory)).mtimeMs;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? await newestChange(target) : (await lstat(target)).mtimeMs);
  }
  return newest;
}

async function sizeOf(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    bytes += entry.isDirectory() ? await sizeOf(target) : (await lstat(target)).size;
  }
  return bytes;
}

async function directories(directory) {
  return (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.isSymbolicLink());
}

export async function pruneArtwork({ connectionString, storageDir, days = 7, dryRun = false, now = Date.now() }) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!storageDir) throw new Error('Set ARTWORK_STORAGE_DIR (or pass --dir) to the artwork volume.');
  if (!Number.isInteger(days) || days < 1) throw new Error('--days must be a whole number of at least 1.');
  const root = path.resolve(storageDir);
  if (!(await lstat(root)).isDirectory()) throw new Error(`${root} is not a directory.`);
  const cutoff = now - days * DAY;
  const result = { referenced: 0, stored: 0, kept: 0, recent: 0, deleted: [], staging: [], unrecognised: [], bytes: 0 };
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const referenced = await referencedArtworkKeys(client);
    result.referenced = referenced.size;
    const remove = async (target, label, list) => {
      result.bytes += await sizeOf(target);
      list.push(label);
      if (!dryRun) await rm(target, { recursive: true, force: true });
    };
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const top = path.join(root, entry.name);
      if (entry.name === '.staging' && entry.isDirectory()) {
        // Left behind only if the app stopped mid-upload; a live upload's folder is seconds old.
        for (const staged of await directories(top)) {
          const target = path.join(top, staged.name);
          if (await newestChange(target) < cutoff) await remove(target, `.staging/${staged.name}`, result.staging);
        }
        continue;
      }
      if (!PREFIX.test(entry.name) || !entry.isDirectory()) { result.unrecognised.push(entry.name); continue; }
      for (const child of await readdir(top, { withFileTypes: true })) {
        if (!KEY.test(child.name) || !child.name.startsWith(entry.name) || !child.isDirectory()) { result.unrecognised.push(`${entry.name}/${child.name}`); continue; }
        result.stored += 1;
        const target = path.join(top, child.name);
        if (referenced.has(child.name)) { result.kept += 1; continue; }
        if (await newestChange(target) >= cutoff) { result.recent += 1; continue; }
        // Re-check just before deleting, in case the same image was recorded since the scan.
        if ((await client.query('SELECT 1 FROM game_shelf.artwork_assets WHERE storage_key = $1', [child.name])).rowCount) { result.kept += 1; continue; }
        await remove(target, child.name, result.deleted);
      }
      if (!dryRun) await rmdir(top).catch(() => { /* Not empty. */ });
    }
    return result;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  const { values } = parseArgs({ options: { dir: { type: 'string' }, days: { type: 'string', default: '7' }, 'dry-run': { type: 'boolean', default: false } } });
  const dryRun = values['dry-run'];
  pruneArtwork({ connectionString: process.env.MIGRATION_DATABASE_URL, storageDir: values.dir || process.env.ARTWORK_STORAGE_DIR, days: Number(values.days), dryRun })
    .then(({ referenced, stored, kept, recent, deleted, staging, unrecognised, bytes }) => {
      const verb = dryRun ? 'Would delete' : 'Deleted';
      console.log(`${stored} stored image${stored === 1 ? '' : 's'}; ${referenced} key${referenced === 1 ? '' : 's'} referenced in the database. Kept ${kept} referenced and ${recent} changed in the last ${values.days} day${values.days === '1' ? '' : 's'}.`);
      console.log(`${verb} ${deleted.length} unreferenced image${deleted.length === 1 ? '' : 's'} and ${staging.length} abandoned staging folder${staging.length === 1 ? '' : 's'} (${(bytes / 1_048_576).toFixed(1)} MB).`);
      for (const key of [...deleted, ...staging]) console.log(`  ${key}`);
      if (unrecognised.length) console.log(`Left alone (not artwork folders): ${unrecognised.join(', ')}`);
      if (dryRun) console.log('Dry run: nothing was deleted.');
    })
    .catch(error => { console.error(`Artwork prune failed: ${error.code || error.message}`); process.exitCode = 1; });
}
