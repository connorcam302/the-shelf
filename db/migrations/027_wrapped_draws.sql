-- 027: the club can see that a clubmate was drawn something, before they've unwrapped it.
--
-- 026 hides a clubmate's assignment until its recipient unwraps it, so the common room's club
-- computer only listed your own draws and the ones others had already opened. This view lets
-- members see the rest as wrapped presents: who was drawn something, of which media type, in
-- which draw and when. It never says what the item is or whose shelf it came from, so nothing
-- gives it away; those stay behind assignment_read until it's unwrapped.

CREATE VIEW game_shelf.wrapped_draws WITH (security_invoker = false, security_barrier = true) AS
SELECT a.id, a.draw_id, a.club_id, d.media_type, coalesce(d.drawn_at, d.created_at) AS drawn_at,
  d.status = 'drawn' AS current, a.recipient_id
FROM game_shelf.assignments a
JOIN game_shelf.draws d ON d.id = a.draw_id
WHERE a.unwrapped_at IS NULL AND d.status IN ('drawn', 'archived')
  AND game_shelf_private.is_member(a.club_id);

GRANT SELECT ON game_shelf.wrapped_draws TO game_shelf_app;
