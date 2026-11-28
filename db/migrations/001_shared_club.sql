-- Application connections inherit this role; migration connections own the schema.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'game_shelf_app') THEN
    CREATE ROLE game_shelf_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

CREATE SCHEMA game_shelf;
CREATE SCHEMA game_shelf_private;
REVOKE ALL ON SCHEMA game_shelf, game_shelf_private FROM PUBLIC;
GRANT USAGE ON SCHEMA game_shelf, game_shelf_private TO game_shelf_app;

CREATE TABLE game_shelf.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 80),
  initials text NOT NULL CHECK (length(initials) BETWEEN 1 AND 4),
  platforms text[] NOT NULL DEFAULT '{PC}' CHECK (
    cardinality(platforms) BETWEEN 1 AND 4 AND platforms <@ ARRAY['PC', 'Switch', 'PlayStation', 'Xbox']::text[]
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game_shelf.clubs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game_shelf.memberships (
  club_id uuid NOT NULL REFERENCES game_shelf.clubs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES game_shelf.users(id),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('organizer', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, user_id)
);
CREATE INDEX memberships_user_idx ON game_shelf.memberships(user_id, club_id);

CREATE TABLE game_shelf.rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES game_shelf.clubs(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  submission_deadline timestamptz NOT NULL,
  reveal_at timestamptz NOT NULL CHECK (reveal_at >= submission_deadline),
  max_nominations integer NOT NULL DEFAULT 3 CHECK (max_nominations BETWEEN 1 AND 10),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'drawn', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (club_id, month),
  UNIQUE (id, club_id)
);

CREATE TABLE game_shelf.participants (
  round_id uuid NOT NULL,
  club_id uuid NOT NULL,
  user_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (round_id, user_id),
  FOREIGN KEY (round_id, club_id) REFERENCES game_shelf.rounds(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, user_id) REFERENCES game_shelf.memberships(club_id, user_id)
);
CREATE INDEX participants_club_idx ON game_shelf.participants(club_id);

CREATE TABLE game_shelf.nominations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  club_id uuid NOT NULL,
  contributor_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
  normalized_title text NOT NULL CHECK (length(normalized_title) BETWEEN 1 AND 100),
  cover text NOT NULL DEFAULT '' CHECK (length(cover) <= 3000000),
  platforms text[] NOT NULL CHECK (
    cardinality(platforms) BETWEEN 1 AND 4 AND platforms <@ ARRAY['PC', 'Switch', 'PlayStation', 'Xbox']::text[]
  ),
  hours integer NOT NULL CHECK (hours BETWEEN 1 AND 1000),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 600),
  color text NOT NULL DEFAULT '#405b4e' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  igdb_id bigint CHECK (igdb_id > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (round_id, club_id) REFERENCES game_shelf.rounds(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, contributor_id) REFERENCES game_shelf.memberships(club_id, user_id),
  UNIQUE (round_id, contributor_id, normalized_title),
  UNIQUE (id, round_id, contributor_id, normalized_title)
);
CREATE INDEX nominations_club_idx ON game_shelf.nominations(club_id);

CREATE TABLE game_shelf.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  club_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  contributor_id uuid NOT NULL,
  nomination_id uuid NOT NULL,
  normalized_title text NOT NULL,
  progress text NOT NULL DEFAULT 'Not started' CHECK (progress IN ('Not started', 'Playing', 'Finished', 'Stopped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (recipient_id <> contributor_id),
  FOREIGN KEY (round_id, club_id) REFERENCES game_shelf.rounds(id, club_id) ON DELETE CASCADE,
  FOREIGN KEY (round_id, recipient_id) REFERENCES game_shelf.participants(round_id, user_id),
  FOREIGN KEY (round_id, contributor_id) REFERENCES game_shelf.participants(round_id, user_id),
  FOREIGN KEY (nomination_id, round_id, contributor_id, normalized_title)
    REFERENCES game_shelf.nominations(id, round_id, contributor_id, normalized_title),
  UNIQUE (round_id, recipient_id),
  UNIQUE (round_id, contributor_id),
  UNIQUE (round_id, nomination_id),
  UNIQUE (round_id, normalized_title),
  UNIQUE (id, club_id, recipient_id)
);
CREATE INDEX assignments_club_idx ON game_shelf.assignments(club_id);

CREATE TABLE game_shelf.playthrough_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL,
  club_id uuid NOT NULL,
  author_id uuid NOT NULL,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  spoiler boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (assignment_id, club_id, author_id)
    REFERENCES game_shelf.assignments(id, club_id, recipient_id) ON DELETE CASCADE
);
CREATE INDEX notes_assignment_idx ON game_shelf.playthrough_notes(assignment_id, created_at);
CREATE INDEX notes_club_idx ON game_shelf.playthrough_notes(club_id);

