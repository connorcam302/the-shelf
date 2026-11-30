import { DEV_LOGIN_PLACEHOLDER, isDevLoginEnabled } from './dev-login';

export function getGoogleAuthConfig() {
  // Dev login turns sign-in on locally even without Google credentials.
  const dev = isDevLoginEnabled();
  const clientId = process.env.AUTH_GOOGLE_ID?.trim() || (dev ? DEV_LOGIN_PLACEHOLDER.clientId : '');
  const clientSecret = process.env.AUTH_GOOGLE_SECRET?.trim() || (dev ? DEV_LOGIN_PLACEHOLDER.clientSecret : '');
  const secret = process.env.AUTH_SECRET?.trim() || (dev ? DEV_LOGIN_PLACEHOLDER.secret : '');
  const origin = getSiteOrigin();
  if (!clientId || !clientSecret || !secret || secret.length < 32 || !origin) return null;
  return { clientId, clientSecret, secret, origin };
}

export function isAuthRequired() {
  // Keep the unconfigured local prototype usable; deployed builds fail closed.
  return Boolean(getGoogleAuthConfig()) || process.env.NODE_ENV === 'production';
}

export function getSiteOrigin() {
  const configured = process.env.AUTH_URL?.trim();
  if (!configured && process.env.NODE_ENV === 'production') return null;
  try {
    const url = new URL(configured || 'http://localhost:3000');
    if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return null;
    if (url.pathname !== '/' || url.search || url.hash) return null;
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch { return null; }
}
