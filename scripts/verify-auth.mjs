// Exercises a production build with synthetic credentials and isolated PostgreSQL sessions.
// No Google account is signed in and no production service is changed.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, createHmac } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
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
// Collects CSP violations (DOM events and console reports) from every page in a browser context.
const cspViolations = [];
async function watchContentSecurityPolicy(browserContext) {
  await browserContext.exposeBinding('__reportCspViolation', ({ page }, report) => cspViolations.push(`${new URL(page.url()).pathname}: ${report}`));
  await browserContext.addInitScript(() => document.addEventListener('securitypolicyviolation', event =>
    window.__reportCspViolation(`${event.effectiveDirective} blocked ${event.blockedURI || 'inline'} (${event.sourceFile}:${event.lineNumber})`)));
  browserContext.on('console', message => {
    if (/Content Security Policy/i.test(message.text())) cspViolations.push(`console: ${message.text()}`);
  });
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
  await watchContentSecurityPolicy(context);
  const page = await context.newPage();
  await mkdir('.impeccable/review/auth', { recursive: true });
  const loginResponse = await context.request.get('/login');
  const loginPolicy = loginResponse.headers()['content-security-policy'];
  const scriptSrc = loginPolicy.split(';').map(part => part.trim()).find(part => part.startsWith('script-src '));
  assert.ok(scriptSrc && !scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"), scriptSrc);
  const nonce = scriptSrc.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce, 'Pages carry a per-request script nonce.');
  const loginScripts = [...(await loginResponse.text()).matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
  assert.ok(loginScripts.length > 0 && loginScripts.every(tag => tag.includes(`nonce="${nonce}"`)), 'Every script tag carries this response’s nonce.');
  assert.notEqual((await context.request.get('/login')).headers()['content-security-policy'], loginPolicy, 'Each request gets a fresh nonce.');
  assert.equal((await context.request.get('/api/health')).headers()['content-security-policy'], "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  console.log('PASS: pages enforce a nonce script-src without unsafe-inline; every script tag carries the fresh nonce.');

  for (const path of ['/', '/collection', '/month', '/people', '/history']) {
    const response = await context.request.get(path, { maxRedirects: 0 });
    assert.equal(response.status(), 307);
    assert.equal(new URL(response.headers().location, baseUrl).pathname, '/login');
    assert.equal(new URL(response.headers().location, baseUrl).searchParams.get('next'), path);
  }
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 401);
  assert.equal((await context.request.get('/api/club')).status(), 401);
  assert.equal((await context.request.get('/api/club/history')).status(), 401);
  assert.equal((await context.request.post('/api/club', { headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, data: '{"action":"join"}' })).status(), 401);
  assert.equal((await context.request.post('/api/invitations/accept', { headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, data: '{"token":"x"}' })).status(), 401);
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
  // Signed in is not the same as invited: every club page shows a gate and no club data.
  for (const route of ['/', '/collection', '/month', '/people', '/history']) {
    await page.goto(route);
    await page.getByRole('heading', { name: 'You’re not a member yet', exact: true }).waitFor();
  }
  assert.equal(await page.getByLabel('Signed in as Alex Smith', { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Sign out', exact: true }).isVisible(), true);
  assert.equal(await page.locator('.game-case, .room-world, .people-list').count(), 0);
  await page.screenshot({ path: '.impeccable/review/auth/not-member-desktop.png', fullPage: true });
  const clubPost = (data, headers = {}) => context.request.post('/api/club', {
    headers: { Origin: baseUrl, 'Content-Type': 'application/json', ...headers }, data: typeof data === 'string' ? data : JSON.stringify(data), maxRedirects: 0,
  });
  const acceptPost = data => context.request.post('/api/invitations/accept', { headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, data: JSON.stringify(data) });
  assert.equal((await context.request.get('/api/club')).status(), 403);
  assert.equal((await clubPost({ action: 'join', actorId: '00000000-0000-4000-8000-000000000100' })).status(), 403);
  // Game search is members-only: a signed-in outsider is refused (an anonymous request was 401).
  assert.equal((await context.request.get('/api/games?q=Hades')).status(), 403);
  console.log('PASS: signed-in accounts without a membership get a gate on every page and 403 from member APIs.');

  // The owner bootstraps the first organizer; the token travels only in the URL fragment.
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/invite-organizer.mjs', '--club-name', 'Verification club', '--origin', baseUrl], {
    env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
  });
  const organizerToken = stdout.match(/\/invite#([A-Za-z0-9_-]{43})/)[1];
  await page.goto(`/invite#${organizerToken}`);
  await page.getByRole('button', { name: 'Accept invitation', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '', 'The invitation token is removed from the address bar.');
  await page.screenshot({ path: '.impeccable/review/auth/invite-desktop.png', fullPage: true });
  await page.getByLabel('Switch', { exact: true }).check();
  await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
  await page.waitForURL(url => new URL(url).pathname === '/');
  await page.goto('/people');
  await page.getByRole('heading', { name: 'Alex Smith (you)', exact: true }).waitFor();
  const memberRow = name => owner.query(`SELECT u.id, u.platforms, m.role FROM game_shelf.users u JOIN game_shelf.memberships m ON m.user_id = u.id WHERE u.display_name = $1`, [name]).then(result => result.rows[0]);
  const alex = await memberRow('Alex Smith');
  assert.equal(alex.role, 'organizer');
  assert.deepEqual(alex.platforms, ['PC', 'Switch']);
  assert.equal((await acceptPost({ token: organizerToken })).status(), 200, 'Accepting again as the same member is harmless.');
  await page.getByRole('button', { name: 'Create invitation link', exact: true }).click();
  const memberLink = new URL(await page.getByLabel('New invitation link', { exact: true }).inputValue());
  assert.equal(memberLink.origin, publicOrigin);
  assert.equal(memberLink.pathname, '/invite');
  const memberToken = memberLink.hash.slice(1);
  assert.match(memberToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await owner.query('SELECT * FROM game_shelf.invitations WHERE token_hash = $1', [createHash('sha256').update(memberToken).digest('hex')])).rowCount, 1);
  assert.ok(!serverLog.includes(organizerToken) && !serverLog.includes(memberToken), 'Invitation tokens never reach server logs.');
  const month = new Date().toISOString().slice(0, 7);
  const opened = await clubPost({ action: 'open-round', month, submissionDeadline: new Date(Date.now() + 86400000).toISOString(), revealAt: new Date(Date.now() + 2 * 86400000).toISOString() });
  assert.equal(opened.status(), 200, await opened.text());
  const nominate = (title, platforms, extra = {}) => clubPost({ action: 'add-item', ...extra, item: { title, mediaType: 'game', cover: '', platforms, hours: 6, note: 'A verification favourite.', color: '#405b4e', ...extra } });
  assert.equal((await nominate('Alex’s pick', ['PC', 'Switch'])).status(), 200);
  await page.goto('/month');
  await page.getByRole('button', { name: 'Join the games draw', exact: true }).click();
  await page.getByRole('button', { name: 'Leave the games draw', exact: true }).waitFor();
  assert.equal((await owner.query('SELECT * FROM game_shelf.draw_participants WHERE user_id = $1', [alex.id])).rowCount, 1);
  await page.screenshot({ path: '.impeccable/review/auth/signed-in-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.impeccable/review/auth/signed-in-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.setViewportSize({ width: 1440, height: 900 });
  console.log('PASS: an owner-created organizer invitation admits one verified account; the organizer invites, opens a round and joins through the UI.');

  // A second account accepts the organizer's link, then tries to act as someone else.
  await page.waitForLoadState('networkidle');
  await context.addCookies([await sessionCookie('member-two', 'Jamie Doe')]);
  await page.goto(`/invite${memberLink.hash}`);
  await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
  await page.waitForURL(url => new URL(url).pathname === '/');
  const jamie = await memberRow('Jamie Doe');
  assert.equal(jamie.role, 'member');
  const forged = await nominate('Jamie’s pick', ['PC'], { contributorId: alex.id, actorId: alex.id, userId: alex.id, id: randomUUID() });
  assert.equal(forged.status(), 200, await forged.text());
  const { rows: picks } = await owner.query('SELECT id, owner_id FROM game_shelf.shelf_items ORDER BY created_at');
  assert.deepEqual(picks.map(row => row.owner_id), [alex.id, jamie.id], 'The owner always comes from the session.');
  assert.equal((await clubPost({ action: 'remove-item', itemId: picks[0].id, actorId: alex.id })).status(), 409);
  assert.equal((await owner.query('SELECT * FROM game_shelf.shelf_items WHERE id = $1', [picks[0].id])).rowCount, 1);
  for (const action of [{ action: 'draw', mediaType: 'game' }, { action: 'set-draw-size', mediaType: 'game', perMember: 2 }, { action: 'invite' }, { action: 'open-round', month, submissionDeadline: new Date(Date.now() + 86400000).toISOString(), revealAt: new Date(Date.now() + 86400000).toISOString() }]) {
    const denied = await clubPost({ ...action, actorId: alex.id, role: 'organizer' });
    assert.equal(denied.status(), 403, JSON.stringify(action));
  }
  const { snapshot: jamieView } = await (await context.request.get('/api/club')).json();
  assert.equal(jamieView.me.id, jamie.id);
  assert.equal(jamieView.me.role, 'member');
  assert.equal(jamieView.invitations, null);
  assert.equal((await clubPost({ action: 'join' }, { Origin: 'https://evil.example' })).status(), 403);
  assert.equal((await clubPost({ action: 'join' }, { 'Sec-Fetch-Site': 'cross-site' })).status(), 403);
  assert.equal((await clubPost(JSON.stringify({ action: 'join' }), { 'Content-Type': 'text/plain' })).status(), 415);
  assert.equal((await clubPost('{not json')).status(), 400);
  await page.goto('/month');
  await page.getByRole('button', { name: 'Join the games draw', exact: true }).click();
  await page.getByRole('button', { name: 'Leave the games draw', exact: true }).waitFor();
  console.log('PASS: members cannot forge owners, remove others’ shelf items, run organizer actions, or call APIs cross-site.');

  // Single use, expiry and invalid tokens, for a third account.
  await page.waitForLoadState('networkidle');
  await context.addCookies([await sessionCookie('member-three', 'Robin Late')]);
  assert.deepEqual(await (await acceptPost({ token: memberToken })).json(), { status: 'used', error: 'This invitation has already been used. Ask the organizer for a new one.' });
  const expiredToken = randomBytes(32).toString('base64url');
  await owner.query(`INSERT INTO game_shelf.invitations (club_id, token_hash, created_by, created_at, expires_at)
    SELECT club_id, $1, user_id, now() - interval '8 days', now() - interval '1 day' FROM game_shelf.memberships WHERE user_id = $2`, [createHash('sha256').update(expiredToken).digest('hex'), alex.id]);
  const expired = await acceptPost({ token: expiredToken });
  assert.equal(expired.status(), 410);
  assert.equal((await expired.json()).status, 'expired');
  assert.equal((await acceptPost({ token: randomBytes(32).toString('base64url') })).status(), 404);
  assert.equal((await acceptPost({ token: memberToken, platforms: ['Dreamcast'] })).status(), 400);
  await page.goto('/people');
  await page.getByRole('heading', { name: 'You’re not a member yet', exact: true }).waitFor();
  console.log('PASS: invitations are single use, expire and reject unknown tokens.');

  // The organizer runs the draw; the assignment appears only after the reveal time.
  await page.waitForLoadState('networkidle');
  await context.addCookies([await sessionCookie('member-one', 'Alex Smith')]);
  assert.equal((await clubPost({ action: 'draw', mediaType: 'game' })).status(), 200);
  assert.deepEqual((await (await context.request.get('/api/club')).json()).snapshot.assignments, []);
  await owner.query("UPDATE game_shelf.rounds SET submission_deadline = now() - interval '2 days', reveal_at = now() - interval '1 day'");
  await page.goto('/month');
  await page.getByRole('button', { name: 'Unwrap your game', exact: true }).click();
  await page.getByRole('heading', { name: 'Jamie’s pick', exact: true }).waitFor();
  await page.getByLabel('How’s it going?').selectOption('Playing');
  await page.getByText('Your progress was saved.').waitFor();
  await page.getByLabel('Your note').fill('Verified through PostgreSQL.');
  await page.getByRole('button', { name: 'Save a note', exact: true }).click();
  await page.getByText('Your note was saved.').waitFor();
  const { rows: [result] } = await owner.query(`SELECT a.progress, n.body FROM game_shelf.assignments a JOIN game_shelf.playthrough_notes n ON n.assignment_id = a.id WHERE a.recipient_id = $1`, [alex.id]);
  assert.deepEqual(result, { progress: 'Playing', body: 'Verified through PostgreSQL.' });
  await page.reload();
  await page.getByRole('heading', { name: 'Jamie’s pick', exact: true }).waitFor();
  console.log('PASS: the organizer’s draw, reveal timing, progress and notes persist in PostgreSQL through the UI.');
  // The 3D room (WebGL, Drei's blob: text worker, fonts, data: and same-origin images) under the nonce CSP.
  const roomContext = await browser.newContext({ baseURL: baseUrl, viewport: { width: 1440, height: 900 } });
  await watchContentSecurityPolicy(roomContext);
  await roomContext.addCookies((await context.cookies()).filter(cookie => cookie.name === cookieName));
  const roomPage = await roomContext.newPage();
  const workers = new Set();
  roomPage.on('worker', worker => workers.add(new URL(worker.url()).protocol));
  let canvases = 0;
  for (const route of ['/', '/collection', '/month', '/room', `/room/${jamie.id}`, '/history', '/people']) {
    await roomPage.goto(route);
    await roomPage.waitForTimeout(2500);
    canvases += await roomPage.locator('canvas').count();
  }
  const webgl = await roomPage.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  if (webgl) assert.ok(canvases > 0, 'The 3D room rendered.');
  await roomContext.close();
  assert.deepEqual(cspViolations, []);
  console.log(`PASS: club pages${webgl ? `, the 3D room (${canvases} canvases, workers: ${[...workers].join(', ') || 'none'})` : ' (no WebGL in this browser)'} raise no CSP violations.`);
  // The admin desk exists only for owner-granted accounts, and every call is checked by PostgreSQL.
  const adminPost = (data, headers = {}) => context.request.post('/api/admin', {
    headers: { Origin: baseUrl, 'Content-Type': 'application/json', ...headers }, data: typeof data === 'string' ? data : JSON.stringify(data),
  });
  const { rows: [verificationClub] } = await owner.query('SELECT id FROM game_shelf.clubs');
  assert.equal((await context.request.get('/admin', { maxRedirects: 0 })).status(), 404, 'Organizers are not administrators.');
  assert.equal((await context.request.get('/api/admin')).status(), 403);
  assert.equal((await adminPost({ action: 'create-member', clubId: verificationClub.id, displayName: 'Nope', initials: 'N', platforms: ['PC'], role: 'member' })).status(), 403);
  await promisify(execFile)(process.execPath, ['scripts/database/grant-admin.mjs', '--email', 'member-one@example.test'], {
    env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
  });
  await page.goto('/people');
  await page.getByRole('link', { name: 'Admin', exact: true }).click();
  await page.waitForURL('**/admin');
  await page.getByRole('heading', { name: 'Verification club', exact: true }).waitFor();
  await mkdir('.impeccable/review/admin', { recursive: true });
  await page.screenshot({ path: '.impeccable/review/admin/desktop.png', fullPage: true });
  await page.getByRole('button', { name: /People/ }).click();
  await page.getByRole('heading', { name: 'People & access', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Create invitation link', exact: true }).click();
  const deskLink = new URL(await page.getByLabel('New invitation link', { exact: true }).inputValue());
  assert.equal(deskLink.pathname, '/invite');
  assert.match(deskLink.hash, /^#[A-Za-z0-9_-]{43}$/);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: '.impeccable/review/admin/desktop-people.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.impeccable/review/admin/mobile-people.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal((await adminPost({ action: 'invite' }, { Origin: 'https://evil.example' })).status(), 403);
  assert.equal((await adminPost(JSON.stringify({ action: 'create-invitation', clubId: verificationClub.id }), { 'Content-Type': 'text/plain' })).status(), 415);
  const created = await adminPost({ action: 'create-member', clubId: verificationClub.id, displayName: 'Robin Late', initials: 'RL', platforms: ['PC', 'Xbox'], role: 'member', adminId: 'someone-else' });
  assert.equal(created.status(), 200, await created.text());
  const robin = (await created.json()).snapshot.members.find(member => member.displayName === 'Robin Late');
  assert.equal((await adminPost({ action: 'link-member', memberId: robin.id, accountId: 'member-three' })).status(), 200);
  assert.equal((await owner.query("SELECT user_id FROM game_shelf_private.identities WHERE subject = 'member-three'")).rows[0].user_id, robin.id);
  assert.equal((await adminPost({ action: 'link-member', memberId: alex.id, accountId: 'member-three' })).status(), 409);
  await page.goto('/people');
  console.log('PASS: only owner-granted admins reach the desk; it issues invitations, adds and links members, and refuses cross-site requests.');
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
  console.log('PASS: database sessions identify members and are invalidated on sign-out or revocation.');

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
  assert.deepEqual(cspViolations, [], 'No page in the run (login, invite, club pages, admin desk) raised a CSP violation.');
  await context.close();
} finally {
  await browser?.close();
  await stopServer();
  await runtime?.end();
  await owner?.end();
  await admin.query(`DROP DATABASE IF EXISTS "${testDatabase}" WITH (FORCE)`);
  await admin.end();
}
