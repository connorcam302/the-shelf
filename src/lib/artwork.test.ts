import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { ARTWORK_MAX_BYTES, ARTWORK_UPLOAD_LIMITS, artworkUrls, createSlidingWindowLimiter, handleArtworkRequest, handleArtworkUpload, readBodyWithLimit, sniffArtworkType, type ArtworkHandlerDeps, type ArtworkStore } from './artwork';
import { artworkKey, createFileArtworkStore } from '../server/artwork-store';

const ORIGIN = 'https://shelf.test';
let root: string;
let store: ArtworkStore;
let jpeg: Buffer;
let png: Buffer;
let webp: Buffer;

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'the-shelf-artwork-'));
  store = createFileArtworkStore(root);
  const base = () => sharp({ create: { width: 600, height: 900, channels: 3, background: '#405b4e' } });
  // EXIF with a camera, GPS-style description and a 90° orientation flag.
  jpeg = await base().jpeg().withExif({ IFD0: { Make: 'SecretCam', ImageDescription: 'home address' } }).withMetadata({ orientation: 6 }).toBuffer();
  assert.equal(Buffer.from((await sharp(jpeg).metadata()).exif!).includes('SecretCam'), true);
  png = await base().png().toBuffer();
  webp = await base().webp().toBuffer();
});
after(() => rm(root, { recursive: true, force: true }));

const deps = (overrides: Partial<ArtworkHandlerDeps> = {}): ArtworkHandlerDeps => ({
  access: async () => 'member', getStore: () => store, siteOrigin: () => ORIGIN, ...overrides,
});
const upload = (bytes: Uint8Array | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/artwork`, {
  method: 'POST', body: bytes instanceof ReadableStream ? bytes : new Uint8Array(bytes), headers: { origin: ORIGIN, 'content-type': 'image/jpeg', ...headers },
  ...(bytes instanceof ReadableStream ? { duplex: 'half' } : {}),
} as RequestInit);
const get = (key: string, variant: string, headers: Record<string, string> = {}) =>
  handleArtworkRequest(new Request(`${ORIGIN}/api/artwork/${key}/${variant}`, { headers }), { key, variant }, deps());

test('file signatures identify JPEG, PNG and WebP only', () => {
  assert.equal(sniffArtworkType(jpeg), 'image/jpeg');
  assert.equal(sniffArtworkType(png), 'image/png');
  assert.equal(sniffArtworkType(webp), 'image/webp');
  for (const bytes of ['GIF89a......', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<!doctype html><script>', 'RIFF....WAVEfmt ', '', '\xff\xd8'])
    assert.equal(sniffArtworkType(Buffer.from(bytes, 'latin1')), null, JSON.stringify(bytes));
});

test('signed-out, non-member and failed-lookup requests cannot upload or read artwork', async () => {
  const cases = [['signed-out', 401], ['not-member', 403], ['unavailable', 503]] as const;
  for (const [access, status] of cases) {
    const denied = await handleArtworkUpload(upload(jpeg), deps({ access: async () => access }));
    assert.equal(denied.status, status, access);
    assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal((await readdir(root)).length, 0, 'nothing is written for a refused upload');

  const { key } = await (await handleArtworkUpload(upload(png), deps())).json();
  for (const [access, status] of cases) {
    const response = await handleArtworkRequest(new Request(`${ORIGIN}${artworkUrls(key).display}`), { key, variant: 'display.webp' }, deps({ access: async () => access }));
    assert.equal(response.status, status, access);
    assert.equal(response.headers.get('content-type')?.startsWith('image/'), false);
  }
});

test('cross-site or origin-less uploads are refused before reading the body', async () => {
  assert.equal((await handleArtworkUpload(upload(jpeg, { origin: 'https://evil.example' }), deps())).status, 403);
  assert.equal((await handleArtworkUpload(upload(jpeg, { 'sec-fetch-site': 'cross-site' }), deps())).status, 403);
  const noOrigin = new Request(`${ORIGIN}/api/artwork`, { method: 'POST', body: new Uint8Array(jpeg), headers: { 'content-type': 'image/jpeg' } });
  assert.equal((await handleArtworkUpload(noOrigin, deps())).status, 403);
  assert.equal((await handleArtworkUpload(upload(jpeg, { 'sec-fetch-site': 'same-origin' }), deps())).status, 201);
});

test('images that would decode to more than 25 megapixels are refused', async () => {
  // A flat 6000×5000 PNG compresses to a few KB but would decode to ~120 MB.
  const huge = await sharp({ create: { width: 6000, height: 5000, channels: 3, background: '#000' } }).png().toBuffer();
  assert.ok(huge.byteLength < ARTWORK_MAX_BYTES);
  const response = await handleArtworkUpload(upload(huge, { 'content-type': 'image/png' }), deps());
  assert.equal(response.status, 422);
});

test('concurrent uploads all complete through the bounded processing queue', async () => {
  const images = await Promise.all([1, 2, 3, 4, 5].map(shade => sharp({ create: { width: 300 + shade, height: 400, channels: 3, background: `#${shade}${shade}${shade}` } }).jpeg().toBuffer()));
  const responses = await Promise.all(images.map(image => handleArtworkUpload(upload(image), deps())));
  assert.deepEqual(responses.map(response => response.status), [201, 201, 201, 201, 201]);
});

