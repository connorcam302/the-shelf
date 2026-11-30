-- 010: the intro walkthrough. Each membership remembers when its member finished (or skipped)
-- the guided setup tour, so new members see it once, on whichever device they first sign in on.
--
-- Members only ever mark their own membership; the role and joined date stay owner/admin-only.

ALTER TABLE game_shelf.memberships ADD COLUMN intro_completed_at timestamptz;

-- Everyone already in a club has found their way around: only members who join from now on see it.
UPDATE game_shelf.memberships SET intro_completed_at = joined_at;

GRANT UPDATE (intro_completed_at) ON game_shelf.memberships TO game_shelf_app;
CREATE POLICY membership_intro_update ON game_shelf.memberships FOR UPDATE TO game_shelf_app
USING (user_id = game_shelf_private.actor()) WITH CHECK (user_id = game_shelf_private.actor());
