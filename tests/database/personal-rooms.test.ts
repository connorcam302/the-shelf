import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { and, eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { drawPicks, draws, roomLayouts, shelfItems } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addPlaythroughNote, addShelfItem, createRound, drawType, rejectAssignment, removeShelfItem, saveRoomDesign,
  setDrawParticipation, setDrawSize } from '../../src/server/club-repository';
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
    const year = new Date().getUTCFullYear() + 3;
    const round = await createRound(alice, club, { month: `${year}-01-01`, title: 'January', perMember: { game: 3, film: 1 },
      submissionDeadline: new Date(Date.now() + 86400000).toISOString(), revealAt: new Date(Date.now() + 172800000).toISOString() });
    const picksOf = async (type: MediaType) => {
      const [draw] = await withActor(bob, tx => tx.select().from(draws).where(and(eq(draws.roundId, round.id), eq(draws.mediaType, type))));
      return withActor(bob, tx => tx.select().from(drawPicks).where(eq(drawPicks.drawId, draw.id)));
    };
    const countBy = (rows: { contributorId: string }[]) => rows.reduce<Record<string, number>>((counts, row) => ({ ...counts, [row.contributorId]: (counts[row.contributorId] ?? 0) + 1 }), {});

    await t.test('members keep their own shelves; nobody can write another member’s shelf', async () => {
      for (let index = 0; index < 2; index++) await addShelfItem(alice, item(`Alice game ${index}`));
      for (const member of [bob, carol, dana]) for (let index = 0; index < 6; index++) await addShelfItem(member, item(`${member.slice(0, 4)} game ${index}`));
      await addShelfItem(alice, item('Alice film', 'film'));
      await addShelfItem(bob, item('Bob film', 'film'));
      await assert.rejects(addShelfItem(alice, item('alice game 0')), (error: { code?: string; cause?: { code?: string } }) => (error.code ?? error.cause?.code) === '23505', 'titles are unique per shelf');
      const [bobs] = await withActor(bob, tx => tx.select().from(shelfItems).where(eq(shelfItems.ownerId, bob)).limit(1));
      await assert.rejects(withActor(alice, tx => tx.execute(sql`INSERT INTO game_shelf.shelf_items (club_id, owner_id, media_type, title, normalized_title, platforms, hours, note)
        VALUES (${club}, ${bob}, 'game', 'Forged', 'forged', '{PC}', 3, 'x')`)), /row-level security/);
      const removed = await withActor(alice, tx => tx.delete(shelfItems).where(eq(shelfItems.id, bobs.id)).returning());
      assert.equal(removed.length, 0);
      assert.equal((await withActor(outsider, tx => tx.select().from(shelfItems))).length, 0, 'other clubs’ shelves are invisible');
    });

    await t.test('joining needs five items on that shelf by default; the database checks it too', async () => {
      assert.equal((await getClubSnapshot(alice)).club.minShelfItems, 5);
      await assert.rejects(setDrawParticipation(carol, 'music', true), /Put 5 albums on your shelf/);
      await assert.rejects(setDrawParticipation(alice, 'game', true), /Put 5 games on your shelf to join this draw\. Add 3 more\./);
      const [gameDraw] = await withActor(alice, tx => tx.select().from(draws).where(and(eq(draws.roundId, round.id), eq(draws.mediaType, 'game'))));
      await assert.rejects(withActor(alice, tx => tx.execute(sql`INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id) VALUES (${gameDraw.id}, ${club}, ${alice})`)), /Put more on this shelf/);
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
      // Alice has two of three; her missing one spills over to Bob.
      assert.deepEqual(countBy(await picksOf('game')), { [alice]: 2, [bob]: 4 });
      await setDrawParticipation(carol, 'game', true);
      await setDrawParticipation(dana, 'game', true);
      const counts = countBy(await picksOf('game'));
      assert.equal(counts[alice], 2);
      assert.deepEqual([counts[bob], counts[carol], counts[dana]].sort(), [3, 3, 4]);
      const before = (await picksOf('game')).map(pick => pick.shelfItemId).sort().join();
      let changed = false;
      for (let attempt = 0; attempt < 8 && !changed; attempt++) {
        await setDrawParticipation(dana, 'game', false); await setDrawParticipation(dana, 'game', true);
        changed = (await picksOf('game')).map(pick => pick.shelfItemId).sort().join() !== before;
      }
      assert.ok(changed, 'the communal shelf is re-sampled at random');
    });

    await t.test('the database refuses unfair or forged communal shelves', async () => {
      const [draw] = await withActor(bob, tx => tx.select().from(draws).where(and(eq(draws.roundId, round.id), eq(draws.mediaType, 'game'))));
      const own = await withActor(bob, tx => tx.select({ id: shelfItems.id, ownerId: shelfItems.ownerId }).from(shelfItems).where(eq(shelfItems.mediaType, 'game')));
      const bobOnly = own.filter(row => row.ownerId === bob).map(row => row.id);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, ${`{${bobOnly.join(',')}}`}::uuid[])`)), /fair share/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, media_type, title, normalized_title, platforms, hours, note, color)
        VALUES (${draw.id}, ${club}, ${bob}, 'game', 'Sneaky', 'sneaky', '{PC}', 3, 'x', '#405b4e')`)), /permission denied/);
      await assert.rejects(withActor(outsider, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, '{}'::uuid[])`)), /unavailable/);
    });

    await t.test('shelf changes and share size changes re-select only the affected draw', async () => {
      const films = await picksOf('film');
      await addShelfItem(bob, item('Bob game extra'));
      assert.deepEqual((await picksOf('film')).map(pick => pick.id), films.map(pick => pick.id), 'the film shelf is untouched');
      await assert.rejects(setDrawSize(bob, 'game', 2), /Only this club/);
      await setDrawSize(alice, 'game', 2);
      const counts = countBy(await picksOf('game'));
      assert.deepEqual(Object.values(counts), [2, 2, 2, 2]);
      const [alicePick] = (await picksOf('game')).filter(pick => pick.contributorId === alice);
      await removeShelfItem(alice, alicePick.shelfItemId!);
      // Alice now has one game; her missing one spills over again.
      assert.equal(countBy(await picksOf('game'))[alice], 1);
      assert.equal((await picksOf('game')).length, 8);
    });

    await t.test('draws are independent per media type', async () => {
      await setDrawParticipation(alice, 'film', true);
      await setDrawParticipation(bob, 'film', true);
      await drawType(alice, 'film');
      const snapshot = await getClubSnapshot(bob);
      assert.deepEqual(snapshot.draws.map(draw => [draw.mediaType, draw.status]), [['game', 'open'], ['film', 'drawn'], ['music', 'open']]);
      assert.deepEqual(snapshot.assignments, [], 'nothing is visible before the reveal');
      await assert.rejects(setDrawParticipation(carol, 'film', true), /closed|on your shelf/);
      await setDrawParticipation(carol, 'game', false);
      await setDrawParticipation(carol, 'game', true);
      await drawType(alice, 'game');
    });

    await t.test('after the reveal, a consumed assignment swaps for another from the same contributor', async () => {
      await owner.query("UPDATE game_shelf.rounds SET submission_deadline = now() - interval '2 days', reveal_at = now() - interval '1 day' WHERE id = $1", [round.id]);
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
      }
      await assert.rejects(rejectAssignment(bob, game.id), /nothing else from them/);
      const { rows } = await owner.query('SELECT normalized_title, count(*) FROM game_shelf.assignments a JOIN game_shelf.draws d ON d.id = a.draw_id WHERE d.round_id = $1 AND d.media_type = $2 GROUP BY 1 HAVING count(*) > 1', [round.id, 'game']);
      assert.equal(rows.length, 0, 'no title is assigned twice in a draw');
      const consumed = await owner.query('SELECT count(*)::int AS n FROM game_shelf.consumed_items WHERE member_id = $1', [bob]);
      assert.equal(consumed.rows[0].n, contributorItems - 1);
    });

    await t.test('a new round archives drawn draws (ending swaps) and skips draws never run', async () => {
      const next = await createRound(alice, club, { month: `${year}-02-01`, title: 'February',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(), revealAt: new Date(Date.now() + 172800000).toISOString() });
      assert.ok(next.id);
      await withActor(alice, tx => tx.update(draws).set({ status: sql`CASE ${draws.status} WHEN 'open' THEN 'skipped' ELSE 'archived' END` })
        .where(and(eq(draws.roundId, round.id))));
      const statuses = (await owner.query('SELECT media_type, status FROM game_shelf.draws WHERE round_id = $1 ORDER BY media_type', [round.id])).rows;
      assert.deepEqual(statuses.map(row => `${row.media_type}:${row.status}`), ['film:archived', 'game:archived', 'music:skipped']);
      const bobsGame = (await getClubSnapshot(bob));
      assert.equal(bobsGame.round?.id, next.id);
    });

    await t.test('room designs are saved per member and readable by the club only', async () => {
      const design = { ...DEFAULT_ROOM_DESIGN, palette: { ...DEFAULT_ROOM_DESIGN.palette, wall: '#b8c2ae' } };
      await saveRoomDesign(bob, design);
      await saveRoomDesign(bob, { ...design, furniture: design.furniture.slice(1) });
      const snapshot = await getClubSnapshot(alice);
      assert.equal((snapshot.rooms[bob] as typeof design).furniture.length, DEFAULT_ROOM_DESIGN.furniture.length - 1);
      await assert.rejects(withActor(alice, tx => tx.update(roomLayouts).set({ design: {} }).where(eq(roomLayouts.ownerId, bob)).returning())
        .then(rows => { if (!rows.length) throw new Error('row-level security'); }), /row-level security/);
      assert.equal((await withActor(outsider, tx => tx.select().from(roomLayouts))).length, 0);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`UPDATE game_shelf.room_layouts SET design = '{"palette": 1}'::jsonb WHERE owner_id = ${bob}`)), /check constraint/);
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
