import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORGANIZER_ACTIONS, currentMonth, invitationLink, monthTitle, parseClubAction, parseNomination, roundMonthName, validCover } from './club-api';

const game = { title: ' Outer Wilds ', mediaType: 'game', cover: '/covers/outer-wilds.jpg', platforms: ['PC'], hours: 16, note: 'Go in blind.', color: '#405b4e' };

test('member actions discard client-supplied identities', () => {
  const parsed = parseClubAction({ action: 'add-item', actorId: 'you', userId: 'x', item: { ...game, id: 'forged', contributorId: 'someone-else', clubId: 'c', ownerId: 'o' } });
  assert.ok(typeof parsed !== 'string' && parsed.action === 'add-item');
  assert.deepEqual(Object.keys(parsed.item).sort(), ['color', 'cover', 'hours', 'mediaType', 'note', 'platforms', 'title']);
  assert.equal(parsed.item.title, 'Outer Wilds');
  assert.deepEqual(parseClubAction({ action: 'join-draw', mediaType: 'film', memberId: 'someone-else' }), { action: 'join-draw', mediaType: 'film' });
  assert.deepEqual(parseClubAction({ action: 'draw', mediaType: 'music', roundId: 'other-round', drawId: 'x' }), { action: 'draw', mediaType: 'music' });
});

const assignment = '6f1c3c8e-4b8f-4f39-9a51-0b1b8e0a6d2a';

test('member actions validate shapes and reject unknown actions', () => {
  for (const value of [null, [], 'join', {}, { action: 'promote' }, { action: 'join' }, { action: 'nominate', nomination: game },
    { action: 'remove-item', itemId: 'you' }, { action: 'revoke-invitation', invitationId: '1' },
    { action: 'join-draw' }, { action: 'join-draw', mediaType: 'book' }, { action: 'draw' },
    { action: 'set-draw-size', mediaType: 'game', perMember: 0 }, { action: 'set-draw-size', mediaType: 'game', perMember: 11 },
    { action: 'set-draw-size', mediaType: 'game', perMember: 2.5 },
    { action: 'progress', assignmentId: assignment, progress: 'Done' }, { action: 'progress', progress: 'Playing' },
    { action: 'note', assignmentId: assignment, body: '   ' }, { action: 'note', assignmentId: assignment, body: 'x'.repeat(1001) },
    { action: 'reject' }, { action: 'reject', assignmentId: 'mine' }, { action: 'save-room', design: 'cosy' },
    { action: 'open-round', month: '2026-13', submissionDeadline: '2026-12-01T00:00:00Z', revealAt: '2026-12-02T00:00:00Z' },
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-02T00:00:00Z', revealAt: '2026-12-01T00:00:00Z' },
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-01T00:00:00Z', revealAt: '2026-12-02T00:00:00Z', perMember: { game: 20 } }]) {
    assert.equal(typeof parseClubAction(value), 'string', JSON.stringify(value));
  }
  assert.deepEqual(parseClubAction({ action: 'progress', assignmentId: assignment, progress: 'Playing' }), { action: 'progress', assignmentId: assignment, progress: 'Playing' });
  assert.deepEqual(parseClubAction({ action: 'reject', assignmentId: assignment }), { action: 'reject', assignmentId: assignment });
  assert.deepEqual(parseClubAction({ action: 'set-draw-size', mediaType: 'film', perMember: 8 }), { action: 'set-draw-size', mediaType: 'film', perMember: 8 });
  assert.deepEqual(parseClubAction({ action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T20:00:00+01:00', revealAt: '2026-12-09T20:00:00+01:00' }),
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T19:00:00.000Z', revealAt: '2026-12-09T19:00:00.000Z' });
  assert.deepEqual(parseClubAction({ action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T19:00:00Z', revealAt: '2026-12-09T19:00:00Z', perMember: { game: 4, book: 2 } }),
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T19:00:00.000Z', revealAt: '2026-12-09T19:00:00.000Z', perMember: { game: 4 } });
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

test('cover art is limited to same-origin paths, IGDB and bounded image data', () => {
  for (const cover of ['', '/covers/a.jpg', `/api/artwork/${'a'.repeat(64)}/display.webp`, 'https://images.igdb.com/igdb/image/upload/t_cover_big/x.jpg', 'data:image/png;base64,iVBORw0KGgo=']) assert.ok(validCover(cover), cover);
  for (const cover of ['//evil.example/a.jpg', '/api/admin/x', `/api/artwork/${'a'.repeat(64)}/thumb.webp`, '/covers/../api/x.jpg', 'https://evil.example/a.jpg', 'javascript:alert(1)', 'data:text/html;base64,PGh0bWw+', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(3_000_000)}`]) {
    assert.equal(validCover(cover), false, cover.slice(0, 40));
  }
});

test('invitation links keep the token in the fragment', () => {
  const link = new URL(invitationLink('https://games.example', 'token-value'));
  assert.equal(link.pathname, '/invite');
  assert.equal(link.search, '');
  assert.equal(link.hash, '#token-value');
  assert.equal(roundMonthName({ month: '2026-12-01' }), 'December');
  assert.equal(roundMonthName(null), 'This month');
  assert.equal(monthTitle('2026-11-01'), 'November 2026');
  assert.equal(currentMonth(new Date('2026-11-30T23:59:59Z')), '2026-11-01');
  assert.equal(currentMonth(new Date('2027-01-01T00:00:00Z')), '2027-01-01');
});

test('members set their own platforms: at least one, known, distinct, never someone else’s', () => {
  assert.deepEqual(parseClubAction({ action: 'set-platforms', platforms: ['Xbox', 'PC'], memberId: 'someone-else' }), { action: 'set-platforms', platforms: ['PC', 'Xbox'] });
  assert.equal(parseClubAction({ action: 'set-platforms', platforms: [] }), 'Choose at least one platform.');
  assert.equal(parseClubAction({ action: 'set-platforms', platforms: ['PC', 'PC'] }), 'Choose valid platforms.');
  assert.equal(parseClubAction({ action: 'set-platforms', platforms: ['Dreamcast'] }), 'Choose valid platforms.');
  assert.equal(parseClubAction({ action: 'set-platforms' }), 'Choose valid platforms.');
});

test('the pairing window is a whole number of rounds from 0 to 24, set by organizers', () => {
  assert.deepEqual(parseClubAction({ action: 'set-pairing-window', rounds: 0, clubId: 'other' }), { action: 'set-pairing-window', rounds: 0 });
  assert.deepEqual(parseClubAction({ action: 'set-pairing-window', rounds: 24 }), { action: 'set-pairing-window', rounds: 24 });
  for (const rounds of [-1, 25, 2.5, '3', null]) assert.equal(typeof parseClubAction({ action: 'set-pairing-window', rounds }), 'string');
  assert.ok(ORGANIZER_ACTIONS.has('set-pairing-window'));
  assert.ok(!ORGANIZER_ACTIONS.has('set-platforms'));
});
