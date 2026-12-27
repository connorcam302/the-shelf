-- 034: join a draw that has already started.
--
-- Until now a draw closed to newcomers the moment it started. join_started_draw(draw) lets a
-- member into the latest started draw of a type and draws them something straight away. Nobody
-- else's assignment changes, whether they've unwrapped it or not.
--
-- Everyone in a started draw already gives to someone, so a latecomer's item comes from someone
-- who then gives twice, and a contributor is no longer limited to one assignment per draw by a
-- constraint. guard_assignment keeps that rule for the draw itself; only joining late can go
-- past it. The person giving least goes first, so a latecomer, who gives to nobody yet, gives to
-- the next one. After that, someone they weren't recently drawn from is preferred.
--
-- The other rules still hold: a full enough shelf (009), last draw's item completed (030), never
-- a title they've had (032), nothing cooling (033), nothing already drawn in this draw, and a
-- platform they play. While a draw of the same type is open, people join that one instead.
--
-- The runtime still can't add participants or assignments to a started draw itself: the
-- draw_participant_join policy needs an open draw, and an assignment needs a participant.

ALTER TABLE game_shelf.assignments DROP CONSTRAINT assignments_draw_contributor_key;
CREATE INDEX assignments_draw_contributor_idx ON game_shelf.assignments(draw_id, contributor_id);

-- As 030, but a started draw takes new participants (through join_started_draw only). Nobody can leave one.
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
  IF NOT (game_shelf_private.draw_open(target) OR (TG_OP = 'INSERT' AND d.status = 'drawn')) THEN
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

-- As 032, but a started draw takes assignments for people joining late, and while a draw is being
-- made each contributor still gives once (the constraint dropped above).
CREATE OR REPLACE FUNCTION game_shelf_private.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; p game_shelf.draw_picks;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = NEW.draw_id FOR UPDATE;
  IF d.status NOT IN ('open', 'drawn') THEN
    RAISE EXCEPTION 'This draw has already been saved.' USING ERRCODE = '23514';
  END IF;
  IF d.status = 'open' AND EXISTS (SELECT FROM game_shelf.assignments a
    WHERE a.draw_id = d.id AND a.contributor_id = NEW.contributor_id) THEN
    RAISE EXCEPTION 'Each participant gives one item when a draw starts.' USING ERRCODE = '23514';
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

-- Puts the actor in a started draw and draws them something. The draw lock makes people joining
-- at the same moment take turns. Returns their assignment.
CREATE FUNCTION game_shelf_private.join_started_draw(target_draw uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; me uuid := game_shelf_private.actor(); my_platforms text[];
  giver uuid; chosen_pick uuid; chosen_item uuid; chosen_title text; next_position integer; result uuid;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR me IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'drawn' THEN
    RAISE EXCEPTION 'That draw can’t be joined any more.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT FROM game_shelf.draws o WHERE o.club_id = d.club_id AND o.media_type = d.media_type AND o.status = 'open') THEN
    RAISE EXCEPTION 'The next draw is already open. Join that one instead.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT FROM game_shelf.draw_participants WHERE draw_id = d.id AND user_id = me) THEN
    RAISE EXCEPTION 'You’re already in this draw.' USING ERRCODE = '23514';
  END IF;
  -- The guard checks their shelf and that they completed the draw before this one.
  INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id) VALUES (d.id, d.club_id, me);
  SELECT platforms INTO my_platforms FROM game_shelf.users WHERE id = me;

  -- What each person could give: their picks on the communal shelf first, then the rest of their shelf.
  WITH options AS (
    SELECT p.contributor_id, p.id AS pick_id, NULL::uuid AS item_id, p.normalized_title, p.platforms
    FROM game_shelf.draw_picks p WHERE p.draw_id = d.id
    UNION ALL
    SELECT s.owner_id, NULL, s.id, s.normalized_title, s.platforms
    FROM game_shelf.shelf_items s
    JOIN game_shelf.draw_participants m ON m.draw_id = d.id AND m.user_id = s.owner_id
    WHERE s.media_type = d.media_type
      AND NOT EXISTS (SELECT FROM game_shelf.draw_picks p WHERE p.draw_id = d.id AND p.contributor_id = s.owner_id
        AND (p.shelf_item_id = s.id OR p.normalized_title = s.normalized_title))
      AND NOT EXISTS (SELECT FROM game_shelf_private.cooling(d.id) c(title) WHERE c.title = s.normalized_title)
  ), givers AS MATERIALIZED (
    SELECT m.user_id, random() AS tiebreak,
      (SELECT count(*) FROM game_shelf.assignments a WHERE a.draw_id = d.id AND a.contributor_id = m.user_id) AS gives,
      EXISTS (SELECT FROM game_shelf.recent_pairings r
        WHERE r.draw_id = d.id AND r.recipient_id = me AND r.contributor_id = m.user_id) AS recent
    FROM game_shelf.draw_participants m WHERE m.draw_id = d.id AND m.user_id <> me
  )
  SELECT o.contributor_id, o.pick_id, o.item_id, o.normalized_title INTO giver, chosen_pick, chosen_item, chosen_title
  FROM options o JOIN givers g ON g.user_id = o.contributor_id
  WHERE (d.media_type <> 'game' OR o.platforms && my_platforms)
    AND NOT EXISTS (SELECT FROM game_shelf.assignments x WHERE x.draw_id = d.id AND x.normalized_title = o.normalized_title)
    AND NOT game_shelf_private.has_had(d.club_id, me, d.media_type, o.normalized_title)
  ORDER BY g.gives, g.recent, g.tiebreak, o.pick_id IS NULL, random()
  LIMIT 1;
  IF giver IS NULL THEN
    RAISE EXCEPTION 'Nobody in this draw has anything left that you haven’t already had.' USING ERRCODE = '23514';
  END IF;

  IF chosen_pick IS NULL THEN
    SELECT coalesce(max(position), 0) + 1 INTO next_position FROM game_shelf.draw_picks WHERE draw_id = d.id;
    -- draw_pick_catalog_ids copies the catalogue IDs (011).
    INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, shelf_item_id, replacement, position, media_type, title,
      normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
    SELECT d.id, d.club_id, s.owner_id, s.id, true, next_position, s.media_type, s.title,
      s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
    FROM game_shelf.shelf_items s WHERE s.id = chosen_item
    RETURNING id INTO chosen_pick;
  END IF;
  INSERT INTO game_shelf.assignments (round_id, club_id, draw_id, recipient_id, contributor_id, pick_id, normalized_title)
  VALUES (d.round_id, d.club_id, d.id, me, giver, chosen_pick, chosen_title)
  RETURNING id INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.join_started_draw(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.join_started_draw(uuid) TO game_shelf_app;
