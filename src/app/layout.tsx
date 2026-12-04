import type { Metadata } from 'next';
import './globals.css';
import { ClubProvider, type ClubMode } from '@/components/club-provider';
import AuthSession from '@/components/auth-session';
import ClubShell from '@/components/club-shell';
import { getAuthUser } from '@/lib/auth/server';
import type { ClubSnapshot } from '@/lib/club-api';
import { getAdminAccess, getClubAccess, loadClubSnapshot, loadPersonalSnapshot } from '@/server/club-access';
import { connection } from 'next/server';
import Script from 'next/script';
import DaylightBackdrop from '@/components/daylight-backdrop';
import { BACKDROP_SCRIPT } from '@/lib/daylight';

export const metadata: Metadata = {
  title: 'The Shelf | Games, films & music',
  description: 'A shared room for your friends’ games, films and music, with personal recommendations and a monthly game swap.',
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Evaluate sessions and Dokploy runtime configuration for every request.
  await connection();
  const user = await getAuthUser();
  // The admin check doesn't depend on membership, so it runs alongside the club lookups.
  const admin = getAdminAccess();
  const access = await getClubAccess();
  // Signed-in accounts not in a club yet get only their own shelves and room (a personal snapshot).
  const [snapshot, isAdmin]: [ClubSnapshot | null, boolean] = await Promise.all([
    access.kind === 'member' ? loadClubSnapshot(access.memberId) : access.kind === 'outsider' ? loadPersonalSnapshot(access.personId) : null,
    admin.then(Boolean),
  ]);
  // Anonymous visitors get fictional room data only.
  const mode: ClubMode = access.kind === 'preview' ? 'preview' : access.kind === 'anonymous' ? 'guest' : !snapshot ? 'closed' : access.kind === 'outsider' ? 'solo' : 'club';
  // The page behind the room follows the time of day; the head script sets it before first paint.
  return <html lang="en" suppressHydrationWarning><body><Script id="daylight-backdrop" strategy="beforeInteractive">{BACKDROP_SCRIPT}</Script><DaylightBackdrop />{user && <AuthSession />}<ClubProvider key={`${mode}:${snapshot?.me.id || user?.id || 'preview'}`} user={user} mode={mode} initialSnapshot={snapshot}><ClubShell isAdmin={isAdmin}>{children}</ClubShell></ClubProvider></body></html>;
}
