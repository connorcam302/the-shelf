-- 009: "finished it" reviews.
--
-- When a member finishes (or stops) the game, film or album they were assigned, they review it:
-- a rating from 0 to 5 in half stars, a short review, and how much of it they got through. One
-- review per assignment, written only by its recipient and readable by the club once the draw
-- is revealed. Saving a review also records the title in consumed_items, so the member is never
-- drawn it again. Both happen in save_review, because the runtime cannot write consumed_items.

CREATE TABLE game_shelf.assignment_reviews (
  assignment_id uuid PRIMARY KEY,
  club_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  draw_id uuid NOT NULL,
  -- The item reviewed. A reviewed assignment can no longer be swapped, so this stays its pick.
  pick_id uuid NOT NULL REFERENCES game_shelf.draw_picks(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('game', 'film', 'music')),
  rating numeric(2,1) NOT NULL CHECK (rating BETWEEN 0 AND 5 AND rating * 2 = trunc(rating * 2)),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 600 AND body = btrim(body)),
  -- How much of it they played, watched or heard; the words differ per media type.
  amount text NOT NULL,
  hours_played integer CHECK (hours_played BETWEEN 0 AND 5000),
  recommend boolean NOT NULL,
  spoiler boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignment_reviews_amount_check CHECK (
    (media_type = 'game' AND amount IN ('finished', 'most', 'half', 'little', 'barely'))
    OR (media_type = 'film' AND amount IN ('all', 'most', 'part', 'barely'))
    OR (media_type = 'music' AND amount IN ('many', 'once', 'some'))
  ),
  CONSTRAINT assignment_reviews_hours_check CHECK (media_type = 'game' OR hours_played IS NULL),
  FOREIGN KEY (assignment_id, club_id, reviewer_id) REFERENCES game_shelf.assignments(id, club_id, recipient_id) ON DELETE CASCADE,
  FOREIGN KEY (draw_id, club_id) REFERENCES game_shelf.draws(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (draw_id, media_type) REFERENCES game_shelf.draws(id, media_type),
  FOREIGN KEY (club_id, reviewer_id) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE
);
CREATE INDEX assignment_reviews_draw_idx ON game_shelf.assignment_reviews(draw_id);
CREATE INDEX assignment_reviews_club_idx ON game_shelf.assignment_reviews(club_id, reviewer_id);
CREATE INDEX assignment_reviews_pick_idx ON game_shelf.assignment_reviews(pick_id);

-- Saves (creates or edits) the caller's review of their own revealed assignment, which they
-- have marked Finished or Stopped, and records the title as consumed for them. Idempotent:
-- consumed_items keeps one row per member, media type and title.
CREATE FUNCTION game_shelf_private.save_review(target_assignment uuid, review_rating numeric, review_body text,
  review_amount text, review_hours integer, review_recommend boolean, review_spoiler boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a game_shelf.assignments; d game_shelf.draws; p game_shelf.draw_picks;
BEGIN
  SELECT * INTO a FROM game_shelf.assignments WHERE id = target_assignment FOR UPDATE;
  IF a.id IS NULL OR a.recipient_id IS DISTINCT FROM game_shelf_private.actor() OR NOT game_shelf_private.is_member(a.club_id) THEN
    RAISE EXCEPTION 'Your assignment is unavailable.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM game_shelf.draws WHERE id = a.draw_id;
  IF NOT game_shelf_private.draw_revealed(d.id) THEN
    RAISE EXCEPTION 'You can review your assignment after the reveal.' USING ERRCODE = '23514';
  END IF;
  IF a.progress NOT IN ('Finished', 'Stopped') THEN
    RAISE EXCEPTION 'Mark it finished or stopped before reviewing it.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO p FROM game_shelf.draw_picks WHERE id = a.pick_id;
  INSERT INTO game_shelf.assignment_reviews (assignment_id, club_id, reviewer_id, draw_id, pick_id, media_type,
    rating, body, amount, hours_played, recommend, spoiler)
  VALUES (a.id, a.club_id, a.recipient_id, d.id, a.pick_id, d.media_type,
    review_rating, btrim(review_body), review_amount, review_hours, review_recommend, coalesce(review_spoiler, false))
  ON CONFLICT (assignment_id) DO UPDATE SET rating = EXCLUDED.rating, body = EXCLUDED.body, amount = EXCLUDED.amount,
    hours_played = EXCLUDED.hours_played, recommend = EXCLUDED.recommend, spoiler = EXCLUDED.spoiler, updated_at = now();
  INSERT INTO game_shelf.consumed_items (club_id, member_id, media_type, normalized_title, title, assignment_id)
  VALUES (a.club_id, a.recipient_id, d.media_type, p.normalized_title, p.title, a.id)
  ON CONFLICT (club_id, member_id, media_type, normalized_title) DO NOTHING;
END $$;

-- A reviewed assignment stays what was reviewed: reject_assignment can't swap it away.
CREATE FUNCTION game_shelf_private.guard_reviewed_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.pick_id IS DISTINCT FROM OLD.pick_id
    AND EXISTS (SELECT FROM game_shelf.assignment_reviews WHERE assignment_id = OLD.id) THEN
    RAISE EXCEPTION 'You’ve reviewed this one, so it can’t be swapped.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_reviewed_guard BEFORE UPDATE OF pick_id ON game_shelf.assignments
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_reviewed_assignment();

-- Row-level security and grants -------------------------------------------------------------------

ALTER TABLE game_shelf.assignment_reviews ENABLE ROW LEVEL SECURITY;

-- Club members read reviews once the draw is revealed; reviewers always read their own.
CREATE POLICY assignment_review_read ON game_shelf.assignment_reviews FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id)
  AND (reviewer_id = game_shelf_private.actor() OR game_shelf_private.draw_revealed(draw_id)));

GRANT SELECT ON game_shelf.assignment_reviews TO game_shelf_app;
-- Reviews and their consumed_items rows are written only by save_review.

REVOKE ALL ON FUNCTION game_shelf_private.save_review(uuid, numeric, text, text, integer, boolean, boolean),
  game_shelf_private.guard_reviewed_assignment() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.save_review(uuid, numeric, text, text, integer, boolean, boolean) TO game_shelf_app;
