import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { getSiteOrigin, getGoogleAuthConfig, isAuthRequired } from './auth/config';
import { isDevLoginEnabled } from './auth/dev-login';
import { safeReturnPath, safeOAuthCallback } from './auth/redirect';
import { clubStorageKey, toAuthUser } from './auth/user';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

test('OAuth return paths stay on club pages', () => {
  for (const path of ['/', '/collection', '/collection?media=film', '/month', '/members', '/people', '/invite', '/join', '/join#K7QM-3XPD', '/month?view=draw#notes', '/room', '/room/00000000-0000-4000-8000-000000000101']) assert.equal(safeReturnPath(path), path);
  for (const path of [null, 'https://evil.example', '//evil.example', '/\\evil.example', '/login', '/auth/callback', '/api/games', '/%2f%2fevil.example', '/month\n', ['/month'], '/room/not-a-room', '/room/a/b']) assert.equal(safeReturnPath(path), '/');
});

test('authentication is required with credentials and always in production', () => {
  delete process.env.DEV_LOGIN;
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
  Object.assign(process.env, { NODE_ENV: 'development' });
  assert.equal(getGoogleAuthConfig(), null);
  assert.equal(isAuthRequired(), false);
  process.env.AUTH_SECRET = 'test-secret-at-least-thirty-two-characters';
  delete process.env.AUTH_URL;
  Object.assign(process.env, { NODE_ENV: 'production' });
  assert.equal(isAuthRequired(), true);
  Object.assign(process.env, { NODE_ENV: 'development' });
  process.env.AUTH_GOOGLE_ID = 'google-client-id';
  process.env.AUTH_GOOGLE_SECRET = 'google-client-secret';
  assert.equal(isAuthRequired(), true);
});

test('OAuth uses a configured origin and requires HTTPS in production', () => {
  Object.assign(process.env, { NODE_ENV: 'development' });
  delete process.env.AUTH_URL;
  assert.equal(getSiteOrigin(), 'http://localhost:3000');
  Object.assign(process.env, { NODE_ENV: 'production' });
  assert.equal(getSiteOrigin(), null);
  for (const value of ['http://games.example', 'javascript:alert(1)', 'https://user:password@games.example', 'invalid']) {
    process.env.AUTH_URL = value;
    assert.equal(getSiteOrigin(), null);
  }
  process.env.AUTH_URL = 'https://games.example/';
  assert.equal(getSiteOrigin(), 'https://games.example');
});

test('profile names are safe plain data with usable initials and fallbacks', () => {
  assert.deepEqual(toAuthUser({ id: 'one', email: 'test@example.com', name: '  Alex Smith  ' }), { id: 'one', email: 'test@example.com', name: 'Alex Smith', initials: 'AS' });
  assert.equal(toAuthUser({ id: 'one', email: 'alex@example.com', name: 42 }).name, 'alex');
  assert.equal(toAuthUser({ id: 'one', name: '   ' }).name, 'You');
});

test('signed-in accounts never share preview storage keys', () => {
  assert.equal(clubStorageKey(), 'game-shelf-demo-v1');
  assert.notEqual(clubStorageKey('one'), clubStorageKey('two'));
  assert.notEqual(clubStorageKey('one'), clubStorageKey());
});

test('direct OAuth callbacks stay on shelf pages at the configured origin', () => {
  const origin = 'https://games.example';
  assert.equal(safeOAuthCallback('/month?view=draw#notes', origin), `${origin}/month?view=draw#notes`);
  assert.equal(safeOAuthCallback(`${origin}/people`, origin), `${origin}/people`);
  assert.equal(safeOAuthCallback('/collection', origin), `${origin}/collection`);
  for (const value of ['https://evil.example/month', '//evil.example', '/login', '/api/auth', null, ['/month']]) {
    assert.equal(safeOAuthCallback(value, origin), `${origin}/`);
  }
});

test('dev login is opt-in, development only, and enables auth without Google credentials', () => {
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
  delete process.env.AUTH_SECRET;
  delete process.env.AUTH_URL;
  Object.assign(process.env, { NODE_ENV: 'development' });
  delete process.env.DEV_LOGIN;
  assert.equal(isDevLoginEnabled(), false);
  for (const value of ['', '1', 'yes', 'false']) {
    process.env.DEV_LOGIN = value;
    assert.equal(isDevLoginEnabled(), false);
  }
  process.env.DEV_LOGIN = 'true';
  assert.equal(isDevLoginEnabled(), true);
  assert.ok(getGoogleAuthConfig());
  assert.equal(isAuthRequired(), true);
  Object.assign(process.env, { NODE_ENV: 'production', AUTH_URL: 'https://games.example' });
  assert.equal(isDevLoginEnabled(), false);
  assert.equal(getGoogleAuthConfig(), null);
});
