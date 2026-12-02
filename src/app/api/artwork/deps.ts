import 'server-only';
import type { ArtworkAccess, ArtworkHandlerDeps } from '@/lib/artwork';
import { getSiteOrigin } from '@/lib/auth/config';
import { canActorReadArtwork, isArtworkPublic, recordArtworkAsset } from '@/server/artwork-repository';
import { getArtworkStore } from '@/server/artwork-store';
import { getClubAccess } from '@/server/club-access';

// getClubAccess is cached per request, so the access check, recording and
// serving share one verified-session lookup.
async function memberId(): Promise<string | null> {
  const access = await getClubAccess();
  return access.kind === 'member' ? access.memberId : access.kind === 'outsider' ? access.personId : null;
}

// People not in a club yet fill their own shelves too, so they can upload and see their own art.
const ACCESS: Record<Awaited<ReturnType<typeof getClubAccess>>['kind'], ArtworkAccess> = {
  member: 'member',
  outsider: 'member',
  unavailable: 'unavailable',
  anonymous: 'signed-out',
  // The unconfigured preview keeps its artwork in the browser and never uploads.
  preview: 'signed-out',
};

/**
 * Uploads belong to the person; images are served to them and to people who share a club with them (016),
 * and to anyone, signed in or not, once they're on a shelf, since rooms can be visited by link (020).
 */
export const artworkDeps: ArtworkHandlerDeps = {
  access: async () => ACCESS[(await getClubAccess()).kind],
  getStore: getArtworkStore,
  siteOrigin: getSiteOrigin,
  recordAsset: async stored => {
    const actorId = await memberId();
    if (!actorId) throw new Error('Artwork upload requires a signed-in account.');
    return (await recordArtworkAsset(actorId, stored)).id;
  },
  canRead: async key => {
    const actorId = await memberId();
    return actorId ? canActorReadArtwork(actorId, key) : false;
  },
  isPublic: async key => {
    try { return await isArtworkPublic(key); }
    catch (error) { console.error('Artwork visibility failed:', (error as { code?: string }).code || 'unavailable'); return false; }
  },
};
