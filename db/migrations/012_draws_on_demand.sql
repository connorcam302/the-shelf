-- 012: draws on demand.
--
-- Draws no longer belong to a monthly round with a joining deadline and a reveal time. An
-- organizer creates a draw for a media type whenever they like, members join it (usually from a
-- shared link), and the organizer starts it when they're ready. Assignments are readable as soon
-- as the draw is saved; each member unwraps theirs the next time they visit.
--
-- A club has at most one open draw per media type. Starting a draw archives the previous started
-- draw of that type, which ends its swaps. An open draw can be cancelled (status 'skipped').
-- Rounds stay for the history of draws made before this migration; new draws have no round.

ALTER TABLE game_shelf.draws
  ALTER COLUMN round_id DROP NOT NULL,
  -- When the draw was started. Orders pairing history now that there are no round months.
  ADD COLUMN drawn_at timestamptz;
ALTER TABLE game_shelf.assignments ALTER COLUMN round_id DROP NOT NULL;

UPDATE game_shelf.draws d SET drawn_at = least(r.reveal_at, now())
FROM game_shelf.rounds r WHERE r.id = d.round_id AND d.status IN ('drawn', 'archived');
-- Run the deferred draw checks now, so the table can be altered within this transaction.
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE game_shelf.draws ADD CONSTRAINT draws_drawn_at_check
  CHECK ((status IN ('drawn', 'archived')) = (drawn_at IS NOT NULL));

-- Open and revealed no longer depend on round times.
CREATE OR REPLACE FUNCTION game_shelf_private.draw_open(target_draw uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws WHERE id = target_draw AND status = 'open');
$$;

CREATE OR REPLACE FUNCTION game_shelf_private.draw_revealed(target_draw uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws WHERE id = target_draw AND status IN ('drawn', 'archived'));
$$;

-- open → drawn (started), drawn → archived (a later draw of its type started), open → skipped
-- (cancelled). The share size changes only while the draw is open. drawn_at is set here.
CREATE OR REPLACE FUNCTION game_shelf_private.guard_draw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (NEW.id, NEW.round_id, NEW.club_id, NEW.media_type) IS DISTINCT FROM (OLD.id, OLD.round_id, OLD.club_id, OLD.media_type) THEN
    RAISE EXCEPTION 'A draw cannot be moved to another round or shelf.' USING ERRCODE = '23514';
  END IF;
  IF NEW.per_member <> OLD.per_member AND OLD.status <> 'open' THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status IN ('drawn', 'skipped')) OR (OLD.status = 'drawn' AND NEW.status = 'archived')
  ) THEN
    RAISE EXCEPTION 'A saved draw cannot be reopened or replaced.' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'drawn' THEN NEW.drawn_at := now();
  ELSE NEW.drawn_at := OLD.drawn_at; END IF;
  RETURN NEW;
END $$;

-- Only the newest open draw of each type stays open (earlier ones were left behind by rounds).
UPDATE game_shelf.draws SET status = 'skipped'
WHERE status = 'open' AND id NOT IN (
  SELECT DISTINCT ON (club_id, media_type) id FROM game_shelf.draws WHERE status = 'open'
  ORDER BY club_id, media_type, created_at DESC, id DESC
);
CREATE UNIQUE INDEX draws_one_open_idx ON game_shelf.draws(club_id, media_type) WHERE status = 'open';

-- As 008, but an assignment's round is its draw's, which may be none.
CREATE OR REPLACE FUNCTION game_shelf_private.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; p game_shelf.draw_picks;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = NEW.draw_id FOR UPDATE;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'This draw has already been saved.' USING ERRCODE = '23514';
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
  IF EXISTS (SELECT FROM game_shelf.consumed_items c WHERE c.club_id = d.club_id AND c.member_id = NEW.recipient_id
    AND c.media_type = d.media_type AND c.normalized_title = p.normalized_title) THEN
    RAISE EXCEPTION 'The recipient has already had that title.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- As 008, with the swap window described in terms of draws.
