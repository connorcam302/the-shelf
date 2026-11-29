import 'server-only';
import { and, eq } from 'drizzle-orm';
import { artworkAssets, nominations } from '@/db/schema';
import { artworkUrls, type ArtworkVariant, type StoredArtwork } from '@/lib/artwork';
import { currentMembership } from './club-membership';
import { ClubDataError } from './club-repository';
import { withActor, type ActorTransaction } from './database';

export type ArtworkAsset = {
  id: string; clubId: string; storageKey: string; width: number; height: number;
  urls: Record<ArtworkVariant, string>;
};

const toAsset = (row: typeof artworkAssets.$inferSelect): ArtworkAsset => ({
  id: row.id, clubId: row.clubId, storageKey: row.storageKey, width: row.width, height: row.height,
  urls: artworkUrls(row.storageKey),
});

/**
 * Record an image already written by the artwork store as belonging to a club.
 * The same image uploaded twice in one club returns the existing record.
 * actorId must be the verified member UUID; RLS requires club membership.
 */
export async function recordArtworkAsset(actorId: string, clubId: string, stored: StoredArtwork): Promise<ArtworkAsset> {
  return withActor(actorId, transaction => insertAsset(transaction, actorId, clubId, stored));
}

/** As recordArtworkAsset, for the actor's active club (the one their shelf shows). */
export async function recordMemberArtworkAsset(actorId: string, stored: StoredArtwork): Promise<ArtworkAsset> {
  return withActor(actorId, async transaction => {
    const { clubId } = await currentMembership(transaction, actorId);
    return insertAsset(transaction, actorId, clubId, stored);
  });
}

async function insertAsset(transaction: ActorTransaction, actorId: string, clubId: string, stored: StoredArtwork): Promise<ArtworkAsset> {
  const [created] = await transaction.insert(artworkAssets).values({
    clubId, uploadedBy: actorId, storageKey: stored.key,
    width: stored.width, height: stored.height, sourceBytes: stored.sourceBytes,
  }).onConflictDoNothing({ target: [artworkAssets.clubId, artworkAssets.storageKey] }).returning();
  if (created) return toAsset(created);
  const [existing] = await transaction.select().from(artworkAssets)
    .where(and(eq(artworkAssets.clubId, clubId), eq(artworkAssets.storageKey, stored.key)));
  if (!existing) throw new ClubDataError('This club is unavailable.', 404);
  return toAsset(existing);
}

export async function getArtworkAsset(actorId: string, assetId: string): Promise<ArtworkAsset | null> {
  return withActor(actorId, async transaction => {
    const [row] = await transaction.select().from(artworkAssets).where(eq(artworkAssets.id, assetId));
    return row ? toAsset(row) : null;
  });
}

/** Whether any club the actor belongs to has recorded this stored image. */
export async function canActorReadArtwork(actorId: string, storageKey: string): Promise<boolean> {
  return withActor(actorId, async transaction => {
    const rows = await transaction.select({ id: artworkAssets.id }).from(artworkAssets)
      .where(eq(artworkAssets.storageKey, storageKey)).limit(1);
    return rows.length > 0;
  });
}

/**
 * Point the actor's own open-round nomination at a recorded asset (or clear it with null).
 * `cover` is kept in step with the display URL so existing readers keep working.
 */
export async function setNominationArtwork(actorId: string, nominationId: string, assetId: string | null): Promise<void> {
  await withActor(actorId, async transaction => {
    let cover = '';
    if (assetId) {
      const [asset] = await transaction.select().from(artworkAssets).where(eq(artworkAssets.id, assetId));
      if (!asset) throw new ClubDataError('That cover art is unavailable.', 404);
      cover = artworkUrls(asset.storageKey).display;
    }
    // The composite foreign key rejects an asset from another club.
    const updated = await transaction.update(nominations).set({ artworkAssetId: assetId, cover })
      .where(and(eq(nominations.id, nominationId), eq(nominations.contributorId, actorId))).returning({ id: nominations.id });
    if (!updated.length) throw new ClubDataError('This nomination is unavailable.', 404);
  });
}
