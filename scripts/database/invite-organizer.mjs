// Owner-run bootstrap: creates the club if needed and prints a single-use
// organizer invitation link. Organizer invitations can never be created by the
// application runtime; members are invited by organizers from the People page.
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));

const { values } = parseArgs({ options: {
  club: { type: 'string' },
  'club-name': { type: 'string' },
  days: { type: 'string', default: '7' },
  origin: { type: 'string' },
} });

async function main() {
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!ownerUrl) throw new Error('Set MIGRATION_DATABASE_URL to the database owner connection.');
  const origin = new URL(values.origin || process.env.AUTH_URL || 'http://localhost:3000').origin;
  const days = Number(values.days);
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error('--days must be between 1 and 30.');
  const client = new pg.Client({ connectionString: ownerUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query('BEGIN');
    let clubId = values.club;
    if (clubId) {
      const { rowCount } = await client.query('SELECT 1 FROM game_shelf.clubs WHERE id = $1', [clubId]);
      if (!rowCount) throw new Error('No club has that ID.');
    } else {
      const { rows } = await client.query('SELECT id FROM game_shelf.clubs ORDER BY created_at, id');
      if (rows.length > 1) throw new Error(`Several clubs exist. Choose one with --club: ${rows.map(row => row.id).join(', ')}`);
      if (rows.length === 1) clubId = rows[0].id;
      else {
        const name = values['club-name']?.trim() || 'The Shelf';
        clubId = (await client.query('INSERT INTO game_shelf.clubs (name) VALUES ($1) RETURNING id', [name])).rows[0].id;
        console.log(`Created club “${name}” (${clubId}).`);
      }
    }
    const token = randomBytes(32).toString('base64url');
    await client.query(`INSERT INTO game_shelf.invitations (club_id, token_hash, role, expires_at)
      VALUES ($1, $2, 'organizer', now() + make_interval(days => $3))`, [clubId, createHash('sha256').update(token).digest('hex'), days]);
    await client.query('COMMIT');
    console.log(`Organizer invitation for club ${clubId}, single use, expires in ${days} day${days === 1 ? '' : 's'}.`);
    console.log('Open it in the browser of the person who will organize the club and sign in with Google:');
    console.log(`${origin}/invite#${token}`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { await client.end(); }
}

main().catch(error => {
  console.error(`Organizer invitation failed: ${error.code || error.message}`);
  process.exitCode = 1;
});
