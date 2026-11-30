-- 012: member management.
--
-- 1. Members change their own platforms (set_own_platforms). The server re-selects the communal
--    shelf of every open game draw they are in, in the same transaction.
-- 2. Administrators remove a member from a club (admin_remove_member). Removal is soft: the
--    membership row stays, marked left_at, because draws, assignments, picks and reviews from
--    earlier months reference it and Past months must still read correctly. Every access helper
--    now treats a left membership as no membership, so a removed member loses all access at once.
-- 3. The server can re-select an open draw's communal shelf for an administrator, who need not be
--    a member of the club (admin_draw_inputs, admin_replace_draw_picks, admin_member_open_draws).

ALTER TABLE game_shelf.memberships ADD COLUMN left_at timestamptz;
CREATE INDEX memberships_active_idx ON game_shelf.memberships(club_id, user_id) WHERE left_at IS NULL;

-- Access helpers: only current memberships count -------------------------------------------------

CREATE OR REPLACE FUNCTION game_shelf_private.is_member(target_club uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.memberships
    WHERE club_id = target_club AND user_id = game_shelf_private.actor() AND left_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION game_shelf_private.is_organizer(target_club uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.memberships
    WHERE club_id = target_club AND user_id = game_shelf_private.actor() AND role = 'organizer' AND left_at IS NULL);
$$;

-- Current members can still read a former member's name, so earlier months keep their names.
CREATE OR REPLACE FUNCTION game_shelf_private.shares_club(target_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT target_user = game_shelf_private.actor() OR EXISTS (
    SELECT FROM game_shelf.memberships own JOIN game_shelf.memberships other USING (club_id)
    WHERE own.user_id = game_shelf_private.actor() AND own.left_at IS NULL AND other.user_id = target_user
  );
$$;

CREATE OR REPLACE FUNCTION game_shelf_private.session_member(session_token text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.user_id FROM game_shelf_private.session_identity(session_token) s
  JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = s.subject
  WHERE EXISTS (SELECT FROM game_shelf.memberships m WHERE m.user_id = i.user_id AND m.left_at IS NULL);
$$;

-- As in 004, except that an identity whose membership of this club has ended joins again with
-- the same club user (and history) instead of being told it is already a member.
CREATE OR REPLACE FUNCTION game_shelf_private.accept_invitation(session_token text, invitation_hash text, member_platforms text[])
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
  SELECT * INTO invite FROM game_shelf.invitations WHERE token_hash = invitation_hash FOR UPDATE;
  IF invite.id IS NULL OR invite.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  SELECT i.user_id INTO member FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who.subject;
  IF member IS NOT NULL AND EXISTS (SELECT FROM game_shelf.memberships m
    WHERE m.club_id = invite.club_id AND m.user_id = member AND m.left_at IS NULL) THEN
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
  INSERT INTO game_shelf.memberships AS m (club_id, user_id, role) VALUES (invite.club_id, member, invite.role)
  ON CONFLICT ON CONSTRAINT memberships_pkey DO UPDATE SET left_at = NULL, role = EXCLUDED.role, joined_at = now();
  UPDATE game_shelf.invitations SET accepted_by = member, accepted_at = now() WHERE id = invite.id;
  RETURN QUERY SELECT 'accepted'::text, invite.club_id, member;
END $$;

-- As in 008, except that a removed member's participation can be taken out of a draw that has not
-- been run yet, even after its deadline. Only admin_remove_member marks a membership left.
CREATE OR REPLACE FUNCTION game_shelf_private.guard_draw_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; target uuid; removed boolean := false;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.draw_id ELSE NEW.draw_id END;
  SELECT * INTO d FROM game_shelf.draws WHERE id = target FOR UPDATE;
  IF NOT game_shelf_private.draw_open(target) THEN
    IF TG_OP = 'DELETE' AND d.status = 'open' THEN
      removed := EXISTS (SELECT FROM game_shelf.memberships m
        WHERE m.club_id = OLD.club_id AND m.user_id = OLD.user_id AND m.left_at IS NOT NULL);
    END IF;
    IF NOT removed THEN
      RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT FROM game_shelf.memberships m
    WHERE m.club_id = d.club_id AND m.user_id = NEW.user_id AND m.left_at IS NULL) THEN
    RAISE EXCEPTION 'Only current club members can join a draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT FROM game_shelf.shelf_items
    WHERE club_id = d.club_id AND owner_id = NEW.user_id AND media_type = d.media_type) THEN
    RAISE EXCEPTION 'Put something on this shelf in your room before joining its draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

-- Communal shelves: one checked writer for members and administrators -----------------------------

-- The body of 008's replace_draw_picks: the fairness checks and the write. The caller has locked
-- the draw and decided who may write it. Not executable by the runtime.
CREATE FUNCTION game_shelf_private.apply_draw_picks(target_draw uuid, item_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; fair boolean;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw;
  item_ids := coalesce(item_ids, '{}');
  IF cardinality(item_ids) <> (SELECT count(DISTINCT id) FROM unnest(item_ids) i(id)) THEN
    RAISE EXCEPTION 'Each item can be on the communal shelf once.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(item_ids) i(id)
    LEFT JOIN game_shelf.shelf_items s ON s.id = i.id AND s.club_id = d.club_id AND s.media_type = d.media_type
    LEFT JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = s.owner_id
    WHERE p.user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'The communal shelf can only hold participants’ own items.' USING ERRCODE = '23514';
  END IF;
  WITH sizes AS (
    SELECT p.user_id, count(s.id)::integer AS size FROM game_shelf.draw_participants p
    LEFT JOIN game_shelf.shelf_items s ON s.club_id = d.club_id AND s.owner_id = p.user_id AND s.media_type = d.media_type
    WHERE p.draw_id = d.id GROUP BY p.user_id
  ), counts AS (
    SELECT s.owner_id AS user_id, count(*)::integer AS n FROM unnest(item_ids) i(id)
    JOIN game_shelf.shelf_items s ON s.id = i.id GROUP BY s.owner_id
  ), shares AS (
    SELECT z.size, coalesce(c.n, 0) AS n, least(d.per_member, z.size) AS base
    FROM sizes z LEFT JOIN counts c USING (user_id)
  )
  SELECT coalesce(
    bool_and(n >= base AND n <= size)
      AND sum(n) = least(d.per_member::bigint * count(*), sum(size))
      AND bool_and(n >= size OR n - base >= (SELECT max(n - base) FROM shares) - 1),
    cardinality(item_ids) = 0)
  INTO fair FROM shares;
  IF NOT fair THEN
    RAISE EXCEPTION 'Every participant must contribute a fair share to the communal shelf.' USING ERRCODE = '23514';
  END IF;
  DELETE FROM game_shelf.draw_picks WHERE draw_id = d.id;
  INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, shelf_item_id, position, media_type, title,
    normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
  SELECT d.id, s.club_id, s.owner_id, s.id, i.position::integer, s.media_type, s.title,
    s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
  FROM unnest(item_ids) WITH ORDINALITY i(id, position) JOIN game_shelf.shelf_items s ON s.id = i.id;
END $$;

-- Members: unchanged behaviour (008), now through apply_draw_picks.
CREATE OR REPLACE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  PERFORM game_shelf_private.apply_draw_picks(target_draw, item_ids);
END $$;

-- Administrators: any draw that has not been run, even after its deadline, because removing a
-- member or editing their platforms must leave the draw runnable.
CREATE FUNCTION game_shelf_private.admin_replace_draw_picks(session_token text, target_draw uuid, item_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'That draw was not found.' USING ERRCODE = 'P0002'; END IF;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  PERFORM game_shelf_private.apply_draw_picks(target_draw, item_ids);
END $$;

-- What the server's shelf builder (selectCommunalShelf) needs for one draw, for an administrator:
-- the same participants, their own items of this media type, consumed titles and pairing history
-- that reselect() reads under a member's row-level security. Locks the draw.
CREATE FUNCTION game_shelf_private.admin_draw_inputs(session_token text, target_draw uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; result jsonb;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'That draw was not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT jsonb_build_object(
    'open', d.status = 'open', 'mediaType', d.media_type, 'perMember', d.per_member,
    'historyRounds', (SELECT c.pairing_history_rounds FROM game_shelf.clubs c WHERE c.id = d.club_id),
    'participants', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.display_name, 'initials', u.initials,
      'platforms', u.platforms) ORDER BY p.joined_at, u.id)
      FROM game_shelf.draw_participants p JOIN game_shelf.users u ON u.id = p.user_id WHERE p.draw_id = d.id), '[]'::jsonb),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'ownerId', s.owner_id, 'title', s.title, 'creator', s.creator,
      'platforms', s.platforms, 'hours', s.hours) ORDER BY s.created_at, s.id)
      FROM game_shelf.shelf_items s JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = s.owner_id
      WHERE s.club_id = d.club_id AND s.media_type = d.media_type), '[]'::jsonb),
    'consumed', COALESCE((SELECT jsonb_agg(jsonb_build_object('memberId', c.member_id, 'title', c.normalized_title))
      FROM game_shelf.consumed_items c JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = c.member_id
      WHERE c.club_id = d.club_id AND c.media_type = d.media_type), '[]'::jsonb),
    'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('recipientId', h.recipient_id, 'contributorId', h.contributor_id,
      'roundsAgo', h.rounds_ago))
      FROM game_shelf.recent_pairings h WHERE h.draw_id = d.id
        AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = d.id AND p.user_id = h.recipient_id)
        AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = d.id AND p.user_id = h.contributor_id)), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

