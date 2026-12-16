-- 033: anything drawn sits out the next draw of its type, for everyone.
--
-- 032 stops a member being drawn a title twice, but the same albums could still fill the next
-- communal shelf and go to other people. Now a title someone was drawn in the latest started draw
-- of a type (previous_started_draw, 030) can't be on the next draw's communal shelf, nor be handed
-- out by a swap in it. After one draw it's eligible again, apart from the people who've had it (032).
--
-- Titles count, not shelf items, so another member's copy of the same album sits out too. An
-- assignment's current title counts: one swapped away was never really drawn.
--
-- replace_draw_picks refuses cooling titles, and a fair share is now measured against each
-- participant's eligible items only, so someone whose shelf is mostly cooling gives what they can.
-- The app reads the list through cooling_titles(draw), which bypasses row-level security because
-- wrapped draws (026) are hidden from the club. It answers a member of the draw's club, for an
-- open draw only, with titles alone: never who drew them or whose shelf they came from.

-- Titles drawn in the latest draw of the same club and type started before target_draw.
CREATE FUNCTION game_shelf_private.cooling(target_draw uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT a.normalized_title FROM game_shelf.assignments a
  WHERE a.draw_id = game_shelf_private.previous_started_draw(target_draw) AND a.normalized_title IS NOT NULL;
$$;

CREATE FUNCTION game_shelf_private.cooling_titles(target_draw uuid) RETURNS SETOF text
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
  RETURN QUERY SELECT game_shelf_private.cooling(d.id);
END $$;

-- As 022, but cooling titles can't be picked and don't count towards anyone's shelf size.
CREATE OR REPLACE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; fair boolean; share integer; cooling text[];
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  SELECT least(8, greatest(5, count(*)))::integer INTO share FROM game_shelf.draw_participants WHERE draw_id = d.id;
  IF share <> d.per_member THEN
    UPDATE game_shelf.draws SET per_member = share WHERE id = d.id;
    d.per_member := share;
  END IF;
  cooling := ARRAY(SELECT game_shelf_private.cooling(d.id));
  item_ids := coalesce(item_ids, '{}');
  IF cardinality(item_ids) <> (SELECT count(DISTINCT id) FROM unnest(item_ids) i(id)) THEN
    RAISE EXCEPTION 'Each item can be on the communal shelf once.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(item_ids) i(id)
    LEFT JOIN game_shelf.shelf_items s ON s.id = i.id AND s.media_type = d.media_type
    LEFT JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = s.owner_id
    WHERE p.user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'The communal shelf can only hold participants’ own items.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(item_ids) i(id) JOIN game_shelf.shelf_items s ON s.id = i.id
    WHERE s.normalized_title = ANY (cooling)
  ) THEN
    RAISE EXCEPTION 'Something drawn last time has to sit this draw out.' USING ERRCODE = '23514';
  END IF;
  WITH sizes AS (
    SELECT p.user_id, count(s.id)::integer AS size FROM game_shelf.draw_participants p
    LEFT JOIN game_shelf.shelf_items s ON s.owner_id = p.user_id AND s.media_type = d.media_type
      AND NOT (s.normalized_title = ANY (cooling))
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
  SELECT d.id, d.club_id, s.owner_id, s.id, i.position::integer, s.media_type, s.title,
    s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
  FROM unnest(item_ids) WITH ORDINALITY i(id, position) JOIN game_shelf.shelf_items s ON s.id = i.id;
END $$;

-- As 032, but a replacement taken from the contributor's shelf can't be one that's cooling. Picks
-- already on this draw's communal shelf were checked when it was selected.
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
      AND NOT EXISTS (SELECT FROM game_shelf_private.cooling(d.id) c(title) WHERE c.title = s.normalized_title)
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

REVOKE ALL ON FUNCTION game_shelf_private.cooling(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION game_shelf_private.cooling_titles(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.cooling_titles(uuid) TO game_shelf_app;
