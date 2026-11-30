-- 011: history of past months.
--
-- Members can read only their own assignments (assignment_read, 008), so they can't see who
-- received what in an earlier round, although its reviews already say so. past_assignments
-- returns the assignments of the given draws to club members, and nothing else: only draws in
-- the caller's club, only once revealed, and only in rounds before the club's latest, so the
-- current month keeps its existing privacy. Organizers get no more than members here: the
-- reveal applies to them too. It returns no notes and nothing that names a swapped-away item.

CREATE FUNCTION game_shelf_private.past_assignments(target_draws uuid[])
RETURNS TABLE (id uuid, draw_id uuid, recipient_id uuid, contributor_id uuid, pick_id uuid, progress text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id, a.draw_id, a.recipient_id, a.contributor_id, a.pick_id, a.progress
  FROM game_shelf.assignments a
  JOIN game_shelf.draws d ON d.id = a.draw_id
  JOIN game_shelf.rounds r ON r.id = d.round_id
  WHERE a.draw_id = ANY(target_draws)
    AND game_shelf_private.is_member(a.club_id)
    AND game_shelf_private.draw_revealed(d.id)
    AND EXISTS (SELECT FROM game_shelf.rounds later WHERE later.club_id = r.club_id AND later.month > r.month)
  ORDER BY a.draw_id, a.id;
$$;

REVOKE ALL ON FUNCTION game_shelf_private.past_assignments(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.past_assignments(uuid[]) TO game_shelf_app;
