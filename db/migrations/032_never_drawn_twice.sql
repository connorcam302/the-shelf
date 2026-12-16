-- 032: nobody is drawn a title they've been drawn before.
--
-- Until now a member was only kept from a title they had rejected as already had (consumed_items,
-- written by reject_assignment). Items stay on their owner's shelf after a draw, so the same album
-- or film could land on the next communal shelf and be drawn to the same person again.
--
-- has_had(club, member, media type, title) is now the single rule: the title is in consumed_items,
-- or it is the current title of one of the member's assignments from an earlier draw of that type
-- in that club. A title swapped away by reject_assignment is already in consumed_items. The
-- assignment guard and reject_assignment use it, and the app reads the same list through
-- had_titles(draw) for the draw's participants when it selects the communal shelf and draws.
--
-- had_titles bypasses row-level security, because a wrapped draw (026) is hidden from the club,
-- organizers included. It only answers for an open draw's own participants, to a member of its
-- club, and it gives titles alone: never which draw, whose shelf, or when. The app never sends the
-- list to a browser; it only rules titles out of the shelf and the draw.

CREATE FUNCTION game_shelf_private.has_had(target_club uuid, member uuid, kind text, title text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.consumed_items c WHERE c.club_id = target_club AND c.member_id = member
      AND c.media_type = kind AND c.normalized_title = title)
    OR EXISTS (SELECT FROM game_shelf.assignments a JOIN game_shelf.draws d ON d.id = a.draw_id
      WHERE a.club_id = target_club AND a.recipient_id = member AND d.media_type = kind AND a.normalized_title = title);
$$;

CREATE FUNCTION game_shelf_private.had_titles(target_draw uuid)
RETURNS TABLE (member_id uuid, normalized_title text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'open' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT c.member_id, c.normalized_title FROM game_shelf.consumed_items c
    JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = c.member_id
    WHERE c.club_id = d.club_id AND c.media_type = d.media_type
    UNION
    SELECT a.recipient_id, a.normalized_title FROM game_shelf.assignments a
    JOIN game_shelf.draws earlier ON earlier.id = a.draw_id
    JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = a.recipient_id
    WHERE a.club_id = d.club_id AND earlier.media_type = d.media_type AND a.draw_id <> d.id;
END $$;

-- As 012, with has_had in place of consumed_items alone.
CREATE OR REPLACE FUNCTION game_shelf_private.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; p game_shelf.draw_picks;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = NEW.draw_id FOR UPDATE;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'This draw has already been saved.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO p FROM game_shelf.draw_picks WHERE id = NEW.pick_id;
  IF NEW.round_id IS DISTINCT FROM d.round_id THEN
    RAISE EXCEPTION 'An assignment must belong to its draw’s round.' USING ERRCODE = '23514';
  END IF;
  IF d.media_type = 'game' AND NOT EXISTS (
    SELECT FROM game_shelf.users u WHERE u.id = NEW.recipient_id AND u.platforms && p.platforms
  ) THEN
    RAISE EXCEPTION 'The assigned game is incompatible with the recipient.' USING ERRCODE = '23514';
  END IF;
  IF game_shelf_private.has_had(d.club_id, NEW.recipient_id, d.media_type, p.normalized_title) THEN
    RAISE EXCEPTION 'The recipient has already had that title.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- As 016, with has_had in place of consumed_items alone. The assignment being swapped is the
-- recipient's own, but its title is the one being replaced, which is already ruled out.
CREATE OR REPLACE FUNCTION game_shelf_private.reject_assignment(target_assignment uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE a game_shelf.assignments; d game_shelf.draws; old_pick game_shelf.draw_picks; recipient_platforms text[];
  new_pick uuid; new_item uuid; new_title text; next_position integer;
BEGIN
  SELECT * INTO a FROM game_shelf.assignments WHERE id = target_assignment FOR UPDATE;
  IF a.id IS NULL OR a.recipient_id IS DISTINCT FROM game_shelf_private.actor() OR NOT game_shelf_private.is_member(a.club_id) THEN
    RAISE EXCEPTION 'Your assignment is unavailable.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM game_shelf.draws WHERE id = a.draw_id FOR UPDATE;
  IF d.status <> 'drawn' OR NOT game_shelf_private.draw_revealed(d.id) THEN
    RAISE EXCEPTION 'You can swap an assignment until the next draw of its kind starts.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO old_pick FROM game_shelf.draw_picks WHERE id = a.pick_id;
  SELECT platforms INTO recipient_platforms FROM game_shelf.users WHERE id = a.recipient_id;
  SELECT p.id, p.normalized_title INTO new_pick, new_title FROM game_shelf.draw_picks p
  WHERE p.draw_id = d.id AND p.contributor_id = a.contributor_id AND p.id <> a.pick_id
    AND p.normalized_title <> old_pick.normalized_title
    AND NOT EXISTS (SELECT FROM game_shelf.assignments x WHERE x.draw_id = d.id AND x.normalized_title = p.normalized_title)
    AND NOT game_shelf_private.has_had(a.club_id, a.recipient_id, d.media_type, p.normalized_title)
    AND (d.media_type <> 'game' OR p.platforms && recipient_platforms)
  ORDER BY random() LIMIT 1;
  IF new_pick IS NULL THEN
    SELECT s.id, s.normalized_title INTO new_item, new_title FROM game_shelf.shelf_items s
    WHERE s.owner_id = a.contributor_id AND s.media_type = d.media_type
      AND s.normalized_title <> old_pick.normalized_title
      AND NOT EXISTS (SELECT FROM game_shelf.draw_picks p WHERE p.draw_id = d.id AND p.contributor_id = a.contributor_id
        AND (p.shelf_item_id = s.id OR p.normalized_title = s.normalized_title))
      AND NOT EXISTS (SELECT FROM game_shelf.assignments x WHERE x.draw_id = d.id AND x.normalized_title = s.normalized_title)
      AND NOT game_shelf_private.has_had(a.club_id, a.recipient_id, d.media_type, s.normalized_title)
      AND (d.media_type <> 'game' OR s.platforms && recipient_platforms)
    ORDER BY random() LIMIT 1;
    IF new_item IS NULL THEN
      RAISE EXCEPTION 'There’s nothing else from them you haven’t already had.' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(max(position), 0) + 1 INTO next_position FROM game_shelf.draw_picks WHERE draw_id = d.id;
    INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, shelf_item_id, replacement, position, media_type, title,
      normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
    SELECT d.id, d.club_id, s.owner_id, s.id, true, next_position, s.media_type, s.title,
      s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
    FROM game_shelf.shelf_items s WHERE s.id = new_item
    RETURNING id INTO new_pick;
  END IF;
  INSERT INTO game_shelf.consumed_items (club_id, member_id, media_type, normalized_title, title, assignment_id)
  VALUES (a.club_id, a.recipient_id, d.media_type, old_pick.normalized_title, old_pick.title, a.id)
  ON CONFLICT (club_id, member_id, media_type, normalized_title) DO NOTHING;
  UPDATE game_shelf.assignments SET pick_id = new_pick, normalized_title = new_title, progress = 'Not started' WHERE id = a.id;
  RETURN new_pick;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.has_had(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION game_shelf_private.had_titles(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.had_titles(uuid) TO game_shelf_app;
