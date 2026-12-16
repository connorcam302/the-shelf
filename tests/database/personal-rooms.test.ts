import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { and, eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { drawPicks, draws, reviews, rooms, shelfItems } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addPlaythroughNote, addShelfItem, cancelDraw, createDraw, drawType, rejectAssignment, removeReview, removeShelfItem, saveReview, saveRoomDesign,
  setDrawParticipation, setEnrolNext, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot } from '../../src/server/club-membership';
import { DEFAULT_ROOM_DESIGN } from '../../src/lib/room-design';
import type { MediaType } from '../../src/lib/media';

loadEnvConfig(process.cwd());

const item = (title: string, mediaType: MediaType = 'game', platforms = ['PC']) => mediaType === 'game'
  ? { title, mediaType, cover: '', platforms, hours: 5, note: 'Worth it.', color: '#405b4e' }
  : { title, mediaType, creator: 'Someone', cover: '', platforms: [], hours: 2, note: 'Worth it.', color: '#405b4e' };

/** A fresh database per run; the working club is never touched. */
async function isolatedDatabase(prefix: string, through?: string) {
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
  await migrate(ownerUrl.toString(), { quiet: true, through });
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  return {
    owner, ownerUrl, runtimeUrl,
    async drop() {
      await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    },
  };
}

