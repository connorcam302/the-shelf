// Owner-run, once after deploying 031, and safe to re-run: stores our own copy of every catalogue cover
// (IGDB, TMDB, Cover Art Archive) already on a shelf or a communal shelf. Items added since 031 are
// stored by the app as they're added; this catches the rest and any the app couldn't download.
//
// Each cover is downloaded once, saved in the artwork store, recorded as an asset of the item's
// owner (the pick's contributor on communal shelves) and linked, keeping the catalogue URL in
// shelf_items.cover_source. A cover that fails to download is left as it is and reported.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';
import { artworkUrls, type StoredArtwork } from '../../src/lib/artwork';
import { fetchRemoteCover, isRemoteCover, type RemoteCoverOptions } from '../../src/lib/remote-cover';
import { artworkStorageDir, createFileArtworkStore } from '../../src/server/artwork-store';

// The same shapes isRemoteCover accepts, so the query doesn't drag every data-URI cover over the wire.
const REMOTE = '^https://(images\\.igdb\\.com|image\\.tmdb\\.org|coverartarchive\\.org)/';

export type CoverBackfillResult = { stored: number; linked: number; failed: { cover: string; reason: string }[] };

export async function storeCatalogueCovers(connectionString: string | undefined, storageDir: string | undefined,
  { dryRun = false, concurrency = 3, ...fetchOptions }: RemoteCoverOptions & { dryRun?: boolean; concurrency?: number } = {}): Promise<CoverBackfillResult> {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  if (!storageDir) throw new Error('Set ARTWORK_STORAGE_DIR (or pass --dir) to the artwork volume.');
  const store = createFileArtworkStore(storageDir);
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  const result: CoverBackfillResult = { stored: 0, linked: 0, failed: [] };
  try {
    // Who uses each catalogue cover: shelf owners, and contributors of communal-shelf copies.
    const { rows } = await client.query<{ cover: string; owner_id: string }>(`
      SELECT DISTINCT cover, owner_id FROM game_shelf.shelf_items WHERE artwork_asset_id IS NULL AND cover ~ $1
      UNION SELECT DISTINCT cover, contributor_id FROM game_shelf.draw_picks WHERE artwork_asset_id IS NULL AND cover ~ $1`, [REMOTE]);
    const owners = new Map<string, string[]>();
    for (const row of rows) if (isRemoteCover(row.cover)) owners.set(row.cover, [...owners.get(row.cover) ?? [], row.owner_id]);
    if (dryRun) return { ...result, stored: owners.size };

    const covers = [...owners.keys()];
    const worker = async () => {
      for (let cover = covers.shift(); cover; cover = covers.shift()) {
        let stored: StoredArtwork;
        try {
          const { bytes, type } = await fetchRemoteCover(cover, fetchOptions);
          stored = await store.save(bytes, type);
          result.stored += 1;
        } catch (error) {
          result.failed.push({ cover, reason: error instanceof Error ? error.message : String(error) });
          continue;
        }
        for (const owner of owners.get(cover)!) {
          // Await first: `+= await` would read the total before other workers add to it.
          const linked = await link(client, owner, cover, stored);
          result.linked += linked;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    return result;
  } finally { await client.end(); }
}

/** Records the stored cover as `owner`'s artwork and points their items and picks with that cover at it. */
async function link(client: pg.Client, owner: string, cover: string, stored: StoredArtwork): Promise<number> {
  const display = artworkUrls(stored.key).display;
  // One client is shared by the workers, so each link is a single statement rather than a transaction.
  const { rows: [{ linked }] } = await client.query<{ linked: number }>(`
    WITH asset AS (
      INSERT INTO game_shelf.artwork_assets (uploaded_by, storage_key, width, height, source_bytes)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (uploaded_by, storage_key) DO UPDATE SET storage_key = EXCLUDED.storage_key RETURNING id
    ), items AS (
      UPDATE game_shelf.shelf_items SET artwork_asset_id = (SELECT id FROM asset), cover = $6, cover_source = $7
      WHERE owner_id = $1 AND cover = $7 AND artwork_asset_id IS NULL RETURNING 1
    ), picks AS (
      UPDATE game_shelf.draw_picks SET artwork_asset_id = (SELECT id FROM asset), cover = $6
      WHERE contributor_id = $1 AND cover = $7 AND artwork_asset_id IS NULL RETURNING 1
    )
    SELECT (SELECT count(*) FROM items)::int + (SELECT count(*) FROM picks)::int AS linked`,
  [owner, stored.key, stored.width, stored.height, Math.min(Math.max(stored.sourceBytes, 1), 2_097_152), display, cover]);
  return linked;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  const { values } = parseArgs({ options: { dir: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const dryRun = !!values['dry-run'];
  storeCatalogueCovers(process.env.MIGRATION_DATABASE_URL, values.dir || artworkStorageDir() || undefined, { dryRun })
    .then(({ stored, linked, failed }) => {
      if (dryRun) { console.log(`${stored} catalogue cover${stored === 1 ? '' : 's'} would be stored.`); return; }
      console.log(`Stored ${stored} catalogue cover${stored === 1 ? '' : 's'}, linked to ${linked} shelf item${linked === 1 ? '' : 's'} and communal-shelf copies.`);
      if (failed.length) {
        console.error(`Could not store ${failed.length} cover${failed.length === 1 ? '' : 's'}; they still load from the catalogue. Re-run to retry:`);
        for (const { cover, reason } of failed) console.error(`  ${cover}: ${reason}`);
        process.exitCode = 1;
      }
    })
    .catch(error => { console.error(`Cover backfill failed: ${error.code || error.message}`); process.exitCode = 1; });
}
