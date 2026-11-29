import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invitationLink, parseClubAction, parseNomination, roundMonthName, validCover } from './club-api';

const game = { title: ' Outer Wilds ', mediaType: 'game', cover: '/covers/outer-wilds.jpg', platforms: ['PC'], hours: 16, note: 'Go in blind.', color: '#405b4e' };

test('member actions discard client-supplied identities', () => {
  const parsed = parseClubAction({ action: 'nominate', actorId: 'you', userId: 'x', nomination: { ...game, id: 'forged', contributorId: 'someone-else', clubId: 'c', roundId: 'r' } });
  assert.ok(typeof parsed !== 'string' && parsed.action === 'nominate');
  assert.deepEqual(Object.keys(parsed.nomination).sort(), ['color', 'cover', 'hours', 'mediaType', 'note', 'platforms', 'title']);
  assert.equal(parsed.nomination.title, 'Outer Wilds');
  assert.deepEqual(parseClubAction({ action: 'join', memberId: 'someone-else' }), { action: 'join' });
  assert.deepEqual(parseClubAction({ action: 'draw', roundId: 'other-round' }), { action: 'draw' });
});

test('member actions validate shapes and reject unknown actions', () => {
  for (const value of [null, [], 'join', {}, { action: 'promote' }, { action: 'remove', nominationId: 'you' }, { action: 'revoke-invitation', invitationId: '1' },
    { action: 'progress', progress: 'Done' }, { action: 'note', body: '   ' }, { action: 'note', body: 'x'.repeat(1001) },
    { action: 'open-round', month: '2026-13', submissionDeadline: '2026-12-01T00:00:00Z', revealAt: '2026-12-02T00:00:00Z' },
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-02T00:00:00Z', revealAt: '2026-12-01T00:00:00Z' }]) {
    assert.equal(typeof parseClubAction(value), 'string', JSON.stringify(value));
  }
  assert.deepEqual(parseClubAction({ action: 'progress', progress: 'Playing' }), { action: 'progress', progress: 'Playing' });
  assert.deepEqual(parseClubAction({ action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T20:00:00+01:00', revealAt: '2026-12-09T20:00:00+01:00' }),
    { action: 'open-round', month: '2026-12', submissionDeadline: '2026-12-08T19:00:00.000Z', revealAt: '2026-12-09T19:00:00.000Z' });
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
  for (const cover of ['', '/covers/a.jpg', '/api/artwork/abc/display.webp', 'https://images.igdb.com/igdb/image/upload/t_cover_big/x.jpg', 'data:image/png;base64,iVBORw0KGgo=']) assert.ok(validCover(cover), cover);
  for (const cover of ['//evil.example/a.jpg', 'https://evil.example/a.jpg', 'javascript:alert(1)', 'data:text/html;base64,PGh0bWw+', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(3_000_000)}`]) {
    assert.equal(validCover(cover), false, cover.slice(0, 40));
  }
});

test('invitation links keep the token in the fragment', () => {
  const link = new URL(invitationLink('https://games.example', 'token-value'));
  assert.equal(link.pathname, '/invite');
  assert.equal(link.search, '');
  assert.equal(link.hash, '#token-value');
  assert.equal(roundMonthName({ month: '2026-12-01' }), 'December');
  assert.equal(roundMonthName(null), 'October');
});
