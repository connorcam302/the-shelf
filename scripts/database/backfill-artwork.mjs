// Owner-run, once: records artwork uploaded before uploads were tied to a club.
// Such images are on the artwork volume but have no artwork_assets row, so the
// app now refuses to serve them. For each shelf item and communal-shelf pick whose
// cover points at an uploaded image, this records the image for the item's club
// (uploaded by its owner) and links it. Safe to re-run; linked items are skipped.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';
import sharp from 'sharp';

const COVER = /^\/api\/artwork\/([0-9a-f]{64})\/display\.webp$/;
// Both tables keep a cover: shelf items, and the copies on draws' communal shelves (008).
const SOURCES = [
  { table: 'shelf_items', owner: 'owner_id' },
  { table: 'draw_picks', owner: 'contributor_id' },
];

export async function backfillArtwork(connectionString, storageDir) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!storageDir) throw new Error('Set ARTWORK_STORAGE_DIR (or pass --dir) to the artwork volume.');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  const result = { linked: 0, missingFiles: [], failed: [] };
  try {
    for (const { table, owner } of SOURCES) {
      const { rows } = await client.query(`SELECT id, ${owner} AS owner_id, cover FROM game_shelf.${table}
        WHERE artwork_asset_id IS NULL AND cover ~ '^/api/artwork/[0-9a-f]{64}/display\\.webp$'`);
      for (const item of rows) {
        const key = COVER.exec(item.cover)[1];
        let display;
        try { display = await readFile(path.join(storageDir, key.slice(0, 2), key, 'display.webp')); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          result.missingFiles.push(item.id);
          continue;
        }
        // Stored dimensions are the display variant's, as at upload. The original
        // upload's size is gone; the display file's size stands in for it.
        const { width, height } = await sharp(display).metadata();
        try {
          await client.query('BEGIN');
          // Artwork belongs to its uploader (016): the shelf's owner, or the pick's contributor.
          const { rows: [asset] } = await client.query(`INSERT INTO game_shelf.artwork_assets (uploaded_by, storage_key, width, height, source_bytes)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (uploaded_by, storage_key) DO UPDATE SET storage_key = EXCLUDED.storage_key RETURNING id`,
          [item.owner_id, key, width, height, Math.min(Math.max(display.byteLength, 1), 2_097_152)]);
          await client.query(`UPDATE game_shelf.${table} SET artwork_asset_id = $1 WHERE id = $2`, [asset.id, item.id]);
          await client.query('COMMIT');
          result.linked += 1;
        } catch (error) {
          await client.query('ROLLBACK');
          result.failed.push({ id: item.id, code: error.code || error.message });
        }
      }
    }
    return result;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  backfillArtwork(process.env.MIGRATION_DATABASE_URL, values.dir || process.env.ARTWORK_STORAGE_DIR)
    .then(({ linked, missingFiles, failed }) => {
      console.log(`Linked ${linked} uploaded cover${linked === 1 ? '' : 's'}.`);
      if (missingFiles.length) console.log(`No image file for ${missingFiles.length} item(s): ${missingFiles.join(', ')}. Restore the artwork volume, then re-run.`);
      if (failed.length) { console.error(`Could not link: ${failed.map(item => `${item.id} (${item.code})`).join(', ')}`); process.exitCode = 1; }
    })
    .catch(error => { console.error(`Artwork backfill failed: ${error.code || error.message}`); process.exitCode = 1; });
}
