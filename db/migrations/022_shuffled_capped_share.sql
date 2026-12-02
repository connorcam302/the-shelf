-- 022: each person puts at most 8 items on a draw's communal shelf, and the shelf is shuffled.
--
-- The share was one per participant, at least 5 and up to a full shelf (40). It is now capped
-- at 8, matching drawShare in src/lib/club-api.ts. replace_draw_picks is as in 016 apart from
-- that cap. Open draws pick up the new share the next time their communal shelf is re-selected.
--
-- The app now hands picks over in a random order rather than grouped by contributor. Open draws'
-- existing picks are shuffled here so their shelves aren't left in order of person.

CREATE OR REPLACE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; fair boolean; share integer;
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
  WITH sizes AS (
    SELECT p.user_id, count(s.id)::integer AS size FROM game_shelf.draw_participants p
    LEFT JOIN game_shelf.shelf_items s ON s.owner_id = p.user_id AND s.media_type = d.media_type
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

UPDATE game_shelf.draw_picks p SET position = shuffled.position
FROM (
  SELECT p.id, row_number() OVER (PARTITION BY p.draw_id ORDER BY random())::integer AS position
  FROM game_shelf.draw_picks p JOIN game_shelf.draws d ON d.id = p.draw_id
  WHERE d.status = 'open' AND NOT p.replacement
) shuffled
WHERE p.id = shuffled.id;