test('personal shelves, fair communal shelves, per-type draws and swaps', async t => {
  const previousUrl = process.env.DATABASE_URL;
  const db = await isolatedDatabase('game_shelf_rooms_test');
  const { owner } = db;
  try {
    process.env.DATABASE_URL = db.runtimeUrl.toString();
    const [alice, bob, carol, dana, outsider, club, otherClub] = Array.from({ length: 7 }, randomUUID);
    for (const [id, displayName, platforms] of [[alice, 'Alice', ['PC']], [bob, 'Bob', ['PC']], [carol, 'Carol', ['PC']], [dana, 'Dana', ['PC']], [outsider, 'Outsider', ['PC']]] as const) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, displayName, displayName[0], platforms]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Rooms club'),($2,'Other club')", [club, otherClub]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($1,$4,'member'),($1,$5,'member'),($6,$7,'organizer')",
      [club, alice, bob, carol, dana, otherClub, outsider]);
    const drawIds = {
      game: (await createDraw(alice, 'game')).id, film: (await createDraw(alice, 'film')).id, music: (await createDraw(alice, 'music')).id,
    } as Record<MediaType, string>;
    const picksOf = async (type: MediaType) => withActor(bob, tx => tx.select().from(drawPicks).where(eq(drawPicks.drawId, drawIds[type])));
    const countBy = (rows: { contributorId: string }[]) => rows.reduce<Record<string, number>>((counts, row) => ({ ...counts, [row.contributorId]: (counts[row.contributorId] ?? 0) + 1 }), {});

    await t.test('members keep their own shelves; nobody can write another member’s shelf', async () => {
      for (let index = 0; index < 2; index++) await addShelfItem(alice, item(`Alice game ${index}`));
      for (const member of [bob, carol, dana]) for (let index = 0; index < 8; index++) await addShelfItem(member, item(`${member.slice(0, 4)} game ${index}`));
      await addShelfItem(alice, item('Alice film', 'film'));
      await addShelfItem(bob, item('Bob film', 'film'));
      await assert.rejects(addShelfItem(alice, item('alice game 0')), (error: { code?: string; cause?: { code?: string } }) => (error.code ?? error.cause?.code) === '23505', 'titles are unique per shelf');
      const [bobs] = await withActor(bob, tx => tx.select().from(shelfItems).where(eq(shelfItems.ownerId, bob)).limit(1));
      await assert.rejects(withActor(alice, tx => tx.execute(sql`INSERT INTO game_shelf.shelf_items (owner_id, media_type, title, normalized_title, platforms, hours, note)
        VALUES (${bob}, 'game', 'Forged', 'forged', '{PC}', 3, 'x')`)), /row-level security/);
      const removed = await withActor(alice, tx => tx.delete(shelfItems).where(eq(shelfItems.id, bobs.id)).returning());
      assert.equal(removed.length, 0);
      assert.equal((await withActor(outsider, tx => tx.select().from(shelfItems))).length, 0, 'other clubs’ shelves are invisible');
    });

    await t.test('joining needs five items on that shelf by default; the database checks it too', async () => {
      assert.equal((await getClubSnapshot(alice)).club.minShelfItems, 5);
      await assert.rejects(setDrawParticipation(carol, 'music', true), /Put 5 albums on your shelf/);
      await assert.rejects(setDrawParticipation(alice, 'game', true), /Put 5 games on your shelf to join this draw\. Add 3 more\./);
      await assert.rejects(withActor(alice, tx => tx.execute(sql`INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id) VALUES (${drawIds.game}, ${club}, ${alice})`)), /Put more on this shelf/);
      await assert.rejects(withActor(alice, tx => tx.execute(sql`UPDATE game_shelf.clubs SET min_shelf_items = 1 WHERE id = ${club}`)), /permission denied/);
      await setDrawParticipation(bob, 'game', true);
      await setDrawParticipation(bob, 'game', false);
    });

    await t.test('joining needs something on that shelf, and each join re-selects a fair communal shelf', async () => {
      // The rest of this suite draws from short shelves, so this club lets one item count.
      await owner.query('UPDATE game_shelf.clubs SET min_shelf_items = 1 WHERE id = $1', [club]);
      await assert.rejects(setDrawParticipation(carol, 'music', true), /Put an album on your shelf/);
      await setDrawParticipation(alice, 'game', true);
      assert.deepEqual(countBy(await picksOf('game')), { [alice]: 2 });
      await setDrawParticipation(bob, 'game', true);
      // Each gives five; Alice has only two, so her missing three spill over to Bob.
      assert.deepEqual(countBy(await picksOf('game')), { [alice]: 2, [bob]: 8 });
      await setDrawParticipation(carol, 'game', true);
      await setDrawParticipation(dana, 'game', true);
      const counts = countBy(await picksOf('game'));
      assert.equal(counts[alice], 2);
      assert.deepEqual([counts[bob], counts[carol], counts[dana]].sort(), [6, 6, 6]);
      const before = (await picksOf('game')).map(pick => pick.shelfItemId).sort().join();
      let changed = false;
      for (let attempt = 0; attempt < 8 && !changed; attempt++) {
        await setDrawParticipation(dana, 'game', false); await setDrawParticipation(dana, 'game', true);
        changed = (await picksOf('game')).map(pick => pick.shelfItemId).sort().join() !== before;
      }
      assert.ok(changed, 'the communal shelf is re-sampled at random');
    });

    await t.test('the database refuses unfair or forged communal shelves', async () => {
      const draw = { id: drawIds.game };
      const own = await withActor(bob, tx => tx.select({ id: shelfItems.id, ownerId: shelfItems.ownerId }).from(shelfItems).where(eq(shelfItems.mediaType, 'game')));
      const bobOnly = own.filter(row => row.ownerId === bob).map(row => row.id);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, ${`{${bobOnly.join(',')}}`}::uuid[])`)), /fair share/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, media_type, title, normalized_title, platforms, hours, note, color)
        VALUES (${draw.id}, ${club}, ${bob}, 'game', 'Sneaky', 'sneaky', '{PC}', 3, 'x', '#405b4e')`)), /permission denied/);
      await assert.rejects(withActor(outsider, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, '{}'::uuid[])`)), /unavailable/);
    });

    await t.test('the share follows the number of people in the draw, at least five; organizers can’t set it', async () => {
      const share = async () => (await owner.query('SELECT per_member FROM game_shelf.draws WHERE id = $1', [drawIds.game])).rows[0].per_member;
      assert.equal(await share(), 5, 'four people give five each');
      await assert.rejects(withActor(alice, tx => tx.update(draws).set({ perMember: 9 }).where(eq(draws.id, drawIds.game))), /permission denied/);
      const [eve, finn] = [randomUUID(), randomUUID()];
      for (const [id, name] of [[eve, 'Eve'], [finn, 'Finn']]) {
        await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, name, name[0], ['PC']]);
        await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'member')", [club, id]);
        for (let index = 0; index < 8; index++) await addShelfItem(id, item(`${name} game ${index}`));
        await setDrawParticipation(id, 'game', true);
      }
      assert.equal(await share(), 6, 'six people give six each');
      const counts = countBy(await picksOf('game'));
      // Alice gives her two; the other five give six each, plus her missing four shared out.
      assert.equal(counts[alice], 2);
      assert.equal((await picksOf('game')).length, 36);
      assert.equal(Math.min(...[bob, carol, dana, eve, finn].map(id => counts[id])), 6);
      for (const id of [eve, finn]) await setDrawParticipation(id, 'game', false);
      assert.equal(await share(), 5, 'leaving shrinks it again');
    });

    await t.test('shelf changes re-select only the affected draw', async () => {
      const films = await picksOf('film');
      await addShelfItem(bob, item('Bob game extra'));
      assert.deepEqual((await picksOf('film')).map(pick => pick.id), films.map(pick => pick.id), 'the film shelf is untouched');
      const [alicePick] = (await picksOf('game')).filter(pick => pick.contributorId === alice);
      await removeShelfItem(alice, alicePick.shelfItemId!);
      // Alice now has one game; her missing four spill over to the others.
      assert.equal(countBy(await picksOf('game'))[alice], 1);
      assert.equal((await picksOf('game')).length, 20);
    });

    await t.test('draws are independent per media type', async () => {
      await setDrawParticipation(alice, 'film', true);
      await setDrawParticipation(bob, 'film', true);
      const { notice } = await drawType(alice, 'film');
      assert.equal(notice.mediaType, 'film');
      assert.deepEqual(notice.participants.map(person => Object.keys(person).sort()), [['discordId', 'displayName', 'email'], ['discordId', 'displayName', 'email']]);
      const [filmDraw] = await withActor(alice, tx => tx.select({ id: draws.id }).from(draws).where(and(eq(draws.mediaType, 'film'), eq(draws.status, 'drawn'))));
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.draw_notice(${filmDraw.id})`)), /draw is unavailable/,
        'only the organizer can read who to notify');
      const snapshot = await getClubSnapshot(bob);
      assert.deepEqual(snapshot.draws.map(draw => [draw.mediaType, draw.status]), [['game', 'open'], ['film', 'drawn'], ['music', 'open']]);
      assert.ok(snapshot.draws.find(draw => draw.mediaType === 'film')!.drawnAt, 'a started draw records when it started');
      assert.deepEqual(snapshot.assignments.map(entry => entry.mediaType), ['film'], 'assignments are readable as soon as the draw starts');
      assert.deepEqual((await getClubSnapshot(dana)).assignments, [], 'only participants are assigned anything');
      await assert.rejects(setDrawParticipation(carol, 'film', true), /no open films draw/);
      await setDrawParticipation(carol, 'game', false);
      await setDrawParticipation(carol, 'game', true);
      await drawType(alice, 'game');
    });

    await t.test('a finished assignment is rated and reviewed for the whole club to read', async () => {
      const game = (await getClubSnapshot(bob)).assignments.find(entry => entry.mediaType === 'game')!;
      await assert.rejects(saveReview(bob, game.id, { rating: 4, body: 'Lovely.', spoiler: false }), /finished or stopped/, 'only once it’s finished or stopped');
      await assert.rejects(withActor(bob, tx => tx.insert(reviews).values({ assignmentId: game.id, clubId: club, authorId: bob, drawId: drawIds.game, pickId: game.gameId, halfStars: 8 })),
        /finished or stopped/, 'the database checks progress too');
      await updateProgress(bob, game.id, 'Finished');
      await assert.rejects(saveReview(carol, game.id, { rating: 1, body: 'Not mine to review.', spoiler: false }), /unavailable/);
      await assert.rejects(withActor(carol, tx => tx.insert(reviews).values({ assignmentId: game.id, clubId: club, authorId: carol, drawId: drawIds.game, pickId: game.gameId, halfStars: 2 })),
        (error: { code?: string; cause?: { code?: string; message?: string }; message: string }) => /unavailable|row-level security|foreign key/.test(error.cause?.message ?? error.message));
      await assert.rejects(withActor(bob, tx => tx.insert(reviews).values({ assignmentId: game.id, clubId: club, authorId: bob, drawId: drawIds.game, pickId: game.gameId, halfStars: 11 })),
        (error: { code?: string; cause?: { code?: string } }) => (error.code ?? error.cause?.code) === '23514', 'more than five stars');

      await saveReview(bob, game.id, { rating: 3.5, body: 'Lovely.', spoiler: true });
      const seen = (await getClubSnapshot(carol)).reviews;
      assert.deepEqual(seen.map(({ updatedAt: _, ...review }) => review),
        [{ assignmentId: game.id, drawId: drawIds.game, authorId: bob, gameId: game.gameId, rating: 3.5, body: 'Lovely.', spoiler: true }], 'the club reads it');
      assert.equal((await withActor(outsider, tx => tx.select().from(reviews))).length, 0, 'other clubs don’t');
      await saveReview(bob, game.id, { rating: 4.5, body: 'Lovelier on reflection.', spoiler: false });
      const [updated] = (await getClubSnapshot(bob)).reviews;
      assert.equal((await getClubSnapshot(bob)).reviews.length, 1, 'one review per assignment');
      assert.deepEqual([updated.rating, updated.body, updated.spoiler], [4.5, 'Lovelier on reflection.', false]);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`UPDATE game_shelf.reviews SET pick_id = pick_id WHERE assignment_id = ${game.id}`)), /permission denied/);
      await assert.rejects(withActor(carol, tx => tx.update(reviews).set({ halfStars: 2 }).where(eq(reviews.assignmentId, game.id)).returning())
        .then(rows => { if (!rows.length) throw new Error('no rows'); }), /no rows/, 'nobody else can change it');
      await removeReview(carol, game.id);
      assert.equal((await getClubSnapshot(bob)).reviews.length, 1, 'nor take it down');
      await removeReview(bob, game.id);
      assert.equal((await getClubSnapshot(carol)).reviews.length, 0);
      await saveReview(bob, game.id, { rating: 2, body: '', spoiler: false });
    });

    await t.test('a consumed assignment swaps for another from the same contributor', async () => {
      const snapshot = await getClubSnapshot(bob);
      const game = snapshot.assignments.find(entry => entry.mediaType === 'game')!;
      assert.ok(game && game.canSwap);
      await addPlaythroughNote(bob, game.id, 'Played this years ago.');
      const before = snapshot.draws.find(draw => draw.mediaType === 'game')!.picks.find(pick => pick.id === game.gameId)!;
      await assert.rejects(withActor(carol, tx => tx.execute(sql`SELECT game_shelf_private.reject_assignment(${game.id})`)), /unavailable/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`UPDATE game_shelf.assignments SET pick_id = pick_id WHERE id = ${game.id}`)), /permission denied/);
      const contributorItems = (await withActor(bob, tx => tx.select().from(shelfItems).where(and(eq(shelfItems.ownerId, game.contributorId), eq(shelfItems.mediaType, 'game'))))).length;
      const seen = new Set([before.title]);
      for (let swap = 1; swap < contributorItems; swap++) {
        await rejectAssignment(bob, game.id);
        const after = await getClubSnapshot(bob);
        const current = after.assignments.find(entry => entry.id === game.id)!;
        const pick = after.draws.find(draw => draw.mediaType === 'game')!.picks.find(entry => entry.id === current.gameId)!;
        assert.equal(current.contributorId, game.contributorId);
        assert.equal(pick.contributorId, game.contributorId, 'the replacement comes from the same contributor');
        assert.ok(!seen.has(pick.title), 'never a title already had');
        seen.add(pick.title);
        assert.equal(current.progress, 'Not started');
        assert.deepEqual(current.notes, [], 'notes stay with the item they were about');
        assert.ok(!after.reviews.some(review => review.assignmentId === game.id), 'a review goes with the item it was about');
      }
      await assert.rejects(rejectAssignment(bob, game.id), /nothing else from them/);
      const { rows } = await owner.query('SELECT normalized_title, count(*) FROM game_shelf.assignments a JOIN game_shelf.draws d ON d.id = a.draw_id WHERE d.id = $1 GROUP BY 1 HAVING count(*) > 1', [drawIds.game]);
      assert.equal(rows.length, 0, 'no title is assigned twice in a draw');
      const consumed = await owner.query('SELECT count(*)::int AS n FROM game_shelf.consumed_items WHERE member_id = $1', [bob]);
      assert.equal(consumed.rows[0].n, contributorItems - 1);
    });

    await t.test('a new draw keeps the last one until it starts, then archives it (ending swaps); cancelling skips', async () => {
      await assert.rejects(createDraw(alice, 'music'), /already open/);
      await assert.rejects(createDraw(bob, 'game'), /Only this club/);
      await assert.rejects(cancelDraw(bob, 'music'), /Only this club/);
      await cancelDraw(alice, 'music');
      await assert.rejects(setDrawParticipation(bob, 'music', true), /no open music draw/);
      // Only people who finished or stopped what they got in the last game draw can be in the next
      // one, and only those who said yes are put in it (030). Carol finishes and says yes, Dana stops
      // and says no, Bob is still playing. Alice finishes and says yes, but is down to one game, below this minimum.
      const gameAssignment = async (member: string) => (await owner.query<{ id: string }>(
        'SELECT id FROM game_shelf.assignments WHERE draw_id = $1 AND recipient_id = $2', [drawIds.game, member])).rows[0].id;
      await assert.rejects(setEnrolNext(carol, await gameAssignment(carol), true), /Mark it finished or stopped first/);
      for (const member of [alice, carol]) await updateProgress(member, await gameAssignment(member), 'Finished');
      await updateProgress(dana, await gameAssignment(dana), 'Stopped');
      await updateProgress(bob, await gameAssignment(bob), 'Playing');
      for (const member of [alice, carol]) await setEnrolNext(member, await gameAssignment(member), true);
      await setEnrolNext(dana, await gameAssignment(dana), false);
      await assert.rejects(setEnrolNext(bob, await gameAssignment(carol), true), /unavailable/);
      await owner.query('UPDATE game_shelf.clubs SET min_shelf_items = 2 WHERE id = $1', [club]);
      const next = await createDraw(alice, 'game');
      await owner.query('UPDATE game_shelf.clubs SET min_shelf_items = 1 WHERE id = $1', [club]);
      const snapshot = await getClubSnapshot(bob);
      const carried = snapshot.draws.find(draw => draw.id === next.id)!;
      assert.deepEqual(carried.participantIds, [carol], 'only finishers who asked to stay in start in the new one');
      assert.deepEqual(carried.unfinishedIds, [bob], 'and the club can see who hasn’t finished');
      assert.equal(carried.picks.length, 5, 'and the communal shelf is filled for them');
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.carry_over_participants(${next.id})`)), /Only this club/);
      await assert.rejects(setDrawParticipation(bob, 'game', true), /as finished or stopped to join this draw/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id) VALUES (${next.id}, ${club}, ${bob})`)), /Finish or stop what you were drawn/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.remove_unfinished_participants(${next.id})`)), /Only this club/);
      assert.deepEqual(snapshot.draws.filter(draw => draw.mediaType === 'game').map(draw => [draw.id, draw.status, draw.perMember]),
        [[next.id, 'open', 5], [drawIds.game, 'drawn', 5]], 'the started draw stays visible');
      assert.ok(snapshot.assignments.find(entry => entry.drawId === drawIds.game)?.canSwap, 'swaps stay open until the next draw starts');
      // Stopping counts too, and saying yes while the next draw is open puts you in it straight away.
      await setEnrolNext(dana, await gameAssignment(dana), true);
      assert.deepEqual([...(await getClubSnapshot(bob)).draws.find(draw => draw.id === next.id)!.participantIds].sort(), [carol, dana].sort());
      // Alice joins herself, then goes back to playing: starting the draw leaves her out.
      await setDrawParticipation(alice, 'game', true);
      await updateProgress(alice, await gameAssignment(alice), 'Playing');
      await drawType(alice, 'game');
      const recipients = await owner.query<{ id: string }>('SELECT recipient_id AS id FROM game_shelf.assignments WHERE draw_id = $1', [next.id]);
      assert.deepEqual(recipients.rows.map(row => row.id).sort(), [carol, dana].sort(), 'only people who finished or stopped are drawn something');
      const statuses = (await owner.query('SELECT id, status FROM game_shelf.draws WHERE club_id = $1', [club])).rows;
      const status = (id: string) => statuses.find(row => row.id === id)?.status;
      assert.deepEqual([status(drawIds.game), status(next.id), status(drawIds.film), status(drawIds.music)], ['archived', 'drawn', 'drawn', 'skipped']);
      assert.deepEqual((await getClubSnapshot(bob)).draws.map(draw => draw.id).sort(), [next.id, drawIds.film].sort(), 'only the latest started draw of each type is shown');
      await assert.rejects(withActor(alice, tx => tx.update(draws).set({ status: 'open' }).where(eq(draws.id, next.id))), /cannot be reopened/);
    });

    await t.test('each person has one room, readable by anyone who shares a club with them', async () => {
      const design = { ...DEFAULT_ROOM_DESIGN, palette: { ...DEFAULT_ROOM_DESIGN.palette, wall: '#b8c2ae' } };
      await saveRoomDesign(bob, design);
      await saveRoomDesign(bob, { ...design, furniture: design.furniture.slice(1) });
      const snapshot = await getClubSnapshot(alice);
      assert.equal((snapshot.rooms[bob] as typeof design).furniture.length, DEFAULT_ROOM_DESIGN.furniture.length - 1);
      await assert.rejects(withActor(alice, tx => tx.update(rooms).set({ design: {} }).where(eq(rooms.ownerId, bob)).returning())
        .then(rows => { if (!rows.length) throw new Error('row-level security'); }), /row-level security/);
      await assert.rejects(withActor(alice, tx => tx.insert(rooms).values({ ownerId: carol, design: DEFAULT_ROOM_DESIGN })), /row-level security/);
      assert.equal((await withActor(outsider, tx => tx.select().from(rooms))).length, 0);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`UPDATE game_shelf.rooms SET design = '{"palette": 1}'::jsonb WHERE owner_id = ${bob}`)), /check constraint/);

      // A room isn't tied to a club: the same room follows its owner into every club they join.
      await saveRoomDesign(outsider, design);
      assert.equal((await withActor(outsider, tx => tx.select().from(rooms))).length, 1, 'owners always see their own room');
      assert.equal((await getClubSnapshot(bob)).rooms[outsider], undefined, 'other clubs cannot see it');
      await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'member')", [club, outsider]);
      assert.ok((await getClubSnapshot(bob)).rooms[outsider], 'their new club sees the room they already had');
      assert.equal((await withActor(bob, tx => tx.select().from(rooms))).length, 2);
      await owner.query('DELETE FROM game_shelf.memberships WHERE club_id = $1 AND user_id = $2', [club, outsider]);
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await db.drop();
  }
});

test('migration 008 turns rounds, nominations and participants into draws, shelves and picks', async () => {
  const db = await isolatedDatabase('game_shelf_rooms_upgrade', '007_admin_desk.sql');
  const { owner } = db;
  try {
    const q = (text: string, values: unknown[] = []) => owner.query(text, values);
    const [a, b, c, club, past, open] = Array.from({ length: 6 }, randomUUID);
    for (const [id, name] of [[a, 'A'], [b, 'B'], [c, 'C']]) await q('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$2,$3)', [id, name, ['PC']]);
    await q("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Club')", [club]);
    for (const id of [a, b, c]) await q('INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,$3)', [club, id, id === a ? 'organizer' : 'member']);
    await q("INSERT INTO game_shelf.rounds (id,club_id,month,title,submission_deadline,reveal_at,max_nominations) VALUES ($1,$2,'2026-09-01','September',now()+interval '1 day',now()+interval '1 day',2)", [past, club]);
    for (const id of [a, b]) await q('INSERT INTO game_shelf.participants (round_id,club_id,user_id) VALUES ($1,$2,$3)', [past, club, id]);
    const nominate = async (round: string, who: string, title: string, type: MediaType = 'game') => (await q(`INSERT INTO game_shelf.nominations
      (round_id,club_id,contributor_id,title,normalized_title,platforms,hours,note,media_type,creator) VALUES ($1,$2,$3,$4,'x',$5,$6,'note',$7,$8) RETURNING id`,
    [round, club, who, title, type === 'game' ? ['PC'] : [], type === 'game' ? 5 : 2, type, type === 'game' ? '' : 'Someone'])).rows[0].id as string;
    const celeste = await nominate(past, a, 'Celeste'), tunic = await nominate(past, b, 'Tunic');
    await nominate(past, c, 'Hades');
    await nominate(past, a, 'Arrival', 'film');
    await q('BEGIN');
    await q('INSERT INTO game_shelf.assignments (round_id,club_id,recipient_id,contributor_id,nomination_id,normalized_title) VALUES ($1,$2,$3,$4,$5,$6),($1,$2,$4,$3,$7,$8)',
      [past, club, a, b, tunic, 'tunic', celeste, 'celeste']);
    await q("UPDATE game_shelf.rounds SET status='drawn' WHERE id=$1", [past]);
    await q('COMMIT');
    const assignment = (await q('SELECT id FROM game_shelf.assignments WHERE recipient_id=$1', [a])).rows[0].id;
    await q('INSERT INTO game_shelf.playthrough_notes (assignment_id,club_id,author_id,body) VALUES ($1,$2,$3,$4)', [assignment, club, a, 'Loved it']);
    await q("INSERT INTO game_shelf.rounds (id,club_id,month,title,submission_deadline,reveal_at) VALUES ($1,$2,'2026-10-01','October',now()+interval '1 day',now()+interval '2 day')", [open, club]);
    await q('INSERT INTO game_shelf.participants (round_id,club_id,user_id) VALUES ($1,$2,$3)', [open, club, a]);
    await nominate(open, a, 'Celeste');
    await nominate(open, a, 'Outer Wilds');

    await migrate(db.ownerUrl.toString(), { quiet: true });
    const shelves = (await q('SELECT owner_id, media_type, title FROM game_shelf.shelf_items ORDER BY title')).rows;
    assert.deepEqual(shelves.map(row => `${row.owner_id === a ? 'a' : row.owner_id === b ? 'b' : 'c'}:${row.media_type}:${row.title}`),
      ['a:film:Arrival', 'a:game:Celeste', 'c:game:Hades', 'a:game:Outer Wilds', 'b:game:Tunic'], 'one shelf item per member and title');
    const drawRows = (await q(`SELECT r.title, d.media_type, d.status, d.per_member,
      (SELECT count(*)::int FROM game_shelf.draw_participants p WHERE p.draw_id = d.id) AS participants,
      (SELECT count(*)::int FROM game_shelf.draw_picks p WHERE p.draw_id = d.id) AS picks
      FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id ORDER BY r.month, d.media_type`)).rows;
    assert.deepEqual(drawRows.map(row => `${row.title}:${row.media_type}:${row.status}:${row.per_member}:${row.participants}:${row.picks}`), [
      'September:film:skipped:2:0:0', 'September:game:drawn:2:2:2', 'September:music:skipped:2:0:0',
      'October:film:open:3:0:0', 'October:game:open:3:1:2', 'October:music:open:3:0:0',
    ], 'non-participants’ nominations stay on their shelves only');
    const mapped = (await q('SELECT a.normalized_title, p.title FROM game_shelf.assignments a JOIN game_shelf.draw_picks p ON p.id = a.pick_id ORDER BY 1')).rows;
    assert.deepEqual(mapped, [{ normalized_title: 'celeste', title: 'Celeste' }, { normalized_title: 'tunic', title: 'Tunic' }]);
    const notes = (await q('SELECT n.body, n.pick_id = a.pick_id AS same FROM game_shelf.playthrough_notes n JOIN game_shelf.assignments a ON a.id = n.assignment_id')).rows;
    assert.deepEqual(notes, [{ body: 'Loved it', same: true }]);
    for (const table of ['nominations', 'participants']) {
      assert.equal((await q('SELECT to_regclass($1) AS t', [`game_shelf.${table}`])).rows[0].t, null);
    }
  } finally {
    await db.drop();
  }
});
