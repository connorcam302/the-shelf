-- 024: once a member has finished (or stopped) what they were drawn, they can rate and review it.
--
-- Unlike playthrough notes, a review is shared with the whole club: sharing it is the member's
-- choice, and it tells everyone what they got and from whom. One review per assignment, written
-- only by its recipient, after the draw has started and once the assignment is Finished or Stopped.
-- Ratings are whole or half stars from 1 to 5, stored as half stars (2–10). The review is about
-- the item the assignment points to; swapping it for another clears the review.

CREATE TABLE game_shelf.reviews (
  assignment_id uuid PRIMARY KEY,
  club_id uuid NOT NULL,
  author_id uuid NOT NULL,
  -- Set from the assignment by guard_review, never by the caller.
  draw_id uuid NOT NULL REFERENCES game_shelf.draws(id) ON DELETE CASCADE,
  pick_id uuid NOT NULL REFERENCES game_shelf.draw_picks(id) ON DELETE CASCADE,
  half_stars smallint NOT NULL CHECK (half_stars BETWEEN 2 AND 10),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 2000 AND body = btrim(body)),
  spoiler boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (assignment_id, club_id, author_id)
    REFERENCES game_shelf.assignments(id, club_id, recipient_id) ON DELETE CASCADE
);
CREATE INDEX reviews_draw_idx ON game_shelf.reviews(draw_id, updated_at);
CREATE INDEX reviews_club_idx ON game_shelf.reviews(club_id);

CREATE FUNCTION game_shelf_private.guard_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a game_shelf.assignments;
BEGIN
  SELECT * INTO a FROM game_shelf.assignments WHERE id = NEW.assignment_id;
  IF a.id IS NULL OR a.recipient_id IS DISTINCT FROM NEW.author_id OR NOT game_shelf_private.draw_revealed(a.draw_id) THEN
    RAISE EXCEPTION 'That assignment is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF a.progress NOT IN ('Finished', 'Stopped') THEN
    RAISE EXCEPTION 'Mark it finished or stopped before reviewing it.' USING ERRCODE = '23514';
  END IF;
  NEW.club_id := a.club_id;
  NEW.draw_id := a.draw_id;
  NEW.pick_id := a.pick_id;
  IF TG_OP = 'UPDATE' THEN
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER review_guard BEFORE INSERT OR UPDATE ON game_shelf.reviews
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_review();

-- A swapped assignment is about another item now, so its review goes.
CREATE FUNCTION game_shelf_private.clear_swapped_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM game_shelf.reviews WHERE assignment_id = NEW.id AND pick_id <> NEW.pick_id;
  RETURN NULL;
END $$;
CREATE TRIGGER assignment_clear_review AFTER UPDATE OF pick_id ON game_shelf.assignments
FOR EACH ROW WHEN (OLD.pick_id IS DISTINCT FROM NEW.pick_id)
EXECUTE FUNCTION game_shelf_private.clear_swapped_review();

ALTER TABLE game_shelf.reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY review_read ON game_shelf.reviews FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY review_create ON game_shelf.reviews FOR INSERT TO game_shelf_app
WITH CHECK (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY review_update ON game_shelf.reviews FOR UPDATE TO game_shelf_app
USING (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id))
WITH CHECK (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY review_delete ON game_shelf.reviews FOR DELETE TO game_shelf_app
USING (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));

GRANT SELECT, INSERT, DELETE ON game_shelf.reviews TO game_shelf_app;
GRANT UPDATE (half_stars, body, spoiler) ON game_shelf.reviews TO game_shelf_app;
REVOKE ALL ON FUNCTION game_shelf_private.guard_review(), game_shelf_private.clear_swapped_review() FROM PUBLIC;
