import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { artworkAssets, shelfItems } from '@/db/schema';
import { artworkUrls, type ArtworkVariant, type StoredArtwork } from '@/lib/artwork';
import { ClubDataError } from './club-repository';
import { assertRuntimeRole, getDatabase, withActor, type ActorTransaction } from './database';

export type ArtworkAsset = {
  id: string; storageKey: string; width: number; height: number;
  urls: Record<ArtworkVariant, string>;
};

const toAsset = (row: typeof artworkAssets.$inferSelect): ArtworkAsset => ({
  id: row.id, storageKey: row.storageKey, width: row.width, height: row.height,
  urls: artworkUrls(row.storageKey),
});

/**
 * Record an image already written by the artwork store as the actor's own. Uploading the same
 * image again returns the existing record. actorId must be the verified person's UUID.
 */
export async function recordArtworkAsset(actorId: string, stored: StoredArtwork): Promise<ArtworkAsset> {
  return withActor(actorId, transaction => insertAsset(transaction, actorId, stored));
}

async function insertAsset(transaction: ActorTransaction, actorId: string, stored: StoredArtwork): Promise<ArtworkAsset> {
  const [created] = await transaction.insert(artworkAssets).values({
    uploadedBy: actorId, storageKey: stored.key,
    width: stored.width, height: stored.height, sourceBytes: stored.sourceBytes,
  }).onConflictDoNothing({ target: [artworkAssets.uploadedBy, artworkAssets.storageKey] }).returning();
  if (created) return toAsset(created);
  const [existing] = await transaction.select().from(artworkAssets)
    .where(and(eq(artworkAssets.uploadedBy, actorId), eq(artworkAssets.storageKey, stored.key)));
  if (!existing) throw new ClubDataError('That cover art is unavailable.', 404);
  return toAsset(existing);
}

export async function getArtworkAsset(actorId: string, assetId: string): Promise<ArtworkAsset | null> {
  return withActor(actorId, async transaction => {
    const [row] = await transaction.select().from(artworkAssets).where(eq(artworkAssets.id, assetId));
    return row ? toAsset(row) : null;
  });
}

/** Whether the actor may see this stored image: theirs, someone's who shares a club with them, or on their club's communal shelf. */
export async function canActorReadArtwork(actorId: string, storageKey: string): Promise<boolean> {
  return withActor(actorId, async transaction => {
    const rows = await transaction.select({ id: artworkAssets.id }).from(artworkAssets)
      .where(eq(artworkAssets.storageKey, storageKey)).limit(1);
    return rows.length > 0;
  });
}

/** Whether this stored image is on anyone's shelf, so anyone visiting that room by its link may see it (020). */
export async function isArtworkPublic(storageKey: string): Promise<boolean> {
  return getDatabase().transaction(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ visible: boolean }>(sql`SELECT game_shelf_private.artwork_public(${storageKey}) AS visible`);
    return !!rows[0]?.visible;
  });
}

/**
 * Swap a catalogue cover on the actor's own shelf item for the server's stored copy of it, recorded
 * as the actor's artwork. `stored` must come from the artwork store's save() for bytes the server
 * downloaded from `source` itself, never from a request. Nothing changes if the item is gone or its
 * cover is no longer `source`. Returns whether the item changed. Communal shelves keep the cover they copied.
 */
export async function linkStoredCover(actorId: string, itemId: string, source: string, stored: StoredArtwork): Promise<boolean> {
  return withActor(actorId, async transaction => {
    const [item] = await transaction.select({ id: shelfItems.id }).from(shelfItems)
      .where(and(eq(shelfItems.id, itemId), eq(shelfItems.ownerId, actorId), eq(shelfItems.cover, source)));
    if (!item) return false;
    const asset = await insertAsset(transaction, actorId, stored);
    const updated = await transaction.update(shelfItems).set({ artworkAssetId: asset.id, cover: asset.urls.display, coverSource: source })
      .where(and(eq(shelfItems.id, itemId), eq(shelfItems.ownerId, actorId), eq(shelfItems.cover, source))).returning({ id: shelfItems.id });
    return updated.length > 0;
  });
}

/**
 * Point an item on the actor's own shelf at a recorded asset (or clear it with null).
 * `cover` is kept in step with the display URL so existing readers keep working. Communal
 * shelves keep the cover they copied.
 */
export async function setShelfItemArtwork(actorId: string, itemId: string, assetId: string | null): Promise<void> {
  await withActor(actorId, async transaction => {
    let cover = '';
    if (assetId) {
      const [asset] = await transaction.select().from(artworkAssets).where(eq(artworkAssets.id, assetId));
      if (!asset) throw new ClubDataError('That cover art is unavailable.', 404);
      cover = artworkUrls(asset.storageKey).display;
    }
    // Row-level security hides other people's assets unless they share a club; only the owner's item changes.
    const updated = await transaction.update(shelfItems).set({ artworkAssetId: assetId, cover, coverSource: '' })
      .where(and(eq(shelfItems.id, itemId), eq(shelfItems.ownerId, actorId))).returning({ id: shelfItems.id });
    if (!updated.length) throw new ClubDataError('This item is unavailable.', 404);
  });
}
