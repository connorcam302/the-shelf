import type { Metadata } from 'next';
import PeoplePage from '@/components/people-page';
import { requireAuth } from '@/lib/auth/server';

export const metadata: Metadata = { title: 'Our people | The Shelf' };

export default async function Page() {
  await requireAuth('/people');
  return <PeoplePage />;
}
