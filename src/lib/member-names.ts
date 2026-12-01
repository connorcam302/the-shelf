import type { Member } from './club';

/**
 * Names for the people a club page mentions. Current members by name; members an administrator
 * removed (the snapshot's formerMembers, 012) as "Name (former member)", wherever they appear:
 * Past months, this month's reveal and reviews, communal-shelf details. Only someone in neither
 * list falls back, which shouldn't happen for anyone the snapshot references.
 */
export const formerMemberName = (name: string) => `${name} (former member)`;

/** The member with this ID, current or former; a former member's name is marked as such. */
export function findClubMember(id: string | undefined, members: readonly Member[], formerMembers: readonly Member[] = []): Member | undefined {
  if (!id) return undefined;
  const current = members.find(member => member.id === id);
  if (current) return current;
  const former = formerMembers.find(member => member.id === id);
  return former && { ...former, name: formerMemberName(former.name) };
}

/** The display name for this ID, or `fallback` for nobody the club knows. */
export function clubMemberName(id: string | undefined, members: readonly Member[], formerMembers: readonly Member[] = [], fallback = 'a friend'): string {
  return findClubMember(id, members, formerMembers)?.name ?? fallback;
}
