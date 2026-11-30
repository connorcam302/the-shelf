-- 008: personal rooms.
--
-- Each member keeps their own lasting shelves (shelf_items) and room layout. Every round has
-- one independent draw per media type. Members opt into each draw, and its communal shelf
-- (draw_picks) is a random, equal share of the participants' own shelves: a short shelf's
-- shortfall spills over evenly to participants with spare items. The server chooses which
-- items; replace_draw_picks checks that the split is fair. A recipient who has already
-- consumed their assignment can swap it for another item from the same contributor.
--
-- Round nominations and round participants are migrated into this model and dropped.

-- Draw transition and guard functions read these; drop them before their tables change.
DROP TRIGGER nominations_guard ON game_shelf.nominations;
DROP TRIGGER participants_guard ON game_shelf.participants;
DROP TRIGGER round_status_guard ON game_shelf.rounds;
DROP TRIGGER round_draw_complete ON game_shelf.rounds;
DROP TRIGGER assignment_draw_complete ON game_shelf.assignments;
DROP TRIGGER assignment_guard ON game_shelf.assignments;
DROP FUNCTION game_shelf_private.guard_pool();
DROP FUNCTION game_shelf_private.guard_round_status();
DROP FUNCTION game_shelf_private.check_complete_draw();
DROP FUNCTION game_shelf_private.guard_assignment();
DROP VIEW game_shelf.recent_pairings;

-- Personal shelves ---------------------------------------------------------------------------

CREATE TABLE game_shelf.shelf_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('game', 'film', 'music')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  normalized_title text NOT NULL CHECK (length(normalized_title) BETWEEN 1 AND 100),
  creator text NOT NULL DEFAULT '' CHECK (length(creator) <= 100),
  cover text NOT NULL DEFAULT '' CHECK (length(cover) <= 3000000),
  artwork_asset_id uuid,
  platforms text[] NOT NULL,
  hours numeric(8,4) NOT NULL,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 600),
  color text NOT NULL DEFAULT '#405b4e' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  igdb_id bigint CHECK (igdb_id > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shelf_items_media_platforms_check CHECK (
    (media_type = 'game' AND cardinality(platforms) BETWEEN 1 AND 4
      AND platforms <@ ARRAY['PC', 'Switch', 'PlayStation', 'Xbox']::text[])
    OR (media_type IN ('film', 'music') AND cardinality(platforms) = 0)
  ),
  CONSTRAINT shelf_items_media_hours_check CHECK (
    (media_type = 'game' AND hours BETWEEN 1 AND 1000 AND hours = trunc(hours))
    OR (media_type IN ('film', 'music') AND hours > 0 AND hours <= 25)
  ),
  FOREIGN KEY (club_id, owner_id) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE,
  CONSTRAINT shelf_items_artwork_same_club FOREIGN KEY (artwork_asset_id, club_id) REFERENCES game_shelf.artwork_assets(id, club_id),
  UNIQUE (club_id, owner_id, media_type, normalized_title)
);
CREATE INDEX shelf_items_artwork_idx ON game_shelf.shelf_items(artwork_asset_id) WHERE artwork_asset_id IS NOT NULL;

-- Draws: one per round and media type -----------------------------------------------------------

CREATE TABLE game_shelf.draws (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  club_id uuid NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('game', 'film', 'music')),
  -- Items each participant contributes to the communal shelf.
  per_member integer NOT NULL DEFAULT 3 CHECK (per_member BETWEEN 1 AND 10),
  -- skipped: the round moved on without this draw being run.
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'drawn', 'archived', 'skipped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (round_id, club_id) REFERENCES game_shelf.rounds(id, club_id) ON DELETE CASCADE,
  UNIQUE (round_id, media_type),
  UNIQUE (id, club_id),
  UNIQUE (id, media_type)
);
CREATE INDEX draws_club_idx ON game_shelf.draws(club_id, status);

