-- Owner-granted administrators manage clubs from /admin. Admin rights are never
-- granted by the application: the owner adds Google subjects with db:grant-admin.
-- Every admin function takes the caller's live Better Auth session token and
-- re-verifies it here, so the runtime cannot act as an admin by naming one.
-- Numbered 007: 005 (artwork) and 006 (pairing history) belong to parallel work.

CREATE TABLE game_shelf_private.admin_accounts (
  provider text NOT NULL DEFAULT 'google' CHECK (provider = 'google'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
REVOKE ALL ON game_shelf_private.admin_accounts FROM PUBLIC;

-- The administrator's Google subject for a live, verified session, or an error.
CREATE FUNCTION game_shelf_private.require_admin(session_token text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE who text;
BEGIN
  SELECT s.subject INTO who FROM game_shelf_private.session_identity(session_token) s
  JOIN game_shelf_private.admin_accounts a ON a.provider = 'google' AND a.subject = s.subject;
  IF who IS NULL THEN RAISE EXCEPTION 'Administrator access is required.' USING ERRCODE = '42501'; END IF;
  RETURN who;
END $$;

CREATE FUNCTION game_shelf_private.is_admin(session_token text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf_private.session_identity(session_token) s
    JOIN game_shelf_private.admin_accounts a ON a.provider = 'google' AND a.subject = s.subject);
$$;

CREATE FUNCTION game_shelf_private.admin_snapshot(session_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT jsonb_build_object(
    'clubs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'createdAt', c.created_at,
      'memberCount', (SELECT count(*) FROM game_shelf.memberships m WHERE m.club_id = c.id)
    ) ORDER BY c.created_at, c.id) FROM game_shelf.clubs c), '[]'::jsonb),
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'clubId', m.club_id, 'displayName', u.display_name, 'initials', u.initials,
      'platforms', u.platforms, 'role', m.role, 'joinedAt', m.joined_at,
      'accountId', i.subject, 'email', au.email
    ) ORDER BY m.joined_at, u.display_name, u.id)
      FROM game_shelf.memberships m
      JOIN game_shelf.users u ON u.id = m.user_id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"), '[]'::jsonb),
    'rounds', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'clubId', r.club_id, 'month', r.month, 'title', r.title,
      'submissionDeadline', r.submission_deadline, 'revealAt', r.reveal_at,
      'maxNominations', r.max_nominations, 'status', r.status,
      'participantCount', (SELECT count(*) FROM game_shelf.participants p WHERE p.round_id = r.id),
      'nominationCount', (SELECT count(*) FROM game_shelf.nominations n WHERE n.round_id = r.id AND n.media_type = 'game'),
      'assignmentCount', (SELECT count(*) FROM game_shelf.assignments a WHERE a.round_id = r.id)
    ) ORDER BY r.month DESC, r.created_at DESC) FROM game_shelf.rounds r), '[]'::jsonb),
    'accounts', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'accountId', a."accountId", 'email', u.email, 'name', u.name, 'linkedMemberId', i.user_id
    ) ORDER BY lower(u.email), a."accountId")
      FROM game_shelf_auth.account a
      JOIN game_shelf_auth."user" u ON u.id = a."userId"
      LEFT JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = a."accountId"
      WHERE a."providerId" = 'google' AND u."emailVerified"), '[]'::jsonb),
    'invitations', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', v.id, 'clubId', v.club_id, 'role', v.role, 'createdAt', v.created_at, 'expiresAt', v.expires_at,
      'acceptedBy', v.accepted_by, 'acceptedAt', v.accepted_at, 'revokedAt', v.revoked_at
    ) ORDER BY v.created_at DESC) FROM (SELECT * FROM game_shelf.invitations ORDER BY created_at DESC LIMIT 50) v), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

