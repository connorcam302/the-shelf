import type { Metadata } from 'next';
import PeoplePage from '@/components/people-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Our people | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/people');
  if (gate) return gate;
  return <PeoplePage />;
}