CREATE TABLE game_shelf.draw_participants (
  draw_id uuid NOT NULL,
  club_id uuid NOT NULL,
  user_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (draw_id, user_id),
  FOREIGN KEY (draw_id, club_id) REFERENCES game_shelf.draws(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, user_id) REFERENCES game_shelf.memberships(club_id, user_id)
);
CREATE INDEX draw_participants_club_idx ON game_shelf.draw_participants(club_id);

-- The communal shelf. Picks copy the item, so a draw's history survives later shelf edits.
CREATE TABLE game_shelf.draw_picks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_id uuid NOT NULL,
  club_id uuid NOT NULL,
  contributor_id uuid NOT NULL,
  shelf_item_id uuid REFERENCES game_shelf.shelf_items(id) ON DELETE SET NULL,
  -- Added from the contributor's own shelf to replace an assignment the recipient had consumed.
  replacement boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  media_type text NOT NULL,
  title text NOT NULL,
  normalized_title text NOT NULL,
  creator text NOT NULL DEFAULT '',
  cover text NOT NULL DEFAULT '',
  artwork_asset_id uuid,
  platforms text[] NOT NULL,
  hours numeric(8,4) NOT NULL,
  note text NOT NULL,
  color text NOT NULL,
  igdb_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (draw_id, club_id) REFERENCES game_shelf.draws(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (draw_id, media_type) REFERENCES game_shelf.draws(id, media_type),
  -- Leaving a draw takes your picks off its communal shelf.
  FOREIGN KEY (draw_id, contributor_id) REFERENCES game_shelf.draw_participants(draw_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (artwork_asset_id, club_id) REFERENCES game_shelf.artwork_assets(id, club_id),
  UNIQUE (id, draw_id, contributor_id, normalized_title)
);
CREATE INDEX draw_picks_draw_idx ON game_shelf.draw_picks(draw_id, position);
CREATE INDEX draw_picks_club_idx ON game_shelf.draw_picks(club_id);
CREATE INDEX draw_picks_item_idx ON game_shelf.draw_picks(shelf_item_id) WHERE shelf_item_id IS NOT NULL;
CREATE INDEX draw_picks_artwork_idx ON game_shelf.draw_picks(artwork_asset_id) WHERE artwork_asset_id IS NOT NULL;

-- Titles a member has said they already played, watched or heard, when swapping an assignment.
CREATE TABLE game_shelf.consumed_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL,
  member_id uuid NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('game', 'film', 'music')),
  normalized_title text NOT NULL,
  title text NOT NULL,
  assignment_id uuid REFERENCES game_shelf.assignments(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (club_id, member_id) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE,
  UNIQUE (club_id, member_id, media_type, normalized_title)
);

CREATE TABLE game_shelf.room_layouts (
  club_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  -- Validated in full by parseRoomDesign (src/lib/room-design.ts); the database bounds its shape and size.
  design jsonb NOT NULL CHECK (
    jsonb_typeof(design) = 'object' AND jsonb_typeof(design -> 'palette') = 'object'
    AND jsonb_typeof(design -> 'furniture') = 'array' AND jsonb_array_length(design -> 'furniture') <= 30
    AND octet_length(design::text) <= 16384
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, owner_id),
  FOREIGN KEY (club_id, owner_id) REFERENCES game_shelf.memberships(club_id, user_id) ON DELETE CASCADE
);

-- Migrate rounds, nominations and participants ------------------------------------------------

-- The latest copy of each member's title becomes their shelf item.
INSERT INTO game_shelf.shelf_items (club_id, owner_id, media_type, title, normalized_title, creator, cover,
  artwork_asset_id, platforms, hours, note, color, igdb_id, created_at)
SELECT DISTINCT ON (club_id, contributor_id, media_type, normalized_title)
  club_id, contributor_id, media_type, title, normalized_title, creator, cover,
  artwork_asset_id, platforms, hours, note, color, igdb_id, created_at
FROM game_shelf.nominations
ORDER BY club_id, contributor_id, media_type, normalized_title, created_at DESC, id DESC;

-- Every round gets three draws. The game draw keeps the round's status; film and music draws
-- are open in an open round and were never run in earlier ones.
INSERT INTO game_shelf.draws (round_id, club_id, media_type, per_member, status, created_at)
SELECT r.id, r.club_id, t.media_type, r.max_nominations,
  CASE WHEN t.media_type = 'game' THEN r.status WHEN r.status = 'open' THEN 'open' ELSE 'skipped' END,
  r.created_at
