// Upload validation and HTTP handling for self-hosted cover art.
// Kept free of Next.js and database imports so it can be tested directly; the
// route handlers in src/app/api/artwork inject the session and file store.

export const ARTWORK_MAX_BYTES = 2 * 1024 * 1024;
export const ARTWORK_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ArtworkType = typeof ARTWORK_TYPES[number];
export const ARTWORK_VARIANTS = ['display', 'shelf', 'thumb'] as const;
export type ArtworkVariant = typeof ARTWORK_VARIANTS[number];

export type StoredArtwork = { key: string; width: number; height: number; sourceBytes: number };
export type ArtworkStore = {
  save(bytes: Uint8Array, type: ArtworkType): Promise<StoredArtwork>;
  read(key: string, variant: ArtworkVariant): Promise<Uint8Array | null>;
};
export type ArtworkUpload = StoredArtwork & { urls: Record<ArtworkVariant, string>; assetId?: string };

export class ArtworkError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/** Identify JPEG, PNG and WebP from their file signatures. Names and declared types are ignored. */
export function sniffArtworkType(bytes: Uint8Array): ArtworkType | null {
  const ascii = (start: number, text: string) => text.split('').every((char, index) => bytes[start + index] === char.charCodeAt(0));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return null;
}

export const isArtworkKey = (value: string) => /^[0-9a-f]{64}$/.test(value);

export function artworkUrls(key: string): Record<ArtworkVariant, string> {
  if (!isArtworkKey(key)) throw new Error('Invalid artwork storage key.');
  return Object.fromEntries(ARTWORK_VARIANTS.map(variant => [variant, `/api/artwork/${key}/${variant}.webp`])) as Record<ArtworkVariant, string>;
}

/** Read at most `limit` bytes, cancelling the stream as soon as it is exceeded. */
export async function readBodyWithLimit(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ArtworkError('Choose an image smaller than 2 MB.', 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** Who is asking, from a verified session: a club member, nobody, a non-member, or unknown because the lookup failed. */
export type ArtworkAccess = 'member' | 'signed-out' | 'not-member' | 'unavailable';

const ACCESS_DENIED: Record<Exclude<ArtworkAccess, 'member'>, { status: number; upload: string; view: string }> = {
  'signed-out': { status: 401, upload: 'Sign in to upload cover art.', view: 'Sign in to view cover art.' },
  'not-member': { status: 403, upload: 'Only club members can upload cover art.', view: 'Only club members can view cover art.' },
  unavailable: { status: 503, upload: 'Cover art uploads are unavailable right now. Try again shortly.', view: 'Cover art is unavailable right now. Try again shortly.' },
};

export type ArtworkHandlerDeps = {
  /** Resolves only verified sessions; 'signed-out' when signed out or auth is unconfigured. */
  access: () => Promise<ArtworkAccess>;
  /** null when ARTWORK_STORAGE_DIR is unavailable. */
  getStore: () => ArtworkStore | null;
  /** Expected browser origin for state-changing requests. */
  siteOrigin: () => string | null;
  /** Optional per-image check for serving, e.g. that the reader's club recorded it; defaults to any member. */
  canRead?: (key: string) => Promise<boolean>;
  /** Optional check that an image is on someone's shelf, whose room anyone may visit by link, signed in or not. */
  isPublic?: (key: string) => Promise<boolean>;
  /** Optional asset record (e.g. recordArtworkAsset); its id is returned as `assetId`. */
  recordAsset?: (stored: StoredArtwork) => Promise<string>;
};

/**
 * POST /api/artwork. The body is the raw image file (not multipart), so the size
 * cap is enforced while streaming and nothing is buffered beyond 2 MB.
 */
export async function handleArtworkUpload(request: Request, deps: ArtworkHandlerDeps): Promise<Response> {
  // Browsers always send Origin on POST; a missing or foreign one is not our upload form.
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (!origin || origin !== deps.siteOrigin() || (fetchSite && fetchSite !== 'same-origin')) {
    return json({ error: 'This upload came from another site.' }, 403);
  }
  const access = await deps.access();
  if (access !== 'member') return json({ error: ACCESS_DENIED[access].upload }, ACCESS_DENIED[access].status);
  const store = deps.getStore();
  if (!store) return json({ error: 'Cover art uploads are not configured on this server.' }, 503);
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > ARTWORK_MAX_BYTES) return json({ error: 'Choose an image smaller than 2 MB.' }, 413);
  try {
    const bytes = await readBodyWithLimit(request.body, ARTWORK_MAX_BYTES);
    if (!bytes.length) return json({ error: 'Choose an image to upload.' }, 400);
    const type = sniffArtworkType(bytes);
    if (!type) return json({ error: 'Use a JPG, PNG, or WebP image.' }, 415);
    const stored = await store.save(bytes, type);
    const assetId = deps.recordAsset ? await deps.recordAsset(stored) : undefined;
    const upload: ArtworkUpload = { ...stored, urls: artworkUrls(stored.key), ...(assetId ? { assetId } : {}) };
    return json(upload, 201);
  } catch (error) {
    if (error instanceof ArtworkError) return json({ error: error.message }, error.status);
    console.error('Artwork upload failed:', error instanceof Error ? error.name : 'unknown_error');
    return json({ error: 'The image could not be saved. Try again.' }, 500);
  }
}

/** GET /api/artwork/[key]/[variant].webp */
export async function handleArtworkRequest(request: Request, params: { key: string; variant: string }, deps: ArtworkHandlerDeps): Promise<Response> {
  const access = await deps.access();
  const variant = params.variant.replace(/\.webp$/, '') as ArtworkVariant;
  const validKey = isArtworkKey(params.key) && params.variant.endsWith('.webp') && ARTWORK_VARIANTS.includes(variant);
  // Art on someone's shelf goes wherever their room's link does; anything else is for members only.
  const isPublic = async () => !!deps.isPublic && validKey && await deps.isPublic(params.key);
  if (access !== 'member') {
    if (access === 'unavailable' || !await isPublic()) return json({ error: ACCESS_DENIED[access].view }, ACCESS_DENIED[access].status);
  } else {
    if (!validKey) return json({ error: 'Not found.' }, 404);
    if (deps.canRead && !await deps.canRead(params.key) && !await isPublic()) return json({ error: 'Not found.' }, 404);
  }
  const store = deps.getStore();
  if (!store) return json({ error: 'Not found.' }, 404);
  // Content-addressed files never change, so browsers may keep them; `private`
  // keeps shared caches and proxies from storing member-only images.
  const etag = `"${params.key}-${variant}"`;
  const headers = {
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: etag,
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const bytes = await store.read(params.key, variant);
  if (!bytes) return json({ error: 'Not found.' }, 404);
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { ...headers, 'Content-Type': 'image/webp', 'Content-Length': String(bytes.byteLength) } });
}

/** Browser helper: send a chosen file to POST /api/artwork. Throws ArtworkError with the server's message. */
export async function uploadArtwork(file: Blob): Promise<ArtworkUpload> {
  const response = await fetch('/api/artwork', { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  const body = await response.json().catch(() => null) as (ArtworkUpload & { error?: string }) | null;
  if (!response.ok || !body?.urls) throw new ArtworkError(body?.error || 'The image could not be uploaded. Try again.', response.status);
  return body;
}
