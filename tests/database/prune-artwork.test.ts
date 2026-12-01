import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { pruneArtwork } from '../../scripts/database/prune-artwork.mjs';

loadEnvConfig(process.cwd());

const exists = (target: string) => stat(target).then(() => true, () => false);

test('artwork pruning deletes only old files nothing references', async () => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const name = `game_shelf_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  const root = await mkdtemp(path.join(tmpdir(), 'shelf-artwork-'));
  let owner: pg.Client | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    ownerUrl.pathname = `/${name}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();

    const alice = randomUUID(), club = randomUUID();
    await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,'Alice','A','{PC}')", [alice]);
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Test club')", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer')", [club, alice]);
    const key = (digit: string) => digit.repeat(64);
    const recorded = key('1'), coverOnly = key('2'), oldOrphan = key('3'), newOrphan = key('4'), otherVariant = key('5');
    await owner.query('INSERT INTO game_shelf.artwork_assets (club_id, uploaded_by, storage_key, width, height, source_bytes) VALUES ($1,$2,$3,800,1200,1000)', [club, alice, recorded]);
    // An item whose cover points at an uploaded image without a record (pre-005 uploads).
    await owner.query(`INSERT INTO game_shelf.shelf_items (club_id, owner_id, media_type, title, normalized_title, cover, platforms, hours, note, color)
      VALUES ($1,$2,'game','Celeste','celeste',$3,'{PC}',8,'Climb it.','#405b4e')`, [club, alice, `/api/artwork/${coverOnly}/display.webp`]);
    await owner.query(`INSERT INTO game_shelf.shelf_items (club_id, owner_id, media_type, title, normalized_title, cover, platforms, hours, note, color)
      VALUES ($1,$2,'game','Hades','hades',$3,'{PC}',8,'Again.','#405b4e')`, [club, alice, `/api/artwork/${otherVariant}/thumb.webp`]);

    const old = new Date(Date.now() - 30 * 86_400_000);
    const store = async (storageKey: string, age?: Date) => {
      const directory = path.join(root, storageKey.slice(0, 2), storageKey);
      await mkdir(directory, { recursive: true });
      for (const variant of ['display', 'shelf', 'thumb']) {
        await writeFile(path.join(directory, `${variant}.webp`), 'RIFF....WEBP');
        if (age) await utimes(path.join(directory, `${variant}.webp`), age, age);
      }
      if (age) await utimes(directory, age, age);
      return directory;
    };
    const kept = [await store(recorded, old), await store(coverOnly, old), await store(otherVariant, old), await store(newOrphan)];
    const orphan = await store(oldOrphan, old);
    const staleStaging = path.join(root, '.staging', randomUUID());
    const liveStaging = path.join(root, '.staging', randomUUID());
    for (const directory of [staleStaging, liveStaging]) await mkdir(directory, { recursive: true });
    await utimes(staleStaging, old, old);
    await mkdir(path.join(root, 'lost+found'));
    await writeFile(path.join(root, '33', 'notes.txt'), 'not artwork');

    const options = { connectionString: ownerUrl.toString(), storageDir: root };
    const dry = await pruneArtwork({ ...options, dryRun: true });
    assert.deepEqual(dry.deleted, [oldOrphan]);
    assert.deepEqual(dry.staging, [`.staging/${path.basename(staleStaging)}`]);
    assert.equal(dry.stored, 5);
    assert.equal(dry.kept, 3);
    assert.equal(dry.recent, 1);
    assert.deepEqual(dry.unrecognised.sort(), ['33/notes.txt', 'lost+found']);
    assert.ok(dry.bytes > 0);
    assert.ok(await exists(orphan) && await exists(staleStaging), 'A dry run deletes nothing.');

    // A shorter window still never takes a folder modified within it.
    await assert.rejects(pruneArtwork({ ...options, days: 0 }), /at least 1/);
    const real = await pruneArtwork(options);
    assert.deepEqual(real.deleted, [oldOrphan]);
    assert.equal(await exists(orphan), false);
    assert.equal(await exists(staleStaging), false);
    for (const directory of [...kept, liveStaging]) assert.ok(await exists(directory), `${directory} was kept`);
    assert.ok(await exists(path.join(root, 'lost+found')));
    assert.ok(await exists(path.join(root, '33', 'notes.txt')), 'Unknown files are left alone.');
    // Empty prefix folders are tidied away.
    await rm(path.join(root, '33', 'notes.txt'));
    const again = await pruneArtwork(options);
    assert.deepEqual(again.deleted, []);
    assert.equal(await exists(path.join(root, '33')), false);
    assert.deepEqual((await readdir(root)).sort(), ['.staging', '11', '22', '44', '55', 'lost+found']);
  } finally {
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    await rm(root, { recursive: true, force: true });
  }
});
