import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DEMO_SELF_ID } from '@/lib/media';
import { getClubAccess } from '@/server/club-access';
import { requireMember } from '@/server/require-member';

export const metadata: Metadata = { title: 'Your room | The Shelf' };

/** /room is a shortcut to your own room's shareable address, /room/<your id>. */
export default async function Page() {
  const access = await getClubAccess();
  if (access.kind === 'preview') redirect(`/room/${DEMO_SELF_ID}`);
  if (access.kind === 'member') redirect(`/room/${access.memberId}`);
  if (access.kind === 'outsider') redirect(`/room/${access.personId}`);
  // Signed out: sign in and come back; unavailable: the gate.
  return requireMember('/room', { allowOutsider: true });
}
