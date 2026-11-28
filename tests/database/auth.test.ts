import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { createGameShelfAuth } from '../../src/auth';
import { migrate } from '../../scripts/database/migrate.mjs';

loadEnvConfig(process.cwd());

// Stub only Google's token exchange and profile response. The auth library's
// state/cookie checks, provisioning, hooks and PostgreSQL adapter run normally.
test('Google OAuth provisions verified accounts and revocable database sessions through the restricted role', async () => {
  assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run npm run db:setup first.');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const database = `game_shelf_oauth_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(process.env.DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  let pool: pg.Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    ownerUrl.pathname = runtimeUrl.pathname = `/${database}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    pool = new pg.Pool({ connectionString: runtimeUrl.toString() });
    const origin = 'https://games.example';
    const auth = createGameShelfAuth({ origin, secret: randomBytes(48).toString('base64url'), clientId: 'synthetic-client', clientSecret: 'synthetic-secret' }, pool);
    const context = await auth.$context;
    const providers = context.socialProviders;
    assert.ok(Array.isArray(providers));
    const google = providers.find(provider => provider.id === 'google')!;
    let profile = { sub: 'google-subject-one', name: 'Verified Member', email: 'verified@example.test', email_verified: true };
    google.validateAuthorizationCode = async () => ({ accessToken: 'synthetic-access-token', refreshToken: 'synthetic-refresh-token', scopes: ['openid', 'email', 'profile'] });
    google.getUserInfo = async () => ({
      user: { name: profile.name, email: profile.email, emailVerified: profile.email_verified },
      data: profile,
    });
    const cookies = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
    let requestNumber = 0;
    const post = (path: string, body: unknown, cookie = '') => auth.handler(new Request(`${origin}/api/auth${path}`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie, 'X-Real-IP': `203.0.113.${++requestNumber}` }, body: JSON.stringify(body),
    }));
    async function begin(callbackURL = '/month') {
      const response = await post('/sign-in/social', { provider: 'google', callbackURL, disableRedirect: true });
      assert.equal(response.status, 200);
      const url = new URL((await response.json()).url);
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      return { state: url.searchParams.get('state')!, cookie: cookies(response) };
    }
    const complete = ({ state, cookie }: { state: string; cookie: string }) => auth.handler(new Request(
      `${origin}/api/auth/callback/google?code=synthetic-code&state=${encodeURIComponent(state)}`, { headers: { Cookie: cookie, 'X-Real-IP': `203.0.113.${requestNumber}` } },
    ));
    const started = await begin('/month?view=draw');
    const response = await complete(started);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `${origin}/month?view=draw`);
    const cookie = cookies(response);
    assert.ok(cookie.includes('__Secure-better-auth.session_token='));
    const sessionResponse = await auth.handler(new Request(`${origin}/api/auth/get-session`, { headers: { Cookie: cookie } }));
    const signedIn = await sessionResponse.json();
    assert.ok(signedIn.user.emailVerified);
    assert.notEqual(signedIn.user.id, profile.sub, 'Auth user IDs must be distinct from the stable Google subject.');
    const { rows: accounts } = await pool.query('SELECT * FROM game_shelf_auth.account');
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].accountId, profile.sub);
    assert.equal(accounts[0].userId, signedIn.user.id);
    assert.notEqual(accounts[0].accessToken, 'synthetic-access-token');
    assert.notEqual(accounts[0].refreshToken, 'synthetic-refresh-token');
    assert.equal((await pool.query('SELECT * FROM game_shelf.users')).rowCount, 0);
    assert.equal((await pool.query('SELECT * FROM game_shelf.memberships')).rowCount, 0);

    // The same Google subject returns to the same auth user, without extra accounts.
    const returning = await complete(await begin());
    assert.equal(returning.headers.get('location'), `${origin}/month`);
    const returnedSession = await auth.handler(new Request(`${origin}/api/auth/get-session`, { headers: { Cookie: cookies(returning) } }));
    assert.equal((await returnedSession.json()).user.id, signedIn.user.id);

    // Check fresh provider verification on returning sign-ins, not only registration.
    profile = { ...profile, email_verified: false };
    const deniedReturning = await complete(await begin());
    assert.equal(new URL(deniedReturning.headers.get('location')!).searchParams.get('error'), 'AccessDenied');
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth.session')).rowCount, 2);
    profile = { ...profile, sub: 'unverified-new-subject', email: 'unverified@example.test' };
    const deniedNew = await complete(await begin());
    assert.equal(new URL(deniedNew.headers.get('location')!).searchParams.get('error'), 'AccessDenied');
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth."user"')).rowCount, 1);

    // A different Google account cannot silently take over a matching email.
    profile = { ...profile, email_verified: true, sub: 'different-google-subject', email: 'verified@example.test' };
    const mismatched = await complete(await begin());
    assert.equal(new URL(mismatched.headers.get('location')!).pathname, '/login');
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth.account')).rowCount, 1);
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth.session')).rowCount, 2);

    const replay = await complete(started);
    assert.equal(new URL(replay.headers.get('location')!).pathname, '/login');
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth.session')).rowCount, 2);
    const signedOut = await post('/sign-out', {}, cookie);
    assert.equal(signedOut.status, 200);
    assert.equal((await pool.query('SELECT * FROM game_shelf_auth.session')).rowCount, 1, 'Other device sessions survive sign-out.');
    assert.equal(await (await auth.handler(new Request(`${origin}/api/auth/get-session`, { headers: { Cookie: cookie } }))).json(), null);
  } finally {
    await pool?.end();
    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    await admin.end();
  }
});