FROM game_shelf.rounds r CROSS JOIN (VALUES ('game'), ('film'), ('music')) t(media_type);

INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id, joined_at)
SELECT d.id, p.club_id, p.user_id, p.joined_at
FROM game_shelf.participants p JOIN game_shelf.draws d ON d.round_id = p.round_id AND d.media_type = 'game';

-- Participants' game nominations become their draw's communal shelf, keeping their IDs so
-- assignments map directly. Non-participants' nominations were never drawable; they are on
-- their owners' shelves now.
INSERT INTO game_shelf.draw_picks (id, draw_id, club_id, contributor_id, shelf_item_id, position, media_type, title,
  normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id, created_at)
SELECT n.id, d.id, n.club_id, n.contributor_id, s.id,
  row_number() OVER (PARTITION BY d.id ORDER BY n.created_at, n.id)::integer,
  n.media_type, n.title, n.normalized_title, n.creator, n.cover, n.artwork_asset_id, n.platforms, n.hours, n.note, n.color, n.igdb_id, n.created_at
FROM game_shelf.nominations n
JOIN game_shelf.draws d ON d.round_id = n.round_id AND d.media_type = 'game'
JOIN game_shelf.draw_participants dp ON dp.draw_id = d.id AND dp.user_id = n.contributor_id
LEFT JOIN game_shelf.shelf_items s ON s.club_id = n.club_id AND s.owner_id = n.contributor_id
  AND s.media_type = n.media_type AND s.normalized_title = n.normalized_title
WHERE n.media_type = 'game';

