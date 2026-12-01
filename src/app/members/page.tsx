import type { Metadata } from 'next';
import MembersPage from '@/components/members-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Members | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/members');
  if (gate) return gate;
  return <MembersPage />;
}
