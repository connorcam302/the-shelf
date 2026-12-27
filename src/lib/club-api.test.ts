import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawJoinLink, drawShare, formatJoinCode, invitationLink, joinLink, normalizeJoinCode, parseClubAction, parseJoinParam, parseNomination, validCover } from './club-api';

const game = { title: ' Outer Wilds ', mediaType: 'game', cover: '/covers/outer-wilds.jpg', platforms: ['PC'], hours: 16, note: 'Go in blind.', color: '#405b4e' };

test('member actions discard client-supplied identities', () => {
  const parsed = parseClubAction({ action: 'add-item', actorId: 'you', userId: 'x', item: { ...game, id: 'forged', contributorId: 'someone-else', clubId: 'c', ownerId: 'o' } });
  assert.ok(typeof parsed !== 'string' && parsed.action === 'add-item');
  assert.deepEqual(Object.keys(parsed.item).sort(), ['color', 'cover', 'hours', 'mediaType', 'note', 'platforms', 'title']);
  assert.equal(parsed.item.title, 'Outer Wilds');
  assert.deepEqual(parseClubAction({ action: 'join-draw', mediaType: 'film', memberId: 'someone-else' }), { action: 'join-draw', mediaType: 'film' });
  assert.deepEqual(parseClubAction({ action: 'join-started-draw', mediaType: 'music', drawId: 'x', memberId: 'someone-else' }), { action: 'join-started-draw', mediaType: 'music' });
  assert.deepEqual(parseClubAction({ action: 'draw', mediaType: 'music', roundId: 'other-round', drawId: 'x' }), { action: 'draw', mediaType: 'music' });
});

const assignment = '6f1c3c8e-4b8f-4f39-9a51-0b1b8e0a6d2a';

test('member actions validate shapes and reject unknown actions', () => {
  for (const value of [null, [], 'join', {}, { action: 'promote' }, { action: 'join' }, { action: 'nominate', nomination: game },
    { action: 'remove-item', itemId: 'you' }, { action: 'revoke-invitation', invitationId: '1' }, { action: 'invite' },
    { action: 'join-draw' }, { action: 'join-draw', mediaType: 'book' }, { action: 'join-started-draw' }, { action: 'draw' },
    { action: 'set-draw-size', mediaType: 'game', perMember: 0 }, { action: 'set-draw-size', mediaType: 'game', perMember: 11 },
    { action: 'set-draw-size', mediaType: 'game', perMember: 2.5 },
    { action: 'progress', assignmentId: assignment, progress: 'Done' }, { action: 'progress', progress: 'Playing' },
    { action: 'enrol-next', assignmentId: assignment }, { action: 'enrol-next', assignmentId: assignment, enrol: 'yes' }, { action: 'enrol-next', enrol: true },
    { action: 'note', assignmentId: assignment, body: '   ' }, { action: 'note', assignmentId: assignment, body: 'x'.repeat(1001) },
    { action: 'reject' }, { action: 'reject', assignmentId: 'mine' }, { action: 'save-room', design: 'cosy' },
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-01T00:00:00Z', revealAt: '2026-12-02T00:00:00Z' },
    { action: 'set-draw-size', mediaType: 'film', perMember: 8 },
    { action: 'create-draw' }, { action: 'create-draw', mediaType: 'book' }, { action: 'cancel-draw' }, { action: 'cancel-draw', mediaType: 'book' }]) {
    assert.equal(typeof parseClubAction(value), 'string', JSON.stringify(value));
  }
  assert.deepEqual(parseClubAction({ action: 'progress', assignmentId: assignment, progress: 'Playing' }), { action: 'progress', assignmentId: assignment, progress: 'Playing' });
  assert.deepEqual(parseClubAction({ action: 'reject', assignmentId: assignment }), { action: 'reject', assignmentId: assignment });
  assert.deepEqual(parseClubAction({ action: 'enrol-next', assignmentId: assignment, enrol: false, drawId: 'x' }), { action: 'enrol-next', assignmentId: assignment, enrol: false });
  assert.deepEqual(parseClubAction({ action: 'create-draw', mediaType: 'film' }), { action: 'create-draw', mediaType: 'film' });
  assert.deepEqual(parseClubAction({ action: 'create-draw', mediaType: 'music', perMember: 4, clubId: 'x' }), { action: 'create-draw', mediaType: 'music' }, 'the share isn’t the organizer’s to set');
  assert.deepEqual(parseClubAction({ action: 'cancel-draw', mediaType: 'game', drawId: 'x' }), { action: 'cancel-draw', mediaType: 'game' });
});

