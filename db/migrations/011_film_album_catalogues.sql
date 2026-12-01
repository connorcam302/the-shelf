-- 011: film and album catalogue IDs. Films picked from TMDB keep their TMDB ID, and albums picked
-- from MusicBrainz keep their release-group MBID, as games keep their IGDB ID.
--
-- Communal-shelf picks copy them from the shelf item they came from, so the pick functions from
-- 008 stay as they are: a trigger fills both columns on every new pick.

ALTER TABLE game_shelf.shelf_items
  ADD COLUMN tmdb_id bigint CHECK (tmdb_id > 0),
  ADD COLUMN musicbrainz_id uuid,
  ADD CONSTRAINT shelf_items_catalog_media_check CHECK (
    (tmdb_id IS NULL OR media_type = 'film') AND (musicbrainz_id IS NULL OR media_type = 'music')
  );

ALTER TABLE game_shelf.draw_picks
  ADD COLUMN tmdb_id bigint,
  ADD COLUMN musicbrainz_id uuid;

CREATE FUNCTION game_shelf_private.copy_pick_catalog_ids() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.shelf_item_id IS NOT NULL THEN
    SELECT s.tmdb_id, s.musicbrainz_id INTO NEW.tmdb_id, NEW.musicbrainz_id
    FROM game_shelf.shelf_items s WHERE s.id = NEW.shelf_item_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION game_shelf_private.copy_pick_catalog_ids() FROM PUBLIC;

CREATE TRIGGER draw_pick_catalog_ids BEFORE INSERT ON game_shelf.draw_picks
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.copy_pick_catalog_ids();

GRANT UPDATE (tmdb_id, musicbrainz_id) ON game_shelf.shelf_items TO game_shelf_app;
