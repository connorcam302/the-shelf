import 'server-only';
import { ArtworkError } from '@/lib/artwork';
import { fetchRemoteCover, isRemoteCover } from '@/lib/remote-cover';
import { linkStoredCover } from './artwork-repository';
import { getArtworkStore } from './artwork-store';

/**
 * Downloads a catalogue cover just added to the actor's shelf and points the item at the stored
 * copy. Runs after the response has gone, so adding never waits on a slow catalogue. A failure
 * leaves the item on the catalogue URL, which still works; the owner backfill can retry it.
 */
export async function storeShelfCover(actorId: string, item: { id: string; cover: string }): Promise<void> {
  if (!isRemoteCover(item.cover)) return;
  const store = getArtworkStore();
  if (!store) return;
  try {
    const { bytes, type } = await fetchRemoteCover(item.cover);
    await linkStoredCover(actorId, item.id, item.cover, await store.save(bytes, type));
  } catch (error) {
    // Log what went wrong, never the member or the item.
    const reason = error instanceof ArtworkError ? error.message : error instanceof Error ? (error as { code?: string }).code || error.name : 'unknown_error';
    console.error('Cover could not be stored:', reason);
  }
}
