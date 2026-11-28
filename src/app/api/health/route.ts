import { databaseReady } from '@/server/database';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  let ready = false;
  try { ready = await databaseReady(); } catch { /* Return no credentials or infrastructure details. */ }
  return Response.json({ status: ready ? 'ok' : 'unavailable', database: ready ? 'ready' : 'unavailable' }, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