-- The actor is set only by trusted server code, for the duration of one transaction.
CREATE FUNCTION game_shelf_private.actor() RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('game_shelf.actor_id', true), '')::uuid;
$$;

CREATE FUNCTION game_shelf_private.is_member(target_club uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.memberships
    WHERE club_id = target_club AND user_id = game_shelf_private.actor());
$$;

CREATE FUNCTION game_shelf_private.is_organizer(target_club uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.memberships
    WHERE club_id = target_club AND user_id = game_shelf_private.actor() AND role = 'organizer');
$$;

CREATE FUNCTION game_shelf_private.shares_club(target_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT target_user = game_shelf_private.actor() OR EXISTS (
    SELECT FROM game_shelf.memberships own JOIN game_shelf.memberships other USING (club_id)
    WHERE own.user_id = game_shelf_private.actor() AND other.user_id = target_user
  );
$$;

CREATE FUNCTION game_shelf_private.round_open(target_round uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.rounds WHERE id = target_round
    AND status = 'open' AND submission_deadline > now());
$$;

CREATE FUNCTION game_shelf_private.round_revealed(target_round uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM game_shelf.rounds WHERE id = target_round
    AND status IN ('drawn', 'archived') AND reveal_at <= now());
$$;

-- Lock the round for all pool mutations, serializing submissions with the draw.
CREATE FUNCTION game_shelf_private.guard_pool() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r game_shelf.rounds; target_round uuid;
BEGIN
  target_round := CASE WHEN TG_OP = 'DELETE' THEN OLD.round_id ELSE NEW.round_id END;
  SELECT * INTO r FROM game_shelf.rounds WHERE id = target_round FOR UPDATE;
  IF r.status <> 'open' OR r.submission_deadline <= now() THEN
    RAISE EXCEPTION 'Submissions and participation are closed for this round.' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'nominations' THEN
    IF TG_OP = 'UPDATE' AND (NEW.id, NEW.round_id, NEW.club_id, NEW.contributor_id)
      IS DISTINCT FROM (OLD.id, OLD.round_id, OLD.club_id, OLD.contributor_id) THEN
      RAISE EXCEPTION 'A nomination cannot be moved to another round or member.' USING ERRCODE = '23514';
    END IF;
    IF TG_OP <> 'DELETE' THEN
      NEW.normalized_title := lower(regexp_replace(normalize(NEW.title, NFKC), '[^[:alnum:]]', '', 'g'));
    END IF;
    IF TG_OP = 'INSERT' AND (
      SELECT count(*) FROM game_shelf.nominations WHERE round_id = NEW.round_id AND contributor_id = NEW.contributor_id
    ) >= r.max_nominations THEN
      RAISE EXCEPTION 'The nomination limit has been reached.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER nominations_guard BEFORE INSERT OR UPDATE OR DELETE ON game_shelf.nominations
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_pool();
CREATE TRIGGER participants_guard BEFORE INSERT OR DELETE ON game_shelf.participants
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_pool();

CREATE FUNCTION game_shelf_private.guard_round_status() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status = 'drawn') OR (OLD.status = 'drawn' AND NEW.status = 'archived')
  ) THEN
    RAISE EXCEPTION 'A saved draw cannot be reopened or replaced.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER round_status_guard BEFORE UPDATE ON game_shelf.rounds
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_round_status();

CREATE FUNCTION game_shelf_private.guard_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r game_shelf.rounds;
BEGIN
  SELECT * INTO r FROM game_shelf.rounds WHERE id = NEW.round_id FOR UPDATE;
  IF r.status <> 'open' THEN
    RAISE EXCEPTION 'This round already has a saved draw.' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT FROM game_shelf.users u JOIN game_shelf.nominations n ON n.id = NEW.nomination_id
    WHERE u.id = NEW.recipient_id AND u.platforms && n.platforms
  ) THEN
    RAISE EXCEPTION 'The assigned game is incompatible with the recipient.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_guard BEFORE INSERT ON game_shelf.assignments
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.guard_assignment();

