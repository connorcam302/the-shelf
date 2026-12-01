/**
 * The page Content Security Policy. `src/proxy.ts` builds it per request with a fresh nonce;
 * Next.js reads the nonce from the request's CSP header and stamps it on its own scripts.
 * Every page is already rendered per request (the root layout awaits `connection()`), so the
 * nonce costs no static rendering. If you add an external image host, font, script or API
 * called from the browser, add it here or it will be silently blocked.
 */
export function contentSecurityPolicy(nonce: string, { isDev = false } = {}) {
  return [
    "default-src 'self'",
    // No 'unsafe-inline': inline scripts need this request's nonce. 'self' covers the
    // /_next/static chunks Next loads at runtime; blob: lets Drei's Troika text worker
    // load the modules it generates.
    `script-src 'self' 'nonce-${nonce}' blob:${isDev ? " 'unsafe-eval'" : ''}`,
    // React style attributes (and R3F/Drei's canvas wrappers) can't carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    // IGDB search results supply cover art. Uploaded art is served same-origin from /api/artwork;
    // data:/blob: remain for the unconfigured local preview, which keeps uploads in the browser.
    "img-src 'self' data: blob: https://images.igdb.com",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    // Sign-in redirects to Google after the server action.
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/** 128 random bits, base64: unguessable and fresh for every request. */
export function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
