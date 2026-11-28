import { getAuth } from '@/auth';
import { getGoogleAuthConfig } from '@/lib/auth/config';

export const runtime = 'nodejs';

async function handle(request: Request) {
  if (!getGoogleAuthConfig() || !process.env.DATABASE_URL) {
    return Response.json({ error: 'Google sign-in is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const auth = await getAuth();
    const response = await auth.handler(request);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch {
    return Response.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

export { handle as GET, handle as POST };
