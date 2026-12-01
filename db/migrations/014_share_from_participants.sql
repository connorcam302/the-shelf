-- 014: each person's share of a communal shelf comes from the number of people in the draw.
--
-- Organizers no longer choose how many items each participant puts in. Everyone in a draw gives
-- one item per person in it, and at least five (capped at a full shelf, 40): two to five people
-- give five each, eight people give eight each. As before, someone with a shorter shelf gives all
-- of theirs and the rest is shared out among the others.
--
-- replace_draw_picks works the share out and stores it in draws.per_member on every re-selection,
-- so it always matches the participants it was checked against. The server picks with the same
-- rule (drawShare in src/lib/club-api.ts).

ALTER TABLE game_shelf.draws DROP CONSTRAINT draws_per_member_check;
ALTER TABLE game_shelf.draws ADD CONSTRAINT draws_per_member_check CHECK (per_member BETWEEN 1 AND 40);
ALTER TABLE game_shelf.draws ALTER COLUMN per_member SET DEFAULT 5;

-- Organizers can't set it any more; only the functions below change it.
REVOKE UPDATE (per_member) ON game_shelf.draws FROM game_shelf_app;

-- As 008, but the share is derived from the participant count and stored on the draw.
CREATE OR REPLACE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; fair boolean; share integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  SELECT least(40, greatest(5, count(*)))::integer INTO share FROM game_shelf.draw_participants WHERE draw_id = d.id;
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
