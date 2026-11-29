// Owner-run, once: records artwork uploaded before uploads were tied to a club.
// Such images are on the artwork volume but have no artwork_assets row, so the
// app now refuses to serve them. For each nomination whose cover points at an
// uploaded image, this records the image for the nomination's club (uploaded by
// its contributor) and links it. Safe to re-run; linked nominations are skipped.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';
import sharp from 'sharp';

const COVER = /^\/api\/artwork\/([0-9a-f]{64})\/display\.webp$/;

export async function backfillArtwork(connectionString, storageDir) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!storageDir) throw new Error('Set ARTWORK_STORAGE_DIR (or pass --dir) to the artwork volume.');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  const result = { linked: 0, missingFiles: [], failed: [] };
  try {
    const { rows } = await client.query(`SELECT id, club_id, contributor_id, cover FROM game_shelf.nominations
      WHERE artwork_asset_id IS NULL AND cover ~ '^/api/artwork/[0-9a-f]{64}/display\\.webp$'`);
    for (const nomination of rows) {
      const key = COVER.exec(nomination.cover)[1];
      let display;
      try { display = await readFile(path.join(storageDir, key.slice(0, 2), key, 'display.webp')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        result.missingFiles.push(nomination.id);
        continue;
      }
      // Stored dimensions are the display variant's, as at upload. The original
      // upload's size is gone; the display file's size stands in for it.
      const { width, height } = await sharp(display).metadata();
      try {
        await client.query('BEGIN');
        const { rows: [asset] } = await client.query(`INSERT INTO game_shelf.artwork_assets (club_id, uploaded_by, storage_key, width, height, source_bytes)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (club_id, storage_key) DO UPDATE SET storage_key = EXCLUDED.storage_key RETURNING id`,
        [nomination.club_id, nomination.contributor_id, key, width, height, Math.min(Math.max(display.byteLength, 1), 2_097_152)]);
        // The pool guard refuses any change to a closed round's nominations. Adding the
        // link changes nothing members see, so lift the guard for this transaction only.
        await client.query('ALTER TABLE game_shelf.nominations DISABLE TRIGGER nominations_guard');
        await client.query('UPDATE game_shelf.nominations SET artwork_asset_id = $1 WHERE id = $2', [asset.id, nomination.id]);
        await client.query('ALTER TABLE game_shelf.nominations ENABLE TRIGGER nominations_guard');
        await client.query('COMMIT');
        result.linked += 1;
      } catch (error) {
        await client.query('ROLLBACK');
        result.failed.push({ id: nomination.id, code: error.code || error.message });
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
      if (missingFiles.length) console.log(`No image file for ${missingFiles.length} nomination(s): ${missingFiles.join(', ')}. Restore the artwork volume, then re-run.`);
      if (failed.length) { console.error(`Could not link: ${failed.map(item => `${item.id} (${item.code})`).join(', ')}`); process.exitCode = 1; }
    })
    .catch(error => { console.error(`Artwork backfill failed: ${error.code || error.message}`); process.exitCode = 1; });
}
