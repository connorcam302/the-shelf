-- 030: complete what you were drawn to be in the next draw, and choose whether to be put in it.
--
-- Until now everyone in a draw was carried into the next one of its type (013) and anyone could
-- join. Now someone who was drawn something in the latest started draw of a type can't be in the
-- next draw of that type until they've completed it: marked it Finished or Stopped. Anyone who
-- wasn't in that draw can join as before, so missing out lasts for one draw.
--
-- When a member completes their item, the app asks whether to put them in the next draw of
-- that type. Their answer is stored on the assignment (enrol_next). A new draw now starts with
-- only the people who completed the last one and said yes, rather than everyone from it. If the
-- next draw is already open when they say yes, the app puts them in straight away.
--
-- Starting a draw leaves out anyone in it who hasn't completed their last one: people who were in
-- an open draw before this migration, or who changed their progress back after joining.

ALTER TABLE game_shelf.assignments
  -- The recipient's answer to "put me in the next draw of this type?"; null until they're asked.
  ADD COLUMN enrol_next boolean;

-- The recipient answers (assignment_progress limits updates to them).
GRANT UPDATE (enrol_next) ON game_shelf.assignments TO game_shelf_app;

-- The latest draw of the same club and type that started before target_draw (or at all, if it
-- hasn't started), if any.
CREATE FUNCTION game_shelf_private.previous_started_draw(target_draw uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id FROM game_shelf.draws t
  JOIN game_shelf.draws p ON p.club_id = t.club_id AND p.media_type = t.media_type AND p.id <> t.id
    AND p.status IN ('drawn', 'archived') AND p.drawn_at < coalesce(t.drawn_at, 'infinity'::timestamptz)
  WHERE t.id = target_draw
  ORDER BY p.drawn_at DESC, p.id DESC LIMIT 1;
$$;

-- The member was drawn something in the previous started draw and hasn't completed it (Finished or Stopped).
CREATE FUNCTION game_shelf_private.unfinished_previous(target_draw uuid, member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.assignments a
    WHERE a.draw_id = game_shelf_private.previous_started_draw(target_draw) AND a.recipient_id = member
      AND a.progress NOT IN ('Finished', 'Stopped'));
$$;

REVOKE ALL ON FUNCTION game_shelf_private.previous_started_draw(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION game_shelf_private.unfinished_previous(uuid, uuid) FROM PUBLIC;
-- The app asks before joining, for a clear message. Tracking progress unwraps an assignment (026), so this
-- tells members nothing the club can't already see.
GRANT EXECUTE ON FUNCTION game_shelf_private.unfinished_previous(uuid, uuid) TO game_shelf_app;

-- As 016, and nobody can join a draw before completing what they were drawn in the last one.
CREATE OR REPLACE FUNCTION game_shelf_private.guard_draw_participant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; target uuid; minimum integer;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.draw_id ELSE NEW.draw_id END;
  SELECT * INTO d FROM game_shelf.draws WHERE id = target FOR UPDATE;
  IF NOT game_shelf_private.draw_open(target) THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT min_shelf_items INTO minimum FROM game_shelf.clubs WHERE id = d.club_id;
    IF (SELECT count(*) FROM game_shelf.shelf_items
      WHERE owner_id = NEW.user_id AND media_type = d.media_type) < minimum THEN
      RAISE EXCEPTION 'Put more on this shelf in your room before joining its draw.' USING ERRCODE = '23514';
    END IF;
    IF game_shelf_private.unfinished_previous(d.id, NEW.user_id) THEN
      RAISE EXCEPTION 'Finish or stop what you were drawn last time before joining the next draw.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

-- As 016, but only people who completed the last started draw of this type and asked to be put in
-- the next one are carried over. They must still be members with a shelf that meets the minimum.
CREATE OR REPLACE FUNCTION game_shelf_private.carry_over_participants(target_draw uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; previous uuid; minimum integer; added integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_organizer(d.club_id) THEN
    RAISE EXCEPTION 'Only this club’s organizer can fill a draw.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  previous := game_shelf_private.previous_started_draw(d.id);
  IF previous IS NULL THEN RETURN 0; END IF;
  SELECT min_shelf_items INTO minimum FROM game_shelf.clubs WHERE id = d.club_id;
  INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id)
  SELECT d.id, d.club_id, a.recipient_id FROM game_shelf.assignments a
  JOIN game_shelf.memberships m ON m.club_id = d.club_id AND m.user_id = a.recipient_id
  JOIN game_shelf.draw_participants p ON p.draw_id = previous AND p.user_id = a.recipient_id
  WHERE a.draw_id = previous AND a.progress IN ('Finished', 'Stopped') AND a.enrol_next
    AND (SELECT count(*) FROM game_shelf.shelf_items s
      WHERE s.owner_id = a.recipient_id AND s.media_type = d.media_type) >= minimum
  ORDER BY p.joined_at
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END $$;

-- Organizer only, while the draw is open: takes out everyone in it who hasn't completed what they
-- were drawn last time. Their picks go with them (draw_picks' foreign key cascades). The app calls
-- it just before starting a draw, then re-selects the communal shelf. Returns how many were removed.
CREATE FUNCTION game_shelf_private.remove_unfinished_participants(target_draw uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; removed integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_organizer(d.club_id) THEN
    RAISE EXCEPTION 'Only this club’s organizer can start the draw.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'This draw has already been saved.' USING ERRCODE = '23514';
  END IF;
  DELETE FROM game_shelf.draw_participants p
  WHERE p.draw_id = d.id AND game_shelf_private.unfinished_previous(d.id, p.user_id);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.remove_unfinished_participants(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.remove_unfinished_participants(uuid) TO game_shelf_app;
