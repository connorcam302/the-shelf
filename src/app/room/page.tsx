import type { Metadata } from 'next';
import RoomPage from '@/components/room-page';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Your room | The Shelf' };

export default async function Page() {
  const gate = await requireMember('/room', { allowOutsider: true });
  if (gate) return gate;
  return <RoomPage />;
}
