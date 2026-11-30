import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { and, desc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnvConfig } from '@next/env';
import * as schema from '../../src/db/schema';
import { demoGames, demoMembers, normalizeTitle } from '../../src/lib/club';
import { selectCommunalShelf } from '../../src/lib/communal-shelf';
import { MEDIA_TYPES, mediaTypeOf, upgradeMediaCollection, type MediaType } from '../../src/lib/media';
import { demoPastRounds, monthsBefore, type DemoPastAssignment } from '../../src/lib/demo-history';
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
      // Everyone's own shelves: the whole demo collection, games, films and albums.
      const collection = upgradeMediaCollection(demoGames);
      const itemIds = new Map<string, string>();
      for (const item of collection) {
        const [row] = await transaction.insert(schema.shelfItems).values({
          clubId, ownerId: memberIds.get(item.contributorId)!, mediaType: mediaTypeOf(item), title: item.title,
          normalizedTitle: normalizeTitle(item.title), creator: item.creator ?? '', cover: item.cover, platforms: item.platforms,
          hours: item.hours, note: item.note, color: item.color, igdbId: item.igdbId ?? null,
        }).returning({ id: schema.shelfItems.id });
        itemIds.set(item.id, row.id);
      }
      // Every member joins each draw; its communal shelf is a fair random share of their shelves, chosen
      // for a pairing picked first (a new club has no pairing history), so a complete draw always exists.
      const members = demoMembers.map(member => ({ ...member, id: memberIds.get(member.id)! }));
      for (const mediaType of MEDIA_TYPES) {
        const [draw] = await transaction.insert(schema.draws).values({ roundId, clubId, mediaType, perMember: 3 }).returning({ id: schema.draws.id });
        for (const member of members) await transaction.insert(schema.drawParticipants).values({ drawId: draw.id, clubId, userId: member.id });
        const items = collection.filter(item => mediaTypeOf(item) === mediaType)
          .map(item => ({ ...item, id: itemIds.get(item.id)!, contributorId: memberIds.get(item.contributorId)! }));
        const { picks, drawable, problem } = selectCommunalShelf({ participants: members, items, perMember: 3, mediaType });
        if (!drawable) throw new Error(`The demo ${mediaType} shelf cannot be drawn: ${problem}`);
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
    console.log(inserted ? `Seeded 4 demo members, their shelves and this month’s draws. Club: ${clubId}; round: ${roundId}`
      : 'Demo club already exists. Saved shelves, rooms, draws and notes were preserved.');
    const past = await drizzle({ client, schema }).transaction(seedPastMonths);
    console.log(past ? `Seeded ${past} past ${past === 1 ? 'month' : 'months'} with revealed draws and reviews (see Past months).` : 'Past months already exist.');
    if (isDevLoginEnabled()) {
      await seedDevLoginAccounts(client);
      console.log(`Dev login: ${devLoginUsers.length} dummy accounts are ready on /login.`);
    } else console.log('Dev login accounts skipped. Set DEV_LOGIN=true in .env.local and re-run to add them.');
  } finally { await client.end(); }
}

type SeedTransaction = Parameters<Parameters<ReturnType<typeof drizzle<typeof schema>>['transaction']>[0]>[0];

/**
 * The sample past months (src/lib/demo-history.ts) before the club's latest round: last month's
 * three draws, revealed, with progress and a few reviews (one a spoiler, and Connor's game
 * finished but unreviewed), and the month before with only its games draw run. Rows go in as
 * they would have at the time: draws open, then drawn, then the round's dates move into the past
 * and its draws are archived or skipped, so the database's own triggers check every step.
 * Idempotent: a month that already has a round is left alone.
 */
