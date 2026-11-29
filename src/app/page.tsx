import type { Metadata } from 'next';
import HomePage from '@/components/home-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'The Shelf | Games, films & music' };

export default async function Page() {
  const gate = await requireMember('/');
  if (gate) return gate;
  return <HomePage />;
}
