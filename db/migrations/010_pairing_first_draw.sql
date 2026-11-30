-- Pairing-first communal shelves.
--
-- The server now chooses each draw's recipient→contributor pairing before its communal shelf:
-- the pairing that repeats the fewest recent pairings, and then picks in which every contributor's
-- share holds something their recipient can receive. Building the shelf therefore needs the club's
-- pairing history for that media type, but shelves are rebuilt when any member joins, leaves or
-- changes their shelf, and the recent_pairings view only shows members their own revealed pairings.
--
-- This function gives the server that history for one open draw, only between its current
-- participants, and only to members of its club. The server uses it to shape the shelf and never
-- stores or returns it; the pairing itself is not stored either. The organizer's draw chooses the
-- pairing again from the picks (drawType, with the same history from recent_pairings), so who gets
-- whose media stays secret until the reveal exactly as before.

CREATE FUNCTION game_shelf_private.draw_pairing_history(target_draw uuid)
RETURNS TABLE (recipient_id uuid, contributor_id uuid, rounds_ago integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF NOT EXISTS (SELECT FROM game_shelf.draws d WHERE d.id = target_draw AND game_shelf_private.is_member(d.club_id)) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN RETURN; END IF;
  RETURN QUERY
  SELECT h.recipient_id, h.contributor_id, h.rounds_ago FROM game_shelf.recent_pairings h
  WHERE h.draw_id = target_draw
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = target_draw AND p.user_id = h.recipient_id)
    AND EXISTS (SELECT FROM game_shelf.draw_participants p WHERE p.draw_id = target_draw AND p.user_id = h.contributor_id);
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.draw_pairing_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.draw_pairing_history(uuid) TO game_shelf_app;
