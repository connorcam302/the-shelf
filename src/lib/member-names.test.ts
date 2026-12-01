import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Member } from './club';
import { clubMemberName, findClubMember, formerMemberName } from './member-names';

const maya: Member = { id: 'maya', name: 'Maya', initials: 'M', platforms: ['PC'] };
const sam: Member = { id: 'sam', name: 'Sam', initials: 'S', platforms: ['Switch'] };

test('current members are named as they are; former members are marked', () => {
  assert.equal(clubMemberName('maya', [maya], [sam]), 'Maya');
  assert.equal(clubMemberName('sam', [maya], [sam]), 'Sam (former member)');
  assert.equal(formerMemberName('Sam'), 'Sam (former member)');
  // A restored member is current again, even if a stale list still has them as former.
  assert.equal(clubMemberName('sam', [maya, sam], [sam]), 'Sam');
});

test('a former member keeps their initials and platforms, and the lists are not changed', () => {
  const former = findClubMember('sam', [maya], [sam]);
  assert.deepEqual(former, { ...sam, name: 'Sam (former member)' });
  assert.equal(sam.name, 'Sam');
});

test('unknown or missing IDs fall back', () => {
  assert.equal(clubMemberName('nobody', [maya], [sam]), 'a friend');
  assert.equal(clubMemberName(undefined, [maya]), 'a friend');
  assert.equal(clubMemberName('nobody', [maya], [], 'A former member'), 'A former member');
  assert.equal(findClubMember(undefined, [maya], [sam]), undefined);
});
