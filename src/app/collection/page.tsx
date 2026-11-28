import type { Metadata } from 'next';
import ShelfPage from '@/components/shelf-page';
import { requireAuth } from '@/lib/auth/server';

export const metadata: Metadata = { title: 'The collection | The Shelf' };

export default async function CollectionPage() {
  await requireAuth('/collection');
  return <ShelfPage />;
}
