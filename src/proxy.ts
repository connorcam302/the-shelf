import { NextResponse } from 'next/server';

export function proxy() {
  const response = NextResponse.next();
  // Session verification happens independently in every protected page/API.
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = { matcher: ['/', '/collection', '/month', '/people', '/login', '/invite', '/admin', '/api/((?!auth|health).*)'] };
