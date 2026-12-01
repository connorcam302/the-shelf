import type { Metadata } from 'next';
import DrawsPage from '@/components/draws-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Draws | The Shelf' };

export default async function Page({ searchParams }: { searchParams: Promise<{ join?: string | string[] }> }) {
  const { join } = await searchParams;
  const gate = await requireMember(typeof join === 'string' ? `/draws?join=${encodeURIComponent(join)}` : '/draws');
  if (gate) return gate;
  return <DrawsPage />;
}
