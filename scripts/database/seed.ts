import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnvConfig } from '@next/env';
import * as schema from '../../src/db/schema';
import { demoGames, demoMembers, normalizeTitle } from '../../src/lib/club';
import { selectCommunalShelf } from '../../src/lib/communal-shelf';
import { DRAW_SHARE_MINIMUM, drawShare } from '../../src/lib/club-api';
import { MEDIA_TYPES, MIN_SHELF_ITEMS, mediaTypeOf, startingDemoCollection, type MediaType } from '../../src/lib/media';
import { devLoginIds, devLoginUsers, isDevLoginEnabled } from '../../src/lib/auth/dev-login';

loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
const clubId = '00000000-0000-4000-8000-000000000001';
/** Seeded before draws were on demand: a club seeded then has this round instead of the draw IDs below. */
const legacyRoundId = '00000000-0000-4000-8000-000000000002';
const drawIds: Record<MediaType, string> = { game: '00000000-0000-4000-8000-000000000003', film: '00000000-0000-4000-8000-000000000004', music: '00000000-0000-4000-8000-000000000005' };
const memberIds = new Map(demoMembers.map((member, index) => [member.id, `00000000-0000-4000-8000-00000000010${index}`]));

async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo seed is only for local development.');
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error('Set MIGRATION_DATABASE_URL first.');
  const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const inserted = await drizzle({ client, schema }).transaction(async transaction => {
      await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtext('game-shelf-demo-seed'))`);
      const [existing] = await transaction.select({ id: schema.rounds.id }).from(schema.rounds).where(eq(schema.rounds.id, legacyRoundId));
      const [existingDraw] = await transaction.select({ id: schema.draws.id }).from(schema.draws).where(eq(schema.draws.id, drawIds.game));
      if (existing || existingDraw) return false;
      await transaction.insert(schema.clubs).values({ id: clubId, name: 'The Shelf demo club' }).onConflictDoNothing();
      const now = new Date();
      for (const member of demoMembers) {
        const userId = memberIds.get(member.id)!;
        await transaction.insert(schema.users).values({ id: userId, displayName: member.name, initials: member.initials, platforms: member.platforms }).onConflictDoNothing();
        // "You" is a new member, so the intro walkthrough greets them; the friends have been here a while.
        await transaction.insert(schema.memberships).values({ clubId, userId, role: member.id === 'you' ? 'organizer' : 'member',
          introCompletedAt: member.id === 'you' ? null : now }).onConflictDoNothing();
      }
      // Everyone's own shelves: the friends' games, films and albums. "You" starts with an empty room.
      const collection = startingDemoCollection(demoGames);
      const itemIds = new Map<string, string>();
      for (const item of collection) {
        const [row] = await transaction.insert(schema.shelfItems).values({
          clubId, ownerId: memberIds.get(item.contributorId)!, mediaType: mediaTypeOf(item), title: item.title,
          normalizedTitle: normalizeTitle(item.title), creator: item.creator ?? '', cover: item.cover, platforms: item.platforms,
          hours: item.hours, note: item.note, color: item.color, igdbId: item.igdbId ?? null,
        }).returning({ id: schema.shelfItems.id });
        itemIds.set(item.id, row.id);
      }
      // One open draw per media type. Every member whose shelf counts joins; its communal shelf is a fair random share of their shelves.
      for (const mediaType of MEDIA_TYPES) {
        const [draw] = await transaction.insert(schema.draws).values({ id: drawIds[mediaType], clubId, mediaType, perMember: DRAW_SHARE_MINIMUM }).returning({ id: schema.draws.id });
        const items = collection.filter(item => mediaTypeOf(item) === mediaType)
          .map(item => ({ ...item, id: itemIds.get(item.id)!, contributorId: memberIds.get(item.contributorId)! }));
        const members = demoMembers.map(member => ({ ...member, id: memberIds.get(member.id)! }))
          .filter(member => items.filter(item => item.contributorId === member.id).length >= MIN_SHELF_ITEMS);
        for (const member of members) await transaction.insert(schema.drawParticipants).values({ drawId: draw.id, clubId, userId: member.id });
        const perMember = drawShare(members.length);
        await transaction.update(schema.draws).set({ perMember }).where(eq(schema.draws.id, draw.id));
        const { picks } = selectCommunalShelf({ participants: members, items, perMember, mediaType });
        for (const [position, pick] of picks.entries()) {
          await transaction.insert(schema.drawPicks).values({
            drawId: draw.id, clubId, contributorId: pick.contributorId, shelfItemId: pick.id, position: position + 1, mediaType,
            title: pick.title, normalizedTitle: normalizeTitle(pick.title), creator: pick.creator ?? '', cover: pick.cover,
            platforms: pick.platforms, hours: pick.hours, note: pick.note, color: pick.color, igdbId: pick.igdbId ?? null,
          });
        }
      }
      return true;
    });
    console.log(inserted ? `Seeded 4 demo members, their shelves and an open draw for each media type. Club: ${clubId}`
      : 'Demo club already exists. Saved shelves, rooms, draws and notes were preserved.');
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