async function seedPastMonths(transaction: SeedTransaction): Promise<number> {
  await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtext('game-shelf-demo-seed'))`);
  const [latest] = await transaction.select({ month: schema.rounds.month }).from(schema.rounds).where(eq(schema.rounds.clubId, clubId))
    .orderBy(desc(schema.rounds.month)).limit(1);
  if (!latest) return 0;
  const collection = upgradeMediaCollection(demoGames);
  const catalogue = new Map(collection.map(item => [item.id, item]));
  const shelfRows = await transaction.select({ id: schema.shelfItems.id, ownerId: schema.shelfItems.ownerId, mediaType: schema.shelfItems.mediaType,
    normalizedTitle: schema.shelfItems.normalizedTitle }).from(schema.shelfItems).where(eq(schema.shelfItems.clubId, clubId));
  let seeded = 0;
  for (const round of [...demoPastRounds(collection)].reverse()) {
    const month = monthsBefore(latest.month, round.monthsAgo);
    const [existing] = await transaction.select({ id: schema.rounds.id }).from(schema.rounds)
      .where(and(eq(schema.rounds.clubId, clubId), eq(schema.rounds.month, month)));
    if (existing) continue;
    const [{ id: pastRoundId }] = await transaction.insert(schema.rounds).values({
      clubId, month, title: new Date(`${month}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      submissionDeadline: sql`now() + interval '1 day'`, revealAt: sql`now() + interval '2 days'`,
    }).returning({ id: schema.rounds.id });
    const assigned: { id: string; recipientId: string; drawId: string; pickId: string; mediaType: MediaType; title: string; normalizedTitle: string; entry: DemoPastAssignment }[] = [];
    for (const draw of round.draws) {
      const [{ id: drawId }] = await transaction.insert(schema.draws).values({ roundId: pastRoundId, clubId, mediaType: draw.mediaType, perMember: 2 })
        .returning({ id: schema.draws.id });
      for (const member of draw.participantIds) await transaction.insert(schema.drawParticipants).values({ drawId, clubId, userId: memberIds.get(member)! });
      const pickIds = new Map<string, string>();
      for (const [position, itemId] of draw.pickItemIds.entries()) {
        const item = catalogue.get(itemId)!;
        const ownerId = memberIds.get(item.contributorId)!;
        // A copy of the shelf item, as replace_draw_picks makes; linked to it while it is still on the shelf.
        const shelfItem = shelfRows.find(row => row.ownerId === ownerId && row.mediaType === draw.mediaType && row.normalizedTitle === normalizeTitle(item.title));
        const [pick] = await transaction.insert(schema.drawPicks).values({
          drawId, clubId, contributorId: ownerId, shelfItemId: shelfItem?.id ?? null, position: position + 1, mediaType: draw.mediaType,
          title: item.title, normalizedTitle: normalizeTitle(item.title), creator: item.creator ?? '', cover: item.cover,
          platforms: item.platforms, hours: item.hours, note: item.note, color: item.color, igdbId: item.igdbId ?? null,
        }).returning({ id: schema.drawPicks.id });
        pickIds.set(itemId, pick.id);
      }
      for (const entry of draw.assignments) {
        const item = catalogue.get(entry.itemId)!;
        const [row] = await transaction.insert(schema.assignments).values({
          roundId: pastRoundId, clubId, drawId, recipientId: memberIds.get(entry.recipientId)!, contributorId: memberIds.get(entry.contributorId)!,
          pickId: pickIds.get(entry.itemId)!, normalizedTitle: normalizeTitle(item.title),
        }).returning({ id: schema.assignments.id });
        assigned.push({ id: row.id, recipientId: memberIds.get(entry.recipientId)!, drawId, pickId: pickIds.get(entry.itemId)!, mediaType: draw.mediaType,
          title: item.title, normalizedTitle: normalizeTitle(item.title), entry });
      }
      if (draw.status === 'archived') await transaction.update(schema.draws).set({ status: 'drawn' }).where(eq(schema.draws.id, drawId));
    }
    // The month is over: joining closed on the 7th, assignments were revealed on the 8th, and the next round has opened.
    await transaction.update(schema.rounds).set({ submissionDeadline: new Date(`${month.slice(0, 7)}-07T19:00:00Z`), revealAt: new Date(`${month.slice(0, 7)}-08T18:00:00Z`) })
      .where(eq(schema.rounds.id, pastRoundId));
    await transaction.update(schema.draws).set({ status: sql`CASE ${schema.draws.status} WHEN 'open' THEN 'skipped' ELSE 'archived' END` })
      .where(eq(schema.draws.roundId, pastRoundId));
    for (const row of assigned) {
      await transaction.update(schema.assignments).set({ progress: row.entry.progress }).where(eq(schema.assignments.id, row.id));
      const review = row.entry.review;
      if (!review) continue;
      // What save_review writes: the review, and the title as consumed for its reviewer.
      await transaction.insert(schema.assignmentReviews).values({ assignmentId: row.id, clubId, reviewerId: row.recipientId, drawId: row.drawId, pickId: row.pickId,
        mediaType: row.mediaType, rating: review.rating, body: review.body, amount: review.amount, hoursPlayed: review.hoursPlayed, recommend: review.recommend,
        spoiler: review.spoiler, createdAt: new Date(`${month.slice(0, 7)}-20T12:00:00Z`), updatedAt: new Date(`${month.slice(0, 7)}-20T12:00:00Z`) });
      await transaction.execute(sql`INSERT INTO game_shelf.consumed_items (club_id, member_id, media_type, normalized_title, title, assignment_id)
        VALUES (${clubId}, ${row.recipientId}, ${row.mediaType}, ${row.normalizedTitle}, ${row.title}, ${row.id}) ON CONFLICT DO NOTHING`);
    }
    seeded += 1;
  }
  return seeded;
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
