import type { Metadata } from 'next';
import ShelfPage from '@/components/shelf-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'The communal shelf | The Shelf' };

export default async function CollectionPage() {
  const gate = await requireMember('/collection');
  if (gate) return gate;
  return <ShelfPage />;
}
