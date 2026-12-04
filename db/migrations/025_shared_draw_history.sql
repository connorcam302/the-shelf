-- 025: what each member was drawn is the club's to see, so a member's room can show their draws.
--
-- Until now a member could read only their own assignments (organizers read them all). Visiting a
-- clubmate's room now shows everything they've been drawn: the item, whose shelf it came from,
-- and how far they've got. Only started draws (drawn or archived) are readable; an open draw has
-- no assignments yet, and a cancelled one never had any. Playthrough notes stay private to their
-- author (note_read), and only the recipient can change an assignment (assignment_progress).

DROP POLICY assignment_read ON game_shelf.assignments;
CREATE POLICY assignment_read ON game_shelf.assignments FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id) AND (game_shelf_private.is_organizer(club_id)
  OR game_shelf_private.draw_revealed(draw_id)));

CREATE INDEX IF NOT EXISTS assignments_club_recipient_idx ON game_shelf.assignments(club_id, recipient_id);
