-- 031: keep our own copy of catalogue covers.
--
-- Covers chosen from IGDB, TMDB or the Cover Art Archive used to be loaded from those sites on
-- every visit. Cover Art Archive covers redirect twice before the image arrives, and the redirects
-- can't be cached, so an album shelf took seconds to fill even on a return visit. Now the app
-- downloads a catalogue cover once, after it's added to a shelf, and stores it like an upload: an
-- artwork asset belonging to the shelf's owner, with `cover` pointing at its display variant.
--
-- cover_source remembers the catalogue URL the stored copy came from, for attribution and so a
-- lost copy can be downloaded again. It's empty for uploads and for covers that weren't stored.

ALTER TABLE game_shelf.shelf_items
  ADD COLUMN cover_source text NOT NULL DEFAULT '' CHECK (length(cover_source) <= 2048);

-- Owners change their own items (shelf_item_update); the app sets this alongside cover and artwork_asset_id.
GRANT UPDATE (cover_source) ON game_shelf.shelf_items TO game_shelf_app;