CREATE OR REPLACE FUNCTION game_shelf_private.reject_assignment(target_assignment uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a game_shelf.assignments; d game_shelf.draws; old_pick game_shelf.draw_picks; recipient_platforms text[];
  new_pick uuid; new_item uuid; new_title text; next_position integer;
BEGIN
  SELECT * INTO a FROM game_shelf.assignments WHERE id = target_assignment FOR UPDATE;
  IF a.id IS NULL OR a.recipient_id IS DISTINCT FROM game_shelf_private.actor() OR NOT game_shelf_private.is_member(a.club_id) THEN
    RAISE EXCEPTION 'Your assignment is unavailable.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM game_shelf.draws WHERE id = a.draw_id FOR UPDATE;
  IF d.status <> 'drawn' OR NOT game_shelf_private.draw_revealed(d.id) THEN
    RAISE EXCEPTION 'You can swap an assignment until the next draw of its kind starts.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO old_pick FROM game_shelf.draw_picks WHERE id = a.pick_id;
  SELECT platforms INTO recipient_platforms FROM game_shelf.users WHERE id = a.recipient_id;
  SELECT p.id, p.normalized_title INTO new_pick, new_title FROM game_shelf.draw_picks p
  WHERE p.draw_id = d.id AND p.contributor_id = a.contributor_id AND p.id <> a.pick_id
    AND p.normalized_title <> old_pick.normalized_title
    AND NOT EXISTS (SELECT FROM game_shelf.assignments x WHERE x.draw_id = d.id AND x.normalized_title = p.normalized_title)
    AND NOT EXISTS (SELECT FROM game_shelf.consumed_items c WHERE c.club_id = a.club_id AND c.member_id = a.recipient_id
      AND c.media_type = d.media_type AND c.normalized_title = p.normalized_title)
    AND (d.media_type <> 'game' OR p.platforms && recipient_platforms)
  ORDER BY random() LIMIT 1;
  IF new_pick IS NULL THEN
    SELECT s.id, s.normalized_title INTO new_item, new_title FROM game_shelf.shelf_items s
    WHERE s.club_id = a.club_id AND s.owner_id = a.contributor_id AND s.media_type = d.media_type
      AND s.normalized_title <> old_pick.normalized_title
      AND NOT EXISTS (SELECT FROM game_shelf.draw_picks p WHERE p.draw_id = d.id AND p.contributor_id = a.contributor_id
        AND (p.shelf_item_id = s.id OR p.normalized_title = s.normalized_title))
      AND NOT EXISTS (SELECT FROM game_shelf.assignments x WHERE x.draw_id = d.id AND x.normalized_title = s.normalized_title)
      AND NOT EXISTS (SELECT FROM game_shelf.consumed_items c WHERE c.club_id = a.club_id AND c.member_id = a.recipient_id
        AND c.media_type = d.media_type AND c.normalized_title = s.normalized_title)
      AND (d.media_type <> 'game' OR s.platforms && recipient_platforms)
    ORDER BY random() LIMIT 1;
    IF new_item IS NULL THEN
      RAISE EXCEPTION 'There’s nothing else from them you haven’t already had.' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(max(position), 0) + 1 INTO next_position FROM game_shelf.draw_picks WHERE draw_id = d.id;
    INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, shelf_item_id, replacement, position, media_type, title,
      normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
    SELECT d.id, s.club_id, s.owner_id, s.id, true, next_position, s.media_type, s.title,
      s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
    FROM game_shelf.shelf_items s WHERE s.id = new_item
    RETURNING id INTO new_pick;
  END IF;
  INSERT INTO game_shelf.consumed_items (club_id, member_id, media_type, normalized_title, title, assignment_id)
  VALUES (a.club_id, a.recipient_id, d.media_type, old_pick.normalized_title, old_pick.title, a.id)
  ON CONFLICT (club_id, member_id, media_type, normalized_title) DO NOTHING;
  UPDATE game_shelf.assignments SET pick_id = new_pick, normalized_title = new_title, progress = 'Not started' WHERE id = a.id;
  RETURN new_pick;
END $$;

-- Pairing history, ordered by when each draw was started rather than by round month. rounds_ago
-- keeps its name: 1 is the most recent earlier draw of the same media type.
CREATE OR REPLACE VIEW game_shelf.recent_pairings WITH (security_invoker = true, security_barrier = true) AS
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
WHERE earlier.rounds_ago <= c.pairing_history_rounds;

-- The admin desk's round form still opens three draws at once; it now refuses while any draw is
-- open, rather than waiting for a deadline, and archives the club's started draws.
CREATE OR REPLACE FUNCTION game_shelf_private.close_earlier_draws(target_club uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM game_shelf.draws WHERE club_id = target_club AND status IN ('open', 'drawn') FOR UPDATE;
  IF EXISTS (SELECT FROM game_shelf.draws WHERE club_id = target_club AND status = 'open') THEN
    RAISE EXCEPTION 'Start or cancel the club’s open draws before opening another round.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.draws SET status = 'archived' WHERE club_id = target_club AND status = 'drawn';
END $$;
