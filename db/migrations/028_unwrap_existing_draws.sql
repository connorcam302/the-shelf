-- 028: every draw that had started before 026 counts as unwrapped.
--
-- Before 026, unwrapping was only remembered in the recipient's browser. 026 backfilled the draws
-- it could tell were opened (earlier draws, or ones with progress or a review), and the app sends
-- the rest when their recipient next opens it in the same browser. In practice most members had
-- already unwrapped theirs, so the club computer showed them as still wrapped (027). The club
-- decided to treat every existing draw as unwrapped: anyone who genuinely hadn't opened theirs
-- yet loses the reveal, and the club can see what it is. Draws started from now on start wrapped.
--
-- When isn't known, so the draw's start stands in for it, as in 026. The stamp trigger would
-- record now() instead, so it's off for this update only; this migration runs in one transaction.

ALTER TABLE game_shelf.assignments DISABLE TRIGGER assignment_stamp;

UPDATE game_shelf.assignments a SET unwrapped_at = coalesce(d.drawn_at, d.created_at)
FROM game_shelf.draws d
WHERE d.id = a.draw_id AND a.unwrapped_at IS NULL AND d.status IN ('drawn', 'archived');

ALTER TABLE game_shelf.assignments ENABLE TRIGGER assignment_stamp;
