import pg from 'pg';
import nextEnv from '@next/env';
import { pathToFileURL, fileURLToPath } from 'node:url';

export async function createRuntimeRole(ownerUrl, appUrl) {
  if (!ownerUrl || !appUrl) throw new Error('Set MIGRATION_DATABASE_URL and DATABASE_URL first.');
  const parse = (url, name) => {
    try { return new URL(url); } catch {
      throw new Error(`${name} is not a valid URL. A password containing / ? # or % must be URL-encoded; on Dokploy, generate it with \`openssl rand -hex 32\`.`);
    }
  };
  const owner = parse(ownerUrl, 'MIGRATION_DATABASE_URL');
  const app = parse(appUrl, 'DATABASE_URL');
  if (owner.hostname !== app.hostname || owner.port !== app.port || owner.pathname !== app.pathname) {
    throw new Error('The migration and runtime URLs must point to the same database.');
  }
  if (decodeURIComponent(app.username) !== 'game_shelf_runtime' || !app.password) {
    throw new Error('DATABASE_URL must use game_shelf_runtime with a password.');
  }
  const client = new pg.Client({ connectionString: ownerUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT FROM pg_roles WHERE rolname = 'game_shelf_runtime'");
    if (!rows.length) {
      const { rows: sql } = await client.query(
        "SELECT format('CREATE ROLE game_shelf_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', $1::text) AS command",
        [decodeURIComponent(app.password)],
      );
      await client.query(sql[0].command);
    }
    await client.query('GRANT game_shelf_app TO game_shelf_runtime');
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
  createRuntimeRole(process.env.MIGRATION_DATABASE_URL, process.env.DATABASE_URL)
    .then(() => console.log('Runtime role is ready. Existing passwords were preserved.'))
    .catch(error => { console.error(`Runtime role setup failed: ${error.code || error.message}`); process.exitCode = 1; });
}