-- Deferred checks see the final transaction state: a draw is either complete or absent.
CREATE FUNCTION game_shelf_private.check_complete_draw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE target_round uuid; state text; participants_count bigint; assignments_count bigint;
BEGIN
  IF TG_TABLE_NAME = 'rounds' THEN target_round := NEW.id;
  ELSE target_round := CASE WHEN TG_OP = 'DELETE' THEN OLD.round_id ELSE NEW.round_id END; END IF;
  SELECT status INTO state FROM game_shelf.rounds WHERE id = target_round;
  IF state IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO participants_count FROM game_shelf.participants WHERE round_id = target_round;
  SELECT count(*) INTO assignments_count FROM game_shelf.assignments WHERE round_id = target_round;
  IF (state = 'open' AND assignments_count <> 0)
    OR (state IN ('drawn', 'archived') AND (participants_count < 2 OR assignments_count <> participants_count)) THEN
    RAISE EXCEPTION 'A draw must assign every participant exactly once, in one transaction.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER round_draw_complete AFTER INSERT OR UPDATE ON game_shelf.rounds
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION game_shelf_private.check_complete_draw();
CREATE CONSTRAINT TRIGGER assignment_draw_complete AFTER INSERT OR DELETE ON game_shelf.assignments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION game_shelf_private.check_complete_draw();

ALTER TABLE game_shelf.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.clubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.nominations ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_shelf.playthrough_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_read ON game_shelf.users FOR SELECT TO game_shelf_app
USING (game_shelf_private.shares_club(id));
CREATE POLICY club_read ON game_shelf.clubs FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(id));
CREATE POLICY membership_read ON game_shelf.memberships FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY round_read ON game_shelf.rounds FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY round_create ON game_shelf.rounds FOR INSERT TO game_shelf_app
WITH CHECK (game_shelf_private.is_organizer(club_id) AND status = 'open');
CREATE POLICY round_update ON game_shelf.rounds FOR UPDATE TO game_shelf_app
USING (game_shelf_private.is_organizer(club_id)) WITH CHECK (game_shelf_private.is_organizer(club_id));
CREATE POLICY participant_read ON game_shelf.participants FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY participant_join ON game_shelf.participants FOR INSERT TO game_shelf_app
WITH CHECK (user_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id));
CREATE POLICY participant_leave ON game_shelf.participants FOR DELETE TO game_shelf_app
USING (user_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id));
CREATE POLICY nomination_read ON game_shelf.nominations FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY nomination_create ON game_shelf.nominations FOR INSERT TO game_shelf_app
WITH CHECK (contributor_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id));
CREATE POLICY nomination_update ON game_shelf.nominations FOR UPDATE TO game_shelf_app
USING (contributor_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id))
WITH CHECK (contributor_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id));
CREATE POLICY nomination_delete ON game_shelf.nominations FOR DELETE TO game_shelf_app
USING (contributor_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_open(round_id));
CREATE POLICY assignment_read ON game_shelf.assignments FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id) AND (game_shelf_private.is_organizer(club_id)
  OR (recipient_id = game_shelf_private.actor() AND game_shelf_private.round_revealed(round_id))));
CREATE POLICY assignment_create ON game_shelf.assignments FOR INSERT TO game_shelf_app
WITH CHECK (game_shelf_private.is_organizer(club_id));
CREATE POLICY assignment_progress ON game_shelf.assignments FOR UPDATE TO game_shelf_app
USING (recipient_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_revealed(round_id))
WITH CHECK (recipient_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND game_shelf_private.round_revealed(round_id));
CREATE POLICY note_read ON game_shelf.playthrough_notes FOR SELECT TO game_shelf_app
USING (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));
CREATE POLICY note_create ON game_shelf.playthrough_notes FOR INSERT TO game_shelf_app
WITH CHECK (author_id = game_shelf_private.actor() AND game_shelf_private.is_member(club_id)
  AND EXISTS (SELECT FROM game_shelf.assignments WHERE id = assignment_id AND recipient_id = author_id));

GRANT SELECT ON ALL TABLES IN SCHEMA game_shelf TO game_shelf_app;
GRANT INSERT ON game_shelf.rounds, game_shelf.participants, game_shelf.nominations,
  game_shelf.assignments, game_shelf.playthrough_notes TO game_shelf_app;
GRANT DELETE ON game_shelf.participants, game_shelf.nominations TO game_shelf_app;
GRANT UPDATE (status) ON game_shelf.rounds TO game_shelf_app;
GRANT UPDATE (title, normalized_title, cover, platforms, hours, note, color, igdb_id)
  ON game_shelf.nominations TO game_shelf_app;
GRANT UPDATE (progress) ON game_shelf.assignments TO game_shelf_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA game_shelf_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.actor(), game_shelf_private.is_member(uuid),
  game_shelf_private.is_organizer(uuid), game_shelf_private.shares_club(uuid),
  game_shelf_private.round_open(uuid), game_shelf_private.round_revealed(uuid) TO game_shelf_app;
