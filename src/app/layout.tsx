import type { Metadata } from 'next';
import './globals.css';
import { ClubProvider, type ClubMode } from '@/components/club-provider';
import AuthSession from '@/components/auth-session';
import ClubShell from '@/components/club-shell';
import { getAuthUser, getVerifiedSession } from '@/lib/auth/server';
import type { ClubSnapshot } from '@/lib/club-api';
import { getAdminAccess, getClubAccess, loadClubSnapshot, loadSessionRoom } from '@/server/club-access';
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
  const access = await getClubAccess();
  const snapshot: ClubSnapshot | null = access.kind === 'member' ? await loadClubSnapshot(access.memberId) : null;
  // Anonymous visitors get fictional room data only; signed-in accounts not in a club yet get their own room only.
  const mode: ClubMode = access.kind === 'preview' ? 'preview' : access.kind === 'anonymous' ? 'guest' : access.kind === 'outsider' ? 'solo' : snapshot ? 'club' : 'closed';
  const session = mode === 'solo' ? await getVerifiedSession() : null;
  const room = session ? await loadSessionRoom(session.sessionToken) : null;
  // The page behind the room follows the time of day; the head script sets it before first paint.
  return <html lang="en" suppressHydrationWarning><body><Script id="daylight-backdrop" strategy="beforeInteractive">{BACKDROP_SCRIPT}</Script><DaylightBackdrop />{user && <AuthSession />}<ClubProvider key={`${mode}:${snapshot?.me.id || user?.id || 'preview'}`} user={user} mode={mode} initialSnapshot={snapshot} initialRoom={room}><ClubShell isAdmin={!!await getAdminAccess()}>{children}</ClubShell></ClubProvider></body></html>;
}