test('reviews take one to five stars in halves, and an optional review', () => {
  for (const rating of [0, 0.5, 5.5, 6, 2.25, 3.1, '4', null, NaN, Infinity]) {
    assert.equal(typeof parseClubAction({ action: 'review', assignmentId: assignment, review: { rating, body: '' } }), 'string', String(rating));
  }
  for (const value of [{ action: 'review', review: { rating: 4 } }, { action: 'review', assignmentId: 'mine', review: { rating: 4 } },
    { action: 'review', assignmentId: assignment }, { action: 'review', assignmentId: assignment, review: { rating: 4, body: 'x'.repeat(2001) } },
    { action: 'review', assignmentId: assignment, review: { rating: 4, body: 7 } }, { action: 'remove-review' }, { action: 'remove-review', assignmentId: 'mine' }]) {
    assert.equal(typeof parseClubAction(value), 'string', JSON.stringify(value));
  }
  for (const rating of [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]) {
    assert.deepEqual(parseClubAction({ action: 'review', assignmentId: assignment, review: { rating } }),
      { action: 'review', assignmentId: assignment, review: { rating, body: '', spoiler: false } });
  }
  assert.deepEqual(parseClubAction({ action: 'review', assignmentId: assignment, authorId: 'x', review: { rating: 3.5, body: '  Loved the ending.\n', spoiler: true, halfStars: 10, pickId: 'x' } }),
    { action: 'review', assignmentId: assignment, review: { rating: 3.5, body: 'Loved the ending.', spoiler: true } }, 'only the rating, review and spoiler flag are kept');
  assert.equal((parseClubAction({ action: 'review', assignmentId: assignment, review: { rating: 4, spoiler: 'yes' } }) as { review: { spoiler: boolean } }).review.spoiler, false);
  assert.deepEqual(parseClubAction({ action: 'remove-review', assignmentId: assignment }), { action: 'remove-review', assignmentId: assignment });
});

test('each person’s share is one per person in the draw, at least five, at most eight', () => {
  assert.deepEqual([0, 1, 2, 5, 6, 8, 9, 40, 100].map(drawShare), [5, 5, 5, 5, 6, 8, 8, 8, 8]);
});

test('draw join links carry only the draw ID', () => {
  const id = '6F1C3C8E-4B8F-4F39-9A51-0B1B8E0A6D2A';
  assert.equal(drawJoinLink('https://shelf.example', id), `https://shelf.example/draws?join=${id}`);
  assert.equal(parseJoinParam(id), id.toLowerCase());
  for (const value of [null, '', 'preview-game', `${id}x`, '../admin']) assert.equal(parseJoinParam(value), null);
});

test('nominations enforce media-specific fields before reaching the database', () => {
  assert.equal(typeof parseNomination({ ...game, platforms: [] }), 'string');
  assert.equal(typeof parseNomination({ ...game, platforms: ['PC', 'PC'] }), 'string');
  assert.equal(typeof parseNomination({ ...game, platforms: ['Dreamcast'] }), 'string');
  assert.equal(typeof parseNomination({ ...game, hours: 2.5 }), 'string');
  assert.equal(typeof parseNomination({ ...game, igdbId: -1 }), 'string');
  assert.equal(typeof parseNomination({ ...game, title: '\u0000' }), 'string');
  const film = parseNomination({ ...game, mediaType: 'film', creator: 'Director', platforms: [], hours: 1.95 });
  assert.ok(typeof film !== 'string' && film.creator === 'Director' && film.hours === 1.95);
  assert.equal(typeof parseNomination({ ...game, mediaType: 'film', platforms: [], hours: 2 }), 'string', 'Films need a director.');
});

