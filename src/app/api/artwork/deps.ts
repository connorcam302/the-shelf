import 'server-only';
import type { ArtworkHandlerDeps } from '@/lib/artwork';
import { getSiteOrigin } from '@/lib/auth/config';
import { getAuthUser } from '@/lib/auth/server';
import { getArtworkStore } from '@/server/artwork-store';

// Integration point: once verified sessions resolve to member UUIDs, add
//   recordAsset: stored => recordArtworkAsset(actorId, clubId, stored).then(asset => asset.id)
//   canRead: key => canActorReadArtwork(actorId, key)
// from src/server/artwork-repository.ts, so uploads are tied to a club and
// serving is limited to that club's members rather than any signed-in account.
export const artworkDeps: ArtworkHandlerDeps = {
  isSignedIn: async () => Boolean(await getAuthUser()),
  getStore: getArtworkStore,
  siteOrigin: getSiteOrigin,
};
