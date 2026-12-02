-- 020: anyone with a room's link can look around it, signed in or not.
--
-- Rooms are shared as /room/<user id>. Visitors outside the owner's clubs (and signed-out
-- visitors) can't read users, shelf_items or rooms under RLS, and shouldn't be able to list
-- them, so public_room returns exactly one person's room by id: their display name and
-- initials, their room design and their shelves. Nothing else about them (platforms, clubs,
-- draws, assignments, notes on assignments) is exposed, and the runtime's table access is
-- unchanged.
--
-- Cover art uploaded to a shelf item goes wherever that shelf goes, so artwork_public says
-- whether a stored image is on anyone's shelf. Storage keys are content hashes, so this only
-- serves images whose key the visitor was shown in a room.

CREATE FUNCTION game_shelf_private.public_room(room_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', u.id, 'name', u.display_name, 'initials', u.initials,
    'design', (SELECT r.design FROM game_shelf.rooms r WHERE r.owner_id = u.id),
    'shelves', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'mediaType', s.media_type, 'title', s.title, 'creator', s.creator, 'cover', s.cover,
        'platforms', to_jsonb(s.platforms), 'hours', s.hours, 'note', s.note, 'color', s.color,
        'igdbId', s.igdb_id, 'tmdbId', s.tmdb_id, 'musicbrainzId', s.musicbrainz_id
      ) ORDER BY s.created_at, s.id) FROM game_shelf.shelf_items s WHERE s.owner_id = u.id), '[]'::jsonb))
  FROM game_shelf.users u WHERE u.id = room_owner;
$$;

CREATE FUNCTION game_shelf_private.artwork_public(key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM game_shelf.artwork_assets a JOIN game_shelf.shelf_items s ON s.artwork_asset_id = a.id
    WHERE a.storage_key = key
  );
$$;

REVOKE ALL ON FUNCTION game_shelf_private.public_room(uuid), game_shelf_private.artwork_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.public_room(uuid), game_shelf_private.artwork_public(text) TO game_shelf_app;