CREATE FUNCTION game_shelf_private.admin_create_member(
  session_token text, target_club uuid, member_name text, member_initials text, member_platforms text[], member_role text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE member_id uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  INSERT INTO game_shelf.users (display_name, initials, platforms)
    VALUES (btrim(member_name), upper(btrim(member_initials)), member_platforms) RETURNING id INTO member_id;
  INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES (target_club, member_id, member_role);
  RETURN member_id;
END $$;

CREATE FUNCTION game_shelf_private.admin_update_member(
  session_token text, target_club uuid, member_id uuid, member_name text, member_initials text, member_platforms text[], member_role text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE existing_role text;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT role INTO existing_role FROM game_shelf.memberships WHERE club_id = target_club AND user_id = member_id FOR UPDATE;
  IF existing_role IS NULL THEN RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002'; END IF;
  IF existing_role = 'organizer' AND member_role <> 'organizer' AND
    (SELECT count(*) FROM game_shelf.memberships WHERE club_id = target_club AND role = 'organizer') <= 1 THEN
    RAISE EXCEPTION 'A club must keep at least one organizer.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.users SET display_name = btrim(member_name), initials = upper(btrim(member_initials)), platforms = member_platforms
    WHERE id = member_id;
  UPDATE game_shelf.memberships SET role = member_role WHERE club_id = target_club AND user_id = member_id;
END $$;

-- Links (or unlinks, when target_subject is NULL) a verified Google account to a club user.
CREATE FUNCTION game_shelf_private.admin_link_member(session_token text, member_id uuid, target_subject text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF NOT EXISTS (SELECT FROM game_shelf.users WHERE id = member_id) THEN
    RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002';
  END IF;
  IF target_subject IS NOT NULL AND NOT EXISTS (
    SELECT FROM game_shelf_auth.account a JOIN game_shelf_auth."user" u ON u.id = a."userId"
    WHERE a."accountId" = target_subject AND a."providerId" = 'google' AND u."emailVerified"
  ) THEN RAISE EXCEPTION 'That verified Google account was not found.' USING ERRCODE = 'P0002'; END IF;
  IF target_subject IS NOT NULL AND EXISTS (
    SELECT FROM game_shelf_private.identities WHERE provider = 'google' AND subject = target_subject AND user_id <> member_id
  ) THEN RAISE EXCEPTION 'That Google account is already linked to another member.' USING ERRCODE = '23505'; END IF;
  DELETE FROM game_shelf_private.identities WHERE user_id = member_id;
  IF target_subject IS NOT NULL THEN
    INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', target_subject, member_id);
  END IF;
END $$;

CREATE FUNCTION game_shelf_private.admin_create_round(
  session_token text, target_club uuid, round_month date, round_title text,
  deadline timestamptz, reveal_time timestamptz, nomination_limit integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE round_id uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF EXISTS (SELECT FROM game_shelf.rounds WHERE club_id = target_club AND status = 'open') THEN
    RAISE EXCEPTION 'Finish the open round’s draw before opening another.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO game_shelf.rounds (club_id, month, title, submission_deadline, reveal_at, max_nominations)
    VALUES (target_club, round_month, btrim(round_title), deadline, reveal_time, nomination_limit)
    RETURNING id INTO round_id;
  RETURN round_id;
END $$;

-- The app generates the token and passes only its hash, as for organizer invitations.
CREATE FUNCTION game_shelf_private.admin_create_invitation(
  session_token text, target_club uuid, invitation_hash text, invitation_role text, valid_days integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE invitation_id uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF valid_days IS NULL OR valid_days NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Invitations last between 1 and 30 days.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO game_shelf.invitations (club_id, token_hash, role, expires_at)
    VALUES (target_club, invitation_hash, invitation_role, now() + make_interval(days => valid_days))
    RETURNING id INTO invitation_id;
  RETURN invitation_id;
END $$;

CREATE FUNCTION game_shelf_private.admin_revoke_invitation(session_token text, invitation_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  UPDATE game_shelf.invitations SET revoked_at = now() WHERE id = invitation_id AND accepted_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That invitation is unavailable or was already used.' USING ERRCODE = 'P0002'; END IF;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.require_admin(text), game_shelf_private.is_admin(text),
  game_shelf_private.admin_snapshot(text),
  game_shelf_private.admin_create_member(text, uuid, text, text, text[], text),
  game_shelf_private.admin_update_member(text, uuid, uuid, text, text, text[], text),
  game_shelf_private.admin_link_member(text, uuid, text),
  game_shelf_private.admin_create_round(text, uuid, date, text, timestamptz, timestamptz, integer),
  game_shelf_private.admin_create_invitation(text, uuid, text, text, integer),
  game_shelf_private.admin_revoke_invitation(text, uuid) FROM PUBLIC;
-- require_admin stays private; the runtime calls only the session-checked entry points.
GRANT EXECUTE ON FUNCTION game_shelf_private.is_admin(text), game_shelf_private.admin_snapshot(text),
  game_shelf_private.admin_create_member(text, uuid, text, text, text[], text),
  game_shelf_private.admin_update_member(text, uuid, uuid, text, text, text[], text),
  game_shelf_private.admin_link_member(text, uuid, text),
  game_shelf_private.admin_create_round(text, uuid, date, text, timestamptz, timestamptz, integer),
  game_shelf_private.admin_create_invitation(text, uuid, text, text, integer),
  game_shelf_private.admin_revoke_invitation(text, uuid) TO game_shelf_app;