-- The not-yet-run game draws a member takes part in: an admin's platform edit re-selects these.
CREATE FUNCTION game_shelf_private.admin_member_open_draws(session_token text, member_id uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  RETURN COALESCE((SELECT array_agg(d.id ORDER BY d.id) FROM game_shelf.draws d
    JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = member_id
    WHERE d.media_type = 'game' AND d.status = 'open'), '{}');
END $$;

-- 1. A member's own platforms ------------------------------------------------------------------

-- Sets the caller's platforms (one to four, de-duplicated). Refused while the caller is in a game
-- draw whose deadline has passed but which hasn't been run: its communal shelf can no longer be
-- re-selected, and the draw was built for their old platforms. Locks the caller's open game draws,
-- so a concurrent draw sees either the old platforms with the old shelf or the new ones with the
-- re-selected shelf. The server re-selects those shelves in the same transaction.
CREATE FUNCTION game_shelf_private.set_own_platforms(member_platforms text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := game_shelf_private.actor(); chosen text[];
BEGIN
  IF me IS NULL OR NOT EXISTS (SELECT FROM game_shelf.memberships WHERE user_id = me AND left_at IS NULL) THEN
    RAISE EXCEPTION 'You are not a member of this club.' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(p ORDER BY array_position(ARRAY['PC', 'Switch', 'PlayStation', 'Xbox'], p)) INTO chosen
  FROM (SELECT DISTINCT p FROM unnest(coalesce(member_platforms, '{}')) p) platforms;
  IF chosen IS NULL THEN RAISE EXCEPTION 'Choose at least one platform.' USING ERRCODE = '23514'; END IF;
  IF NOT chosen <@ ARRAY['PC', 'Switch', 'PlayStation', 'Xbox'] THEN
    RAISE EXCEPTION 'Choose valid platforms.' USING ERRCODE = '23514';
  END IF;
  PERFORM FROM game_shelf.draws d WHERE d.media_type = 'game' AND d.status = 'open'
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = d.id AND p.user_id = me)
  ORDER BY d.id FOR UPDATE;
  IF EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = me
    WHERE d.media_type = 'game' AND d.status = 'open' AND NOT game_shelf_private.draw_open(d.id)) THEN
    RAISE EXCEPTION 'Your platforms are locked until this month’s game draw has been run.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.users SET platforms = chosen WHERE id = me;
