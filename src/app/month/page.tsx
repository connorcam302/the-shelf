import type { Metadata } from 'next';
import MonthPage from '@/components/month-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'This month | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/month');
  if (gate) return gate;
  return <MonthPage />;
}
