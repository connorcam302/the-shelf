const clubPaths = new Set(['/', '/collection', '/draws', '/month', '/members', '/people', '/invite', '/join', '/admin']);

export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x1f]/.test(value)) return '/';
  try {
    const url = new URL(value, 'https://game-shelf.invalid');
    if (url.origin !== 'https://game-shelf.invalid' || !clubPaths.has(url.pathname)) return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return '/'; }
}

/** Normalize even direct auth API callbacks to allowed club pages. */
export function safeOAuthCallback(value: unknown, origin: string) {
  try {
    const url = new URL(typeof value === 'string' ? value : '/', origin);
    if (url.origin !== origin) return `${origin}/`;
    return new URL(safeReturnPath(`${url.pathname}${url.search}${url.hash}`), origin).toString();
  } catch { return `${origin}/`; }
}
