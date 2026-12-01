// next.config.js
const isDev = process.env.NODE_ENV !== 'production';

// Pages get a per-request nonce CSP from src/proxy.ts (src/lib/content-security-policy.ts).
// Everything the proxy leaves out — APIs and public files — is never rendered as
// a page, so it gets a policy that allows nothing to load, frame or submit from it.
const resourceContentSecurityPolicy = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
];
const resourceHeaders = [{ key: 'Content-Security-Policy', value: resourceContentSecurityPolicy }];

module.exports = {
  poweredByHeader: false,
  // Comma-separated hosts allowed to load the dev server, e.g. a VM or phone on the LAN.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean),
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Keep these sources disjoint from the pages src/proxy.ts matches: two CSP headers would
      // both be enforced and the page's scripts would be blocked.
      ...['/api/:path*', '/covers/:path*', '/fonts/:path*'].map(source => ({ source, headers: resourceHeaders })),
    ];
  },
};