test('wrong file types are rejected by content, whatever the declared type', async () => {
  const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
  for (const [body, declared] of [[gif, 'image/gif'], [gif, 'image/jpeg'], [Buffer.from('%PDF-1.7'), 'image/png']] as const) {
    const response = await handleArtworkUpload(upload(body, { 'content-type': declared }), deps());
    assert.equal(response.status, 415, declared);
    assert.match((await response.json()).error, /JPG, PNG, or WebP/);
  }
});

test('a spoofed extension or MIME type cannot smuggle markup or a mismatched format', async () => {
  // What a browser sends for "cover.jpg" that is really SVG or HTML.
  for (const markup of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', '<html><script>alert(1)</script>']) {
    const response = await handleArtworkUpload(upload(Buffer.from(markup), { 'content-type': 'image/jpeg' }), deps());
    assert.equal(response.status, 415);
  }
  // A JPEG signature followed by PNG data: signature and decoder disagree.
  const polyglot = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), png]);
  assert.ok([415, 422].includes((await handleArtworkUpload(upload(polyglot), deps())).status));
  // A truncated JPEG with a valid signature cannot be decoded.
  assert.equal((await handleArtworkUpload(upload(jpeg.subarray(0, 200)), deps())).status, 422);
  // Real PNG bytes labelled as JPEG are accepted: the declared type is ignored, not trusted.
  const relabelled = await handleArtworkUpload(upload(png, { 'content-type': 'image/jpeg' }), deps());
  assert.equal(relabelled.status, 201);
});

test('oversized uploads are rejected by Content-Length and while streaming', async () => {
  const big = Buffer.concat([jpeg, Buffer.alloc(ARTWORK_MAX_BYTES)]);
  const declared = await handleArtworkUpload(upload(big), deps());
  assert.equal(declared.status, 413);

  // A chunked body with no Content-Length is cut off once it passes the limit.
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(512 * 1024)); },
  });
  const streamed = await handleArtworkUpload(upload(stream), deps());
  assert.equal(streamed.status, 413);
  assert.ok(pulled <= 6, `stopped reading after ${pulled} chunks`);

  await assert.rejects(readBodyWithLimit(new Response(Buffer.alloc(11)).body, 10), /smaller than 2 MB/);
  assert.equal((await readBodyWithLimit(new Response(Buffer.alloc(10)).body, 10)).byteLength, 10);
  assert.equal((await handleArtworkUpload(upload(new Uint8Array()), deps())).status, 400);
});

test('uploads are unavailable rather than written somewhere unexpected when storage is unconfigured', async () => {
  assert.equal((await handleArtworkUpload(upload(jpeg), deps({ getStore: () => null }))).status, 503);
});

test('valid uploads produce metadata-free, content-addressed WebP variants', async () => {
  const response = await handleArtworkUpload(upload(jpeg), deps());
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.key, artworkKey(jpeg));
  assert.deepEqual(body.urls, artworkUrls(body.key));
  // Orientation 6 is applied, so the 600×900 portrait becomes landscape.
  assert.deepEqual([body.width, body.height], [900, 600]);
  assert.equal(body.sourceBytes, jpeg.byteLength);

  const expected = { display: 900, shelf: 512, thumb: 160 };
  for (const [variant, width] of Object.entries(expected)) {
    const file = await store.read(body.key, variant as keyof typeof expected);
    assert.ok(file);
    const metadata = await sharp(file).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, width, variant);
    assert.equal(metadata.exif, undefined, `${variant} has no EXIF`);
    assert.equal(metadata.xmp, undefined);
    assert.equal(metadata.icc, undefined);
    assert.equal(Buffer.from(file).includes('SecretCam'), false);
  }

  // Identical bytes map to the same files; nothing is duplicated or left staging.
  const again = await (await handleArtworkUpload(upload(jpeg), deps())).json();
  assert.equal(again.key, body.key);
  const shards = (await readdir(root)).filter(entry => entry !== '.staging');
  assert.ok(shards.includes(body.key.slice(0, 2)));
  assert.deepEqual(await readdir(path.join(root, '.staging')).catch(() => []), []);
  const recorded = await handleArtworkUpload(upload(webp), deps({ recordAsset: async stored => `asset-for-${stored.key.slice(0, 6)}` }));
  assert.match((await recorded.json()).assetId, /^asset-for-/);
});

