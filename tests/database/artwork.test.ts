import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { loadEnvConfig } from '@next/env';
import { backfillArtwork } from '../../scripts/database/backfill-artwork.mjs';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase } from '../../src/server/database';
import { addShelfItem } from '../../src/server/club-repository';
import { canActorReadArtwork, getArtworkAsset, linkStoredCover, recordArtworkAsset, setShelfItemArtwork } from '../../src/server/artwork-repository';
import { createFileArtworkStore } from '../../src/server/artwork-store';
import { storeCatalogueCovers } from '../../scripts/database/store-catalogue-covers';

loadEnvConfig(process.cwd());

test('artwork asset records are scoped to club members', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(previousUrl);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  let owner: pg.Client | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    ownerUrl.pathname = `/${name}`;
    runtimeUrl.pathname = `/${name}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    process.env.DATABASE_URL = runtimeUrl.toString();
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    const alice = randomUUID(), bob = randomUUID(), outsider = randomUUID(), club = randomUUID(), otherClub = randomUUID();
    for (const [id, label] of [[alice, 'Alice'], [bob, 'Bob'], [outsider, 'Outsider']]) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, label, label[0], ['PC']]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Test club'),($2,'Other club')", [club, otherClub]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($4,$5,'organizer')", [club, alice, bob, otherClub, outsider]);
    const stored = (key: string) => ({ key, width: 800, height: 1200, sourceBytes: 120_000 });
    const keyA = 'a'.repeat(64), keyB = 'b'.repeat(64);

    let assetId = '';
    await t.test('artwork belongs to its uploader and is visible to people who share a club with them', async () => {
      const asset = await recordArtworkAsset(alice, stored(keyA));
      assetId = asset.id;
      assert.equal(asset.urls.display, `/api/artwork/${keyA}/display.webp`);
      assert.equal((await recordArtworkAsset(alice, stored(keyA))).id, asset.id, 'duplicate upload reuses the record');
      assert.notEqual((await recordArtworkAsset(bob, stored(keyA))).id, asset.id, 'each uploader has their own record');
      assert.equal(await canActorReadArtwork(bob, keyA), true);
      assert.equal(await canActorReadArtwork(outsider, keyA), false);
      assert.equal(await getArtworkAsset(outsider, asset.id), null);
      assert.equal((await getArtworkAsset(bob, asset.id))?.storageKey, keyA);
    });

    await t.test('shelf items reference their owner’s artwork only', async () => {
      const item = await addShelfItem(alice, { title: 'Outer Wilds', cover: '', platforms: ['PC'], hours: 15, note: 'A gem.', color: '#405b4e' });
      await setShelfItemArtwork(alice, item.id, assetId);
      const { rows } = await owner!.query('SELECT artwork_asset_id, cover FROM game_shelf.shelf_items WHERE id=$1', [item.id]);
      assert.deepEqual(rows[0], { artwork_asset_id: assetId, cover: `/api/artwork/${keyA}/display.webp` });
      await assert.rejects(setShelfItemArtwork(bob, item.id, assetId), /unavailable/, 'only the owner can change it');
      const foreign = await recordArtworkAsset(outsider, stored(keyB));
      assert.equal(await canActorReadArtwork(alice, keyB), false);
      await assert.rejects(setShelfItemArtwork(alice, item.id, foreign.id), /unavailable/, 'another club’s asset is invisible');
      await setShelfItemArtwork(alice, item.id, null);
      assert.equal((await owner!.query('SELECT cover FROM game_shelf.shelf_items WHERE id=$1', [item.id])).rows[0].cover, '');
    });

    await t.test('uploads belong to the uploader and link when shelved', async () => {
      const keyC = 'c'.repeat(64);
      const asset = await recordArtworkAsset(bob, stored(keyC));
      assert.equal(await canActorReadArtwork(alice, keyC), true);
      assert.equal(await canActorReadArtwork(outsider, keyC), false);
      const shelved = await addShelfItem(bob, { title: 'Celeste', cover: asset.urls.display, platforms: ['PC'], hours: 8, note: 'Climb it.', color: '#405b4e' });
      const { rows } = await owner!.query('SELECT artwork_asset_id FROM game_shelf.shelf_items WHERE id=$1', [shelved.id]);
      assert.equal(rows[0].artwork_asset_id, asset.id);
      await assert.rejects(
        addShelfItem(bob, { title: 'Hades', cover: `/api/artwork/${keyB}/display.webp`, platforms: ['PC'], hours: 20, note: 'Again.', color: '#405b4e' }),
        /cover art is unavailable/, 'someone else’s upload cannot be claimed by URL');
    });

    await t.test('the owner backfill records and links covers uploaded before assets existed', async () => {
      const keyD = 'd'.repeat(64), keyE = 'e'.repeat(64);
      const dir = await mkdtemp(path.join(tmpdir(), 'the-shelf-backfill-'));
      try {
        await mkdir(path.join(dir, 'dd', keyD), { recursive: true });
        await sharp({ create: { width: 300, height: 450, channels: 3, background: '#405b4e' } }).webp().toFile(path.join(dir, 'dd', keyD, 'display.webp'));
        const insert = (title: string, key: string) => owner!.query(`INSERT INTO game_shelf.shelf_items (owner_id, media_type, title, normalized_title, cover, platforms, hours, note, color)
          VALUES ($1,'game',$2,'x',$3,ARRAY['PC'],5,'Old upload.','#405b4e') RETURNING id`, [alice, title, `/api/artwork/${key}/display.webp`]);
        const { rows: [legacy] } = await insert('Firewatch', keyD);
        const { rows: [lost] } = await insert('Journey', keyE);
        assert.equal(await canActorReadArtwork(bob, keyD), false, 'unrecorded uploads are not served');
        const result = await backfillArtwork(ownerUrl.toString(), dir);
        assert.deepEqual(result, { linked: 1, missingFiles: [lost.id], failed: [] });
        assert.equal(await canActorReadArtwork(bob, keyD), true);
        const { rows: [linked] } = await owner!.query('SELECT a.width, a.height FROM game_shelf.shelf_items n JOIN game_shelf.artwork_assets a ON a.id = n.artwork_asset_id WHERE n.id=$1', [legacy.id]);
        assert.deepEqual(linked, { width: 300, height: 450 });
        assert.deepEqual(await backfillArtwork(ownerUrl.toString(), dir), { linked: 0, missingFiles: [lost.id], failed: [] }, 're-running skips linked covers');
      } finally { await rm(dir, { recursive: true, force: true }); }
    });

    const caa = (n: number) => `https://coverartarchive.org/release-group/041e3a5d-6441-4b82-bbc5-554bc8c09f8${n}/front-500`;

    await t.test('a stored catalogue cover replaces the catalogue URL on the owner’s item only', async () => {
      const keyF = 'f'.repeat(64);
      const item = await addShelfItem(alice, { mediaType: 'music', title: 'Blonde', creator: 'Frank Ocean', cover: caa(1), platforms: [], hours: 1, note: 'Nights.', color: '#405b4e' });
      assert.equal(await linkStoredCover(bob, item.id, caa(1), stored(keyF)), false, 'only the owner’s item changes');
      assert.equal(await linkStoredCover(alice, item.id, caa(2), stored(keyF)), false, 'nothing changes once the cover has moved on');
      assert.equal(await linkStoredCover(alice, item.id, caa(1), stored(keyF)), true);
      const { rows: [row] } = await owner!.query(`SELECT s.cover, s.cover_source, a.uploaded_by, a.storage_key FROM game_shelf.shelf_items s
        JOIN game_shelf.artwork_assets a ON a.id = s.artwork_asset_id WHERE s.id = $1`, [item.id]);
      assert.deepEqual(row, { cover: `/api/artwork/${keyF}/display.webp`, cover_source: caa(1), uploaded_by: alice, storage_key: keyF });
      assert.equal(await canActorReadArtwork(bob, keyF), true, 'clubmates see it like an upload');
      assert.equal(await canActorReadArtwork(outsider, keyF), false);
      assert.equal(await linkStoredCover(alice, item.id, caa(1), stored(keyF)), false, 're-linking is a no-op');
    });

    await t.test('the owner backfill stores catalogue covers already on shelves', async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'the-shelf-covers-'));
      const jpeg = await sharp({ create: { width: 250, height: 250, channels: 3, background: '#7a3b2e' } }).jpeg().toBuffer();
      const requested: string[] = [];
      const fetcher = (async (input: URL | RequestInfo) => {
        const url = String(input);
        requested.push(url);
        return url === caa(3) || url === caa(4) ? new Response(new Uint8Array(jpeg)) : new Response('gone', { status: 404 });
      }) as typeof fetch;
      try {
        const add = (who: string, title: string, cover: string) => addShelfItem(who, { mediaType: 'music', title, creator: 'Someone', cover, platforms: [], hours: 1, note: 'Old.', color: '#405b4e' });
        const mine = await add(alice, 'Rumours', caa(3));
        const theirs = await add(bob, 'Rumours', caa(3));
        const other = await add(bob, 'Abbey Road', caa(4));
        const missing = await add(alice, 'Lost album', caa(5));
        assert.deepEqual(await storeCatalogueCovers(ownerUrl.toString(), dir, { fetch: fetcher, dryRun: true }), { stored: 3, linked: 0, failed: [] });
        const result = await storeCatalogueCovers(ownerUrl.toString(), dir, { fetch: fetcher });
        assert.deepEqual({ ...result, failed: result.failed.map(f => f.cover) }, { stored: 2, linked: 3, failed: [caa(5)] });
        assert.equal(requested.filter(url => url === caa(3)).length, 1, 'a cover two people shelved is downloaded once');
        const { rows } = await owner!.query(`SELECT s.id, s.cover, s.cover_source, a.uploaded_by FROM game_shelf.shelf_items s
          LEFT JOIN game_shelf.artwork_assets a ON a.id = s.artwork_asset_id WHERE s.id = ANY($1)`, [[mine.id, theirs.id, other.id, missing.id]]);
        const byId = Object.fromEntries(rows.map(row => [row.id, row]));
        assert.match(byId[mine.id].cover, /^\/api\/artwork\/[0-9a-f]{64}\/display\.webp$/);
        assert.equal(byId[mine.id].cover, byId[theirs.id].cover, 'the same image is stored once');
        assert.deepEqual([byId[mine.id].uploaded_by, byId[theirs.id].uploaded_by, byId[other.id].uploaded_by], [alice, bob, bob]);
        assert.equal(byId[other.id].cover_source, caa(4));
        assert.deepEqual([byId[missing.id].cover, byId[missing.id].uploaded_by], [caa(5), null], 'a failed download keeps the catalogue URL');
        const key = /([0-9a-f]{64})/.exec(byId[mine.id].cover)![1];
        assert.ok(await createFileArtworkStore(dir).read(key, 'shelf'), 'the variants are on disk');
        requested.length = 0;
        const again = await storeCatalogueCovers(ownerUrl.toString(), dir, { fetch: fetcher });
        assert.deepEqual({ ...again, failed: again.failed.length }, { stored: 0, linked: 0, failed: 1 }, 're-running only retries what failed');
        assert.deepEqual(requested, [caa(5)]);
      } finally { await rm(dir, { recursive: true, force: true }); }
    });

    await t.test('the runtime role cannot modify or delete asset records', async () => {
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query('UPDATE game_shelf.artwork_assets SET width = 1'), /permission denied/);
        await assert.rejects(runtime.query('DELETE FROM game_shelf.artwork_assets'), /permission denied/);
      } finally { await runtime.end(); }
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
