import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import pg from 'pg';
import nextEnv from '@next/env';

/**
 * Applies pending migrations in order. `through` (a file name) stops after that migration, for upgrade tests.
 * @param {string | undefined} connectionString
 * @param {{ quiet?: boolean; through?: string }} [options]
 */
export async function migrate(connectionString, { quiet = false, through = undefined } = {}) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('game-shelf-migrations'))");
    await client.query(`CREATE SCHEMA IF NOT EXISTS game_shelf_meta;
      REVOKE ALL ON SCHEMA game_shelf_meta FROM PUBLIC;
      CREATE TABLE IF NOT EXISTS game_shelf_meta.migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      );`);
    const directory = new URL('../../db/migrations/', import.meta.url);
    const files = (await readdir(directory)).filter(file => /^\d+_.*\.sql$/.test(file) && (!through || file <= through)).sort();
    for (const name of files) {
      const sql = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const { rows } = await client.query('SELECT checksum FROM game_shelf_meta.migrations WHERE name = $1', [name]);
      if (rows.length) {
        if (rows[0].checksum !== checksum) throw new Error(`Applied migration ${name} changed. Add a new migration instead.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO game_shelf_meta.migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        error.migration = name;
        throw error;
      }
      if (!quiet) console.log(`Applied ${name}`);
    }
    if (!quiet) console.log('Database migrations are up to date.');
  } finally {
    await client.end(); // Also releases the migration advisory lock on failure.
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  migrate(process.env.MIGRATION_DATABASE_URL).catch(error => {
    const where = error.migration ? ` in ${error.migration}` : '';
    console.error(`Database migration failed${where}: ${error.message}${error.code ? ` (${error.code})` : ''}`);
    if (error.detail) console.error(`Detail: ${error.detail}`);
    if (error.where) console.error(`Context: ${error.where}`);
    process.exitCode = 1;
  });
}
