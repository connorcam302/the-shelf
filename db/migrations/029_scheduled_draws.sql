-- 029: once most of a draw is finished, the next draw of its type runs on its own three days later.
--
-- When 65% of a started draw's participants are done with their assignment (marked Finished or
-- Stopped), the draw records next_draw_at, three days on. The app announces it (Discord and
-- email), reminding only the people who are still going. When the time comes, the
-- app's scheduler starts the next draw of that type as the club's organizer, exactly as if they'd
-- pressed the button: it opens one (carrying participants over) if none is open, then starts it.
--
-- The schedule is set once per draw and never moves back, even if someone's progress changes
-- afterwards. Starting the next draw by hand first archives this one, which ends its schedule.

ALTER TABLE game_shelf.draws ADD COLUMN next_draw_at timestamptz;
ALTER TABLE game_shelf.draws ADD CONSTRAINT draws_next_draw_at_check
  CHECK (next_draw_at IS NULL OR status IN ('drawn', 'archived'));
CREATE INDEX draws_next_draw_at_idx ON game_shelf.draws(next_draw_at) WHERE status = 'drawn' AND next_draw_at IS NOT NULL;

-- Called in the same transaction as the recipient's own progress change. When that change takes
-- the draw to 65% done for the first time, schedules the next draw and returns who to tell: the
-- club, the counts, and the participants who aren't done (names, verified emails, Discord
-- IDs). Otherwise returns NULL, so those details only leave the database once per draw.
CREATE FUNCTION game_shelf_private.check_draw_progress(target_assignment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a game_shelf.assignments; d game_shelf.draws; total integer; done integer; result jsonb;
BEGIN
  SELECT * INTO a FROM game_shelf.assignments WHERE id = target_assignment;
  IF a.id IS NULL OR a.recipient_id IS DISTINCT FROM game_shelf_private.actor() OR NOT game_shelf_private.is_member(a.club_id) THEN
    RAISE EXCEPTION 'Your assignment is unavailable.' USING ERRCODE = '42501';
  END IF;
  -- The lock makes members finishing at the same moment take turns, so only one of them schedules.
  SELECT * INTO d FROM game_shelf.draws WHERE id = a.draw_id FOR UPDATE;
  IF d.status <> 'drawn' OR d.next_draw_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT count(*), count(*) FILTER (WHERE progress IN ('Finished', 'Stopped')) INTO total, done
  FROM game_shelf.assignments WHERE draw_id = d.id;
  IF total = 0 OR done * 100 < total * 65 THEN RETURN NULL; END IF;

  UPDATE game_shelf.draws SET next_draw_at = now() + interval '3 days' WHERE id = d.id RETURNING * INTO d;
  SELECT jsonb_build_object(
    'clubName', c.name, 'mediaType', d.media_type, 'nextDrawAt', d.next_draw_at,
    'finished', done, 'total', total,
    'remaining', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'displayName', u.display_name,
      'email', CASE WHEN au."emailVerified" THEN au.email END,
      'discordId', da.discord_user_id
    ) ORDER BY u.display_name, u.id)
      FROM game_shelf.assignments x
      JOIN game_shelf.users u ON u.id = x.recipient_id
      LEFT JOIN game_shelf_private.discord_accounts da ON da.user_id = u.id
      LEFT JOIN game_shelf_private.identities i ON i.user_id = u.id AND i.provider = 'google'
      LEFT JOIN game_shelf_auth.account aa ON aa."accountId" = i.subject AND aa."providerId" = 'google'
      LEFT JOIN game_shelf_auth."user" au ON au.id = aa."userId"
      WHERE x.draw_id = d.id AND x.progress NOT IN ('Finished', 'Stopped')), '[]'::jsonb)
  ) INTO result FROM game_shelf.clubs c WHERE c.id = d.club_id;
  RETURN result;
END $$;

-- For the scheduler, which runs without a member session: takes every draw whose next draw is
-- due, clears its schedule so it runs once (SKIP LOCKED keeps two app instances from both taking
-- it), and says which organizer to run it as. A club with no organizer gets nothing back.
CREATE FUNCTION game_shelf_private.claim_due_draws()
RETURNS TABLE (draw_id uuid, media_type text, organizer_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id FROM game_shelf.draws d
    WHERE d.status = 'drawn' AND d.next_draw_at <= now()
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE game_shelf.draws d SET next_draw_at = NULL FROM due WHERE d.id = due.id
    RETURNING d.id, d.club_id, d.media_type
  )
  SELECT claimed.id, claimed.media_type, organizer.user_id FROM claimed
  CROSS JOIN LATERAL (
    SELECT m.user_id FROM game_shelf.memberships m
    WHERE m.club_id = claimed.club_id AND m.role = 'organizer'
    ORDER BY m.joined_at, m.user_id LIMIT 1
  ) organizer;
END $$;

REVOKE ALL ON FUNCTION game_shelf_private.check_draw_progress(uuid), game_shelf_private.claim_due_draws() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION game_shelf_private.check_draw_progress(uuid), game_shelf_private.claim_due_draws() TO game_shelf_app;
