import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase } from '../../src/server/database';
import { getPublicRoom } from '../../src/server/club-membership';
import { isArtworkPublic } from '../../src/server/artwork-repository';
import { DEFAULT_ROOM_DESIGN } from '../../src/lib/room-design';

loadEnvConfig(process.cwd());

/** A fresh database per run; the working club is never touched. */
async function isolatedDatabase(prefix: string) {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const name = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(process.env.DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
  await migrate(ownerUrl.toString(), { quiet: true });
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  return {
    owner, runtimeUrl,
    async drop() {
      await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    },
  };
}

test('anyone can see one person’s room by its link, and nothing else', async () => {
  const previousUrl = process.env.DATABASE_URL;
  const db = await isolatedDatabase('game_shelf_public_rooms_test');
  const { owner } = db;
  try {
    process.env.DATABASE_URL = db.runtimeUrl.toString();
    const [alice, bob, asset] = [randomUUID(), randomUUID(), randomUUID()];
    const sharedKey = 'a'.repeat(64), privateKey = 'b'.repeat(64);
    await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,'Alice','A','{Switch}'),($2,'Bob','B','{PC}')", [alice, bob]);
    await owner.query('INSERT INTO game_shelf.artwork_assets (id, uploaded_by, storage_key, width, height, source_bytes) VALUES ($1,$2,$3,10,10,10),($4,$2,$5,10,10,10)',
      [asset, alice, sharedKey, randomUUID(), privateKey]);
    await owner.query(`INSERT INTO game_shelf.shelf_items (owner_id, media_type, title, normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, igdb_id)
      VALUES ($1,'game','Outer Wilds','outer wilds','','/api/artwork/x/medium.webp',$2,'{PC}',15,'Go in blind.',11737),
             ($1,'film','Paddington 2','paddington 2','Paul King','',NULL,'{}',1.75,'Pure joy.',NULL)`, [alice, asset]);
    await owner.query('INSERT INTO game_shelf.rooms (owner_id, design) VALUES ($1,$2)', [alice, JSON.stringify(DEFAULT_ROOM_DESIGN)]);

    const room = await getPublicRoom(alice);
    assert.ok(room);
    // Name and initials only: no platforms, clubs or email.
    assert.deepEqual(room.owner, { id: alice, name: 'Alice', initials: 'A', platforms: [] });
    assert.deepEqual(room.design, DEFAULT_ROOM_DESIGN);
    // Inserted together, so they share a timestamp; compare by title.
    room.shelves.sort((a, b) => a.title.localeCompare(b.title));
    assert.deepEqual(room.shelves.map(item => [item.title, item.mediaType, item.contributorId, item.hours, item.creator]),
      [['Outer Wilds', 'game', alice, 15, undefined], ['Paddington 2', 'film', alice, 1.75, 'Paul King']]);
    assert.equal(room.shelves[0].igdbId, 11737);
    assert.equal('tmdbId' in room.shelves[1], false);

    // Someone with no saved room or shelves yet still has a room to visit.
    assert.deepEqual(await getPublicRoom(bob), { owner: { id: bob, name: 'Bob', initials: 'B', platforms: [] }, design: null, shelves: [] });
    assert.equal(await getPublicRoom(randomUUID()), null);
    assert.equal(await getPublicRoom('not-a-uuid'), null);

    // Shelf art is public; an upload that isn't on a shelf isn't.
    assert.equal(await isArtworkPublic(sharedKey), true);
    assert.equal(await isArtworkPublic(privateKey), false);

    // The runtime still can't list people or shelves without an actor.
    const runtime = new pg.Client({ connectionString: db.runtimeUrl.toString() });
    await runtime.connect();
    try {
      assert.equal((await runtime.query('SELECT id FROM game_shelf.shelf_items')).rowCount, 0);
      assert.equal((await runtime.query('SELECT owner_id FROM game_shelf.rooms')).rowCount, 0);
    } finally { await runtime.end(); }
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await db.drop();
  }
});
