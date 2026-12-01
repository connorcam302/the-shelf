import 'server-only';
import { redirect } from 'next/navigation';
import ClubGate from '@/components/club-gate';
import { safeReturnPath } from '@/lib/auth/redirect';
import { getAdminAccess, getClubAccess, loadClubSnapshot } from './club-access';

/**
 * Page guard: anonymous visitors sign in; signed-in accounts without a club
 * (or while their club is unavailable) see a gate instead of club data, unless the page
 * allows outsiders.
 * Returns null when the page may render.
 */
export async function requireMember(returnTo: string, { allowOutsider = false } = {}) {
  const access = await getClubAccess();
  if (access.kind === 'preview') return null;
  if (access.kind === 'anonymous') redirect(`/login?next=${encodeURIComponent(safeReturnPath(returnTo))}`);
  // allowOutsider: the page works without a club (your own room, which you can design before joining).
  if (access.kind === 'outsider') return allowOutsider ? null : <ClubGate kind="outsider" user={access.user} isAdmin={!!await getAdminAccess()} />;
  if (access.kind === 'unavailable' || !await loadClubSnapshot(access.memberId)) return <ClubGate kind="unavailable" user={access.user} isAdmin={!!await getAdminAccess()} />;
  return null;
}
