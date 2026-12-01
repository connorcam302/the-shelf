import type { Metadata } from 'next';
import ClubGate from '@/components/club-gate';
import GuestHome from '@/components/guest-home';
import HomePage from '@/components/home-page';
import { getAdminAccess, getClubAccess, loadClubSnapshot } from '@/server/club-access';

export const metadata: Metadata = { title: 'The Shelf | Games, films & music' };

export default async function Page() {
  const access = await getClubAccess();
  if (access.kind === 'anonymous') return <GuestHome />;
  if (access.kind === 'outsider') return <ClubGate kind="outsider" user={access.user} isAdmin={!!await getAdminAccess()} />;
  if (access.kind === 'unavailable') return <ClubGate kind="unavailable" user={access.user} isAdmin={!!await getAdminAccess()} />;
  if (access.kind === 'member' && !await loadClubSnapshot(access.memberId)) {
    return <ClubGate kind="unavailable" user={access.user} isAdmin={!!await getAdminAccess()} />;
  }
  return <HomePage />;
}