END $$;

-- 2. Removing a member -----------------------------------------------------------------------

-- Ends a member's membership of a club. The membership row stays, marked left_at, with their
-- user row, earlier draws' participation, picks, assignments, notes and reviews, so Past months
-- still reads correctly; current members still see their name. Everything else stops:
--   * is_member, is_organizer and session_member ignore a left membership, so every policy,
--     view and definer function refuses them, and their sessions resolve to no member;
--   * their Google identity is unlinked unless they still belong to another club;
--   * pending invitations they created for this club are revoked;
--   * they leave this club's draws that have not been run, which takes their picks off those
--     communal shelves. Returns those draws: the server re-selects them (admin_draw_inputs and
--     admin_replace_draw_picks) in the same transaction.
-- Their own shelves and room design stay in the database, hidden from the club, so an owner can
-- undo a mistaken removal. Refuses removing yourself, or the club's last organizer.
CREATE FUNCTION game_shelf_private.admin_remove_member(session_token text, target_club uuid, member_id uuid) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE who text; existing game_shelf.memberships; affected uuid[];
BEGIN
  who := game_shelf_private.require_admin(session_token);
  -- Serializes removals and role changes in this club, for the last-organizer check.
  PERFORM FROM game_shelf.memberships WHERE club_id = target_club AND left_at IS NULL ORDER BY user_id FOR UPDATE;
  SELECT * INTO existing FROM game_shelf.memberships WHERE club_id = target_club AND user_id = member_id AND left_at IS NULL;
  IF existing.user_id IS NULL THEN RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT FROM game_shelf_private.identities WHERE provider = 'google' AND subject = who AND user_id = member_id) THEN
    RAISE EXCEPTION 'You can’t remove yourself from the club.' USING ERRCODE = '23514';
  END IF;
  IF existing.role = 'organizer' AND (SELECT count(*) FROM game_shelf.memberships
    WHERE club_id = target_club AND role = 'organizer' AND left_at IS NULL) <= 1 THEN
    RAISE EXCEPTION 'A club must keep at least one organizer.' USING ERRCODE = '23514';
  END IF;

  UPDATE game_shelf.memberships SET left_at = now() WHERE club_id = target_club AND user_id = member_id;
  UPDATE game_shelf.invitations SET revoked_at = now()
  WHERE club_id = target_club AND created_by = member_id AND accepted_at IS NULL AND revoked_at IS NULL;

  SELECT array_agg(d.id ORDER BY d.id) INTO affected FROM game_shelf.draws d
  WHERE d.club_id = target_club AND d.status = 'open'
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = d.id AND p.user_id = member_id);
  affected := coalesce(affected, '{}');
  PERFORM FROM game_shelf.draws WHERE id = ANY(affected) ORDER BY id FOR UPDATE;
  DELETE FROM game_shelf.draw_participants WHERE user_id = member_id AND draw_id = ANY(affected);

  DELETE FROM game_shelf_private.identities i WHERE i.user_id = member_id
    AND NOT EXISTS (SELECT FROM game_shelf.memberships m WHERE m.user_id = member_id AND m.left_at IS NULL);
  RETURN affected;
