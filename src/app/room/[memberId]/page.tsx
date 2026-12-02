import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import RoomPage from '@/components/room-page';
import { getClubAccess, loadClubSnapshot, loadPublicRoom } from '@/server/club-access';
import { requireMember } from '@/server/require-member';

type Props = { params: Promise<{ memberId: string }> };

/** Whose room this is, from the verified session, the club snapshot, or the room's public record. */
async function ownerOf(memberId: string) {
  const access = await getClubAccess();
  const own = (access.kind === 'member' && access.memberId === memberId) || (access.kind === 'outsider' && access.personId === memberId);
  // A clubmate's room is already in the club snapshot the layout loaded.
  const clubmate = access.kind === 'member' && !own && !!(await loadClubSnapshot(access.memberId))?.members.some(member => member.id === memberId);
  const room = access.kind === 'preview' || access.kind === 'unavailable' || own || clubmate ? null : await loadPublicRoom(memberId);
  return { access, own, clubmate, room };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { memberId } = await params;
  const { own, room } = await ownerOf(memberId);
  return { title: own ? 'Your room | The Shelf' : room ? `${room.owner.name}’s room | The Shelf` : 'A friend’s room | The Shelf' };
}

/**
 * Anyone's room, at a link that can be shared: your own to customise, a clubmate's from the club
 * snapshot, and anyone else's, signed in or not, from its public record (020).
 */
export default async function Page({ params }: Props) {
  const { memberId } = await params;
  const { access, own, clubmate, room } = await ownerOf(memberId);
  if (access.kind === 'preview') return <RoomPage />;
  if (own || clubmate || access.kind === 'unavailable') {
    return await requireMember(`/room/${encodeURIComponent(memberId)}`, { allowOutsider: own }) ?? <RoomPage />;
  }
  if (!room) notFound();
  return <RoomPage visit={room} />;
}
