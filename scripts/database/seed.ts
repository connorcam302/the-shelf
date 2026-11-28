import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnvConfig } from '@next/env';
import * as schema from '../../src/db/schema';
import { demoGames, demoMembers, normalizeTitle } from '../../src/lib/club';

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
  } finally { await client.end(); }
}

seed().catch((error: Error & { code?: string; cause?: { code?: string } }) => {
  console.error(`Database seed failed: ${error.code || error.cause?.code || error.message}`);
  process.exitCode = 1;
});
