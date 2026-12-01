-- 016: shelves and artwork belong to people, and everyone signed in is a person.
--
-- Like rooms (015), a person's shelves no longer belong to a club: shelf_items loses club_id and
-- keeps one shelf per owner and media type, wherever they're a member. Anyone who shares a club
-- with the owner can see it; only the owner can change it. Draws still copy items onto a club's
-- communal shelf (draw_picks keeps club_id), choosing from participants' own shelves.
-- Uploaded cover art (artwork_assets) belongs to its uploader in the same way.
--
-- Every verified Google sign-in now gets a club user the first time they use the app
-- (session_person), so people who haven't joined a club yet can fill their shelves and design
-- their room like anyone else. Memberships still come only from invitations, and
-- session_member still requires one. This replaces 015's waiting rooms: each waiting room becomes
-- its owner's room.

-- People ----------------------------------------------------------------------------------------

-- The club user for a live, verified session, created (with its identity) on first use.
CREATE FUNCTION game_shelf_private.session_person(session_token text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE who record; person uuid; words text[]; name text;
BEGIN
  SELECT * INTO who FROM game_shelf_private.session_identity(session_token) LIMIT 1;
  IF who.subject IS NULL THEN RETURN NULL; END IF;
  SELECT i.user_id INTO person FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who.subject;
  IF person IS NOT NULL THEN RETURN person; END IF;
  -- Serialize first use of one identity, so two requests can't both create a user.
  PERFORM pg_advisory_xact_lock(hashtextextended('person:' || who.subject, 16));
  SELECT i.user_id INTO person FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who.subject;
  IF person IS NOT NULL THEN RETURN person; END IF;
  name := left(coalesce(nullif(btrim(regexp_replace(who.display_name, '[[:cntrl:]]', '', 'g')), ''), 'Member'), 80);
  words := regexp_split_to_array(name, '\s+');
  INSERT INTO game_shelf.users (display_name, initials, platforms)
  VALUES (name, upper(left(words[1], 1) || coalesce(left(words[2], 1), '')), ARRAY['PC']::text[])
  RETURNING id INTO person;
  INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', who.subject, person);
  RETURN person;
END $$;

-- Waiting rooms become their owners' rooms (the 015 trigger moves each one as its identity is linked).
DO $$
DECLARE waiting record; person uuid; words text[]; name text;
BEGIN
  FOR waiting IN SELECT w.subject, u.name FROM game_shelf_private.waiting_rooms w
    JOIN game_shelf_auth.account a ON a."providerId" = 'google' AND a."accountId" = w.subject
    JOIN game_shelf_auth."user" u ON u.id = a."userId"
    WHERE NOT EXISTS (SELECT FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = w.subject)
  LOOP
    name := left(coalesce(nullif(btrim(regexp_replace(waiting.name, '[[:cntrl:]]', '', 'g')), ''), 'Member'), 80);
    words := regexp_split_to_array(name, '\s+');
    INSERT INTO game_shelf.users (display_name, initials, platforms)
    VALUES (name, upper(left(words[1], 1) || coalesce(left(words[2], 1), '')), ARRAY['PC']::text[]) RETURNING id INTO person;
    INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', waiting.subject, person);
  END LOOP;
END $$;
DROP TRIGGER identity_adopts_waiting_room ON game_shelf_private.identities;
DROP FUNCTION game_shelf_private.adopt_waiting_room();
DROP FUNCTION game_shelf_private.session_room(text);
DROP FUNCTION game_shelf_private.save_session_room(text, jsonb);
DROP TABLE game_shelf_private.waiting_rooms;

-- As 004, but someone who already has a user and no club yet takes the platforms they chose here.
CREATE OR REPLACE FUNCTION game_shelf_private.accept_invitation(session_token text, invitation_hash text, member_platforms text[])
RETURNS TABLE (status text, club_id uuid, user_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  who record; invite game_shelf.invitations; member uuid; words text[]; name text;
BEGIN
  SELECT * INTO who FROM game_shelf_private.session_identity(session_token) LIMIT 1;
  IF who.subject IS NULL THEN RETURN QUERY SELECT 'unauthenticated'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF invitation_hash IS NULL OR invitation_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  -- The row lock serializes concurrent acceptances of the same token.
  SELECT * INTO invite FROM game_shelf.invitations WHERE token_hash = invitation_hash FOR UPDATE;
  IF invite.id IS NULL OR invite.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  SELECT i.user_id INTO member FROM game_shelf_private.identities i WHERE i.provider = 'google' AND i.subject = who.subject;
  IF member IS NOT NULL AND EXISTS (SELECT FROM game_shelf.memberships m WHERE m.club_id = invite.club_id AND m.user_id = member) THEN
    RETURN QUERY SELECT 'already_member'::text, invite.club_id, member; RETURN;
  END IF;
  IF invite.accepted_at IS NOT NULL THEN RETURN QUERY SELECT 'used'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF invite.expires_at <= now() THEN RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF member IS NULL THEN
    name := left(coalesce(nullif(btrim(regexp_replace(who.display_name, '[[:cntrl:]]', '', 'g')), ''), 'Member'), 80);
    words := regexp_split_to_array(name, '\s+');
    INSERT INTO game_shelf.users (display_name, initials, platforms)
    VALUES (name, upper(left(words[1], 1) || coalesce(left(words[2], 1), '')),
      coalesce(nullif(member_platforms, '{}'), ARRAY['PC']::text[]))
    RETURNING id INTO member;
    INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', who.subject, member);
  ELSIF NOT EXISTS (SELECT FROM game_shelf.memberships m WHERE m.user_id = member) AND cardinality(member_platforms) > 0 THEN
    UPDATE game_shelf.users SET platforms = member_platforms WHERE id = member;
  END IF;
  INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES (invite.club_id, member, invite.role);
  UPDATE game_shelf.invitations SET accepted_by = member, accepted_at = now() WHERE id = invite.id;
  RETURN QUERY SELECT 'accepted'::text, invite.club_id, member;
END $$;

-- Shelves and artwork belong to people -----------------------------------------------------------

ALTER TABLE game_shelf.shelf_items DROP CONSTRAINT shelf_items_artwork_same_club;
ALTER TABLE game_shelf.draw_picks DROP CONSTRAINT draw_picks_artwork_asset_id_club_id_fkey;
DROP POLICY artwork_read ON game_shelf.artwork_assets;
DROP POLICY artwork_create ON game_shelf.artwork_assets;
ALTER TABLE game_shelf.artwork_assets DROP CONSTRAINT artwork_assets_club_id_uploaded_by_fkey;
-- One record per uploader and image: keep the earliest and point everything at it.
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY uploaded_by, storage_key ORDER BY created_at, id) AS keep FROM game_shelf.artwork_assets
)
UPDATE game_shelf.shelf_items s SET artwork_asset_id = r.keep FROM ranked r WHERE s.artwork_asset_id = r.id AND r.id <> r.keep;
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY uploaded_by, storage_key ORDER BY created_at, id) AS keep FROM game_shelf.artwork_assets
)
UPDATE game_shelf.draw_picks p SET artwork_asset_id = r.keep FROM ranked r WHERE p.artwork_asset_id = r.id AND r.id <> r.keep;
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY uploaded_by, storage_key ORDER BY created_at, id) AS keep FROM game_shelf.artwork_assets
)
DELETE FROM game_shelf.artwork_assets a USING ranked r WHERE a.id = r.id AND r.id <> r.keep;
ALTER TABLE game_shelf.artwork_assets DROP COLUMN club_id;
ALTER TABLE game_shelf.artwork_assets
  ADD CONSTRAINT artwork_assets_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES game_shelf.users(id) ON DELETE CASCADE,
  ADD CONSTRAINT artwork_assets_uploader_storage_key UNIQUE (uploaded_by, storage_key);
