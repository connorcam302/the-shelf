// next.config.js
const isDev = process.env.NODE_ENV !== 'production';

// No nonces: pages are already dynamic, but a strict nonce policy would also
// need every inline style from React Three Fiber/Drei audited first.
const contentSecurityPolicy = [
  "default-src 'self'",
  // blob: lets Drei's Troika text worker load its generated modules.
  `script-src 'self' 'unsafe-inline' blob:${isDev ? " 'unsafe-eval'" : ''}`,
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
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};
