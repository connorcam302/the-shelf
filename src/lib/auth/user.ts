export type AuthUser = { id: string; name: string; initials: string; email: string };

export function toAuthUser(user: { id: string; email?: string | null; name?: unknown }): AuthUser {
  const name = (typeof user.name === 'string' ? user.name.trim() : '') || user.email?.split('@')[0] || 'You';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
  return { id: user.id, name, initials, email: user.email || '' };
}

export function clubStorageKey(userId?: string) {
  return userId ? `game-shelf-account-v1:${userId}` : 'game-shelf-demo-v1';
}
