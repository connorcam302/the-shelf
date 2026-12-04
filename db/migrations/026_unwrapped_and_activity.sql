-- 026: a member's draw stays theirs until they've unwrapped it, and draws carry when things happened.
--
-- 025 let every clubmate read what everyone was drawn as soon as the draw started, before the
-- recipient had seen it themselves. Unwrapping was only remembered in the recipient's browser.
-- Now it's recorded here: unwrapped_at is set once, by the recipient, and until then nobody else
-- (organizers included) can read the assignment, so nothing on their screen can give it away.
-- progress_at records when the progress last changed, for the club's updates; reviews already
-- have created_at and updated_at (024).

ALTER TABLE game_shelf.assignments
  ADD COLUMN unwrapped_at timestamptz,
  ADD COLUMN progress_at timestamptz;

-- Existing assignments: anything from an earlier draw, or already tracked or reviewed, has
-- clearly been unwrapped. When isn't known, so the draw's start stands in for it. The rest stay
-- wrapped until their recipient opens the app again (it remembers unwrapping on their device).
UPDATE game_shelf.assignments a SET unwrapped_at = coalesce(d.drawn_at, d.created_at)
FROM game_shelf.draws d
WHERE d.id = a.draw_id AND (d.status <> 'drawn' OR a.progress <> 'Not started'
  OR EXISTS (SELECT 1 FROM game_shelf.reviews r WHERE r.assignment_id = a.id));

-- The database says when: a new assignment starts wrapped with no progress time, unwrapping
-- happens once and can't be undone or back-dated, and tracking progress means it was unwrapped.
CREATE FUNCTION game_shelf_private.stamp_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.unwrapped_at := NULL;
    NEW.progress_at := NULL;
    RETURN NEW;
  END IF;
  NEW.unwrapped_at := CASE WHEN OLD.unwrapped_at IS NOT NULL THEN OLD.unwrapped_at
    WHEN NEW.unwrapped_at IS NOT NULL THEN now() END;
  IF NEW.progress IS DISTINCT FROM OLD.progress THEN
    NEW.progress_at := now();
    IF NEW.unwrapped_at IS NULL AND NEW.progress <> 'Not started' THEN NEW.unwrapped_at := now(); END IF;
  ELSE
    NEW.progress_at := OLD.progress_at;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_stamp BEFORE INSERT OR UPDATE ON game_shelf.assignments
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.stamp_assignment();
REVOKE ALL ON FUNCTION game_shelf_private.stamp_assignment() FROM PUBLIC;

-- Your own assignments once their draw has started; anyone else's in your club once they've unwrapped it.
DROP POLICY assignment_read ON game_shelf.assignments;
CREATE POLICY assignment_read ON game_shelf.assignments FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id) AND game_shelf_private.draw_revealed(draw_id)
  AND (recipient_id = game_shelf_private.actor() OR unwrapped_at IS NOT NULL));

-- The recipient marks it unwrapped (assignment_progress limits updates to them); the trigger sets the time.
GRANT UPDATE (unwrapped_at) ON game_shelf.assignments TO game_shelf_app;

-- Pairing history only says who gave to whom, never what, and the draw needs all of it to avoid
-- repeats, wrapped or not. It no longer reads assignments through the policy above; it checks
-- membership itself instead, so members of the club still see it and nobody else does.
CREATE OR REPLACE VIEW game_shelf.recent_pairings WITH (security_invoker = false, security_barrier = true) AS
SELECT target.id AS draw_id, target.round_id, target.club_id, target.media_type, earlier.rounds_ago,
  earlier.id AS earlier_draw_id, a.recipient_id, a.contributor_id
FROM game_shelf.draws target
JOIN game_shelf.clubs c ON c.id = target.club_id
CROSS JOIN LATERAL (
  SELECT d.id, row_number() OVER (ORDER BY d.drawn_at DESC, d.id DESC)::integer AS rounds_ago
  FROM game_shelf.draws d
  WHERE d.club_id = target.club_id AND d.media_type = target.media_type AND d.id <> target.id
    AND d.status IN ('drawn', 'archived') AND d.drawn_at < coalesce(target.drawn_at, 'infinity'::timestamptz)
) earlier
JOIN game_shelf.assignments a ON a.draw_id = earlier.id
WHERE earlier.rounds_ago <= c.pairing_history_rounds AND game_shelf_private.is_member(target.club_id);
