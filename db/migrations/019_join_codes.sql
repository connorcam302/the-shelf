-- 019: each club has one permanent join code that anyone signed in can use, as often as needed.
--
-- Single-use, expiring member invitations from organizers made inviting a group slow, so clubs
-- now have a join code instead: eight characters from an alphabet without 0, O, 1 or I, shown as
-- XXXX-XXXX and shared as a /join#CODE link or typed in. Organizers can read their club's code
-- and replace it (which stops the old code and every link carrying it). join_club resolves the
-- person from the verified session, as create_club (018) does, and refuses anyone already in a
-- club. The runtime still cannot write codes or memberships directly.
--
-- Owner-issued invitations (004, 007) stay: the bootstrap script and the admin desk still use
-- them, including for organizer roles.

CREATE FUNCTION game_shelf_private.new_join_code() RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  -- gen_random_uuid() is cryptographically random apart from its version and variant bits,
  -- which sit in bytes 6 and 8; 32 symbols use five bits of each other byte, without bias.
  bytes bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  code text := '';
  i integer;
BEGIN
  FOREACH i IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 10, 11] LOOP
    code := code || substr(alphabet, (get_byte(bytes, i) & 31) + 1, 1);
  END LOOP;
  RETURN code;
END $$;

CREATE TABLE game_shelf.club_join_codes (
  club_id uuid PRIMARY KEY REFERENCES game_shelf.clubs(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE DEFAULT game_shelf_private.new_join_code()
    CHECK (code ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO game_shelf.club_join_codes (club_id) SELECT id FROM game_shelf.clubs;

-- Every new club gets a code, however it was created (create_club, bootstrap, admin, seed).
CREATE FUNCTION game_shelf_private.add_join_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO game_shelf.club_join_codes (club_id) VALUES (NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER clubs_add_join_code AFTER INSERT ON game_shelf.clubs
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.add_join_code();

-- Organizers read their club's code. Nobody in the runtime can write it.
ALTER TABLE game_shelf.club_join_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY join_code_read ON game_shelf.club_join_codes FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_organizer(club_id));
GRANT SELECT ON game_shelf.club_join_codes TO game_shelf_app;

-- Organizer only: replaces the club's code, so the old one and its links stop working.
CREATE FUNCTION game_shelf_private.reset_join_code(target_club uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE fresh text;
BEGIN
  IF NOT game_shelf_private.is_organizer(target_club) THEN
    RAISE EXCEPTION 'Only an organizer can change the join code.' USING ERRCODE = '42501';
  END IF;
  UPDATE game_shelf.club_join_codes SET code = game_shelf_private.new_join_code(), updated_at = now()
    WHERE club_id = target_club RETURNING code INTO fresh;
  RETURN fresh;
END $$;

-- Joins the club with this code as a member, for the session's verified identity.
-- Returns joined, already_member, in_other_club, unauthenticated or invalid.
CREATE FUNCTION game_shelf_private.join_club(session_token text, join_code text, member_platforms text[])
RETURNS TABLE (status text, club_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE person uuid; club uuid; current_club uuid; normalized text;
BEGIN
  person := game_shelf_private.session_person(session_token);
  IF person IS NULL THEN RETURN QUERY SELECT 'unauthenticated'::text, NULL::uuid; RETURN; END IF;
  -- Accept the code however it was typed: any case, with spaces or dashes.
  normalized := upper(regexp_replace(coalesce(join_code, ''), '[^A-Za-z0-9]', '', 'g'));
  SELECT c.club_id INTO club FROM game_shelf.club_join_codes c WHERE c.code = normalized;
  IF club IS NULL THEN RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN; END IF;
  -- Serialize one person's joins (and club creation, 018), so they can't end up in two clubs.
  PERFORM pg_advisory_xact_lock(hashtextextended('create-club:' || person::text, 18));
  SELECT m.club_id INTO current_club FROM game_shelf.memberships m WHERE m.user_id = person ORDER BY m.joined_at, m.club_id LIMIT 1;
  IF current_club = club THEN RETURN QUERY SELECT 'already_member'::text, club; RETURN; END IF;
  IF current_club IS NOT NULL THEN RETURN QUERY SELECT 'in_other_club'::text, NULL::uuid; RETURN; END IF;
  IF cardinality(member_platforms) > 0 THEN
    UPDATE game_shelf.users SET platforms = member_platforms WHERE id = person;
  END IF;
  INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES (club, person, 'member');
  RETURN QUERY SELECT 'joined'::text, club;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.new_join_code(), game_shelf_private.add_join_code(),
  game_shelf_private.reset_join_code(uuid), game_shelf_private.join_club(text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.reset_join_code(uuid),
  game_shelf_private.join_club(text, text, text[]) TO game_shelf_app;

-- Organizers no longer create member invitations; owners and admins still can.
DROP POLICY invitation_create ON game_shelf.invitations;
REVOKE INSERT ON game_shelf.invitations FROM game_shelf_app;
