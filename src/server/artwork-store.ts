// Filesystem artwork store. Server code only: imported by the artwork route
// handlers and by tests (which is why it has no `server-only` marker).
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Metadata } from 'sharp';
import { ARTWORK_VARIANTS, ArtworkError, isArtworkKey, type ArtworkStore, type ArtworkType, type ArtworkVariant, type StoredArtwork } from '../lib/artwork';

// Bump when variant sizes or encoding change, so new uploads get fresh keys
// instead of colliding with files produced by the previous pipeline.
const PIPELINE_VERSION = 'the-shelf-artwork-v1';
const VARIANT_SIZES: Record<ArtworkVariant, { size: number; quality: number }> = {
  display: { size: 1200, quality: 82 },
  shelf: { size: 512, quality: 80 },
  thumb: { size: 160, quality: 72 },
};
const SHARP_FORMAT: Record<ArtworkType, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
// 2 MB of compressed input can still decode to an enormous bitmap.
const MAX_INPUT_PIXELS = 40_000_000;

sharp.cache(false);

/** ARTWORK_STORAGE_DIR, or ./.data/artwork outside production. null means uploads are unavailable. */
export function artworkStorageDir(): string | null {
  const configured = process.env.ARTWORK_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);
  return process.env.NODE_ENV === 'production' ? null : path.join(process.cwd(), '.data', 'artwork');
}

export function artworkKey(bytes: Uint8Array): string {
  return createHash('sha256').update(PIPELINE_VERSION).update('\0').update(bytes).digest('hex');
}

export type ProcessedArtwork = { width: number; height: number; variants: Record<ArtworkVariant, Buffer> };

/** Decode, auto-orient and re-encode as WebP. Re-encoding drops EXIF, XMP, ICC and comments. */
export async function processArtwork(bytes: Uint8Array, type: ArtworkType): Promise<ProcessedArtwork> {
  const source = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false });
  let metadata: Metadata;
  try { metadata = await source.metadata(); }
  catch { throw new ArtworkError('The image could not be read. Choose another image and try again.', 422); }
  // The decoder must agree with the signature check, so a polyglot cannot pick its parser.
  if (metadata.format !== SHARP_FORMAT[type]) throw new ArtworkError('Use a JPG, PNG, or WebP image.', 415);
  if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_INPUT_PIXELS) {
    throw new ArtworkError('That image is too large to process. Choose a smaller image.', 422);
  }
  const oriented = source.autoOrient();
  try {
    const entries = await Promise.all(ARTWORK_VARIANTS.map(async variant => {
      const { size, quality } = VARIANT_SIZES[variant];
      const { data, info } = await oriented.clone()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .webp({ quality, effort: 4, smartSubsample: true })
        .toBuffer({ resolveWithObject: true });
      return [variant, data, info] as const;
    }));
    const display = entries.find(([variant]) => variant === 'display')![2];
    return { width: display.width, height: display.height, variants: Object.fromEntries(entries.map(([variant, data]) => [variant, data])) as Record<ArtworkVariant, Buffer> };
  } catch {
    throw new ArtworkError('The image could not be read. Choose another image and try again.', 422);
  }
}

const exists = (target: string) => stat(target).then(() => true, () => false);

/**
 * Content-addressed layout: <root>/<key[0:2]>/<key>/<variant>.webp.
 * Variants are written to a temporary directory and renamed into place in one
 * step, so readers never see a partial set and duplicate uploads are no-ops.
 */
export function createFileArtworkStore(root: string): ArtworkStore {
  const directoryFor = (key: string) => path.join(root, key.slice(0, 2), key);
  return {
    async save(bytes, type): Promise<StoredArtwork> {
      const key = artworkKey(bytes);
      const processed = await processArtwork(bytes, type);
      const target = directoryFor(key);
      if (!await exists(target)) {
        const staging = path.join(root, '.staging', randomUUID());
        await mkdir(staging, { recursive: true });
        try {
          await Promise.all(ARTWORK_VARIANTS.map(variant => writeFile(path.join(staging, `${variant}.webp`), processed.variants[variant], { mode: 0o640 })));
          await mkdir(path.dirname(target), { recursive: true });
          await rename(staging, target).catch(async (error: NodeJS.ErrnoException) => {
            // Another request stored the same image first.
            if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code || '') || !await exists(target)) throw error;
          });
        } finally {
          await rm(staging, { recursive: true, force: true });
        }
      }
      return { key, width: processed.width, height: processed.height, sourceBytes: bytes.byteLength };
    },
    async read(key, variant) {
      if (!isArtworkKey(key) || !ARTWORK_VARIANTS.includes(variant)) return null;
      try { return await readFile(path.join(directoryFor(key), `${variant}.webp`)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}

export function getArtworkStore(): ArtworkStore | null {
  const root = artworkStorageDir();
  return root ? createFileArtworkStore(root) : null;
}