test('stored artwork is served with private immutable caching, and only for valid keys and variants', async () => {
  const { key } = await (await handleArtworkUpload(upload(png), deps())).json();
  const response = await get(key, 'shelf.webp');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  const etag = response.headers.get('etag')!;
  assert.equal((await get(key, 'shelf.webp', { 'if-none-match': etag })).status, 304);

  for (const [badKey, variant] of [[key, 'original.jpg'], [key, 'shelf'], [key, '../shelf.webp'], ['../../etc/passwd', 'display.webp'], [key.toUpperCase(), 'display.webp'], ['0'.repeat(64), 'display.webp']]) {
    const missing = await get(badKey, variant);
    assert.equal(missing.status, 404, `${badKey}/${variant}`);
    assert.equal(missing.headers.get('cache-control'), 'private, no-store');
  }
  const outsider = await handleArtworkRequest(new Request(`${ORIGIN}/x`), { key, variant: 'display.webp' }, deps({ canRead: async () => false }));
  assert.equal(outsider.status, 404);
});

test('the sliding-window limiter enforces each window per key and reports when a slot frees', () => {
  let clock = 1_000_000;
  const limiter = createSlidingWindowLimiter([{ max: 3, windowMs: 60_000 }, { max: 5, windowMs: 3_600_000 }], () => clock);
  for (let i = 0; i < 3; i += 1) { assert.deepEqual(limiter.take('ada'), { allowed: true }); clock += 10_000; }
  // Uploads at 0s, 10s and 20s: the first leaves the one-minute window at 60s, 30s from now.
  assert.deepEqual(limiter.take('ada'), { allowed: false, retryAfterSeconds: 30 });
  assert.deepEqual(limiter.take('grace'), { allowed: true }, 'other members are unaffected');
  // Refused attempts are not counted, so retrying after Retry-After succeeds.
  clock += 30_000;
  assert.deepEqual(limiter.take('ada'), { allowed: true });
  clock += 60_000;
  assert.deepEqual(limiter.take('ada'), { allowed: true });
  // Five within the hour (at 0, 10, 20, 60 and 120 seconds): the hourly window now decides, freeing when the first upload is an hour old.
  const denied = limiter.take('ada');
  assert.equal(denied.allowed, false);
  assert.equal(!denied.allowed && denied.retryAfterSeconds, 3600 - 120);
  clock += 3_600_000;
  assert.deepEqual(limiter.take('ada'), { allowed: true });
});

test('the configured artwork limits allow a burst of 20 per 10 minutes and 100 per day', () => {
  let clock = 0;
  const limiter = createSlidingWindowLimiter(ARTWORK_UPLOAD_LIMITS, () => clock);
  for (let i = 0; i < 20; i += 1) assert.equal(limiter.take('ada').allowed, true);
  assert.deepEqual(limiter.take('ada'), { allowed: false, retryAfterSeconds: 600 });
  for (let burst = 1; burst < 5; burst += 1) {
    clock += 10 * 60 * 1000;
    for (let i = 0; i < 20; i += 1) assert.equal(limiter.take('ada').allowed, true, `burst ${burst}, upload ${i}`);
  }
  clock += 10 * 60 * 1000;
  const daily = limiter.take('ada');
  assert.equal(daily.allowed, false);
  assert.equal(!daily.allowed && daily.retryAfterSeconds, 24 * 60 * 60 - 50 * 60);
});

test('rate-limited uploads get 429 with Retry-After and a readable message, before the body is read', async () => {
  let clock = 0;
  const limiter = createSlidingWindowLimiter([{ max: 2, windowMs: 10 * 60 * 1000 }], () => clock);
  let member = 'ada';
  const limited = deps({ takeUploadSlot: async () => limiter.take(member) });
  assert.equal((await handleArtworkUpload(upload(jpeg), limited)).status, 201);
  assert.equal((await handleArtworkUpload(upload(png), limited)).status, 201);

  const request = upload(jpeg);
  const refused = await handleArtworkUpload(request, limited);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '600');
  assert.equal(refused.headers.get('cache-control'), 'private, no-store');
  assert.match((await refused.json()).error, /uploaded a lot of cover art recently\. Try again in about 10 minutes\./);
  assert.equal(request.bodyUsed, false, 'the body is not read once the limit is hit');

  member = 'grace';
  assert.equal((await handleArtworkUpload(upload(webp), limited)).status, 201, 'limits are per member');
  member = 'ada';
  clock += 10 * 60 * 1000;
  assert.equal((await handleArtworkUpload(upload(webp), limited)).status, 201, 'the window slides');

  // Members are identified first: refused sessions never consume a slot.
  let taken = 0;
  const counting = deps({ access: async () => 'not-member', takeUploadSlot: async () => { taken += 1; return { allowed: true }; } });
  assert.equal((await handleArtworkUpload(upload(jpeg), counting)).status, 403);
  assert.equal(taken, 0);
});