ALTER TABLE game_shelf.draw_picks
  ADD CONSTRAINT draw_picks_artwork_asset_id_fkey FOREIGN KEY (artwork_asset_id) REFERENCES game_shelf.artwork_assets(id);

DROP POLICY shelf_item_read ON game_shelf.shelf_items;
DROP POLICY shelf_item_create ON game_shelf.shelf_items;
DROP POLICY shelf_item_update ON game_shelf.shelf_items;
DROP POLICY shelf_item_delete ON game_shelf.shelf_items;
ALTER TABLE game_shelf.shelf_items DROP CONSTRAINT shelf_items_club_id_owner_id_fkey;
ALTER TABLE game_shelf.shelf_items DROP CONSTRAINT shelf_items_club_id_owner_id_media_type_normalized_title_key;
-- One copy of each title per shelf: keep the newest (in practice members have had one club).
DELETE FROM game_shelf.shelf_items s USING game_shelf.shelf_items newer
WHERE newer.owner_id = s.owner_id AND newer.media_type = s.media_type AND newer.normalized_title = s.normalized_title
  AND (newer.created_at, newer.id) > (s.created_at, s.id);
ALTER TABLE game_shelf.shelf_items DROP COLUMN club_id;
ALTER TABLE game_shelf.shelf_items
  ADD CONSTRAINT shelf_items_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES game_shelf.users(id) ON DELETE CASCADE,
  ADD CONSTRAINT shelf_items_owner_media_title_key UNIQUE (owner_id, media_type, normalized_title),
  ADD CONSTRAINT shelf_items_artwork_asset_id_fkey FOREIGN KEY (artwork_asset_id) REFERENCES game_shelf.artwork_assets(id);

