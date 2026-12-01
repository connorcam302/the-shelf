-- 015: one room per person, not per club.
--
-- A room belongs to its owner, wherever they are a member: anyone who shares a club with them
-- can visit it, and the owner can always see and change it. room_layouts (one per club and
-- member, 008) becomes rooms (one per user); a member with rooms in several clubs keeps the one
-- they changed most recently.
--
-- People signed in with a verified Google account who haven't joined a club yet can design
-- their room too. They have no club user until they accept an invitation (004), so their room
-- waits in game_shelf_private.waiting_rooms against their Google subject. The session-bound
-- functions below read and save the room of whoever is signed in, with or without a club. When that identity is linked to a user (accepting
-- an invitation, or an administrator linking it), the room moves into rooms, unless the user
-- already has one, and the waiting copy is removed.

-- Rooms --------------------------------------------------------------------------------------

CREATE TABLE game_shelf.rooms (
  owner_id uuid PRIMARY KEY REFERENCES game_shelf.users(id) ON DELETE CASCADE,
  -- Validated in full by parseRoomDesign (src/lib/room-design.ts); the database bounds its shape and size.
  design jsonb NOT NULL CHECK (
    jsonb_typeof(design) = 'object' AND jsonb_typeof(design -> 'palette') = 'object'
    AND jsonb_typeof(design -> 'furniture') = 'array' AND jsonb_array_length(design -> 'furniture') <= 30
    AND octet_length(design::text) <= 16384
  ),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO game_shelf.rooms (owner_id, design, updated_at)
SELECT DISTINCT ON (owner_id) owner_id, design, updated_at FROM game_shelf.room_layouts
ORDER BY owner_id, updated_at DESC, club_id;

DROP TABLE game_shelf.room_layouts;

-- shares_club (001): the owner, or anyone who shares at least one club with them.
ALTER TABLE game_shelf.rooms ENABLE ROW LEVEL SECURITY;
CREATE POLICY room_read ON game_shelf.rooms FOR SELECT TO game_shelf_app
USING (game_shelf_private.shares_club(owner_id));
CREATE POLICY room_create ON game_shelf.rooms FOR INSERT TO game_shelf_app
WITH CHECK (owner_id = game_shelf_private.actor());
CREATE POLICY room_update ON game_shelf.rooms FOR UPDATE TO game_shelf_app
USING (owner_id = game_shelf_private.actor())
WITH CHECK (owner_id = game_shelf_private.actor());

GRANT SELECT, INSERT ON game_shelf.rooms TO game_shelf_app;
GRANT UPDATE (design, updated_at) ON game_shelf.rooms TO game_shelf_app;

-- Rooms of people not in a club yet ----------------------------------------------------------

CREATE TABLE game_shelf_private.waiting_rooms (
  provider text NOT NULL CHECK (provider = 'google'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  -- The same bounds as rooms.design.
  design jsonb NOT NULL CHECK (
    jsonb_typeof(design) = 'object' AND jsonb_typeof(design -> 'palette') = 'object'
    AND jsonb_typeof(design -> 'furniture') = 'array' AND jsonb_array_length(design -> 'furniture') <= 30
    AND octet_length(design::text) <= 16384
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
REVOKE ALL ON game_shelf_private.waiting_rooms FROM PUBLIC;

-- The live session's room, or NULL when signed out or none is saved yet. Works for anyone signed
-- in, in a club or not: their user's room if they have one, otherwise their waiting room.
CREATE FUNCTION game_shelf_private.session_room(session_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(r.design, CASE WHEN i.user_id IS NULL THEN w.design END)
  FROM (SELECT subject FROM game_shelf_private.session_identity(session_token) LIMIT 1) s
  LEFT JOIN game_shelf_private.identities i ON i.provider = 'google' AND i.subject = s.subject
  LEFT JOIN game_shelf.rooms r ON r.owner_id = i.user_id
  LEFT JOIN game_shelf_private.waiting_rooms w ON w.provider = 'google' AND w.subject = s.subject;
$$;

-- Saves the live session's room: to their user's room, or to the waiting room when they have no
-- user yet. Returns saved or unauthenticated.
CREATE FUNCTION game_shelf_private.save_session_room(session_token text, room jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE who text; member uuid;
BEGIN
  SELECT s.subject INTO who FROM game_shelf_private.session_identity(session_token) s LIMIT 1;
  IF who IS NULL THEN RETURN 'unauthenticated'; END IF;
  SELECT i.user_id INTO member FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who;
  IF member IS NOT NULL THEN
    INSERT INTO game_shelf.rooms (owner_id, design) VALUES (member, room)
      ON CONFLICT (owner_id) DO UPDATE SET design = EXCLUDED.design, updated_at = now();
  ELSE
    INSERT INTO game_shelf_private.waiting_rooms (provider, subject, design) VALUES ('google', who, room)
      ON CONFLICT (provider, subject) DO UPDATE SET design = EXCLUDED.design, updated_at = now();
  END IF;
  RETURN 'saved';
END $$;

-- When an identity is linked to a user, their waiting room becomes that user's room.
CREATE FUNCTION game_shelf_private.adopt_waiting_room() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE waiting jsonb;
BEGIN
  DELETE FROM game_shelf_private.waiting_rooms WHERE provider = NEW.provider AND subject = NEW.subject
    RETURNING design INTO waiting;
  IF waiting IS NOT NULL THEN
    INSERT INTO game_shelf.rooms (owner_id, design) VALUES (NEW.user_id, waiting) ON CONFLICT (owner_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER identity_adopts_waiting_room AFTER INSERT ON game_shelf_private.identities
FOR EACH ROW EXECUTE FUNCTION game_shelf_private.adopt_waiting_room();

REVOKE ALL ON FUNCTION game_shelf_private.session_room(text), game_shelf_private.save_session_room(text, jsonb),
  game_shelf_private.adopt_waiting_room() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.session_room(text), game_shelf_private.save_session_room(text, jsonb)
  TO game_shelf_app;
