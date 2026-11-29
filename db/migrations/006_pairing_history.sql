-- Soft draw preference (PROJECT_PLAN.md §7): avoid recipient-to-contributor pairings from recent rounds.
-- How many rounds count as "recent" is configurable per club (open decision 9); 0 disables the preference.
ALTER TABLE game_shelf.clubs
  ADD COLUMN pairing_history_rounds integer NOT NULL DEFAULT 3
    CHECK (pairing_history_rounds BETWEEN 0 AND 24);

-- Organizers may change only this setting; other club columns stay owner-managed.
GRANT UPDATE (pairing_history_rounds) ON game_shelf.clubs TO game_shelf_app;
CREATE POLICY club_pairing_history_update ON game_shelf.clubs FOR UPDATE TO game_shelf_app
USING (game_shelf_private.is_organizer(id)) WITH CHECK (game_shelf_private.is_organizer(id));

-- For each round, the pairings from the club's previous drawn rounds within its window.
-- rounds_ago 1 is the most recent earlier draw, by round month. security_invoker applies the
-- caller's row-level security on rounds, clubs and assignments: organizers see the club's full
-- history; other members see only their own pairings from rounds already revealed to them.
CREATE VIEW game_shelf.recent_pairings WITH (security_invoker = true, security_barrier = true) AS
SELECT target.id AS round_id, target.club_id, earlier.rounds_ago, earlier.id AS earlier_round_id,
  a.recipient_id, a.contributor_id
FROM game_shelf.rounds target
JOIN game_shelf.clubs c ON c.id = target.club_id
CROSS JOIN LATERAL (
  SELECT r.id, row_number() OVER (ORDER BY r.month DESC)::integer AS rounds_ago
  FROM game_shelf.rounds r
  WHERE r.club_id = target.club_id AND r.month < target.month AND r.status IN ('drawn', 'archived')
) earlier
JOIN game_shelf.assignments a ON a.round_id = earlier.id
WHERE earlier.rounds_ago <= c.pairing_history_rounds;

-- Existing indexes serve the view: rounds (club_id, month) is unique, and assignments
-- (round_id, recipient_id) is unique, so no additional index is needed.
GRANT SELECT ON game_shelf.recent_pairings TO game_shelf_app;