END $$;

-- 007's member editor: only current members, and only current organizers count.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_update_member(
  session_token text, target_club uuid, member_id uuid, member_name text, member_initials text, member_platforms text[], member_role text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE existing_role text;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  PERFORM FROM game_shelf.memberships WHERE club_id = target_club AND left_at IS NULL ORDER BY user_id FOR UPDATE;
  SELECT role INTO existing_role FROM game_shelf.memberships WHERE club_id = target_club AND user_id = member_id AND left_at IS NULL;
  IF existing_role IS NULL THEN RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002'; END IF;
  IF existing_role = 'organizer' AND member_role <> 'organizer' AND
    (SELECT count(*) FROM game_shelf.memberships WHERE club_id = target_club AND role = 'organizer' AND left_at IS NULL) <= 1 THEN
    RAISE EXCEPTION 'A club must keep at least one organizer.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.users SET display_name = btrim(member_name), initials = upper(btrim(member_initials)), platforms = member_platforms
    WHERE id = member_id;
  UPDATE game_shelf.memberships SET role = member_role WHERE club_id = target_club AND user_id = member_id;
END $$;

-- Admin desk: as in 008, listing current members only, and marking the administrator's own row.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_snapshot(session_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; who text;
BEGIN
  who := game_shelf_private.require_admin(session_token);
  SELECT jsonb_build_object(
    'clubs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'createdAt', c.created_at,
      'memberCount', (SELECT count(*) FROM game_shelf.memberships m WHERE m.club_id = c.id AND m.left_at IS NULL)
    ) ORDER BY c.created_at, c.id) FROM game_shelf.clubs c), '[]'::jsonb),
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'clubId', m.club_id, 'displayName', u.display_name, 'initials', u.initials,
      'platforms', u.platforms, 'role', m.role, 'joinedAt', m.joined_at,
      'accountId', i.subject, 'email', au.email, 'isSelf', i.subject IS NOT DISTINCT FROM who
    ) ORDER BY m.joined_at, u.display_name, u.id)
      FROM game_shelf.memberships m
      JOIN game_shelf.users u ON u.id = m.user_id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"
      WHERE m.left_at IS NULL), '[]'::jsonb),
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

REVOKE ALL ON FUNCTION game_shelf_private.apply_draw_picks(uuid, uuid[]),
  game_shelf_private.admin_replace_draw_picks(text, uuid, uuid[]), game_shelf_private.admin_draw_inputs(text, uuid),
  game_shelf_private.admin_member_open_draws(text, uuid), game_shelf_private.set_own_platforms(text[]),
  game_shelf_private.admin_remove_member(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.admin_replace_draw_picks(text, uuid, uuid[]),
  game_shelf_private.admin_draw_inputs(text, uuid), game_shelf_private.admin_member_open_draws(text, uuid),
  game_shelf_private.set_own_platforms(text[]), game_shelf_private.admin_remove_member(text, uuid, uuid) TO game_shelf_app;
