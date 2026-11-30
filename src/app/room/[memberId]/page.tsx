import type { Metadata } from 'next';
import RoomPage from '@/components/room-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'A friend’s room | The Shelf' };

// The member comes from the path; ClubProvider reads it, and members' rooms are visible club-wide.
export default async function Page({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  const gate = await requireMember(`/room/${encodeURIComponent(memberId)}`);
  if (gate) return gate;
  return <RoomPage />;
}