test('catalogue IDs are validated and kept only for their own media type', () => {
  const film = { ...game, mediaType: 'film', creator: 'Director', platforms: [], hours: 2 };
  const album = { ...film, mediaType: 'music', creator: 'Artist' };
  const mbid = 'B1392450-E666-3926-A536-22C65F834433';
  assert.equal(typeof parseNomination({ ...film, tmdbId: 0 }), 'string');
  assert.equal(typeof parseNomination({ ...film, tmdbId: '603' }), 'string');
  assert.equal(typeof parseNomination({ ...album, musicbrainzId: 'not-a-uuid' }), 'string');
  const parsedFilm = parseNomination({ ...film, tmdbId: 603, musicbrainzId: mbid, igdbId: 1 });
  assert.ok(typeof parsedFilm !== 'string' && parsedFilm.tmdbId === 603 && !('musicbrainzId' in parsedFilm) && !('igdbId' in parsedFilm));
  const parsedAlbum = parseNomination({ ...album, tmdbId: 603, musicbrainzId: mbid });
  assert.ok(typeof parsedAlbum !== 'string' && parsedAlbum.musicbrainzId === mbid.toLowerCase() && !('tmdbId' in parsedAlbum));
  const parsedGame = parseNomination({ ...game, tmdbId: 603, musicbrainzId: mbid });
  assert.ok(typeof parsedGame !== 'string' && !('tmdbId' in parsedGame) && !('musicbrainzId' in parsedGame));
});

test('cover art is limited to same-origin paths, the three catalogues and bounded image data', () => {
  for (const cover of ['', '/covers/a.jpg', '/api/artwork/abc/display.webp', 'https://images.igdb.com/igdb/image/upload/t_cover_big/x.jpg',
    'https://image.tmdb.org/t/p/w500/abc.jpg', 'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-500', 'data:image/png;base64,iVBORw0KGgo=']) assert.ok(validCover(cover), cover);
  for (const cover of ['//evil.example/a.jpg', 'https://evil.example/a.jpg', 'https://image.tmdb.org.evil.example/t/p/a.jpg', 'https://coverartarchive.org/release/x/front', 'javascript:alert(1)', 'data:text/html;base64,PGh0bWw+', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(3_000_000)}`]) {
    assert.equal(validCover(cover), false, cover.slice(0, 40));
  }
});

test('invitation links keep the token in the fragment', () => {
  const link = new URL(invitationLink('https://games.example', 'token-value'));
  assert.equal(link.pathname, '/invite');
  assert.equal(link.search, '');
  assert.equal(link.hash, '#token-value');
});

test('join codes accept any typing and links carry the code in the fragment', () => {
  for (const typed of ['K7QM-3XPD', 'k7qm3xpd', ' k7qm 3xpd ', 'K7QM–3XPD']) assert.equal(normalizeJoinCode(typed), 'K7QM3XPD', typed);
  for (const bad of ['', 'K7QM3XP', 'K7QM3XPDD', 'K0QM3XPD', 'KIQM3XPD', 'K1QM3XPD', 'KOQM3XPD', null, 12345678, 'x'.repeat(40)]) {
    assert.equal(normalizeJoinCode(bad), null, String(bad));
  }
  assert.equal(formatJoinCode('K7QM3XPD'), 'K7QM-3XPD');
  const link = new URL(joinLink('https://games.example', 'K7QM3XPD'));
  assert.equal(link.pathname, '/join');
  assert.equal(link.search, '');
  assert.equal(link.hash, '#K7QM-3XPD');
  assert.deepEqual(parseClubAction({ action: 'reset-join-code', clubId: 'other' }), { action: 'reset-join-code' });
});
