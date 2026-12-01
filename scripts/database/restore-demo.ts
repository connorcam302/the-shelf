import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnvConfig } from '@next/env';
import * as schema from '../../src/db/schema';
import { demoGames, demoMembers, normalizeTitle, type Game, type Member } from '../../src/lib/club';
import { selectCommunalShelf } from '../../src/lib/communal-shelf';
import { drawShare } from '../../src/lib/club-api';
import { MIN_SHELF_ITEMS, mediaTypeOf, startingDemoCollection, type MediaType } from '../../src/lib/media';

/**
 * Undoes the dev-login *Reset* buttons for the seeded demo members: refills any member
 * whose shelves are empty with their seeded items, marks the friends' intro as done,
 * and puts them back into the club's open draws with a freshly sampled communal shelf.
 * Members who still have items, started draws, and accounts outside the demo club are
 * left alone, so it is safe to run at any time.
 */
loadEnvConfig(fileURLToPath(new URL('../../', import.meta.url)));
const clubId = '00000000-0000-4000-8000-000000000001';
/** Same IDs as db:seed. */
const memberIds = new Map(demoMembers.map((member, index) => [member.id, `00000000-0000-4000-8000-00000000010${index}`]));

async function restore() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo restore is only for local development.');
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error('Set MIGRATION_DATABASE_URL first.');
  const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await drizzle({ client, schema }).transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('game-shelf-demo-seed'))`);
      const [club] = await tx.select({ id: schema.clubs.id }).from(schema.clubs).where(eq(schema.clubs.id, clubId));
      if (!club) { console.log('No demo club yet. Run `bun run db:seed` instead.'); return; }

      const collection = startingDemoCollection(demoGames);
      const restored: string[] = [];
      for (const member of demoMembers) {
        const userId = memberIds.get(member.id)!;
        const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(schema.shelfItems).where(eq(schema.shelfItems.ownerId, userId));
        if (count > 0) { console.log(`${member.name}: has ${count} items, left alone.`); continue; }
        const mine = collection.filter(item => item.contributorId === member.id);
        for (const item of mine) {
          await tx.insert(schema.shelfItems).values({
            ownerId: userId, mediaType: mediaTypeOf(item), title: item.title, normalizedTitle: normalizeTitle(item.title), creator: item.creator ?? '',
            cover: item.cover, platforms: item.platforms, hours: item.hours, note: item.note, color: item.color,
            igdbId: item.igdbId ?? null, tmdbId: item.tmdbId ?? null, musicbrainzId: item.musicbrainzId ?? null,
          });
        }
        // As seeded: "you" is a new member who gets the intro; the friends have been here a while.
        if (member.id !== 'you') {
          await tx.update(schema.memberships).set({ introCompletedAt: new Date() })
            .where(and(eq(schema.memberships.userId, userId), isNull(schema.memberships.introCompletedAt)));
        }
        if (mine.length) restored.push(userId);
        console.log(member.id === 'you' ? `${member.name}: starts with an empty room, as seeded.` : `${member.name}: restored ${mine.length} items, intro marked done.`);
      }
      if (!restored.length) { console.log('Nobody needed restoring; open draws are unchanged.'); return; }

      // Put restored members back into each open draw they have a full shelf for, then
      // resample its communal shelf from everyone in it, as the server does after a change.
      const open = (await tx.execute(sql`SELECT id, media_type FROM game_shelf.draws WHERE club_id = ${clubId} AND game_shelf_private.draw_open(id)`)).rows as { id: string; media_type: MediaType }[];
      for (const { id: drawId, media_type: mediaType } of open) {
        const rows = await tx.select().from(schema.shelfItems).where(eq(schema.shelfItems.mediaType, mediaType));
        const shelfOf = (userId: string) => rows.filter(row => row.ownerId === userId);
        for (const userId of restored) {
          if (shelfOf(userId).length >= MIN_SHELF_ITEMS) await tx.insert(schema.drawParticipants).values({ drawId, clubId, userId }).onConflictDoNothing();
        }
        const participantIds = (await tx.select({ userId: schema.drawParticipants.userId }).from(schema.drawParticipants).where(eq(schema.drawParticipants.drawId, drawId))).map(row => row.userId);
        const participants: Member[] = participantIds.length ? (await tx.select().from(schema.users).where(inArray(schema.users.id, participantIds)))
          .map(user => ({ id: user.id, name: user.displayName, initials: user.initials, platforms: user.platforms })) : [];
        const items: Game[] = participantIds.flatMap(shelfOf).map(row => ({
          id: row.id, contributorId: row.ownerId, mediaType: row.mediaType, title: row.title, creator: row.creator, cover: row.cover,
          platforms: row.platforms, hours: row.hours, note: row.note, color: row.color,
          igdbId: row.igdbId ?? undefined, tmdbId: row.tmdbId ?? undefined, musicbrainzId: row.musicbrainzId ?? undefined,
        }));
        const perMember = drawShare(participants.length);
        await tx.update(schema.draws).set({ perMember }).where(eq(schema.draws.id, drawId));
        await tx.delete(schema.drawPicks).where(eq(schema.drawPicks.drawId, drawId));
        const { picks } = selectCommunalShelf({ participants, items, perMember, mediaType });
        for (const [position, pick] of picks.entries()) {
          await tx.insert(schema.drawPicks).values({
            drawId, clubId, contributorId: pick.contributorId, shelfItemId: pick.id, position: position + 1, mediaType,
            title: pick.title, normalizedTitle: normalizeTitle(pick.title), creator: pick.creator ?? '', cover: pick.cover,
            platforms: pick.platforms, hours: pick.hours, note: pick.note, color: pick.color,
            igdbId: pick.igdbId ?? null, tmdbId: pick.tmdbId ?? null, musicbrainzId: pick.musicbrainzId ?? null,
          });
        }
        console.log(`Open ${mediaType} draw: ${participants.length} in, ${picks.length} on the communal shelf.`);
      }
    });
  } finally { await client.end(); }
}

restore().catch((error: Error & { code?: string; cause?: { code?: string } }) => {
  console.error(`Demo restore failed: ${error.code || error.cause?.code || error.message}`);
  process.exitCode = 1;
});