-- Assignments: from round participants and nominations to draw participants and picks.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'game_shelf.assignments'::regclass AND contype IN ('f', 'u')
      AND conname <> 'assignments_id_club_id_recipient_id_key'
  LOOP
    EXECUTE format('ALTER TABLE game_shelf.assignments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE game_shelf.assignments ADD COLUMN draw_id uuid, ADD COLUMN pick_id uuid;
UPDATE game_shelf.assignments a SET draw_id = d.id, pick_id = a.nomination_id
FROM game_shelf.draws d WHERE d.round_id = a.round_id AND d.media_type = 'game';
ALTER TABLE game_shelf.assignments
  ALTER COLUMN draw_id SET NOT NULL,
  ALTER COLUMN pick_id SET NOT NULL,
  DROP COLUMN nomination_id,
  ADD FOREIGN KEY (round_id, club_id) REFERENCES game_shelf.rounds(id, club_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (draw_id, club_id) REFERENCES game_shelf.draws(id, club_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (draw_id, recipient_id) REFERENCES game_shelf.draw_participants(draw_id, user_id),
  ADD FOREIGN KEY (draw_id, contributor_id) REFERENCES game_shelf.draw_participants(draw_id, user_id),
  ADD CONSTRAINT assignments_pick_fkey FOREIGN KEY (pick_id, draw_id, contributor_id, normalized_title)
    REFERENCES game_shelf.draw_picks(id, draw_id, contributor_id, normalized_title),
  ADD CONSTRAINT assignments_draw_recipient_key UNIQUE (draw_id, recipient_id),
  ADD CONSTRAINT assignments_draw_contributor_key UNIQUE (draw_id, contributor_id),
  ADD CONSTRAINT assignments_draw_pick_key UNIQUE (draw_id, pick_id),
  ADD CONSTRAINT assignments_draw_title_key UNIQUE (draw_id, normalized_title);

-- Notes stay with the item they were written about, even after a swap.
ALTER TABLE game_shelf.playthrough_notes ADD COLUMN pick_id uuid REFERENCES game_shelf.draw_picks(id) ON DELETE CASCADE;
UPDATE game_shelf.playthrough_notes n SET pick_id = a.pick_id FROM game_shelf.assignments a WHERE a.id = n.assignment_id;
ALTER TABLE game_shelf.playthrough_notes ALTER COLUMN pick_id SET NOT NULL;

DROP POLICY round_create ON game_shelf.rounds;
DROP POLICY round_update ON game_shelf.rounds;
DROP POLICY assignment_read ON game_shelf.assignments;
DROP POLICY assignment_progress ON game_shelf.assignments;
DROP TABLE game_shelf.nominations;
DROP TABLE game_shelf.participants;
ALTER TABLE game_shelf.rounds DROP COLUMN status, DROP COLUMN max_nominations;

-- Access helpers ------------------------------------------------------------------------------

CREATE FUNCTION game_shelf_private.draw_open(target_draw uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
    WHERE d.id = target_draw AND d.status = 'open' AND r.submission_deadline > now());
$$;

CREATE FUNCTION game_shelf_private.draw_revealed(target_draw uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
    WHERE d.id = target_draw AND d.status IN ('drawn', 'archived') AND r.reveal_at <= now());
$$;

-- Kept for callers of the round-level checks: a round is open while any of its draws is.
CREATE OR REPLACE FUNCTION game_shelf_private.round_open(target_round uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
    WHERE r.id = target_round AND d.status = 'open' AND r.submission_deadline > now());
$$;

CREATE OR REPLACE FUNCTION game_shelf_private.round_revealed(target_round uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
    WHERE r.id = target_round AND d.status IN ('drawn', 'archived') AND r.reveal_at <= now());
$$;

-- Serializes communal-shelf changes for one draw. Any member may lock their club's draws.
CREATE FUNCTION game_shelf_private.lock_draw(target_draw uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM game_shelf.draws WHERE id = target_draw AND game_shelf_private.is_member(club_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501'; END IF;
END $$;

-- Guards ---------------------------------------------------------------------------------------

CREATE FUNCTION game_shelf_private.guard_shelf_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.club_id, NEW.owner_id, NEW.media_type)
    IS DISTINCT FROM (OLD.id, OLD.club_id, OLD.owner_id, OLD.media_type) THEN
    RAISE EXCEPTION 'A shelf item cannot be moved to another member or shelf.' USING ERRCODE = '23514';
  END IF;
  NEW.normalized_title := lower(regexp_replace(normalize(NEW.title, NFKC), '[^[:alnum:]]', '', 'g'));
  -- Serialize additions to one shelf, so concurrent requests can't overfill it.
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.club_id::text || ':' || NEW.owner_id::text || ':' || NEW.media_type, 8));
  END IF;
  IF TG_OP = 'INSERT' AND (
    SELECT count(*) FROM game_shelf.shelf_items
    WHERE club_id = NEW.club_id AND owner_id = NEW.owner_id AND media_type = NEW.media_type
  ) >= 40 THEN
    RAISE EXCEPTION 'This shelf is full.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shelf_item_guard BEFORE INSERT OR UPDATE ON game_shelf.shelf_items
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_shelf_item();

CREATE FUNCTION game_shelf_private.guard_draw_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; target uuid;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.draw_id ELSE NEW.draw_id END;
  SELECT * INTO d FROM game_shelf.draws WHERE id = target FOR UPDATE;
  IF NOT game_shelf_private.draw_open(target) THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT FROM game_shelf.shelf_items
    WHERE club_id = d.club_id AND owner_id = NEW.user_id AND media_type = d.media_type) THEN
    RAISE EXCEPTION 'Put something on this shelf in your room before joining its draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER draw_participant_guard BEFORE INSERT OR DELETE ON game_shelf.draw_participants
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_draw_participant();

CREATE FUNCTION game_shelf_private.guard_draw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE deadline timestamptz;
BEGIN
  IF (NEW.id, NEW.round_id, NEW.club_id, NEW.media_type) IS DISTINCT FROM (OLD.id, OLD.round_id, OLD.club_id, OLD.media_type) THEN
    RAISE EXCEPTION 'A draw cannot be moved to another round or shelf.' USING ERRCODE = '23514';
  END IF;
  SELECT submission_deadline INTO deadline FROM game_shelf.rounds WHERE id = NEW.round_id;
  IF NEW.per_member <> OLD.per_member AND (OLD.status <> 'open' OR deadline <= now()) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status = 'drawn') OR (OLD.status = 'drawn' AND NEW.status = 'archived')
    OR (OLD.status = 'open' AND NEW.status = 'skipped' AND deadline <= now())
  ) THEN
    RAISE EXCEPTION 'A saved draw cannot be reopened or replaced.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER draw_guard BEFORE UPDATE ON game_shelf.draws
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_draw();

