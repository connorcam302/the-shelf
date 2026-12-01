import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAdminAction } from './admin-api';

const club = '00000000-0000-4000-8000-000000000001';

test('admin requests never carry an administrator identity and are validated', () => {
  const parsed = parseAdminAction({ action: 'create-member', adminId: 'someone', sessionToken: 'x', clubId: club, displayName: ' Fran ', initials: 'ff', platforms: ['PC'], role: 'member' });
  assert.deepEqual(parsed, { action: 'create-member', clubId: club, displayName: 'Fran', initials: 'ff', platforms: ['PC'], role: 'member' });
  for (const value of [null, {}, { action: 'grant-admin' }, { action: 'create-member', clubId: club, displayName: 'A', initials: 'A', platforms: [], role: 'member' },
    { action: 'create-member', clubId: club, displayName: 'A', initials: 'A', platforms: ['PC'], role: 'owner' },
    { action: 'update-member', clubId: club, displayName: 'A', initials: 'A', platforms: ['PC'], role: 'member' },
    { action: 'link-member', memberId: 'x', accountId: 'y' }, { action: 'create-invitation', clubId: club, days: 31 },
    { action: 'create-round', clubId: club, title: 'T', month: '2026-12-02', submissionDeadline: '2026-12-01', revealAt: '2026-12-02', maxNominations: 3 },
    { action: 'create-round', clubId: club, title: 'T', month: '2026-12-01', submissionDeadline: '2026-12-02', revealAt: '2026-12-01', maxNominations: 3 }]) {
    assert.equal(typeof parseAdminAction(value), 'string', JSON.stringify(value));
  }
  assert.deepEqual(parseAdminAction({ action: 'link-member', memberId: club, accountId: '' }), { action: 'link-member', memberId: club, accountId: null });
  assert.deepEqual(parseAdminAction({ action: 'create-invitation', clubId: club }), { action: 'create-invitation', clubId: club, role: 'member', days: 7 });
});

test('removing a member names a club and a member, never an administrator', () => {
  const member = '00000000-0000-4000-8000-000000000002';
  assert.deepEqual(parseAdminAction({ action: 'remove-member', clubId: club, memberId: member, adminId: 'forged' }), { action: 'remove-member', clubId: club, memberId: member });
  assert.equal(parseAdminAction({ action: 'remove-member', clubId: club, memberId: 'you' }), 'Choose a club member.');
  assert.equal(parseAdminAction({ action: 'remove-member', memberId: member }), 'Choose a club member.');
});

test('restoring a member and their sign-in link name a club and a member only', () => {
  const member = '00000000-0000-4000-8000-000000000002';
  assert.deepEqual(parseAdminAction({ action: 'restore-member', clubId: club, memberId: member, adminId: 'forged' }), { action: 'restore-member', clubId: club, memberId: member });
  assert.equal(parseAdminAction({ action: 'restore-member', clubId: club }), 'Choose a club member.');
  assert.deepEqual(parseAdminAction({ action: 'create-member-invitation', clubId: club, memberId: member }),
    { action: 'create-member-invitation', clubId: club, memberId: member, days: 7 });
  assert.deepEqual(parseAdminAction({ action: 'create-member-invitation', clubId: club, memberId: member, days: 3, role: 'organizer' }),
    { action: 'create-member-invitation', clubId: club, memberId: member, days: 3 });
  for (const value of [{ action: 'create-member-invitation', clubId: club, memberId: member, days: 31 },
    { action: 'create-member-invitation', clubId: club, memberId: 'you' }, { action: 'create-member-invitation', memberId: member }]) {
    assert.equal(typeof parseAdminAction(value), 'string', JSON.stringify(value));
  }
});
