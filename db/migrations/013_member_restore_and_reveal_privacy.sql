-- 013: restoring removed members, and reveal privacy for organizers.
--
-- 1. Administrators restore a member removed by admin_remove_member (012): admin_restore_member
--    clears memberships.left_at, so the same club user, with all their history, shelves and room,
--    is a current member again. If removal unlinked their Google identity, they also need a sign-in
--    link: either the existing admin_link_member (a verified account that has signed in), or a
--    single-use invitation tied to that club user (admin_create_member_invitation). Accepting such
--    an invitation links the signed-in Google account to the existing user instead of creating a
--    new one, and rejoins them if they are still a former member.
-- 2. Organizers no longer read the club's assignments before the reveal. assignment_read (008)
--    let them read every assignment at any time; now everyone, organizers included, reads
--    assignments only once their draw is revealed (organizers: the club's; members: their own).
--    The organizer's draw needs the club's pairing history after the deadline, which it read
--    through recent_pairings under that policy; draw_pairing_history (010) now also serves the
--    club's organizers for a draw that has not been run, after its deadline.

-- 1. Restoring members -------------------------------------------------------------------------

-- An invitation for one existing club user (current or former) who has no Google identity linked.
-- NULL for ordinary invitations. The runtime can neither read nor write it (column grants, 004).
ALTER TABLE game_shelf.invitations ADD COLUMN for_user_id uuid;
ALTER TABLE game_shelf.invitations ADD CONSTRAINT invitations_for_user_fkey
  FOREIGN KEY (club_id, for_user_id) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE;

-- Ends a removal: the membership is current again, with its role, join date and history. Returns
-- whether the member has a linked Google identity (they kept it if they belong to another club);
-- if not, they can't sign in until an administrator links an account or they accept a sign-in
-- link from admin_create_member_invitation. They don't rejoin draws or get revoked invitations back.
-- Refuses a member who is already current.
CREATE FUNCTION game_shelf_private.admin_restore_member(session_token text, target_club uuid, member_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE existing game_shelf.memberships;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT * INTO existing FROM game_shelf.memberships WHERE club_id = target_club AND user_id = member_id FOR UPDATE;
  IF existing.user_id IS NULL THEN RAISE EXCEPTION 'That former member was not found.' USING ERRCODE = 'P0002'; END IF;
  IF existing.left_at IS NULL THEN
    RAISE EXCEPTION 'They are already a current member of this club.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.memberships SET left_at = NULL WHERE club_id = target_club AND user_id = member_id;
  RETURN EXISTS (SELECT FROM game_shelf_private.identities WHERE provider = 'google' AND user_id = member_id);
END $$;

-- A single-use sign-in link for one club user without a linked Google identity: a restored
-- member, a former member (accepting also restores them) or one created on the admin desk. The
-- app generates the token and passes only its hash. It joins with the membership's role.
CREATE FUNCTION game_shelf_private.admin_create_member_invitation(
  session_token text, target_club uuid, member_id uuid, invitation_hash text, valid_days integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE existing game_shelf.memberships; invitation_id uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF valid_days IS NULL OR valid_days NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Invitations last between 1 and 30 days.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO existing FROM game_shelf.memberships WHERE club_id = target_club AND user_id = member_id;
  IF existing.user_id IS NULL THEN RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT FROM game_shelf_private.identities WHERE provider = 'google' AND user_id = member_id) THEN
    RAISE EXCEPTION 'They already have a linked Google account.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO game_shelf.invitations (club_id, token_hash, role, expires_at, for_user_id)
    VALUES (target_club, invitation_hash, existing.role, now() + make_interval(days => valid_days), member_id)
    RETURNING id INTO invitation_id;
  RETURN invitation_id;
END $$;

-- As in 012, plus invitations for one club user (for_user_id): the signed-in Google account is
-- linked to that existing user, so their history stays under the same record, and their
-- membership becomes current again. Refused ('wrong_account') when the account is already linked
-- to a different club user, or the user has meanwhile been linked to a different account.
CREATE OR REPLACE FUNCTION game_shelf_private.accept_invitation(session_token text, invitation_hash text, member_platforms text[])
RETURNS TABLE (status text, club_id uuid, user_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  who record; invite game_shelf.invitations; member uuid; linked text; words text[]; name text;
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

  IF invite.for_user_id IS NOT NULL THEN
    -- Serializes with admin_link_member and other acceptances for this user.
    PERFORM FROM game_shelf.users u WHERE u.id = invite.for_user_id FOR UPDATE;
    SELECT i.subject INTO linked FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.user_id = invite.for_user_id;
    IF (member IS NOT NULL AND member <> invite.for_user_id) OR (linked IS NOT NULL AND linked <> who.subject) THEN
      RETURN QUERY SELECT 'wrong_account'::text, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    IF linked IS NULL THEN
      INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', who.subject, invite.for_user_id);
    END IF;
    UPDATE game_shelf.memberships m SET left_at = NULL, role = invite.role
      WHERE m.club_id = invite.club_id AND m.user_id = invite.for_user_id;
    UPDATE game_shelf.invitations SET accepted_by = invite.for_user_id, accepted_at = now() WHERE id = invite.id;
    RETURN QUERY SELECT 'accepted'::text, invite.club_id, invite.for_user_id; RETURN;
  END IF;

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

-- As in 012, and also revokes pending sign-in links for the removed member themselves.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_remove_member(session_token text, target_club uuid, member_id uuid) RETURNS uuid[]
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
  WHERE club_id = target_club AND (created_by = member_id OR for_user_id = member_id)
    AND accepted_at IS NULL AND revoked_at IS NULL;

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

-- Admin desk: as in 012, plus former members (for Restore) and which invitations are sign-in
-- links for one member.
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
    'formerMembers', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'clubId', m.club_id, 'displayName', u.display_name, 'initials', u.initials,
      'platforms', u.platforms, 'role', m.role, 'joinedAt', m.joined_at, 'leftAt', m.left_at,
      'accountId', i.subject, 'email', au.email
    ) ORDER BY m.left_at DESC, u.display_name, u.id)
      FROM game_shelf.memberships m
      JOIN game_shelf.users u ON u.id = m.user_id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"
      WHERE m.left_at IS NOT NULL), '[]'::jsonb),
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
      'acceptedBy', v.accepted_by, 'acceptedAt', v.accepted_at, 'revokedAt', v.revoked_at, 'forUserId', v.for_user_id
    ) ORDER BY v.created_at DESC) FROM (SELECT * FROM game_shelf.invitations ORDER BY created_at DESC LIMIT 50) v), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.admin_restore_member(text, uuid, uuid),
  game_shelf_private.admin_create_member_invitation(text, uuid, uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.admin_restore_member(text, uuid, uuid),
  game_shelf_private.admin_create_member_invitation(text, uuid, uuid, text, integer) TO game_shelf_app;

-- 2. Reveal privacy for organizers -------------------------------------------------------------

-- Before: organizers read all of the club's assignments at any time. Now nobody reads an
-- assignment before its draw is revealed. Afterwards members read their own and organizers the
-- club's, as before. Past months still go through past_assignments (011); the draw, swaps,
-- reviews and the admin desk's counts run as definer functions or triggers.
DROP POLICY assignment_read ON game_shelf.assignments;
CREATE POLICY assignment_read ON game_shelf.assignments FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id) AND game_shelf_private.draw_revealed(draw_id)
  AND (recipient_id = game_shelf_private.actor() OR game_shelf_private.is_organizer(club_id)));

-- As in 010, and also for the club's organizers while the draw has not been run, after its
-- deadline: the organizer's draw (drawType) reads the club's pairing history here, because
-- recent_pairings no longer shows them unrevealed draws. Still only between current participants,
-- never stored or returned by the server.
CREATE OR REPLACE FUNCTION game_shelf_private.draw_pairing_history(target_draw uuid)
RETURNS TABLE (recipient_id uuid, contributor_id uuid, rounds_ago integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF NOT EXISTS (SELECT FROM game_shelf.draws d WHERE d.id = target_draw AND game_shelf_private.is_member(d.club_id)) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) AND NOT EXISTS (SELECT FROM game_shelf.draws d
    WHERE d.id = target_draw AND d.status = 'open' AND game_shelf_private.is_organizer(d.club_id)) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT h.recipient_id, h.contributor_id, h.rounds_ago FROM game_shelf.recent_pairings h
  WHERE h.draw_id = target_draw
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = target_draw AND p.user_id = h.recipient_id)
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = target_draw AND p.user_id = h.contributor_id);
END $$;
