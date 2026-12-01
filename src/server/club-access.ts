import 'server-only';
import { cache } from 'react';
import type { ClubSnapshot } from '@/lib/club-api';
import { isAuthRequired } from '@/lib/auth/config';
import { getVerifiedSession } from '@/lib/auth/server';
import type { AuthUser } from '@/lib/auth/user';
import { getClubSnapshot, resolveSessionMember } from './club-membership';
import { isAdminSession } from './admin-repository';
import { getSessionRoom } from './session-room';

export type ClubAccess =
  | { kind: 'preview' }
  | { kind: 'anonymous' }
  | { kind: 'outsider'; user: AuthUser }
  | { kind: 'unavailable'; user: AuthUser }
  | { kind: 'member'; user: AuthUser; memberId: string };

export const getClubAccess = cache(async (): Promise<ClubAccess> => {
  // The unconfigured development preview keeps demo data in the browser.
  if (!isAuthRequired()) return { kind: 'preview' };
  const session = await getVerifiedSession();
  if (!session) return { kind: 'anonymous' };
  try {
    const memberId = await resolveSessionMember(session.sessionToken);
    return memberId ? { kind: 'member', user: session.user, memberId } : { kind: 'outsider', user: session.user };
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

/** The signed-in person's own room, for accounts not in a club yet. Errors are logged by code only. */
export const loadSessionRoom = cache(async (sessionToken: string): Promise<unknown | null> => {
  try { return await getSessionRoom(sessionToken); }
  catch (error) { console.error('Room lookup failed:', (error as { code?: string }).code || 'unavailable'); return null; }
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
