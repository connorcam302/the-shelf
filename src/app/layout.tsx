import type { Metadata } from 'next';
import './globals.css';
import { ClubProvider } from '@/components/club-provider';
import AuthSession from '@/components/auth-session';
import ClubShell from '@/components/club-shell';
import { getAuthUser } from '@/lib/auth/server';
import { connection } from 'next/server';

export const metadata: Metadata = {
  title: 'The Shelf | Games, films & music',
  description: 'A shared room for your friends’ games, films and music, with personal recommendations and a monthly game swap.',
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Evaluate sessions and Dokploy runtime configuration for every request.
  await connection();
  const user = await getAuthUser();
  return <html lang="en"><body>{user && <AuthSession />}<ClubProvider key={user?.id || 'preview'} user={user}><ClubShell>{children}</ClubShell></ClubProvider></body></html>;
}
