import type { Metadata } from 'next';
import HistoryPage from '@/components/history-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Past months | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/history');
  if (gate) return gate;
  return <HistoryPage />;
}
