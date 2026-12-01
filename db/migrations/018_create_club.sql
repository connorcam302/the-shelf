-- 018: anyone signed in who isn't in a club yet can start one and becomes its organizer.
--
-- Until now clubs came only from the owner-run bootstrap (db:invite-organizer). The runtime still
-- can't insert clubs or memberships directly: create_club resolves the person from the verified
-- session (as session_person does), refuses anyone who already belongs to a club, and creates the
-- club and the organizer membership together. Members still join only by invitation.

CREATE FUNCTION game_shelf_private.create_club(session_token text, club_name text, member_platforms text[])
RETURNS TABLE (status text, club_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE person uuid; name text; club uuid;
BEGIN
  person := game_shelf_private.session_person(session_token);
  IF person IS NULL THEN RETURN QUERY SELECT 'unauthenticated'::text, NULL::uuid; RETURN; END IF;
  name := btrim(regexp_replace(coalesce(club_name, ''), '[[:cntrl:]]', '', 'g'));
  IF length(name) NOT BETWEEN 1 AND 100 THEN RETURN QUERY SELECT 'invalid_name'::text, NULL::uuid; RETURN; END IF;
  -- Serialize one person's club creation, so a double submit can't make two clubs.
  PERFORM pg_advisory_xact_lock(hashtextextended('create-club:' || person::text, 18));
  SELECT m.club_id INTO club FROM game_shelf.memberships m WHERE m.user_id = person ORDER BY m.joined_at, m.club_id LIMIT 1;
  IF club IS NOT NULL THEN RETURN QUERY SELECT 'already_member'::text, club; RETURN; END IF;
  IF cardinality(member_platforms) > 0 THEN
    UPDATE game_shelf.users SET platforms = member_platforms WHERE id = person;
  END IF;
  INSERT INTO game_shelf.clubs (name) VALUES (name) RETURNING id INTO club;
  INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES (club, person, 'organizer');
  RETURN QUERY SELECT 'created'::text, club;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.create_club(text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.create_club(text, text, text[]) TO game_shelf_app;
