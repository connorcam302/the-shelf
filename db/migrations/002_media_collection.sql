-- Keep existing PostgreSQL identifiers and data compatible with deployed shelves.
ALTER TABLE game_shelf.nominations
  ADD COLUMN media_type text NOT NULL DEFAULT 'game' CHECK (media_type IN ('game', 'film', 'music')),
  ADD COLUMN creator text NOT NULL DEFAULT '' CHECK (length(creator) <= 100);
ALTER TABLE game_shelf.nominations
  DROP CONSTRAINT nominations_platforms_check,
  DROP CONSTRAINT nominations_hours_check,
  ALTER COLUMN hours TYPE numeric(8,4) USING hours::numeric,
  ADD CONSTRAINT nominations_media_platforms_check CHECK (
    (media_type = 'game' AND cardinality(platforms) BETWEEN 1 AND 4
      AND platforms <@ ARRAY['PC', 'Switch', 'PlayStation', 'Xbox']::text[])
    OR (media_type IN ('film', 'music') AND cardinality(platforms) = 0)
  ),
  ADD CONSTRAINT nominations_media_hours_check CHECK (
    (media_type = 'game' AND hours BETWEEN 1 AND 1000 AND hours = trunc(hours))
    OR (media_type IN ('film', 'music') AND hours > 0 AND hours <= 25)
  );
ALTER TABLE game_shelf.nominations DROP CONSTRAINT nominations_round_id_contributor_id_normalized_title_key;
ALTER TABLE game_shelf.nominations ADD CONSTRAINT nominations_type_title_unique
  UNIQUE (round_id, contributor_id, media_type, normalized_title);
GRANT UPDATE (creator) ON game_shelf.nominations TO game_shelf_app;

CREATE OR REPLACE FUNCTION game_shelf_private.guard_pool() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r game_shelf.rounds; target_round uuid;
BEGIN
  target_round := CASE WHEN TG_OP = 'DELETE' THEN OLD.round_id ELSE NEW.round_id END;
  SELECT * INTO r FROM game_shelf.rounds WHERE id = target_round FOR UPDATE;
  IF r.status <> 'open' OR r.submission_deadline <= now() THEN
    RAISE EXCEPTION 'Submissions and participation are closed for this round.' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'nominations' THEN
    IF TG_OP = 'UPDATE' AND (NEW.id, NEW.round_id, NEW.club_id, NEW.contributor_id, NEW.media_type)
      IS DISTINCT FROM (OLD.id, OLD.round_id, OLD.club_id, OLD.contributor_id, OLD.media_type) THEN
      RAISE EXCEPTION 'A nomination cannot be moved to another round, member or media type.' USING ERRCODE = '23514';
    END IF;
    IF TG_OP <> 'DELETE' THEN
      NEW.normalized_title := lower(regexp_replace(normalize(NEW.title, NFKC), '[^[:alnum:]]', '', 'g'));
    END IF;
    IF TG_OP = 'INSERT' AND (
      SELECT count(*) FROM game_shelf.nominations WHERE round_id = NEW.round_id
        AND contributor_id = NEW.contributor_id AND media_type = NEW.media_type
    ) >= r.max_nominations THEN
      RAISE EXCEPTION 'The nomination limit for this media type has been reached.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
