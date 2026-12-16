import assert from 'node:assert/strict';
import test from 'node:test';
import { countdownDate, countdownEmail, discordCountdownMessage, discordDrawMessage, drawEmail, drawLink, type CountdownNotice,
  type DrawNotice } from './draw-notifications';

const notice: DrawNotice = {
  clubName: 'Shelf *Club*', mediaType: 'music',
  participants: [
    { displayName: 'Alex', email: 'alex@example.test', discordId: '123456789012345678' },
    { displayName: '@everyone', email: null, discordId: null },
    { displayName: 'Sam', email: 'sam@example.test', discordId: 'not-an-id' },
  ],
};

test('the Discord message mentions participants with IDs and pings nobody else', () => {
  const message = discordDrawMessage(notice, drawLink('https://shelf.example'));
  assert.match(message.content, /The album draw for \*\*Shelf \\\*Club\\\*\*\* has run!/);
  assert.match(message.content, /<@123456789012345678> \\@everyone Sam/);
  assert.match(message.content, /https:\/\/shelf\.example\/draws/);
  assert.deepEqual(message.allowed_mentions, { parse: [], users: ['123456789012345678'] });
});

test('a crowded Discord message keeps the mentions and drops plain names first', () => {
  const crowd = Array.from({ length: 80 }, () => ({ displayName: 'x'.repeat(30), email: null, discordId: null }));
  const message = discordDrawMessage({ ...notice, participants: [...notice.participants, ...crowd] }, 'https://shelf.example/draws');
  assert.ok(message.content.length <= 2000);
  assert.match(message.content, /\n<@123456789012345678>\n/);
  assert.doesNotMatch(message.content, /xxx/);
  const huge = Array.from({ length: 120 }, (_, index) => ({ displayName: 'x', email: null, discordId: String(10n ** 17n + BigInt(index)) }));
  const fallback = discordDrawMessage({ ...notice, participants: huge }, 'https://shelf.example/draws');
  assert.ok(fallback.content.length <= 2000);
  assert.equal(fallback.allowed_mentions.users.length, 100);
});

test('the email names the media type, not the assignment, and escapes HTML', () => {
  const email = drawEmail({ ...notice, clubName: '<Club>' }, { displayName: 'A&B', email: 'a@example.test', discordId: null }, 'https://shelf.example/draws');
  assert.equal(email.subject, 'Your album from <Club> is ready');
  assert.match(email.text, /^Hi A&B,/);
  assert.match(email.html, /Hi A&#38;B,/);
  assert.match(email.html, /&#60;Club&#62;/);
});

const now = new Date('2026-12-16T12:00:00Z');
const countdown: CountdownNotice = {
  clubName: 'Shelf Club', mediaType: 'film', nextDrawAt: '2026-12-19T12:00:00Z', finished: 13, total: 20,
  remaining: [
    { displayName: 'Alex', email: 'alex@example.test', discordId: '123456789012345678' },
    { displayName: 'Sam_', email: null, discordId: null },
  ],
};

test('the countdown announces the automatic draw and pings only people still going', () => {
  const message = discordCountdownMessage(countdown, drawLink('https://shelf.example'), now);
  assert.match(message.content, /13 of 20 people in \*\*Shelf Club\*\* have finished their film/);
  assert.match(message.content, /next film draw will run automatically in 3 days \(<t:1797681600:F>\)/);
  assert.match(message.content, /<@123456789012345678> Sam\\_: you have 3 days to finish yours\./);
  assert.deepEqual(message.allowed_mentions, { parse: [], users: ['123456789012345678'] });
});

test('the countdown has no reminder line when everyone has finished', () => {
  const message = discordCountdownMessage({ ...countdown, finished: 20, remaining: [] }, 'https://shelf.example/draws', now);
  assert.doesNotMatch(message.content, /to finish yours/);
});

test('the countdown email gives the deadline and the days left', () => {
  const email = countdownEmail(countdown, countdown.remaining[0], 'https://shelf.example/draws', now);
  assert.equal(email.subject, '3 days left to finish your film for Shelf Club');
  assert.match(email.text, /automatically on Saturday 19 December, 12:00 UTC\./);
  assert.match(email.text, /You have 3 days to finish yours/);
  assert.equal(countdownDate('2026-12-19T12:00:00Z'), 'Saturday 19 December, 12:00 UTC');
});
