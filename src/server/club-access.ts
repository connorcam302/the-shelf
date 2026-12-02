import 'server-only';
import { cache } from 'react';
import type { ClubSnapshot, PublicRoom } from '@/lib/club-api';
import { isAuthRequired } from '@/lib/auth/config';
import { getVerifiedSession } from '@/lib/auth/server';
import type { AuthUser } from '@/lib/auth/user';
import { getClubSnapshot, getPersonalSnapshot, getPublicRoom, resolveSessionMember, resolveSessionPerson } from './club-membership';
import { isAdminSession } from './admin-repository';

export type ClubAccess =
  | { kind: 'preview' }
  | { kind: 'anonymous' }
  /** Signed in but not in a club yet: personId is their own user, for their shelves and room. */
  | { kind: 'outsider'; user: AuthUser; personId: string }
  | { kind: 'unavailable'; user: AuthUser }
  | { kind: 'member'; user: AuthUser; memberId: string };

export const getClubAccess = cache(async (): Promise<ClubAccess> => {
  // The unconfigured development preview keeps demo data in the browser.
  if (!isAuthRequired()) return { kind: 'preview' };
  const session = await getVerifiedSession();
  if (!session) return { kind: 'anonymous' };
  try {
    const memberId = await resolveSessionMember(session.sessionToken);
    if (memberId) return { kind: 'member', user: session.user, memberId };
    // Everyone signed in is a person with their own shelves and room; this creates their user on first visit.
    const personId = await resolveSessionPerson(session.sessionToken);
    return personId ? { kind: 'outsider', user: session.user, personId } : { kind: 'anonymous' };
  } catch (error) {
    console.error('Membership lookup failed:', (error as { code?: string }).code || 'unavailable');
    return { kind: 'unavailable', user: session.user };
  }
});

/** Shared by the layout and pages within one request. Errors are logged by code only. */
export const loadClubSnapshot = cache(async (memberId: string): Promise<ClubSnapshot | null> => {
  try { return await getClubSnapshot(memberId); }
  catch (error) { console.error('Club snapshot failed:', (error as { code?: string }).code || 'unavailable'); return null; }
});

/** Someone not in a club yet: their own shelves and room, shaped like a club snapshot. Errors are logged by code only. */
export const loadPersonalSnapshot = cache(async (personId: string): Promise<ClubSnapshot | null> => {
  try { return await getPersonalSnapshot(personId); }
  catch (error) { console.error('Personal snapshot failed:', (error as { code?: string }).code || 'unavailable'); return null; }
});

/** Anyone's room for its shareable link, signed in or not (020). Null when missing or unavailable; errors are logged by code only. */
export const loadPublicRoom = cache(async (ownerId: string): Promise<PublicRoom | null> => {
  if (!isAuthRequired()) return null;
  try { return await getPublicRoom(ownerId); }
  catch (error) { console.error('Public room failed:', (error as { code?: string }).code || 'unavailable'); return null; }
});

/**
 * The signed-in administrator's session, or null. Admin rights come only from the
 * owner-managed allowlist and are re-checked by PostgreSQL on every admin call.
 */
export const getAdminAccess = cache(async (): Promise<{ user: AuthUser; sessionToken: string } | null> => {
  if (!isAuthRequired()) return null;
  const session = await getVerifiedSession();
  if (!session) return null;
  try { return await isAdminSession(session.sessionToken) ? session : null; }
  catch (error) { console.error('Admin lookup failed:', (error as { code?: string }).code || 'unavailable'); return null; }
});