CREATE FUNCTION game_shelf_private.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; p game_shelf.draw_picks;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = NEW.draw_id FOR UPDATE;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'This draw has already been saved.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO p FROM game_shelf.draw_picks WHERE id = NEW.pick_id;
  IF NEW.round_id <> d.round_id THEN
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
CREATE TRIGGER assignment_guard BEFORE INSERT ON game_shelf.assignments
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_assignment();

-- Deferred checks see the final transaction state: a draw is either complete or absent.
CREATE FUNCTION game_shelf_private.check_complete_draw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE target uuid; state text; participants_count bigint; assignments_count bigint;
BEGIN
  IF TG_TABLE_NAME = 'draws' THEN target := NEW.id;
  ELSE target := CASE WHEN TG_OP = 'DELETE' THEN OLD.draw_id ELSE NEW.draw_id END; END IF;
  SELECT status INTO state FROM game_shelf.draws WHERE id = target;
  IF state IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO participants_count FROM game_shelf.draw_participants WHERE draw_id = target;
  SELECT count(*) INTO assignments_count FROM game_shelf.assignments WHERE draw_id = target;
  IF (state IN ('open', 'skipped') AND assignments_count <> 0)
    OR (state IN ('drawn', 'archived') AND (participants_count < 2 OR assignments_count <> participants_count)) THEN
    RAISE EXCEPTION 'A draw must assign every participant exactly once, in one transaction.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER draw_complete AFTER INSERT OR UPDATE ON game_shelf.draws
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION game_shelf_private.check_complete_draw();
CREATE CONSTRAINT TRIGGER assignment_draw_complete AFTER INSERT OR DELETE ON game_shelf.assignments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION game_shelf_private.check_complete_draw();

-- A note is filed under the item its assignment currently points to.
CREATE FUNCTION game_shelf_private.note_pick() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  SELECT pick_id INTO NEW.pick_id FROM game_shelf.assignments WHERE id = NEW.assignment_id;
  RETURN NEW;
END $$;
CREATE TRIGGER note_pick BEFORE INSERT ON game_shelf.playthrough_notes
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.note_pick();

-- Communal shelf ---------------------------------------------------------------------------------