-- shares_club (001): the owner, or anyone who shares at least one club with them.
CREATE POLICY shelf_item_read ON game_shelf.shelf_items FOR SELECT TO game_shelf_app
USING (game_shelf_private.shares_club(owner_id));
CREATE POLICY shelf_item_create ON game_shelf.shelf_items FOR INSERT TO game_shelf_app
WITH CHECK (owner_id = game_shelf_private.actor());
CREATE POLICY shelf_item_update ON game_shelf.shelf_items FOR UPDATE TO game_shelf_app
USING (owner_id = game_shelf_private.actor()) WITH CHECK (owner_id = game_shelf_private.actor());
CREATE POLICY shelf_item_delete ON game_shelf.shelf_items FOR DELETE TO game_shelf_app
USING (owner_id = game_shelf_private.actor());

-- Cover art is visible wherever its uploader's shelves are, and wherever it reached a communal shelf.
CREATE FUNCTION game_shelf_private.artwork_visible(asset uuid, uploader uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT game_shelf_private.shares_club(uploader) OR EXISTS (
    SELECT FROM game_shelf.draw_picks p WHERE p.artwork_asset_id = asset AND game_shelf_private.is_member(p.club_id)
  );
$$;
CREATE POLICY artwork_read ON game_shelf.artwork_assets FOR SELECT TO game_shelf_app
USING (game_shelf_private.artwork_visible(id, uploaded_by));
CREATE POLICY artwork_create ON game_shelf.artwork_assets FOR INSERT TO game_shelf_app
WITH CHECK (uploaded_by = game_shelf_private.actor());

-- Draw functions choose from participants' own shelves; picks take the draw's club ------------------

CREATE OR REPLACE FUNCTION game_shelf_private.guard_shelf_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.owner_id, NEW.media_type)
    IS DISTINCT FROM (OLD.id, OLD.owner_id, OLD.media_type) THEN
    RAISE EXCEPTION 'A shelf item cannot be moved to another member or shelf.' USING ERRCODE = '23514';
  END IF;
  NEW.normalized_title := lower(regexp_replace(normalize(NEW.title, NFKC), '[^[:alnum:]]', '', 'g'));
  -- Serialize additions to one shelf, so concurrent requests can't overfill it.
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.owner_id::text || ':' || NEW.media_type, 8));
  END IF;
  IF TG_OP = 'INSERT' AND (
    SELECT count(*) FROM game_shelf.shelf_items
    WHERE owner_id = NEW.owner_id AND media_type = NEW.media_type
  ) >= 40 THEN
    RAISE EXCEPTION 'This shelf is full.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION game_shelf_private.guard_draw_participant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; target uuid; minimum integer;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.draw_id ELSE NEW.draw_id END;
  SELECT * INTO d FROM game_shelf.draws WHERE id = target FOR UPDATE;
  IF NOT game_shelf_private.draw_open(target) THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT min_shelf_items INTO minimum FROM game_shelf.clubs WHERE id = d.club_id;
    IF (SELECT count(*) FROM game_shelf.shelf_items
      WHERE owner_id = NEW.user_id AND media_type = d.media_type) < minimum THEN
      RAISE EXCEPTION 'Put more on this shelf in your room before joining its draw.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE OR REPLACE FUNCTION game_shelf_private.replace_draw_picks(target_draw uuid, item_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; fair boolean; share integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_member(d.club_id) THEN
    RAISE EXCEPTION 'That draw is unavailable.' USING ERRCODE = '42501';
  END IF;
  IF NOT game_shelf_private.draw_open(target_draw) THEN
    RAISE EXCEPTION 'The communal shelf is closed for this draw.' USING ERRCODE = '23514';
  END IF;
  SELECT least(40, greatest(5, count(*)))::integer INTO share FROM game_shelf.draw_participants WHERE draw_id = d.id;
  IF share <> d.per_member THEN
    UPDATE game_shelf.draws SET per_member = share WHERE id = d.id;
    d.per_member := share;
  END IF;
  item_ids := coalesce(item_ids, '{}');
  IF cardinality(item_ids) <> (SELECT count(DISTINCT id) FROM unnest(item_ids) i(id)) THEN
    RAISE EXCEPTION 'Each item can be on the communal shelf once.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(item_ids) i(id)
    LEFT JOIN game_shelf.shelf_items s ON s.id = i.id AND s.media_type = d.media_type
    LEFT JOIN game_shelf.draw_participants p ON p.draw_id = d.id AND p.user_id = s.owner_id
    WHERE p.user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'The communal shelf can only hold participants’ own items.' USING ERRCODE = '23514';
  END IF;
  WITH sizes AS (
    SELECT p.user_id, count(s.id)::integer AS size FROM game_shelf.draw_participants p
    LEFT JOIN game_shelf.shelf_items s ON s.owner_id = p.user_id AND s.media_type = d.media_type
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
  SELECT d.id, d.club_id, s.owner_id, s.id, i.position::integer, s.media_type, s.title,
    s.normalized_title, s.creator, s.cover, s.artwork_asset_id, s.platforms, s.hours, s.note, s.color, s.igdb_id
  FROM unnest(item_ids) WITH ORDINALITY i(id, position) JOIN game_shelf.shelf_items s ON s.id = i.id;
END $$;

CREATE OR REPLACE FUNCTION game_shelf_private.reject_assignment(target_assignment uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
    WHERE s.owner_id = a.contributor_id AND s.media_type = d.media_type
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
    SELECT d.id, d.club_id, s.owner_id, s.id, true, next_position, s.media_type, s.title,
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

CREATE OR REPLACE FUNCTION game_shelf_private.carry_over_participants(target_draw uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE d game_shelf.draws; previous uuid; minimum integer; added integer;
BEGIN
  SELECT * INTO d FROM game_shelf.draws WHERE id = target_draw FOR UPDATE;
  IF d.id IS NULL OR NOT game_shelf_private.is_organizer(d.club_id) THEN
    RAISE EXCEPTION 'Only this club’s organizer can fill a draw.' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'open' THEN
    RAISE EXCEPTION 'Joining and leaving are closed for this draw.' USING ERRCODE = '23514';
  END IF;
  SELECT id INTO previous FROM game_shelf.draws
  WHERE club_id = d.club_id AND media_type = d.media_type AND id <> d.id
  ORDER BY created_at DESC, id DESC LIMIT 1;
  IF previous IS NULL THEN RETURN 0; END IF;
  SELECT min_shelf_items INTO minimum FROM game_shelf.clubs WHERE id = d.club_id;
  INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id)
  SELECT d.id, d.club_id, p.user_id FROM game_shelf.draw_participants p
  JOIN game_shelf.memberships m ON m.club_id = d.club_id AND m.user_id = p.user_id
  WHERE p.draw_id = previous
    AND (SELECT count(*) FROM game_shelf.shelf_items s
      WHERE s.owner_id = p.user_id AND s.media_type = d.media_type) >= minimum
  ORDER BY p.joined_at
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END $$;


-- Linking an account an administrator created a member for -------------------------------------

-- As 007, but an account that already has a user of its own and no club (it signed in before it
-- was linked) is folded into the member: its shelves, room and artwork move across, keeping the
-- member's own where both have one.
CREATE OR REPLACE FUNCTION game_shelf_private.admin_link_member(session_token text, member_id uuid, target_subject text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous uuid;
BEGIN
  PERFORM game_shelf_private.require_admin(session_token);
  IF NOT EXISTS (SELECT FROM game_shelf.users WHERE id = member_id) THEN
    RAISE EXCEPTION 'That club member was not found.' USING ERRCODE = 'P0002';
  END IF;
  IF target_subject IS NOT NULL AND NOT EXISTS (
    SELECT FROM game_shelf_auth.account a JOIN game_shelf_auth."user" u ON u.id = a."userId"
    WHERE a."accountId" = target_subject AND a."providerId" = 'google' AND u."emailVerified"
  ) THEN RAISE EXCEPTION 'That verified Google account was not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT user_id INTO previous FROM game_shelf_private.identities WHERE provider = 'google' AND subject = target_subject;
  IF previous IS NOT NULL AND previous <> member_id THEN
    IF EXISTS (SELECT FROM game_shelf.memberships WHERE user_id = previous) THEN
      RAISE EXCEPTION 'That Google account is already linked to another member.' USING ERRCODE = '23505';
    END IF;
    UPDATE game_shelf.artwork_assets a SET uploaded_by = member_id WHERE a.uploaded_by = previous
      AND NOT EXISTS (SELECT FROM game_shelf.artwork_assets m WHERE m.uploaded_by = member_id AND m.storage_key = a.storage_key);
    UPDATE game_shelf.shelf_items s SET artwork_asset_id = m.id FROM game_shelf.artwork_assets a, game_shelf.artwork_assets m
      WHERE s.owner_id = previous AND a.id = s.artwork_asset_id AND a.uploaded_by = previous
        AND m.uploaded_by = member_id AND m.storage_key = a.storage_key;
    -- Shelf items can't change owner (guard_shelf_item), so they're copied. A shelf that would pass
    -- 40 items refuses the link (This shelf is full) rather than dropping any.
    INSERT INTO game_shelf.shelf_items (owner_id, media_type, title, normalized_title, creator, cover, artwork_asset_id,
      platforms, hours, note, color, igdb_id, created_at, tmdb_id, musicbrainz_id)
    SELECT member_id, s.media_type, s.title, s.normalized_title, s.creator, s.cover, s.artwork_asset_id,
      s.platforms, s.hours, s.note, s.color, s.igdb_id, s.created_at, s.tmdb_id, s.musicbrainz_id
    FROM game_shelf.shelf_items s WHERE s.owner_id = previous
    ORDER BY s.created_at, s.id
    ON CONFLICT (owner_id, media_type, normalized_title) DO NOTHING;
    INSERT INTO game_shelf.rooms (owner_id, design, updated_at)
      SELECT member_id, design, updated_at FROM game_shelf.rooms WHERE owner_id = previous
      ON CONFLICT (owner_id) DO NOTHING;
    DELETE FROM game_shelf.users WHERE id = previous;
  END IF;
  DELETE FROM game_shelf_private.identities WHERE user_id = member_id;
  IF target_subject IS NOT NULL THEN
    INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', target_subject, member_id);
  END IF;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.session_person(text), game_shelf_private.artwork_visible(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.session_person(text), game_shelf_private.artwork_visible(uuid, uuid) TO game_shelf_app;
