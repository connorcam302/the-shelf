import type { Metadata } from 'next';
import DrawnPage from '@/components/drawn-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Drawn | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/drawn');
  if (gate) return gate;
  return <DrawnPage />;
}