-- Replaces a draw's communal shelf with the given shelf items, in order. The caller chooses the
-- items at random; this checks they come from participants' own shelves in fair shares:
-- everyone gives min(per_member, shelf size), the shortfall is made up by participants with
-- spare items, and nobody who could still give more has two fewer extras than another.
CREATE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d game_shelf.draws; fair boolean;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  item_ids := coalesce(item_ids, '{}');
  IF cardinality(item_ids) <> (SELECT count(DISTINCT id) FROM unnest(item_ids) i(id)) THEN
    RAISE EXCEPTION 'Each item can be on the communal shelf once.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(item_ids) i(id)
    LEFT JOIN game_shelf.shelf_items s ON s.id = i.id AND s.club_id = d.club_id AND s.media_type = d.media_type
    LEFT JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = s.owner_id
    WHERE p.user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'The communal shelf can only hold participants’ own items.' USING ERRCODE = '23514';
  END IF;
  WITH sizes AS (
    SELECT p.user_id, count(s.id)::integer AS size FROM game_shelf.draw_participants p
    LEFT JOIN game_shelf.shelf_items s ON s.club_id = d.club_id AND s.owner_id = p.user_id AND s.media_type = d.media_type
    WHERE p.draw_id = d.id GROUP BY p.user_id
  ), counts AS (
    SELECT s.owner_id AS user_id, count(*)::integer AS n FROM unnest(item_ids) i(id)
    JOIN game_shelf.shelf_items s ON s.id = i.id GROUP BY s.owner_id
  ), shares AS (
    SELECT z.size, coalesce(c.n, 0) AS n, least(d.per_member, z.size) AS base
    FROM sizes z LEFT JOIN counts c USING (user_id)
  )
  SELECT coalesce(
    bool_and(n >= base AND n <= size)
      AND sum(n) = least(d.per_member::bigint * count(*), sum(size))
      AND bool_and(n >= size OR n - base >= (SELECT max(n - base) FROM shares) - 1),
    cardinality(item_ids) = 0)
  INTO fair FROM shares;
  IF NOT fair THEN
    RAISE EXCEPTION 'Every participant must contribute a fair share to the communal shelf.' USING ERRCODE = '23514';
  END IF;
  DELETE FROM game_shelf.draw_picks WHERE draw_id = d.id;
  INSERT INTO game_shelf.draw_picks (draw_id, club_id, contributor_id, shelf_item_id, position, media_type, title,
    normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
  SELECT d.id, s.club_id, s.owner_id, s.id, i.position::integer, s.media_type, s.title,
    s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
  FROM unnest(item_ids) WITH ORDINALITY i(id, position) JOIN game_shelf.shelf_items s ON s.id = i.id;
END $$;

-- Swaps the caller's revealed assignment, which they say they have already consumed, for another
-- item from the same contributor, chosen at random: another of that contributor's picks on this
-- communal shelf that nobody has, otherwise an item from the rest of their own shelf. The new item
-- must not be assigned to anyone else in the draw, must not be a title the caller has had, and must
-- run on the caller's platforms if it is a game. Records the rejected title and returns the new pick.
CREATE FUNCTION game_shelf_private.reject_assignment(target_assignment uuid) RETURNS uuid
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
    RAISE EXCEPTION 'You can swap an assignment after the reveal, until the next round opens.' USING ERRCODE = '23514';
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

-- Pairing history per media type -----------------------------------------------------------------

-- For each draw, the pairings from the club's earlier drawn draws of the same media type within
-- its window. rounds_ago 1 is the most recent earlier draw, by round month. security_invoker
-- applies the caller's row-level security: organizers see the full history.
CREATE VIEW game_shelf.recent_pairings WITH (security_invoker = true, security_barrier = true) AS
SELECT target.id AS draw_id, target.round_id, target.club_id, target.media_type, earlier.rounds_ago,
  earlier.id AS earlier_draw_id, a.recipient_id, a.contributor_id
FROM game_shelf.draws target
JOIN game_shelf.rounds tr ON tr.id = target.round_id
JOIN game_shelf.clubs c ON c.id = target.club_id
CROSS JOIN LATERAL (
  SELECT d.id, row_number() OVER (ORDER BY r.month DESC)::integer AS rounds_ago
  FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
  WHERE d.club_id = target.club_id AND d.media_type = target.media_type AND r.month < tr.month
    AND d.status IN ('drawn', 'archived')
) earlier
JOIN game_shelf.assignments a ON a.draw_id = earlier.id
WHERE earlier.rounds_ago <= c.pairing_history_rounds;

-- Admin desk: same JSON as 007, read from draws. A round's status is its game draw's.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_snapshot(session_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  SELECT jsonb_build_object(
    'clubs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'createdAt', c.created_at,
      'memberCount', (SELECT count(*) FROM game_shelf.memberships m WHERE m.club_id = c.id)
    ) ORDER BY c.created_at, c.id) FROM game_shelf.clubs c), '[]'::jsonb),
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'clubId', m.club_id, 'displayName', u.display_name, 'initials', u.initials,
      'platforms', u.platforms, 'role', m.role, 'joinedAt', m.joined_at,
      'accountId', i.subject, 'email', au.email
    ) ORDER BY m.joined_at, u.display_name, u.id)
      FROM game_shelf.memberships m
      JOIN game_shelf.users u ON u.id = m.user_id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"), '[]'::jsonb),
    'rounds', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'clubId', r.club_id, 'month', r.month, 'title', r.title,
      'submissionDeadline', r.submission_deadline, 'revealAt', r.reveal_at,
      'maxNominations', g.per_member, 'status', CASE WHEN g.status = 'skipped' THEN 'archived' ELSE g.status END,
      'participantCount', (SELECT count(*) FROM game_shelf.draw_participants p WHERE p.draw_id = g.id),
      'nominationCount', (SELECT count(*) FROM game_shelf.draw_picks n WHERE n.draw_id = g.id),
      'assignmentCount', (SELECT count(*) FROM game_shelf.assignments a WHERE a.draw_id = g.id)
    ) ORDER BY r.month DESC, r.created_at DESC)
      FROM game_shelf.rounds r JOIN game_shelf.draws g ON g.round_id = r.id AND g.media_type = 'game'), '[]'::jsonb),
    'accounts', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'accountId', a."accountId", 'email', u.email, 'name', u.name, 'linkedMemberId', i.user_id
    ) ORDER BY lower(u.email), a."accountId")
      FROM game_shelf_auth.account a
      JOIN game_shelf_auth."user" u ON u.id = a."userId"
      LEFT JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = a."accountId"
      WHERE a."providerId" = 'google' AND u."emailVerified"), '[]'::jsonb),
    'invitations', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', v.id, 'clubId', v.club_id, 'role', v.role, 'createdAt', v.created_at, 'expiresAt', v.expires_at,
      'acceptedBy', v.accepted_by, 'acceptedAt', v.accepted_at, 'revokedAt', v.revoked_at
    ) ORDER BY v.created_at DESC) FROM (SELECT * FROM game_shelf.invitations ORDER BY created_at DESC LIMIT 50) v), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

