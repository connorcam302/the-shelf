-- 009: a shelf needs five items before its owner can join that shelf's draw.
--
-- The minimum is kept per club (default 5, matching MIN_SHELF_ITEMS in src/lib/media.ts). Only
-- the database owner can change it; the runtime only reads it. Only joining is checked: someone
-- already in a draw stays in if they later take items off, and the communal shelf re-selects as before.

ALTER TABLE game_shelf.clubs
  ADD COLUMN min_shelf_items integer NOT NULL DEFAULT 5
    CHECK (min_shelf_items BETWEEN 1 AND 40);

CREATE OR REPLACE FUNCTION game_shelf_private.guard_draw_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
      WHERE club_id = d.club_id AND owner_id = NEW.user_id AND media_type = d.media_type) < minimum THEN
      RAISE EXCEPTION 'Put more on this shelf in your room before joining its draw.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
