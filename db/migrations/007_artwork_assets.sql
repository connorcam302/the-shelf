-- Uploaded cover art. Image files live on the artwork volume under a content-addressed
-- storage key; this table records which club may see each stored image.
CREATE TABLE game_shelf.artwork_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES game_shelf.clubs(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL,
  -- SHA-256 hex of the processing version and the original upload (see src/lib/artwork.ts).
  storage_key text NOT NULL CHECK (storage_key ~ '^[0-9a-f]{64}$'),
  -- Dimensions of the display variant, used to preserve the aspect ratio.
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  source_bytes integer NOT NULL CHECK (source_bytes BETWEEN 1 AND 2097152),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (club_id, uploaded_by) REFERENCES game_shelf.memberships(club_id, user_id),
  UNIQUE (club_id, storage_key),
  UNIQUE (id, club_id)
);
CREATE INDEX artwork_assets_storage_key_idx ON game_shelf.artwork_assets(storage_key);

-- A nomination may reference artwork from its own club only.
ALTER TABLE game_shelf.nominations
  ADD COLUMN artwork_asset_id uuid,
  ADD CONSTRAINT nominations_artwork_same_club
    FOREIGN KEY (artwork_asset_id, club_id) REFERENCES game_shelf.artwork_assets(id, club_id);
CREATE INDEX nominations_artwork_idx ON game_shelf.nominations(artwork_asset_id) WHERE artwork_asset_id IS NOT NULL;

ALTER TABLE game_shelf.artwork_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY artwork_read ON game_shelf.artwork_assets FOR SELECT TO game_shelf_app
USING (game_shelf_private.is_member(club_id));
CREATE POLICY artwork_create ON game_shelf.artwork_assets FOR INSERT TO game_shelf_app
WITH CHECK (uploaded_by = game_shelf_private.actor() AND game_shelf_private.is_member(club_id));

-- Asset records are immutable to the application; files are shared by storage key.
GRANT SELECT, INSERT ON game_shelf.artwork_assets TO game_shelf_app;
GRANT UPDATE (artwork_asset_id) ON game_shelf.nominations TO game_shelf_app;