-- Opens a round with its three draws, each with `nomination_limit` items per member. Earlier
-- draws close: run ones are archived, and ones never run are skipped once their deadline passes.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_create_round(
  session_token text, target_club uuid, round_month date, round_title text,
  deadline timestamptz, reveal_time timestamptz, nomination_limit integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE new_round uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  PERFORM game_shelf_private.close_earlier_draws(target_club);
  INSERT INTO game_shelf.rounds (club_id, month, title, submission_deadline, reveal_at)
    VALUES (target_club, round_month, btrim(round_title), deadline, reveal_time)
    RETURNING id INTO new_round;
  INSERT INTO game_shelf.draws (round_id, club_id, media_type, per_member)
    SELECT new_round, target_club, t, nomination_limit FROM unnest(ARRAY['game', 'film', 'music']) t;
  RETURN new_round;
END $$;

-- Before a new round: refuses while a draw is still taking part, then closes earlier draws.
-- Used by admin_create_round only; organizers do the same through the app, under row-level
-- security and guard_draw's transition rules.
CREATE FUNCTION game_shelf_private.close_earlier_draws(target_club uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM game_shelf.draws WHERE club_id = target_club AND status IN ('open', 'drawn') FOR UPDATE;
  IF EXISTS (SELECT FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
    WHERE d.club_id = target_club AND d.status = 'open' AND r.submission_deadline > now()) THEN
    RAISE EXCEPTION 'Wait for the current round’s deadline, then run its draws, before opening another.' USING ERRCODE = '23514';
  END IF;
  UPDATE game_shelf.draws SET status = CASE status WHEN 'open' THEN 'skipped' ELSE 'archived' END
  WHERE club_id = target_club AND status IN ('open', 'drawn');
END $$;

-- Row-level security and grants -------------------------------------------------------------------

ALTER TABLE game_shelf.shelf_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.draw_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.draw_picks ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.consumed_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.room_layouts ENABLE ROW LEVEL SECURITY;

CREATE POLICY round_create ON game_shelf.rounds FOR INSERT TO game_shelf_app
WITH CHECK (game_shelf_private.is_organizer(club_id));

CREATE POLICY shelf_item_read ON game_shelf.shelf_items FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY shelf_item_create ON game_shelf.shelf_items FOR INSERT TO game_shelf_app
WITH CHECK (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY shelf_item_update ON game_shelf.shelf_items FOR UPDATE TO game_shelf_app
USING (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id))
WITH CHECK (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY shelf_item_delete ON game_shelf.shelf_items FOR DELETE TO game_shelf_app
USING (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));

CREATE POLICY draw_read ON game_shelf.draws FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY draw_create ON game_shelf.draws FOR INSERT TO game_shelf_app
WITH CHECK (game_shelf_private.is_organizer(club_id) AND status = 'open');
CREATE POLICY draw_update ON game_shelf.draws FOR UPDATE TO game_shelf_app
USING (game_shelf_private.is_organizer(club_id)) WITH CHECK (game_shelf_private.is_organizer(club_id));

CREATE POLICY draw_participant_read ON game_shelf.draw_participants FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY draw_participant_join ON game_shelf.draw_participants FOR INSERT TO game_shelf_app
WITH CHECK (user_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.draw_open(draw_id));
CREATE POLICY draw_participant_leave ON game_shelf.draw_participants FOR DELETE TO game_shelf_app
USING (user_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.draw_open(draw_id));

CREATE POLICY draw_pick_read ON game_shelf.draw_picks FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));

