import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase } from '../../src/server/database';
import { addNomination, createRound } from '../../src/server/club-repository';
import { canActorReadArtwork, getArtworkAsset, recordArtworkAsset, setNominationArtwork } from '../../src/server/artwork-repository';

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
