import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { config, proxy } from '../proxy';
import { contentSecurityPolicy, createNonce } from './content-security-policy';

const root = join(__dirname, '..', '..');
const directives = (policy: string) => new Map(policy.split(';').map(part => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
// The matcher is a path-to-regexp pattern made only of a regex group, so it reads as a RegExp.
const matcher = new RegExp(`^${config.matcher[0]}$`);

test('production script-src allows only same-origin and nonce scripts', () => {
  const scriptSrc = directives(contentSecurityPolicy('abc123')).get('script-src')!;
  assert.ok(scriptSrc.includes("'nonce-abc123'"));
  for (const unsafe of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", '*', 'data:', 'https:']) assert.ok(!scriptSrc.includes(unsafe), `script-src allows ${unsafe}`);
  assert.ok(!directives(contentSecurityPolicy('abc123', { isDev: true })).get('script-src')!.includes("'unsafe-inline'"));
  const policy = directives(contentSecurityPolicy('abc123'));
  assert.deepEqual(policy.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(policy.get('object-src'), ["'none'"]);
  assert.ok(policy.has('upgrade-insecure-requests'));
});

test('nonces are random, 128-bit and base64', () => {
  const nonces = new Set(Array.from({ length: 50 }, createNonce));
  assert.equal(nonces.size, 50);
  for (const nonce of nonces) assert.equal(Buffer.from(nonce, 'base64').length, 16);
});

test('the proxy gives every page a fresh nonce CSP on both the request and the response', () => {
  const first = proxy(new NextRequest('https://example.test/login'));
  const second = proxy(new NextRequest('https://example.test/login'));
  const policy = first.headers.get('content-security-policy')!;
  assert.match(policy, /script-src 'self' 'nonce-[A-Za-z0-9+/]+=*'/);
  assert.notEqual(policy, second.headers.get('content-security-policy'));
  // Next.js reads the nonce from the forwarded request header when it renders the page.
  assert.equal(first.headers.get('x-middleware-request-content-security-policy'), policy);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const api = proxy(new NextRequest('https://example.test/api/club'));
  assert.equal(api.headers.get('content-security-policy'), null);
  assert.equal(api.headers.get('cache-control'), 'private, no-store');
});

test('the proxy matcher covers every page route and leaves static files alone', () => {
  const pages = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? pages(join(dir, entry.name)) : entry.name === 'page.tsx' ? [dir] : []);
  const routes = pages(join(root, 'src/app')).map(dir => `/${relative(join(root, 'src/app'), dir).split(sep).join('/')}`.replace(/\[[^\]]+\]/g, 'x').replace(/\/$/, '') || '/');
  assert.ok(routes.includes('/room/x') && routes.includes('/login'));
  for (const route of [...routes, '/', '/not-a-page', '/api/club', '/api/artwork', '/api/club/history']) assert.ok(matcher.test(route), `${route} misses the proxy`);
  for (const path of ['/_next/static/chunks/a.js', '/covers/abzu.jpg', '/fonts/a.woff2', '/favicon.ico', '/api/auth/callback/google', '/api/health', '/api/artwork/abc/cover.webp'])
    assert.ok(!matcher.test(path), `${path} should skip the proxy`);
});