CREATE POLICY consumed_item_read ON game_shelf.consumed_items FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));

CREATE POLICY room_layout_read ON game_shelf.room_layouts FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY room_layout_create ON game_shelf.room_layouts FOR INSERT TO game_shelf_app
WITH CHECK (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY room_layout_update ON game_shelf.room_layouts FOR UPDATE TO game_shelf_app
USING (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id))
WITH CHECK (owner_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));

CREATE POLICY assignment_read ON game_shelf.assignments FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id) AND (game_shelf_private.is_organizer(club_id)
  OR (recipient_id = game_shelf_private.actor() AND game_shelf_private.draw_revealed(draw_id))));
CREATE POLICY assignment_progress ON game_shelf.assignments FOR UPDATE TO game_shelf_app
USING (recipient_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.draw_revealed(draw_id))
WITH CHECK (recipient_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.draw_revealed(draw_id));

GRANT SELECT ON game_shelf.shelf_items, game_shelf.draws, game_shelf.draw_participants,
  game_shelf.draw_picks, game_shelf.room_layouts, game_shelf.recent_pairings TO game_shelf_app;
-- Which assignment a title was rejected from stays private to the database.
GRANT SELECT (id, club_id, member_id, media_type, normalized_title, title, created_at) ON game_shelf.consumed_items TO game_shelf_app;
GRANT INSERT, DELETE ON game_shelf.shelf_items TO game_shelf_app;
GRANT UPDATE (title, normalized_title, creator, cover, artwork_asset_id, platforms, hours, note, color, igdb_id)
  ON game_shelf.shelf_items TO game_shelf_app;
GRANT INSERT ON game_shelf.draws TO game_shelf_app;
GRANT UPDATE (per_member, status) ON game_shelf.draws TO game_shelf_app;
GRANT INSERT, DELETE ON game_shelf.draw_participants TO game_shelf_app;
GRANT INSERT ON game_shelf.room_layouts TO game_shelf_app;
GRANT UPDATE (design, updated_at) ON game_shelf.room_layouts TO game_shelf_app;
-- Assignments keep only their progress grant from 001; draw_picks and consumed_items are written
-- only by replace_draw_picks and reject_assignment.

REVOKE ALL ON FUNCTION game_shelf_private.draw_open(uuid), game_shelf_private.draw_revealed(uuid),
  game_shelf_private.lock_draw(uuid), game_shelf_private.replace_draw_picks(uuid, uuid[]),
  game_shelf_private.reject_assignment(uuid), game_shelf_private.close_earlier_draws(uuid),
  game_shelf_private.guard_shelf_item(), game_shelf_private.guard_draw_participant(), game_shelf_private.guard_draw(),
  game_shelf_private.guard_assignment(), game_shelf_private.check_complete_draw(), game_shelf_private.note_pick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.draw_open(uuid), game_shelf_private.draw_revealed(uuid),
  game_shelf_private.lock_draw(uuid), game_shelf_private.replace_draw_picks(uuid, uuid[]),
  game_shelf_private.reject_assignment(uuid) TO game_shelf_app;
