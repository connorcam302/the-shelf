import assert from 'node:assert/strict';
import test from 'node:test';
import { discordDrawMessage, drawEmail, drawLink, type DrawNotice } from './draw-notifications';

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
