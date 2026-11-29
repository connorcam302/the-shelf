// Exercises a production build with synthetic credentials and isolated PostgreSQL sessions.
// No Google account is signed in and no production service is changed.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import pg from 'pg';
import nextEnv from '@next/env';
import { migrate } from './database/migrate.mjs';

nextEnv.loadEnvConfig(process.cwd());
assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run bun run db:setup first.');
const testDatabase = `game_shelf_auth_test_${randomUUID().replaceAll('-', '')}`;
const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
const runtimeUrl = new URL(process.env.DATABASE_URL);
const admin = new pg.Client({ connectionString: ownerUrl.toString() });
await admin.connect();
await admin.query(`CREATE DATABASE "${testDatabase}"`);
ownerUrl.pathname = runtimeUrl.pathname = `/${testDatabase}`;
let owner, runtime;

const portServer = createServer();
await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
const port = portServer.address().port;
await new Promise(resolve => portServer.close(resolve));
const baseUrl = `http://localhost:${port}`;
const publicOrigin = 'https://gameshelf.connorcampbell.dev';
const secret = randomBytes(48).toString('base64url');
const cookieName = '__Secure-better-auth.session_token';
let server;
function startServer(databaseUrl) {
  return spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, NODE_ENV: 'production', AUTH_URL: publicOrigin, AUTH_SECRET: secret,
      DATABASE_URL: databaseUrl, MIGRATION_DATABASE_URL: '',
      AUTH_GOOGLE_ID: 'synthetic-google-client-id', AUTH_GOOGLE_SECRET: 'synthetic-google-client-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
let serverLog = '';
function captureServerLog() {
  server.stdout.on('data', data => { serverLog = (serverLog + data.toString()).slice(-5000); });
  server.stderr.on('data', data => { serverLog = (serverLog + data.toString()).slice(-5000); });
}
async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const stopped = new Promise(resolve => server.once('exit', resolve));
  server.kill('SIGTERM');
  await stopped;
}
async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (true) {
    if (server.exitCode !== null) throw new Error(`Production server exited:\n${serverLog}`);
    try { if ((await fetch(`${baseUrl}/login`)).ok) return; } catch { /* Startup. */ }
    if (Date.now() > deadline) throw new Error(`Production server did not start:\n${serverLog}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
let browser;
try {
  await migrate(ownerUrl.toString(), { quiet: true });
  await migrate(ownerUrl.toString(), { quiet: true });
  owner = new pg.Client({ connectionString: ownerUrl.toString() });
  runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
  await owner.connect();
  await runtime.connect();
  await assert.rejects(runtime.query('CREATE TABLE game_shelf_auth.forbidden (id text)'), /permission denied/);
  await assert.rejects(runtime.query('CREATE SCHEMA forbidden'), /permission denied/);
  assert.equal((await runtime.query('SELECT * FROM game_shelf.users')).rowCount, 0);
  console.log('PASS: auth migrations are repeatable; the runtime cannot own/create schemas or bypass club RLS.');
  server = startServer(runtimeUrl.toString());
  captureServerLog();
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ baseURL: baseUrl, reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await mkdir('.impeccable/review/auth', { recursive: true });

  for (const path of ['/', '/collection', '/month', '/people']) {
    const response = await context.request.get(path, { maxRedirects: 0 });
    assert.equal(response.status(), 307);
    assert.equal(new URL(response.headers().location, baseUrl).pathname, '/login');
    assert.equal(new URL(response.headers().location, baseUrl).searchParams.get('next'), path);
  }
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  await page.goto('/login?next=/month');
  assert.equal(await page.getByRole('button', { name: 'Continue with Google' }).isEnabled(), true);
  assert.equal(await page.getByRole('link', { name: 'Explore the local preview' }).count(), 0);
  await page.screenshot({ path: '.impeccable/review/auth/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.impeccable/review/auth/mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  console.log('PASS: production protects all club pages and game search; responsive Google login has no preview bypass.');

  const oauth = await context.request.post('/api/auth/sign-in/social', {
    headers: { Origin: publicOrigin },
    data: { provider: 'google', callbackURL: `${publicOrigin}/month`, errorCallbackURL: `${publicOrigin}/login`, disableRedirect: true },
    maxRedirects: 0,
  });
  assert.equal(oauth.status(), 200, await oauth.text());
  const authorizationUrl = new URL((await oauth.json()).url);
  assert.equal(authorizationUrl.origin, 'https://accounts.google.com');
  assert.equal(authorizationUrl.searchParams.get('client_id'), 'synthetic-google-client-id');
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), `${publicOrigin}/api/auth/callback/google`);
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authorizationUrl.searchParams.get('state'));
  const stateCookie = (await context.cookies()).find(cookie => cookie.name.includes('state'));
  assert.ok(stateCookie?.httpOnly && stateCookie.secure);
  assert.ok((await owner.query('SELECT id FROM game_shelf_auth.verification')).rowCount > 0);
  const cancelled = await context.request.get(`/api/auth/callback/google?error=access_denied&state=${encodeURIComponent(authorizationUrl.searchParams.get('state'))}`, { maxRedirects: 0 });
  const errorUrl = new URL(cancelled.headers().location);
  assert.equal(errorUrl.origin, publicOrigin);
  assert.equal(errorUrl.pathname, '/login');
  assert.ok(errorUrl.searchParams.get('error'));
  await page.goto(`/login?error=${errorUrl.searchParams.get('error')}`);
  assert.equal(await page.locator('#login-error').isVisible(), true);
  console.log('PASS: direct Google OAuth uses the public Dokploy callback, state and PKCE; denied consent returns to login.');

  const sessionTokens = new Map();
  async function sessionCookie(sub, name, maxAge = 3600, signingSecret = secret, verified = true) {
    const token = randomBytes(32).toString('base64url');
    await owner.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ($1,$2,$3,$4)
      ON CONFLICT (id) DO UPDATE SET "emailVerified" = EXCLUDED."emailVerified"`, [`auth-${sub}`, name, `${sub}@example.test`, verified]);
    await owner.query(`INSERT INTO game_shelf_auth.account (id,"accountId","providerId","userId") VALUES ($1,$2,'google',$3)
      ON CONFLICT ("providerId","accountId") DO NOTHING`, [randomUUID(), sub, `auth-${sub}`]);
    await owner.query(`INSERT INTO game_shelf_auth.session (id,token,"userId","expiresAt") VALUES ($1,$2,$3,$4)`,
      [randomUUID(), token, `auth-${sub}`, new Date(Date.now() + maxAge * 1000)]);
    sessionTokens.set(sub, token);
    const value = encodeURIComponent(`${token}.${createHmac('sha256', signingSecret).update(token).digest('base64')}`);
    return { name: cookieName, value, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' };
  }
  const originalCookie = await sessionCookie('member-one', 'Alex Smith');
  await context.addCookies([originalCookie]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/people');
  assert.equal(await page.getByLabel('Signed in as Alex Smith', { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('heading', { name: 'Alex Smith (you)', exact: true }).isVisible(), true);
  await page.reload();
  assert.equal(await page.getByRole('button', { name: 'Sign out', exact: true }).isVisible(), true);
  // A valid session reaches request validation; an anonymous request was 401.
  assert.equal((await context.request.get('/api/games?q=x')).status(), 400);
  await page.getByRole('button', { name: 'Join October’s draw', exact: true }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('game-shelf-account-v1:member-one') || '{}').joined === true);
  await page.screenshot({ path: '.impeccable/review/auth/signed-in-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.impeccable/review/auth/signed-in-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

  // A new member in the same browser starts with independent local preview data.
  // Let browser session requests finish before replacing the synthetic cookie.
  await page.waitForLoadState('networkidle');
  await context.addCookies([await sessionCookie('member-two', 'Jamie Doe')]);
  await page.reload();
  await page.getByLabel('Signed in as Jamie Doe', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByRole('button', { name: 'Join October’s draw', exact: true }).isVisible(), true);
  await context.addCookies([await sessionCookie('member-one', 'Alex Smith')]);
  await page.reload();
  await page.getByLabel('Signed in as Alex Smith', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'You’re in for October', exact: true }).waitFor({ state: 'visible' });
  const signedOutCookie = (await context.cookies()).find(cookie => cookie.name === cookieName);
  assert.ok(signedOutCookie);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.waitForURL('**/login');
  assert.equal((await context.cookies()).some(cookie => cookie.name === cookieName && cookie.value), false);
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  assert.equal((await owner.query('SELECT id FROM game_shelf_auth.session WHERE token=$1', [sessionTokens.get('member-one')])).rowCount, 0);
  // A copied cookie cannot resurrect a signed-out database session.
  await context.addCookies([signedOutCookie]);
  assert.equal((await context.request.get('/people', { maxRedirects: 0 })).status(), 307);
  // A separate device remains signed in until its own session is revoked.
  await context.addCookies([originalCookie]);
  assert.equal((await context.request.get('/api/games?q=x')).status(), 400);
  await owner.query('DELETE FROM game_shelf_auth.session WHERE token=$1', [decodeURIComponent(originalCookie.value).split('.')[0]]);
  assert.equal((await context.request.get('/people', { maxRedirects: 0 })).status(), 307);
  console.log('PASS: database sessions identify members, preserve account storage, and are invalidated on sign-out or revocation.');

  const renewalCookie = await sessionCookie('renewal-member', 'Renewal User');
  const renewalToken = sessionTokens.get('renewal-member');
  await owner.query(`UPDATE game_shelf_auth.session SET "expiresAt"=now()+interval '1 day', "updatedAt"=now()-interval '29 days' WHERE token=$1`, [renewalToken]);
  await context.addCookies([renewalCookie]);
  const renewal = await context.request.get('/api/auth/get-session');
  assert.equal(renewal.status(), 200);
  assert.ok(renewal.headers()['set-cookie']?.includes(cookieName));
  assert.ok(new Date((await renewal.json()).session.expiresAt).getTime() > Date.now() + 29 * 86400000);
  await owner.query('DELETE FROM game_shelf_auth.session WHERE token=$1', [renewalToken]);
  assert.equal(await (await context.request.get('/api/auth/get-session')).json(), null);
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  console.log('PASS: active sessions renew cookies and database expiry; revocation is immediate without a cookie cache.');

  for (const cookie of [await sessionCookie('member-one', 'Alex Smith', -60), await sessionCookie('member-one', 'Alex Smith', 3600, 'wrong-secret-at-least-thirty-two-characters'), await sessionCookie('unverified', 'Unverified', 3600, secret, false)]) {
    await context.addCookies([cookie]);
    const response = await context.request.get('/people', { maxRedirects: 0 });
    assert.equal(response.status(), 307);
    assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  }
  console.log('PASS: expired, forged and unverified-account sessions are rejected by pages and APIs.');
  await context.clearCookies();
  await context.addCookies([{ ...originalCookie, name: '__Secure-authjs.session-token' }]);
  assert.equal((await context.request.get('/people', { maxRedirects: 0 })).status(), 307);
  const blocked = await context.request.post('/api/auth/sign-in/social', {
    headers: { Origin: 'https://evil.example' }, data: { provider: 'google', callbackURL: `${publicOrigin}/month` },
  });
  assert.equal(blocked.status(), 403);
  const invalidState = await context.request.get('/api/auth/callback/google?state=invalid&error=access_denied', { maxRedirects: 0 });
  assert.equal(new URL(invalidState.headers().location).pathname, '/login');
  assert.ok(new URL(invalidState.headers().location).searchParams.get('error'));
  console.log('PASS: legacy cookies, hostile origins and invalid OAuth state do not authenticate.');
  await context.addCookies([await sessionCookie('member-two', 'Jamie Doe')]);
  await stopServer();
  server = startServer(ownerUrl.toString());
  captureServerLog();
  await waitForServer();
  assert.equal((await context.request.get('/people', { maxRedirects: 0 })).status(), 307);
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  assert.equal((await context.request.get('/api/health')).status(), 503);
  console.log('PASS: using an owner connection fails closed for sessions, protected APIs and readiness.');
  await context.close();
} finally {
  await browser?.close();
  await stopServer();
  await runtime?.end();
  await owner?.end();
  await admin.query(`DROP DATABASE IF EXISTS "${testDatabase}" WITH (FORCE)`);
  await admin.end();
}
