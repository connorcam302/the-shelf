import 'server-only';
import { getSiteOrigin } from '@/lib/auth/config';
import { ClubDataError } from './club-repository';

const MAX_BODY = 4 * 1024 * 1024;
const noStore = { 'Cache-Control': 'private, no-store' };

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });

/**
 * Cookie-authenticated JSON mutations must come from this site. Browsers always
 * send Origin on cross-origin and same-origin POSTs; a JSON content type also
 * forces a CORS preflight that this app never approves.
 */
export function sameOriginJson(request: Request): Response | null {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return json({ error: 'Cross-site requests are not allowed.' }, 403);
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  let allowed = false;
  try { allowed = !!origin && (origin === getSiteOrigin() || new URL(origin).host === host); } catch { allowed = false; }
  if (!allowed) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Send JSON.' }, 415);
  return null;
}

export async function readJson(request: Request): Promise<unknown | Response> {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY) return json({ error: 'That request is too large.' }, 413);
  // Stream with a cap: a chunked body has no Content-Length to check up front.
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY) { await reader.cancel().catch(() => undefined); return json({ error: 'That request is too large.' }, 413); }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const body = new TextDecoder().decode(bytes);
  try { return JSON.parse(body); } catch { return json({ error: 'Send valid JSON.' }, 400); }
}

const friendlyChecks = [
  'Joining and leaving are closed for this draw.',
  'Put something on this shelf in your room before joining its draw.',
  'The communal shelf is closed for this draw.',
  'This shelf is full.',
  'This draw has already been saved.',
  'A saved draw cannot be reopened or replaced.',
  'The assigned game is incompatible with the recipient.',
  'The recipient has already had that title.',
  'You can swap an assignment after the reveal, until the next round opens.',
  'There’s nothing else from them you haven’t already had.',
  'You can review your assignment after the reveal.',
  'Mark it finished or stopped before reviewing it.',
  'You’ve reviewed this one, so it can’t be swapped.',
  'Wait for the current round’s deadline, then run its draws, before opening another.',
  'Choose at least one platform.',
  'Choose valid platforms.',
  'Your platforms are locked until this month’s game draw has been run.',
  'Only current club members can join a draw.',
];

/** Maps repository and PostgreSQL errors to safe messages. Never echoes SQL, IDs or connection details. */
export function errorResponse(error: unknown): Response {
  if (error instanceof ClubDataError) return json({ error: error.message }, error.status);
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if (code === '23514' && message && friendlyChecks.includes(message)) return json({ error: message }, 409);
  if (code === '23505') return json({ error: 'You already have that title on this shelf.' }, 409);
  if (code === '23514' || code === '23502' || code === '22P02' || code === '22001' || code === '22003') return json({ error: 'That change isn’t valid for this club.' }, 400);
  if (code === '42501' || /row-level security/.test(message || '')) return json({ error: 'You don’t have permission to do that in this club.' }, 403);
  console.error('Member API error:', code || 'unexpected');
  return json({ error: 'Something went wrong. Please try again.' }, 500);
}
