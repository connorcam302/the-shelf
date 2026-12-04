import { NextResponse } from 'next/server';

export function proxy() {
  const response = NextResponse.next();
  // Session verification happens independently in every protected page/API.
  // Stored artwork files set their own private, immutable caching instead.
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = { matcher: ['/', '/collection', '/draws', '/drawn', '/month', '/members', '/people', '/login', '/invite', '/join', '/admin', '/api/((?!auth|health|artwork/).*)'] };
