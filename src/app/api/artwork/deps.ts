import 'server-only';
import { ARTWORK_UPLOAD_LIMITS, createSlidingWindowLimiter, type ArtworkAccess, type ArtworkHandlerDeps } from '@/lib/artwork';
import { getSiteOrigin } from '@/lib/auth/config';
import { canActorReadArtwork, recordMemberArtworkAsset } from '@/server/artwork-repository';
import { getArtworkStore } from '@/server/artwork-store';
import { getClubAccess } from '@/server/club-access';

// getClubAccess is cached per request, so the access check, recording and
// serving share one verified-session lookup.
async function memberId(): Promise<string | null> {
  const access = await getClubAccess();
  return access.kind === 'member' ? access.memberId : null;
}

const ACCESS: Record<Awaited<ReturnType<typeof getClubAccess>>['kind'], ArtworkAccess> = {
  member: 'member',
  outsider: 'not-member',
  unavailable: 'unavailable',
  anonymous: 'signed-out',
  // The unconfigured preview keeps its artwork in the browser and never uploads.
  preview: 'signed-out',
};

// One process serves the club (a single Dokploy container), so upload counts are
// kept in memory: they reset on restart and would not be shared across replicas.
const uploadLimiter = createSlidingWindowLimiter(ARTWORK_UPLOAD_LIMITS);

/** Uploads are recorded against the member's club; images are served only to members of a club that recorded them. */
export const artworkDeps: ArtworkHandlerDeps = {
  access: async () => ACCESS[(await getClubAccess()).kind],
  getStore: getArtworkStore,
  siteOrigin: getSiteOrigin,
  recordAsset: async stored => {
    const actorId = await memberId();
    if (!actorId) throw new Error('Artwork upload requires club membership.');
    return (await recordMemberArtworkAsset(actorId, stored)).id;
  },
  takeUploadSlot: async () => {
    const actorId = await memberId();
    if (!actorId) throw new Error('Artwork upload requires club membership.');
    return uploadLimiter.take(actorId);
  },
  canRead: async key => {
    const actorId = await memberId();
    return actorId ? canActorReadArtwork(actorId, key) : false;
  },
};
