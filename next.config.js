// next.config.js
const isDev = process.env.NODE_ENV !== 'production';

// No nonces: pages are already dynamic, but a strict nonce policy would also
// need every inline style from React Three Fiber/Drei audited first.
const contentSecurityPolicy = [
  "default-src 'self'",
  // blob: lets Drei's Troika text worker load its generated modules.
  `script-src 'self' 'unsafe-inline' blob:${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  // IGDB, TMDB and the Cover Art Archive supply cover art. Cover Art Archive URLs redirect to
  // archive.org download servers, which CSP checks too. Uploaded art is served same-origin from
  // /api/artwork; data:/blob: remain for the unconfigured local preview, which keeps uploads in the browser.
  "img-src 'self' data: blob: https://images.igdb.com https://image.tmdb.org https://coverartarchive.org https://archive.org https://*.archive.org",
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

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
];

module.exports = {
  poweredByHeader: false,
  // Comma-separated hosts allowed to load the dev server, e.g. a VM or phone on the LAN.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean),
  async headers() {
    // Sample covers and the spine font aren't fingerprinted, so they can't be immutable, but they
    // rarely change: without this every visit re-downloaded the whole sample shelf (~2 MB).
    const staticAsset = [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=2592000' }];
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/covers/:path*', headers: staticAsset },
      { source: '/fonts/:path*', headers: staticAsset },
    ];
  },
};
