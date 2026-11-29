/**
 * Development-only sign-in as seeded dummy accounts, so club flows can be tried
 * without Google credentials. Off unless DEV_LOGIN=true, and never in production
 * builds (`next build`/`next start` always run with NODE_ENV=production).
 */
export function isDevLoginEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.DEV_LOGIN?.trim().toLowerCase() === 'true';
}

/**
 * Dummy accounts are Google-shaped Better Auth accounts whose subject carries this
 * prefix. Real Google subjects are numeric, so a dev sign-in can never select one.
 */
export const DEV_LOGIN_SUBJECT_PREFIX = 'dev-login:';

/** Placeholders so Better Auth can start without Google credentials. Never sent to Google successfully. */
export const DEV_LOGIN_PLACEHOLDER = {
  clientId: 'dev-login-placeholder-client-id',
  clientSecret: 'dev-login-placeholder-client-secret',
  secret: 'the-shelf-dev-login-secret-not-for-production-use',
} as const;

export type DevLoginUser = {
  key: string;
  name: string;
  /** demoMembers id this account signs in as, or null for a signed-in non-member. */
  member: string | null;
  admin: boolean;
  description: string;
};

/** Provisioned by `bun run db:seed` when DEV_LOGIN=true. */
export const devLoginUsers: DevLoginUser[] = [
  { key: 'connor', name: 'Connor', member: 'you', admin: true, description: 'Organizer · admin desk' },
  { key: 'maya', name: 'Maya', member: 'maya', admin: false, description: 'Member' },
  { key: 'sam', name: 'Sam', member: 'sam', admin: false, description: 'Member' },
  { key: 'alex', name: 'Alex', member: 'alex', admin: false, description: 'Member' },
  { key: 'riley', name: 'Riley', member: null, admin: false, description: 'Signed in, not a club member' },
];

export const devLoginIds = (key: string) => ({
  userId: `dev-login-${key}`,
  subject: `${DEV_LOGIN_SUBJECT_PREFIX}${key}`,
  email: `${key}@dev-login.test`,
});
