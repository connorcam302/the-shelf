import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase } from '../../src/server/database';
import { addShelfItem, createDraw, setDrawParticipation } from '../../src/server/club-repository';

loadEnvConfig(process.cwd());

const film = (index: number) => ({ title: `Film ${index}`, mediaType: 'film' as const, creator: 'A Director', cover: 'https://image.tmdb.org/t/p/w500/a.jpg',
  platforms: [], hours: 2, note: 'Worth it.', color: '#405b4e', tmdbId: 600 + index });
const album = (index: number) => ({ title: `Album ${index}`, mediaType: 'music' as const, creator: 'A Band', cover: '',
  platforms: [], hours: 0.75, note: 'Worth it.', color: '#405b4e', musicbrainzId: randomUUID() });

test('film and album catalogue IDs are saved, kept to their media type, and copied onto communal-shelf picks', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  const name = `game_shelf_catalog_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(process.env.DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
  const previous = process.env.DATABASE_URL;
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  try {
    await migrate(ownerUrl.toString(), { quiet: true });
    await owner.connect();
    const [member, club] = [randomUUID(), randomUUID()];
    await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,'Fran','F','{PC}')", [member]);
    await owner.query("INSERT INTO game_shelf.clubs (id, name) VALUES ($1, 'Catalogue club')", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES ($1,$2,'organizer')", [club, member]);
    process.env.DATABASE_URL = runtimeUrl.toString();

    await t.test('members save the IDs with their shelf items', async () => {
      const saved = await addShelfItem(member, film(0));
      assert.equal(saved.tmdbId, 600);
      const savedAlbum = await addShelfItem(member, album(0));
      assert.match(savedAlbum.musicbrainzId ?? '', /^[0-9a-f-]{36}$/);
    });

    await t.test('an ID cannot sit on another media type', async () => {
      const { rows: [item] } = await owner.query("SELECT id FROM game_shelf.shelf_items WHERE media_type = 'film' LIMIT 1");
      await assert.rejects(owner.query('UPDATE game_shelf.shelf_items SET musicbrainz_id = $1 WHERE id = $2', [randomUUID(), item.id]), { code: '23514' });
      const { rows: [albumItem] } = await owner.query("SELECT id FROM game_shelf.shelf_items WHERE media_type = 'music' LIMIT 1");
      await assert.rejects(owner.query('UPDATE game_shelf.shelf_items SET tmdb_id = 1 WHERE id = $1', [albumItem.id]), { code: '23514' });
    });

    await t.test('joining a draw copies the IDs onto the communal-shelf picks', async () => {
      for (const type of ['game', 'film', 'music'] as const) await createDraw(member, type);
      for (let index = 1; index < 5; index += 1) { await addShelfItem(member, film(index)); await addShelfItem(member, album(index)); }
      await setDrawParticipation(member, 'film', true);
      await setDrawParticipation(member, 'music', true);
      const { rows } = await owner.query(`SELECT p.media_type, p.tmdb_id, p.musicbrainz_id, s.tmdb_id AS item_tmdb, s.musicbrainz_id AS item_mbid
        FROM game_shelf.draw_picks p JOIN game_shelf.shelf_items s ON s.id = p.shelf_item_id`);
      assert.ok(rows.some(row => row.media_type === 'film') && rows.some(row => row.media_type === 'music'), 'Both draws have picks.');
      for (const row of rows) {
        assert.equal(row.tmdb_id, row.item_tmdb);
        assert.equal(row.musicbrainz_id, row.item_mbid);
        assert.ok(row.media_type === 'film' ? row.tmdb_id : row.musicbrainz_id, `${row.media_type} pick has its ID`);
      }
    });
  } finally {
    process.env.DATABASE_URL = previous;
    await closeDatabase();
    await owner.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
