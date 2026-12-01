import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, createNonce } from '@/lib/content-security-policy';

export function proxy(request: NextRequest) {
  // Session verification happens independently in every protected page/API.
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  // Pages: a fresh nonce per request. Next.js reads it from the request's CSP header and
  // applies it to its own scripts; the response header is what the browser enforces.
  const policy = contentSecurityPolicy(createNonce(), { isDev: process.env.NODE_ENV === 'development' });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

// Every page (so new routes get the nonce CSP without a list to update) and every member API.
// Left out: build assets and public files (not HTML; next.config.js gives them a locked-down
// CSP), the auth handler and health probe (they set their own caching) and stored artwork
// files (private, immutable caching).
export const config = { matcher: ['/((?!_next/static/|_next/image|favicon\\.ico|covers/|fonts/|api/auth|api/health|api/artwork/).*)'] };
