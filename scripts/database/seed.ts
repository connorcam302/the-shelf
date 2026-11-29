import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnvConfig } from '@next/env';
import * as schema from '../../src/db/schema';
import { demoGames, demoMembers, normalizeTitle } from '../../src/lib/club';
import { devLoginIds, devLoginUsers, isDevLoginEnabled } from '../../src/lib/auth/dev-login';

loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
const clubId = '00000000-0000-4000-8000-000000000001';
const roundId = '00000000-0000-4000-8000-000000000002';
const memberIds = new Map(demoMembers.map((member, index) => [member.id, `00000000-0000-4000-8000-00000000010${index}`]));

async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo seed is only for local development.');
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error('Set MIGRATION_DATABASE_URL first.');
  const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const inserted = await drizzle({ client, schema }).transaction(async transaction => {
      await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtext('game-shelf-demo-seed'))`);
      const [existing] = await transaction.select({ id: schema.rounds.id }).from(schema.rounds).where(eq(schema.rounds.id, roundId));
      if (existing) return false;
      await transaction.insert(schema.clubs).values({ id: clubId, name: 'The Shelf demo club' }).onConflictDoNothing();
      for (const member of demoMembers) {
        const userId = memberIds.get(member.id)!;
        await transaction.insert(schema.users).values({ id: userId, displayName: member.name, initials: member.initials, platforms: member.platforms }).onConflictDoNothing();
        await transaction.insert(schema.memberships).values({ clubId, userId, role: member.id === 'you' ? 'organizer' : 'member' }).onConflictDoNothing();
      }
      const now = new Date();
      const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
      await transaction.insert(schema.rounds).values({
        id: roundId, clubId, month,
        title: now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Europe/London' }),
        submissionDeadline: sql`now() + interval '7 days'`, revealAt: sql`now() + interval '8 days'`,
      });
      for (const member of demoMembers) {
        await transaction.insert(schema.participants).values({ roundId, clubId, userId: memberIds.get(member.id)! });
      }
      // Two nominations per person fit the production three-game limit.
      for (const game of demoGames.slice(0, 8)) {
        await transaction.insert(schema.nominations).values({
          roundId, clubId, contributorId: memberIds.get(game.contributorId)!, title: game.title, normalizedTitle: normalizeTitle(game.title),
          cover: game.cover, platforms: game.platforms, hours: game.hours, note: game.note, color: game.color,
        });
      }
      return true;
    });
    console.log(inserted ? `Seeded 4 demo members and 8 nominations. Club: ${clubId}; round: ${roundId}`
      : 'Demo club already exists. Saved nominations, draws and notes were preserved.');
    if (isDevLoginEnabled()) {
      await seedDevLoginAccounts(client);
      console.log(`Dev login: ${devLoginUsers.length} dummy accounts are ready on /login.`);
    } else console.log('Dev login accounts skipped. Set DEV_LOGIN=true in .env.local and re-run to add them.');
  } finally { await client.end(); }
}

/** Google-shaped dummy accounts with a dev-login: subject, linked to the demo members. Idempotent. */
async function seedDevLoginAccounts(client: pg.Client) {
  await client.query('BEGIN');
  try {
    for (const user of devLoginUsers) {
      const { userId, subject, email } = devLoginIds(user.key);
      await client.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, "emailVerified" = true, "updatedAt" = now()`, [userId, user.name, email]);
      await client.query(`INSERT INTO game_shelf_auth.account (id, "accountId", "providerId", "userId") VALUES ($1, $2, 'google', $1)
        ON CONFLICT DO NOTHING`, [userId, subject]);
      const memberId = user.member && memberIds.get(user.member);
      if (memberId) {
        await client.query(`INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', $1, $2)
          ON CONFLICT DO NOTHING`, [subject, memberId]);
      }
      if (user.admin) {
        await client.query(`INSERT INTO game_shelf_private.admin_accounts (provider, subject) VALUES ('google', $1)
          ON CONFLICT DO NOTHING`, [subject]);
      }
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

seed().catch((error: Error & { code?: string; cause?: { code?: string } }) => {
  console.error(`Database seed failed: ${error.code || error.cause?.code || error.message}`);
  process.exitCode = 1;
});
