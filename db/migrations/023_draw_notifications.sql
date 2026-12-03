-- 023: when a draw runs, the app tells its participants by Discord and email.
--
-- An administrator records each member's Discord user ID on the admin desk so the
-- Discord message can @mention them. The IDs live in the private schema: the runtime
-- can't read or write them except through the session-checked admin functions here,
-- and draw_notice, which only the club's organizer can call for a draw that has run.

CREATE TABLE game_shelf_private.discord_accounts (
  user_id uuid PRIMARY KEY REFERENCES game_shelf.users(id) ON DELETE CASCADE,
  discord_user_id text NOT NULL UNIQUE CHECK (discord_user_id ~ '^[0-9]{17,20}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON game_shelf_private.discord_accounts FROM PUBLIC;

-- Sets (or clears, when discord_id is NULL) a member's Discord user ID.
CREATE FUNCTION game_shelf_private.admin_set_discord(session_token text, member_id uuid, discord_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF NOT EXISTS (SELECT FROM game_shelf.users WHERE id = member_id) THEN
    RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002';
  END IF;
  discord_id := nullif(btrim(discord_id), '');
  IF discord_id IS NOT NULL AND discord_id !~ '^[0-9]{17,20}$' THEN
    RAISE EXCEPTION 'A Discord user ID is 17 to 20 digits.' USING ERRCODE = '23514';
  END IF;
  IF discord_id IS NOT NULL AND EXISTS (
    SELECT FROM game_shelf_private.discord_accounts WHERE discord_user_id = discord_id AND user_id <> member_id
  ) THEN RAISE EXCEPTION 'That Discord account is already set for another member.' USING ERRCODE = '23505'; END IF;
  IF discord_id IS NULL THEN
    DELETE FROM game_shelf_private.discord_accounts WHERE user_id = member_id;
  ELSE
    INSERT INTO game_shelf_private.discord_accounts (user_id, discord_user_id) VALUES (member_id, discord_id)
      ON CONFLICT (user_id) DO UPDATE SET discord_user_id = EXCLUDED.discord_user_id, updated_at = now();
  END IF;
END $$;

-- Who to tell that a draw has run: its participants' names, verified sign-in emails and
-- Discord IDs. Only the club's organizer (the actor that ran it) can read this, and only
-- once the draw is drawn, so it can't be used to look up members' emails at other times.
CREATE FUNCTION game_shelf_private.draw_notice(target_draw uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; result jsonb;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw;
  IF d.id IS NULL OR NOT game_shelf_private.is_organizer(d.club_id) OR d.status <> 'drawn' THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'clubName', c.name, 'mediaType', d.media_type,
    'participants', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'displayName', u.display_name,
      'email', CASE WHEN au."emailVerified" THEN au.email END,
      'discordId', da.discord_user_id
    ) ORDER BY p.joined_at, u.id)
      FROM game_shelf.draw_participants p
      JOIN game_shelf.users u ON u.id = p.user_id
      LEFT JOIN game_shelf_private.discord_accounts da ON da.user_id = u.id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"
      WHERE p.draw_id = d.id), '[]'::jsonb)
  ) INTO result FROM game_shelf.clubs c WHERE c.id = d.club_id;
  RETURN result;
END $$;

-- Admin desk: as in 008, with each member's Discord ID.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_snapshot(session_token text) RETURNS jsonb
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
      'accountId', i.subject, 'email', au.email, 'discordId', da.discord_user_id
    ) ORDER BY m.joined_at, u.display_name, u.id)
      FROM game_shelf.memberships m
      JOIN game_shelf.users u ON u.id = m.user_id
      LEFT JOIN game_shelf_private.discord_accounts da ON da.user_id = u.id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"), '[]'::jsonb),
    'rounds', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'clubId', r.club_id, 'month', r.month, 'title', r.title,
      'submissionDeadline', r.submission_deadline, 'revealAt', r.reveal_at,
      'maxNominations', g.per_member, 'status', CASE WHEN g.status = 'skipped' THEN 'archived' ELSE g.status END,
      'participantCount', (SELECT count(*) FROM game_shelf.draw_participants p WHERE p.draw_id = g.id),
      'nominationCount', (SELECT count(*) FROM game_shelf.draw_picks n WHERE n.draw_id = g.id),
      'assignmentCount', (SELECT count(*) FROM game_shelf.assignments a WHERE a.draw_id = g.id)
    ) ORDER BY r.month DESC, r.created_at DESC)
      FROM game_shelf.rounds r JOIN game_shelf.draws g ON g.round_id = r.id AND g.media_type = 'game'), '[]'::jsonb),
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

REVOKE ALL ON FUNCTION game_shelf_private.admin_set_discord(text, uuid, text), game_shelf_private.draw_notice(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.admin_set_discord(text, uuid, text), game_shelf_private.draw_notice(uuid) TO game_shelf_app;
