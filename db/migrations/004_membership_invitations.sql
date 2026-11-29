-- Verified Google identities map to club users only through invitations.
-- The runtime cannot create users, identities or memberships directly: accepting
-- an invitation and resolving a session's member both require a live, verified
-- Better Auth session token and run through owner-defined functions.

CREATE TABLE game_shelf_private.identities (
  provider text NOT NULL CHECK (provider = 'google'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  user_id uuid NOT NULL UNIQUE REFERENCES game_shelf.users(id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
REVOKE ALL ON game_shelf_private.identities FROM PUBLIC;

CREATE TABLE game_shelf.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES game_shelf.clubs(id) ON DELETE CASCADE,
  -- SHA-256 of a random 32-byte token. The token itself is never stored.
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('organizer', 'member')),
  -- NULL only for owner-created bootstrap invitations.
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 days'),
  accepted_by uuid REFERENCES game_shelf.users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  FOREIGN KEY (club_id, created_by) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE,
  CHECK (accepted_at IS NOT NULL OR accepted_by IS NULL),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX invitations_club_idx ON game_shelf.invitations(club_id, created_at DESC);

ALTER TABLE game_shelf.invitations ENABLE ROW LEVEL SECURITY;
CREATE POLICY invitation_read ON game_shelf.invitations FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_organizer(club_id));
-- Organizers invite members only. Organizer invitations are owner-created.
CREATE POLICY invitation_create ON game_shelf.invitations FOR INSERT TO game_shelf_app
WITH CHECK (game_shelf_private.is_organizer(club_id) AND created_by = game_shelf_private.actor()
  AND role = 'member' AND accepted_at IS NULL AND accepted_by IS NULL AND revoked_at IS NULL
  AND expires_at <= now() + interval '30 days');
CREATE POLICY invitation_revoke ON game_shelf.invitations FOR UPDATE TO game_shelf_app
USING (game_shelf_private.is_organizer(club_id) AND accepted_at IS NULL AND revoked_at IS NULL)
WITH CHECK (game_shelf_private.is_organizer(club_id) AND accepted_at IS NULL AND revoked_at IS NOT NULL);

-- Organizers can list invitations, but no member-facing role can read token hashes.
GRANT SELECT (id, club_id, role, created_by, created_at, expires_at, accepted_by, accepted_at, revoked_at)
  ON game_shelf.invitations TO game_shelf_app;
GRANT INSERT (club_id, token_hash, created_by, expires_at) ON game_shelf.invitations TO game_shelf_app;
GRANT UPDATE (revoked_at) ON game_shelf.invitations TO game_shelf_app;

-- A verified Google identity behind a live Better Auth session, or no rows.
CREATE FUNCTION game_shelf_private.session_identity(session_token text)
RETURNS TABLE (subject text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a."accountId", u.name FROM game_shelf_auth.session s
  JOIN game_shelf_auth."user" u ON u.id = s."userId" AND u."emailVerified"
  JOIN game_shelf_auth.account a ON a."userId" = u.id AND a."providerId" = 'google'
  WHERE s.token = session_token AND s."expiresAt" > now();
$$;

-- The club user for a live session, only while they hold at least one membership.
CREATE FUNCTION game_shelf_private.session_member(session_token text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.user_id FROM game_shelf_private.session_identity(session_token) s
  JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = s.subject
  WHERE EXISTS (SELECT FROM game_shelf.memberships m WHERE m.user_id = i.user_id);
$$;

-- Accepts a single-use invitation for the session's verified identity.
-- Returns accepted, already_member, unauthenticated, invalid, expired or used.
CREATE FUNCTION game_shelf_private.accept_invitation(session_token text, invitation_hash text, member_platforms text[])
RETURNS TABLE (status text, club_id uuid, user_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  who record; invite game_shelf.invitations; member uuid; words text[]; name text;
BEGIN
  SELECT * INTO who FROM game_shelf_private.session_identity(session_token) LIMIT 1;
  IF who.subject IS NULL THEN RETURN QUERY SELECT 'unauthenticated'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF invitation_hash IS NULL OR invitation_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  -- The row lock serializes concurrent acceptances of the same token.
  SELECT * INTO invite FROM game_shelf.invitations WHERE token_hash = invitation_hash FOR UPDATE;
  IF invite.id IS NULL OR invite.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  SELECT i.user_id INTO member FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who.subject;
  IF member IS NOT NULL AND EXISTS (SELECT FROM game_shelf.memberships m WHERE m.club_id = invite.club_id AND m.user_id = member) THEN
    RETURN QUERY SELECT 'already_member'::text, invite.club_id, member; RETURN;
  END IF;
  IF invite.accepted_at IS NOT NULL THEN RETURN QUERY SELECT 'used'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF invite.expires_at <= now() THEN RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF member IS NULL THEN
    name := left(coalesce(nullif(btrim(regexp_replace(who.display_name, '[[:cntrl:]]', '', 'g')), ''), 'Member'), 80);
    words := regexp_split_to_array(name, '\s+');
    INSERT INTO game_shelf.users (display_name, initials, platforms)
    VALUES (name, upper(left(words[1], 1) || coalesce(left(words[2], 1), '')),
      coalesce(nullif(member_platforms, '{}'), ARRAY['PC']::text[]))
    RETURNING id INTO member;
    INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', who.subject, member);
  END IF;
  INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES (invite.club_id, member, invite.role);
  UPDATE game_shelf.invitations SET accepted_by = member, accepted_at = now() WHERE id = invite.id;
  RETURN QUERY SELECT 'accepted'::text, invite.club_id, member;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.session_identity(text), game_shelf_private.session_member(text),
  game_shelf_private.accept_invitation(text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.session_member(text),
  game_shelf_private.accept_invitation(text, text, text[]) TO game_shelf_app;
