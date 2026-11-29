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
import { addNomination, createRound } from '../../src/server/club-repository';
import { canActorReadArtwork, getArtworkAsset, recordArtworkAsset, recordMemberArtworkAsset, setNominationArtwork } from '../../src/server/artwork-repository';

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
    await t.test('members record artwork once per club; outsiders cannot record or see it', async () => {
      const asset = await recordArtworkAsset(alice, club, stored(keyA));
      assetId = asset.id;
      assert.equal(asset.urls.display, `/api/artwork/${keyA}/display.webp`);
      assert.equal((await recordArtworkAsset(bob, club, stored(keyA))).id, asset.id, 'duplicate upload reuses the record');
      await assert.rejects(recordArtworkAsset(outsider, club, stored(keyB)), /row-level security/);
      assert.equal(await canActorReadArtwork(bob, keyA), true);
      assert.equal(await canActorReadArtwork(outsider, keyA), false);
      assert.equal(await getArtworkAsset(outsider, asset.id), null);
      assert.equal((await getArtworkAsset(bob, asset.id))?.storageKey, keyA);
    });

    await t.test('nominations reference artwork from their own club only', async () => {
      const round = await createRound(alice, club, {
        month: '2026-12-01', title: 'Test round', submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
        revealAt: new Date(Date.now() + 172800000).toISOString(), maxNominations: 3,
      });
      const nomination = await addNomination(alice, round.id, { title: 'Outer Wilds', cover: '', platforms: ['PC'], hours: 15, note: 'A gem.', color: '#405b4e' });
      await setNominationArtwork(alice, nomination.id, assetId);
      const { rows } = await owner!.query('SELECT artwork_asset_id, cover FROM game_shelf.nominations WHERE id=$1', [nomination.id]);
      assert.deepEqual(rows[0], { artwork_asset_id: assetId, cover: `/api/artwork/${keyA}/display.webp` });
      await assert.rejects(setNominationArtwork(bob, nomination.id, assetId), /unavailable/, 'only the contributor can change it');
      const foreign = await recordArtworkAsset(outsider, otherClub, stored(keyB));
      await assert.rejects(setNominationArtwork(alice, nomination.id, foreign.id), /unavailable/, 'another club’s asset is invisible');
      await assert.rejects(owner!.query('UPDATE game_shelf.nominations SET artwork_asset_id=$1 WHERE id=$2', [foreign.id, nomination.id]), /nominations_artwork_same_club/);
      await setNominationArtwork(alice, nomination.id, null);
      assert.equal((await owner!.query('SELECT cover FROM game_shelf.nominations WHERE id=$1', [nomination.id])).rows[0].cover, '');
    });

    await t.test('uploads record against the member’s own club and link when nominated', async () => {
      const keyC = 'c'.repeat(64);
      const asset = await recordMemberArtworkAsset(bob, stored(keyC));
      assert.equal(asset.clubId, club);
      assert.equal(await canActorReadArtwork(alice, keyC), true);
      assert.equal(await canActorReadArtwork(outsider, keyC), false);
      const [round] = (await owner!.query("SELECT id FROM game_shelf.rounds WHERE club_id=$1 AND status='open'", [club])).rows;
      const nominated = await addNomination(bob, round.id, { title: 'Celeste', cover: asset.urls.display, platforms: ['PC'], hours: 8, note: 'Climb it.', color: '#405b4e' });
      const { rows } = await owner!.query('SELECT artwork_asset_id FROM game_shelf.nominations WHERE id=$1', [nominated.id]);
      assert.equal(rows[0].artwork_asset_id, asset.id);
      await assert.rejects(
        addNomination(bob, round.id, { title: 'Hades', cover: `/api/artwork/${keyB}/display.webp`, platforms: ['PC'], hours: 20, note: 'Again.', color: '#405b4e' }),
        /cover art is unavailable/, 'another club’s upload cannot be claimed by URL');
    });

    await t.test('the owner backfill records and links covers uploaded before assets existed', async () => {
      const keyD = 'd'.repeat(64), keyE = 'e'.repeat(64);
      const dir = await mkdtemp(path.join(tmpdir(), 'the-shelf-backfill-'));
      try {
        await mkdir(path.join(dir, 'dd', keyD), { recursive: true });
        await sharp({ create: { width: 300, height: 450, channels: 3, background: '#405b4e' } }).webp().toFile(path.join(dir, 'dd', keyD, 'display.webp'));
        const [round] = (await owner!.query("SELECT id FROM game_shelf.rounds WHERE club_id=$1 AND status='open'", [club])).rows;
        const insert = (title: string, key: string) => owner!.query(`INSERT INTO game_shelf.nominations (round_id, club_id, contributor_id, title, normalized_title, cover, platforms, hours, note, color)
          VALUES ($1,$2,$3,$4,'',$5,ARRAY['PC'],5,'Old upload.','#405b4e') RETURNING id`, [round.id, club, alice, title, `/api/artwork/${key}/display.webp`]);
        const { rows: [legacy] } = await insert('Firewatch', keyD);
        const { rows: [lost] } = await insert('Journey', keyE);
        assert.equal(await canActorReadArtwork(bob, keyD), false, 'unrecorded uploads are not served');
        const result = await backfillArtwork(ownerUrl.toString(), dir);
        assert.deepEqual(result, { linked: 1, missingFiles: [lost.id], failed: [] });
        assert.equal(await canActorReadArtwork(bob, keyD), true);
        const { rows: [linked] } = await owner!.query('SELECT a.width, a.height FROM game_shelf.nominations n JOIN game_shelf.artwork_assets a ON a.id = n.artwork_asset_id WHERE n.id=$1', [legacy.id]);
        assert.deepEqual(linked, { width: 300, height: 450 });
        assert.deepEqual(await backfillArtwork(ownerUrl.toString(), dir), { linked: 0, missingFiles: [lost.id], failed: [] }, 're-running skips linked covers');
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
