import 'server-only';
import { betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { PostgresDialect } from 'kysely';
import type { Pool } from 'pg';
import { getGoogleAuthConfig } from '@/lib/auth/config';
import { isDevLoginEnabled } from '@/lib/auth/dev-login';
import { safeOAuthCallback } from '@/lib/auth/redirect';
import { assertRuntimeRole, getDatabase, getPool } from '@/server/database';
import { devLoginPlugin } from '@/server/dev-login';

export function createGameShelfAuth(config: NonNullable<ReturnType<typeof getGoogleAuthConfig>>, pool: Pool) {
  return betterAuth({
    appName: 'The Shelf',
    baseURL: config.origin,
    basePath: '/api/auth',
    secret: config.secret,
    trustedOrigins: [config.origin],
    database: { dialect: new PostgresDialect({ pool }), type: 'postgres', schemaName: 'game_shelf_auth' },
    socialProviders: {
      google: { clientId: config.clientId, clientSecret: config.clientSecret, prompt: 'select_account' },
    },
    user: {
      validateUserInfo({ user, source }) {
        if (source.method !== 'oauth' || source.oauth?.providerId !== 'google' || user.emailVerified !== true) {
          return { error: 'AccessDenied' };
        }
      },
    },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      // Always consult PostgreSQL so revoked sessions stop working immediately.
      cookieCache: { enabled: false },
    },
    rateLimit: { enabled: true, storage: 'database' },
    advanced: {
      useSecureCookies: config.origin.startsWith('https://'),
      // Dokploy's private Traefik origin supplies the client IP, not the browser.
      ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] },
    },
    telemetry: { enabled: false },
    onAPIError: { errorURL: `${config.origin}/login` },
    hooks: {
      before: createAuthMiddleware(async ctx => {
        if (ctx.path !== '/sign-in/social') return;
        ctx.body.callbackURL = safeOAuthCallback(ctx.body.callbackURL, config.origin);
        ctx.body.newUserCallbackURL = ctx.body.callbackURL;
        ctx.body.errorCallbackURL = `${config.origin}/login`;
      }),
    },
    // nextCookies must stay last so it forwards cookies set by earlier plugins.
    plugins: [...(isDevLoginEnabled() ? [devLoginPlugin()] : []), nextCookies()],
  });
}

let instance: ReturnType<typeof createGameShelfAuth> | undefined;

// Initialize at request time: Dokploy injects secrets after the image is built.
export async function getAuth() {
  const config = getGoogleAuthConfig();
  if (!config || !process.env.DATABASE_URL) throw new Error('Google sign-in or PostgreSQL is not configured.');
  await assertRuntimeRole(getDatabase());
  instance ??= createGameShelfAuth(config, getPool());
  return instance;
}
