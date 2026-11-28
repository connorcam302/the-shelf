-- Better Auth 1.7.7 core schema, separate from membership-scoped club data.
-- The migration owner owns these tables; the app has DML access only.
CREATE SCHEMA game_shelf_auth;
REVOKE ALL ON SCHEMA game_shelf_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA game_shelf_auth TO game_shelf_app;

CREATE TABLE game_shelf_auth."user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game_shelf_auth.session (
  id text PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES game_shelf_auth."user"(id) ON DELETE CASCADE
);
CREATE INDEX session_user_id_idx ON game_shelf_auth.session ("userId");

CREATE TABLE game_shelf_auth.account (
  id text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES game_shelf_auth."user"(id) ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId", "accountId"),
  UNIQUE ("userId", "providerId")
);
CREATE INDEX account_user_id_idx ON game_shelf_auth.account ("userId");

CREATE TABLE game_shelf_auth.verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier_idx ON game_shelf_auth.verification (identifier);

CREATE TABLE game_shelf_auth."rateLimit" (
  id text PRIMARY KEY,
  key text NOT NULL UNIQUE,
  count integer NOT NULL,
  "lastRequest" bigint NOT NULL
);

REVOKE ALL ON ALL TABLES IN SCHEMA game_shelf_auth FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA game_shelf_auth TO game_shelf_app;
-- Auth tables are accessed only by the trusted auth server. They do not grant
-- membership, actor IDs or privileges on the RLS-protected game_shelf tables.
