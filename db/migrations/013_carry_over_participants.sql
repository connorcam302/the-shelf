-- 013: a new draw starts with the people from the last one.
--
-- When an organizer opens a draw, everyone who was in the club's previous draw of the same media
-- type is put in it, so people stay in from one draw to the next until they leave. Only current
-- members whose shelf still meets the club's minimum are carried over; anyone can leave before the
-- draw starts. Row-level security lets members add only themselves, so this runs as the owner,
-- for organizers only, on an open draw.

CREATE FUNCTION game_shelf_private.carry_over_participants(target_draw uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; previous uuid; minimum integer; added integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_organizer(d.club_id) THEN
    RAISE EXCEPTION 'Only this club’s organizer can fill a draw.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  SELECT id INTO previous FROM game_shelf.draws
  WHERE club_id = d.club_id AND media_type = d.media_type AND id <> d.id
  ORDER BY created_at DESC, id DESC LIMIT 1;
  IF previous IS NULL THEN RETURN 0; END IF;
  SELECT min_shelf_items INTO minimum FROM game_shelf.clubs WHERE id = d.club_id;
  INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id)
  SELECT d.id, d.club_id, p.user_id FROM game_shelf.draw_participants p
  JOIN game_shelf.memberships m ON m.club_id = d.club_id AND m.user_id = p.user_id
  WHERE p.draw_id = previous
    AND (SELECT count(*) FROM game_shelf.shelf_items s
      WHERE s.club_id = d.club_id AND s.owner_id = p.user_id AND s.media_type = d.media_type) >= minimum
  ORDER BY p.joined_at
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.carry_over_participants(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.carry_over_participants(uuid) TO game_shelf_app;
