# Shared database and Dokploy deployment

## Confirmed hosting choice

On 6 October 2026, Connor confirmed that Media Shelf will be **self-hosted using Dokploy**.
The database is direct PostgreSQL, accessed from the Next.js server using Drizzle ORM with the `pg` driver.
Supabase and Vercel are no longer the deployment plan. Google sign-in remains independent of the database.

## What is implemented

- PostgreSQL tables for users, clubs, memberships, members' own shelves (`shelf_items`), monthly rounds with one draw per media type (`draws`), draw participation, each draw's communal shelf (`draw_picks`), assignments, consumed titles, "finished it" reviews (`assignment_reviews`), room designs (`room_layouts`) and private playthrough notes.
- Row-level security scoped to a member ID supplied by trusted server code.
- Three database roles: the `postgres` cluster superuser (first-start setup and backups only), the non-superuser `game_shelf_owner` that owns the schemas and runs migrations, and the restricted `game_shelf_runtime` login the app uses. See [Database roles](#database-roles).
- Database constraints for unique recipients, contributors, picks and normalized titles per draw, no self-assignment, platform compatibility for games, shelf capacity, fair communal-shelf shares and complete draws.
- Past months: members read earlier rounds' revealed assignments through `game_shelf_private.past_assignments()` (migration 011); the latest round and unrevealed draws stay private.
- Member management (migration 012): members set their own platforms, administrators remove members without losing history, and organizers set the pairing window in the app. See [Member management](#member-management-migration-012).
- Restoring removed members, and reveal privacy for organizers (migration 013). See [Restoring members and reveal privacy](#restoring-members-and-reveal-privacy-migration-013).
- Round locks prevent a submission or participation change racing with a draw. A saved draw cannot be reopened.
- Assignment results stay inaccessible to everyone, organizers included, until the round's reveal time (since migration 013). Afterwards members read their own and organizers the club's; the organizer's draw reads the pairing history it needs through a definer function.
- Typed Drizzle table mappings in `src/db/schema.ts` and transactional server functions in `src/server/club-repository.ts` for shelves, rounds, draw participation, communal shelves, draws, swaps, progress, notes, reviews and room designs.
- `GET /api/health`: HTTP 200 when the restricted database connection and schema are ready; HTTP 503 otherwise. Responses contain no member data or connection details.
- Versioned, checksummed SQL migrations, an optional demo seed, local Docker setup and a Dokploy Compose deployment.

- Invitation-only membership: hashed, expiring, single-use invitations; verified Google identities mapped to club users inside PostgreSQL; an owner-run script for the first organizer (migration 004).
- Member API routes (`/api/club`, `/api/invitations/accept`) that resolve the actor from the verified session and call the repository under the restricted role and RLS. The shelf UI uses them for signed-in members.

The unconfigured development preview (no Google credentials) still uses browser-local demo data; it never touches the database. Do not use the demo's `you` ID, an email from a request body, or a browser-supplied UUID as the database actor: `getClubAccess()` is the only source of actors (see [ARCHITECTURE.md](ARCHITECTURE.md#membership-and-member-apis)).

## Bootstrapping the club

After migrating, the database owner creates the first organizer invitation:

```sh
bun run db:invite-organizer --club-name "The Shelf"
```

It creates the club if none exists (or use `--club <id>`; it refuses to guess when several exist), stores only the token's SHA-256 hash, and prints a single-use link such as `https://gameshelf.connorcampbell.dev/invite#…` that expires in 7 days (`--days 1–30`; `--origin` overrides `AUTH_URL`). Open it in the organizer's browser and sign in with Google. In Dokploy, run it in a one-off `migrate` container or with `MIGRATION_DATABASE_URL` set for that command only; see [Running owner commands on the server](#running-owner-commands-on-the-server). The long-running app never receives the owner URL.

To use the admin desk, sign in once, then grant yourself admin rights with `bun run db:grant-admin --email you@example.com` (`--revoke` removes them). Admins open `/admin` from the header's **Admin** link.

The organizer then invites members from **Our people → Create invitation link** (or an admin does from **/admin → People & access**) and sends each link privately. Links are single-use, expire after 7 days and can be revoked. Members choose their platforms when accepting. Organizers can only invite members; admins can also issue organizer links, edit roles and platforms, and link a member to an account that has signed in, remove members and restore former ones (see [migration 013](#restoring-members-and-reveal-privacy-migration-013)). Members appear as soon as they accept; the organizer opens each month's round from **This month**.

## Local development

Requires Docker with Compose, and the project's Node.js dependencies.

```sh
bun install
bun run db:setup
bun run db:seed
bun run dev
```

`db:setup` starts PostgreSQL 17 on `127.0.0.1:55432`, applies migrations, creates a restricted `game_shelf_runtime` login and saves independently generated passwords in ignored `.env.local` with owner-only file permissions. Like production, migrations run as the non-superuser `game_shelf_owner`; locally it can also create databases so the database tests can make throwaway copies.

**Upgrading a local database created before 30 November 2026.** Older local volumes made `game_shelf_owner` the superuser. To match production, recreate the local database (this deletes local data): `bun run db:stop`, `docker compose --env-file .env.local -f compose.database.yml down -v`, remove the `# Local shared PostgreSQL` block from `.env.local`, then run `bun run db:setup` again.
It preserves existing environment settings and refuses to overwrite an existing database configuration.
`db:seed` is optional: it inserts four sample members with full shelves, and a current-month round whose games, films and music draws everyone has joined, and preserves existing data on subsequent runs. It never runs during production deployment.
Browser-local preview data is not imported into this database. Seeded demo members have no Google identity, so nobody can sign in as them; use `db:invite-organizer` to add yourself.

After the first setup:

```sh
bun run db:start
bun run db:migrate
bun run db:role
bun run test:database
```

`bun run db:stop` stops the local container while preserving its volume.
If initial Docker startup fails, the generated settings remain saved; use the commands above to finish setup.

If port 55432 is already occupied, set `DATABASE_LOCAL_PORT` to a free port before the first `db:setup`.
The local Compose file is `compose.database.yml`; it intentionally binds PostgreSQL to localhost.

## Dokploy: deploy the bundled app and database

The `Dockerfile` and `compose.dokploy.yml` are the whole deployment; no CI or registry is involved. Dokploy builds the image on the server.

1. Create a **Docker Compose** service in your Dokploy project, connect the repository, and choose `compose.dokploy.yml` as its Compose path.
2. In the service's **Environment** tab, add the settings from `.env.dokploy.example`:
   - `POSTGRES_PASSWORD`, `DATABASE_OWNER_PASSWORD` and `DATABASE_APP_PASSWORD`: generate each independently with `openssl rand -hex 32`. Hex passwords can safely be interpolated into the provided connection URLs. Deploy refuses to start without them. See [Database roles](#database-roles) for what each one is.
   - `AUTH_URL` (the public `https://` origin), `AUTH_SECRET` (`openssl rand -base64 32`, at least 32 characters), `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`. See the Google sign-in instructions in `README.md`. Without all four the app still starts and `/api/health` is OK, but every club page redirects to `/login` and sign-in is unavailable (fail-closed).
   - Optionally `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET`.
3. In Dokploy's Domains tab, route `gameshelf.connorcampbell.dev` to service `app`, port **3000**, with HTTPS. Dokploy manages the domain routing labels. [Dokploy domain documentation](https://docs.dokploy.com/docs/core/docker-compose/domains).
4. Deploy. On its first start with an empty volume, the database runs `db/init/01-owner-role.sh` to create the non-superuser `game_shelf_owner`; it reports healthy only after that. The one-shot `migrate` service applies every pending migration in `db/migrations/` and creates the restricted `game_shelf_runtime` login, then exits with code 0; only then does `app` start. The app receives only the restricted `DATABASE_URL` and stores uploaded artwork on the `artwork_data` volume.
5. Check `/api/health` for HTTP 200 (`{"status":"ok","database":"ready"}`). This checks database readiness, separately from Google login configuration.
6. Create the first organizer invitation and open it in the organizer's browser (see [Bootstrapping the club](#bootstrapping-the-club) and the commands below).
7. After you have signed in once with Google, grant yourself the admin desk with `db:grant-admin` (commands below), then open `/admin`.

### Running owner commands on the server

The owner scripts need the owner connection, which only the `migrate` service has. Run them there, never in the `app` container: that keeps the owner password out of the app container's shell history and process list.

- **Server shell (SSH).** Dokploy keeps the service's checkout and its generated `.env` in `/etc/dokploy/compose/<app-name>/code` and deploys it with the service's **App Name** as the Compose project name. From that directory, run a one-off `migrate` container (it also has `AUTH_URL`, so printed links use the public origin):

  ```sh
  docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:invite-organizer --club-name "The Shelf"
  docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:grant-admin --email you@example.com
  docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:prune-auth-users --dry-run
  ```

  Always pass `-p <app-name>`. Without it Compose uses a different project, with new empty volumes.

  `migrate` mounts the artwork volume read-only. The one owner command that deletes artwork, `db:prune-artwork`, runs in the separate `artwork-maintenance` service instead, which has the owner connection and the volume read-write and sits in the `maintenance` profile so deploys never start it (see [Pruning orphaned artwork](#pruning-orphaned-artwork)). The long-running `app` never receives the owner connection.

#### Pruning sign-ins that never joined

Anyone with a Google account can complete sign-in, and Better Auth then stores a `game_shelf_auth` user, account and session for them even if they are never invited (they only ever see "You're not a member yet"). `bun run db:prune-auth-users` deletes those rows for accounts that never joined: no Google subject linked to a club user in `game_shelf_private.identities`, not on the admin allowlist (`admin_accounts`), created more than `--days` ago (default 30, 1–3650) and with no session created or refreshed in that time. Their accounts and sessions go with them (foreign-key cascade); members, administrators and recent visitors are never touched. A removed member whose sign-in was unlinked counts as never joined, so their sign-in is pruned too; if they are restored later they simply sign in again. Someone who is pruned and comes back just gets fresh rows.

`--dry-run` prints how many users, accounts and sessions would go and changes nothing. Run it in the `migrate` service like the other owner commands, first as a dry run, then for real:

```sh
docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:prune-auth-users --dry-run
docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:prune-auth-users --days 30
```

Monthly is plenty (for example from a Dokploy schedule or the server's cron). Locally: `bun run db:prune-auth-users --dry-run`.

The database has no published production port. Only the application receives a public domain.
The named `postgres_data` volume preserves database contents across container replacements.
Keep all three database password settings stable across deploys. Changing an environment value does not update a password stored in an existing PostgreSQL volume or role; rotate it through PostgreSQL first (`ALTER ROLE … PASSWORD …` as `postgres`) and update settings together.

### Database roles

| Role | Superuser | Used by | Can |
| --- | --- | --- | --- |
| `postgres` | Yes | `db/init` on first start; `pg_dump`/restore from the server shell | Everything. No service connects as it. |
| `game_shelf_owner` | No (`CREATEROLE` only) | `migrate` service: migrations, `db:role`, owner scripts (`db:invite-organizer`, `db:grant-admin`, `db:prune-auth-users`, `db:backfill-artwork`) | Owns the database, schemas, tables and `SECURITY DEFINER` functions; creates `game_shelf_app` and `game_shelf_runtime`. |
| `game_shelf_runtime` | No | `app` | Member of `game_shelf_app`: row-level-secured DML and the granted functions only. |

Because the schema owner is not a superuser, the database's privileged functions run without superuser rights, and a leaked migration password cannot read server files or run programs through PostgreSQL. `db/init` runs only when the data volume is empty; an existing volume keeps the roles it was created with.

**What the database does and doesn't protect against.** Row-level security, column grants and the owner-defined functions stop a *member* from reading or changing data they shouldn't, even through a buggy API route, because the actor comes from a verified session inside PostgreSQL. They do **not** protect against someone who controls the app server or its runtime connection: Better Auth needs the runtime role to read and write `game_shelf_auth.session`, so such an attacker could read session tokens or create a session for any account, including an admin, and every session check would accept it. Treat the app container and `DATABASE_URL` as fully trusted for identity.

For later releases, redeploy from Dokploy. Each deploy rebuilds the image and starts the `migrate` container again, and `app` is only (re)started after it exits successfully; already-applied migrations are skipped by checksum. To run the same sequence by hand from the server shell:

```sh
docker compose -p <app-name> -f compose.dokploy.yml up -d --wait database
docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate
docker compose -p <app-name> -f compose.dokploy.yml up -d --force-recreate app
```

## Dokploy: use an existing PostgreSQL service

You can instead create or use a PostgreSQL database managed separately by Dokploy.
Connect the application and migration job to the database's private network and use its **internal connection URL**. [Dokploy database connection documentation](https://docs.dokploy.com/docs/core/databases/connection).

Set these server-only variables on the migration job:

```dotenv
MIGRATION_DATABASE_URL=postgresql://DATABASE_OWNER:ENCODED_OWNER_PASSWORD@INTERNAL_HOST:5432/game_shelf
DATABASE_URL=postgresql://game_shelf_runtime:ENCODED_APP_PASSWORD@INTERNAL_HOST:5432/game_shelf
```

The owner must be able to create schemas, tables and roles and grant the runtime membership.
Run `bun run db:migrate` followed by `bun run db:role` in the application image on that network.
Then set **only `DATABASE_URL`** on the long-running application. Never use the owner connection as the runtime connection.
The role script preserves an existing runtime password, and application readiness will fail if the configured runtime password is incorrect.

No database values need `NEXT_PUBLIC_` prefixes or build arguments.
Passwords in manually constructed connection strings must be URL-encoded.
Use PostgreSQL TLS settings in the connection URL for connections that require TLS; verification is not disabled by the application.

## Migrations and member access

Add new SQL files to `db/migrations/` in numbered order. Never edit an already-applied migration: its checksum is checked before subsequent runs.
Each migration commits atomically. A database advisory lock prevents concurrent migration jobs from applying the same file.
Migrations are explicit deployment jobs and are never run during image builds or page requests.

Drizzle handles application queries and the optional demo seed, using its `node-postgres` adapter over the existing connection pool.
`src/db/schema.ts` maps the tables and column types for queries; SQL migrations remain the authoritative database definition, including constraints, indexes, policies, grants and triggers.
When adding or changing a column, add a SQL migration and update the Drizzle mapping together.
There is no Drizzle Kit migration or `push` workflow: the existing migration history and checksums are preserved.
The migration and role-provisioning scripts continue to use `pg` directly for database administration.

Application members cannot create identities, grant themselves membership or promote themselves to organizer. Membership comes only from accepting an invitation through `game_shelf_private.accept_invitation()`, which runs as the owner and re-verifies the Better Auth session inside the transaction. This guards against members and buggy API routes, not against a compromised app server; see [Database roles](#database-roles).
`withActor()` passes a typed Drizzle transaction to its callback and uses the same pooled connection for the runtime-role check, transaction-local actor setting, all queries and `COMMIT`/`ROLLBACK`; actor state is not reused for the next request.
Use that callback's transaction for every member query. Round-state reads use repeatable-read isolation, and draws hold the round's row lock until the complete draw commits.
Repository responses preserve string dates/timestamps and numeric media durations and IGDB IDs. PostgreSQL errors retain their original codes and messages for repository callers.
The server refuses owner, superuser and RLS-bypassing connections. Do not grant the schema-owner role to `game_shelf_runtime`.

Notes are private to their author in this milestone. Shared discussion, invitation email delivery and notifications remain future work.
Uploaded artwork is stored on a self-hosted volume; see [Artwork storage](#artwork-storage). The `cover` column still accepts a cover URL or bounded data URI for existing rows.

### Pairing history (migration 006)

`drawType()` avoids repeating recipient→contributor pairings from the club's recent draws of the same media type. `clubs.pairing_history_rounds` (default 3, 0–24, 0 disables) sets how many earlier drawn rounds count, ordered by round month; organizers change it with `setPairingHistoryRounds()`.
The `game_shelf.recent_pairings` view (redefined per media type in 008) lists, for each draw, the pairings from those earlier draws with `rounds_ago` (1 is the most recent). It uses `security_invoker`, so the caller's row-level security applies: organizers see the club's history, members only their own revealed pairings.
This is a soft preference: hard rules are never relaxed. The draw uses the fewest repeats possible, still succeeds when repeats are unavoidable, and returns them as `repeatedPairings`. A work cap (`DEFAULT_REPEAT_SEARCH_LIMIT`) bounds the repeat-minimising search for pathological pools; if it is reached, the draw still satisfies every hard rule and `repeatsMinimal` is `false`.
Since migration 010 the same preference also shapes each communal shelf, which is chosen for a pairing picked first; see [Pairing-first draws (migration 010)](#pairing-first-draws-migration-010).

## Backup and recovery

Configure scheduled database backups in Dokploy and retain an off-server copy. A persistent Docker volume is not a backup.
For the bundled Compose deployment, from the server shell in the service's code directory (`<app-name>` is the Dokploy App Name; see [Running owner commands on the server](#running-owner-commands-on-the-server)):

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T database pg_dump -U postgres -d game_shelf -Fc > game-shelf.dump
```

For recovery, restore into a **fresh** database rather than overwriting the live club:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T database createdb -U postgres -O game_shelf_owner game_shelf_restore
docker compose -p <app-name> -f compose.dokploy.yml exec -T database pg_restore -U postgres -d game_shelf_restore < game-shelf.dump
```

The destination cluster needs the `game_shelf_app` group and a restricted runtime login before restore, because the dump contains grants to that group. Recreate login passwords separately; database dumps do not include cluster roles.
Check restored migrations, row-security grants and readiness before switching the app's connection URL.

**Backups are secrets.** A dump contains live login sessions (`game_shelf_auth.session` tokens) and encrypted OAuth tokens as well as club data. Anyone holding a recent dump could reuse a session until it expires. So:

- Encrypt dumps before they leave the server (for example `gpg --symmetric` or `age`), and keep the off-server copy somewhere only you can read.
- After restoring a dump anywhere, sign everyone out before the restored club goes live, so sessions copied in the dump stop working: `DELETE FROM game_shelf_auth.session;` as `postgres`. If a dump may have leaked, do the same on the live database and also rotate `AUTH_SECRET` (this signs everyone out and invalidates signed cookies).

Uploaded artwork lives on the `artwork_data` volume, not in the database, so back it up as well, at the same time as the dump:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T app tar -C /app/data -czf - artwork > game-shelf-artwork.tar.gz
```

To restore, extract into the running app's volume. Files are content-addressed and never modified, so extracting over existing files is safe:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T app tar -C /app/data -xzf - < game-shelf-artwork.tar.gz
```

A database restore without the matching artwork leaves asset records whose images return 404, and the shelf shows its placeholder cover. Store artwork archives privately too: they are members' uploads.

Take the artwork archive before running `db:prune-artwork`, and only prune against the live database that matches the volume: pruning while the live database is an older restore would delete images that only the newer data referenced.

### Covers uploaded before club-scoped artwork

Uploaded images are served only to members of a club that recorded them, and a shelf item can use an uploaded cover only if its club recorded that image. Covers uploaded before this rule existed have no record, so they return 404 until backfilled. Run this once after deploying, in a one-off `migrate` container (it has the owner connection and read-only access to the artwork volume):

```sh
docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:backfill-artwork
```

It records each such image for its shelf item's or communal-shelf pick's club, attributed to the owner, and links it, including in past draws. It lists items whose image file is missing. Re-running it is safe.

### Pruning orphaned artwork

An upload's files are written to the volume before its `artwork_assets` record exists, so a failed record, an upload whose form was abandoned, or a crash mid-upload leaves image folders nothing refers to. `db:prune-artwork` removes them. It keeps every folder whose key appears in `artwork_assets` (any club) or in any text column of a `game_shelf` table as an `/api/artwork/<key>/…` URL (shelf items', nominations' and communal-shelf picks' `cover`, and pre-005 uploads waiting for `db:backfill-artwork`), and every folder changed within `--days` (default 7, at least 1), so uploads still being recorded are never touched. It also removes upload staging folders older than that, and leaves anything that isn't an artwork folder alone. It re-checks `artwork_assets` just before each deletion.

From the server shell in the service's code directory, look first, then delete (the first run builds the service's image):

```sh
docker compose -p <app-name> -f compose.dokploy.yml --profile maintenance run --rm artwork-maintenance
docker compose -p <app-name> -f compose.dokploy.yml --profile maintenance run --rm artwork-maintenance bun run db:prune-artwork --days 7
```

The service's default command is the dry run. Back up the artwork volume first (see [Backup and recovery](#backup-and-recovery)); deleted files can't be recovered otherwise. Locally: `bun run db:prune-artwork --dry-run` with `MIGRATION_DATABASE_URL` and `ARTWORK_STORAGE_DIR` (or `--dir`) set.

## Artwork storage

Members' cover art is uploaded to the app server and stored on a local volume. There is no hosted storage service.

- **Upload:** `POST /api/artwork` with the raw image file as the request body (not multipart). It requires a verified session for a club member and an `Origin` header matching `AUTH_URL`, is rate-limited per member (see below), and accepts at most 2 MB. The limit is enforced from `Content-Length` and again while streaming. The type is detected from the file's signature (JPEG, PNG or WebP), never from the file name or declared MIME type, and must match what the decoder finds.
- **Processing:** [`sharp`](https://sharp.pixelplumbing.com/) auto-orients the image and re-encodes three WebP variants, `display` (up to 1200 px), `shelf` (512 px, for 3D textures) and `thumb` (160 px). Aspect ratios are preserved and images are never enlarged. Re-encoding drops EXIF (including GPS), XMP, ICC and comments, and the original upload is not kept. Decoding is capped at 25 megapixels; each upload decodes once, and at most two uploads are processed at a time.
- **Layout:** `ARTWORK_STORAGE_DIR/<key[0:2]>/<key>/<variant>.webp`. The key is the SHA-256 of the processing version and the original bytes, so identical uploads share files and files never change. Variants are staged and renamed into place together.
- **Serving:** `GET /api/artwork/<key>/<variant>.webp` requires a verified session for a member of a club that recorded the image (otherwise 404) and responds with `Cache-Control: private, max-age=31536000, immutable`, an `ETag` and `Cross-Origin-Resource-Policy: same-origin`. Errors are `no-store`. Images are same-origin, so the CSP `img-src 'self'` already allows them.
- **Cleanup:** files nothing references are removed by the owner-run `db:prune-artwork` (see [Pruning orphaned artwork](#pruning-orphaned-artwork)).
- **Records:** `005_artwork_assets.sql` adds `game_shelf.artwork_assets` and `nominations.artwork_asset_id`. Members may record and read assets for their own clubs only; the runtime role cannot update or delete them. A composite foreign key keeps a nomination's artwork in the same club. Since 008, `shelf_items` and `draw_picks` carry the same link and foreign key.

### Configuration

| Variable | Where | Value |
| --- | --- | --- |
| `ARTWORK_STORAGE_DIR` | app | Directory for stored variants. `compose.dokploy.yml` sets `/app/data/artwork`, backed by the `artwork_data` named volume. Defaults to `./.data/artwork` (ignored by git) in development. In production, uploads return 503 if it is unset. |

The Docker image creates `/app/data/artwork` owned by the `node` user, so a new named volume is writable without extra setup. If you mount a host directory instead, make it writable by UID 1000.
Like `postgres_data`, the volume survives container replacement but is not a backup; see [Backup and recovery](#backup-and-recovery).

### Access boundary

`src/app/api/artwork/deps.ts` resolves the member from the verified session (`getClubAccess()`). Signed-out requests get 401, signed-in non-members 403 and a failed membership lookup 503, for both upload and serving. Each upload is recorded for the member's active club with `recordMemberArtworkAsset`, and an image is served only if `canActorReadArtwork` finds a record in one of the reader's clubs; anything else returns 404, even with a valid key.

Uploads are limited per member to 20 per 10 minutes and 100 per rolling 24 hours (`ARTWORK_UPLOAD_LIMITS` in `src/lib/artwork.ts`). Every member upload attempt counts once its declared size is within the cap, including ones later rejected as invalid; attempts refused by the limit do not. Over the limit, the upload returns 429 with a `Retry-After` header (seconds) and a message the upload form shows. The counts are kept in the app process's memory, which suits the single-container Dokploy deployment: they reset when the container restarts and would not be shared if the app were scaled to several replicas, which would need a shared store instead.
Only record keys returned by the store's `save()` for bytes the member uploaded. Never record a key taken from a request body or cover URL: that would let a member grant their club access to another club's image. `setShelfItemArtwork` attaches a recorded asset to an item on the member's own shelf and keeps `cover` set to the display URL. Communal shelves keep the cover they copied.

Without Google sign-in configured, the local preview keeps uploads in browser storage as data URLs and never calls these endpoints.

## Verification

```sh
bun run test
bun run typecheck
bun run test:database
bun run build
```

Database tests create and drop a dedicated, randomly named test database. They never truncate or delete the working club.
They cover restoring removed members and member sign-in links, organizers' reveal privacy, pruning sign-ins that never joined, invitation acceptance, reuse, expiry, revocation and concurrent acceptance, forged/expired/unverified sessions, organizer-only operations, membership removal, outsiders, role restrictions, artwork asset scoping, orphaned-artwork pruning, members' own shelves, concurrent shelf capacity, fair communal shelves and re-selection, independent per-type draws, swaps, room designs, reviews and the consumed titles they record, the 007→008 upgrade, atomic and concurrent draws, reveal privacy, persisted progress/notes, impossible draws and transaction actor isolation.

## Media collection migration

`002_media_collection.sql` adds a media type and creator to nominations. Existing rows become games. Film and album durations are stored as decimal hours and displayed as minutes; platforms are required only for games. The nomination limit and duplicate-title checks apply independently to each media type. Existing RLS policies and transaction-local verified actors cover all three types.

The repository returns the complete `collection` plus a game-only `games` list. The current monthly game draw selects only games. Run the normal migration job before deploying this version. Existing database schemas and roles retain their names so this is an additive deployment rather than a database rename.

## Better Auth migration

`003_better_auth.sql` adds Better Auth 1.7.7's user, account, session, verification and database rate-limit tables in the private `game_shelf_auth` schema. The existing restricted `game_shelf_app` group receives DML access, with no schema ownership or DDL permissions. Auth tables are server-only and separate from the member-scoped RLS tables; creating an auth user never grants club membership or member-data access. Readiness now checks both schemas and rejects runtime roles that own either schema, are superusers or bypass RLS.

Run the normal owner migration job before deploying the Better Auth app. Existing `AUTH_*` environment names and Google's `/api/auth/callback/google` URL are unchanged; `AUTH_TRUST_HOST` can be removed. Database sessions require PostgreSQL at runtime. Existing NextAuth sessions require a fresh Google sign-in. Existing browser-local account data remains keyed by the verified Google subject. Account-to-member mapping and invitations remain a separate integration milestone.

The Better Auth CLI is not run on application startup. Future auth schema changes belong in new checksummed SQL migrations applied by the owner deployment job. Never grant the runtime role schema ownership just to run the CLI. Include `game_shelf_auth` in backups and treat auth sessions and OAuth credentials as private.

## Membership migration

`004_membership_invitations.sql` adds `game_shelf_private.identities` (Google subject → club user, unreadable by the runtime), `game_shelf.invitations` (token hashes, expiry, acceptance and revocation, with organizer-scoped RLS and column-level grants that hide the hash), and three owner-defined functions: `session_identity()` (private), `session_member()` and `accept_invitation()` (executable by the runtime). Both executable functions accept only a live Better Auth session token for a verified Google account, so the runtime cannot mint members from an arbitrary email or ID. Readiness now also checks the invitations table. Run the normal migration job before deploying, then bootstrap the organizer as above. Existing seeded users and memberships are unchanged.

## Admin desk migration

`007_admin_desk.sql` (005 and 006 belong to artwork storage and pairing history) adds the owner-managed allowlist `game_shelf_private.admin_accounts` (unreadable by the runtime) and session-checked functions: `is_admin`, `admin_snapshot`, `admin_create_member`, `admin_update_member`, `admin_link_member`, `admin_create_round`, `admin_create_invitation` and `admin_revoke_invitation`. Each takes the caller's Better Auth session token and calls the private `require_admin()`, which re-verifies the session, verified email, Google account and allowlist. Links are stored in `game_shelf_private.identities`, the same table invitations use. Readiness now also checks that the admin functions exist. Grant the first admin with `bun run db:grant-admin --email …` after they have signed in once.

## Personal rooms migration (008)

`008_personal_rooms.sql` replaces round nominations with members' own shelves and gives every round one independent draw per media type.

- **Shelves.** `shelf_items` holds each member's lasting games, films and albums (the nomination columns and checks, keyed by `owner_id`). Only the owner can add, edit or remove them; club members can read them. A trigger normalizes titles and caps each shelf at 40 per media type, serialized per shelf so concurrent requests cannot overfill it.
- **Draws.** `draws` has one row per round and media type with `per_member` (1–10, set when the round opens, defaulting to the previous round's) and `status` (`open`, `drawn`, `archived`, `skipped`; status moved here from `rounds`). Members opt into each draw separately through `draw_participants`, and need at least one item of that type on their shelf to join.
- **Communal shelves.** `draw_picks` is each draw's communal shelf: copies of the chosen shelf items, so history survives later shelf edits. The runtime cannot write it directly. The server picks a random sample with `selectCommunalShelf()` (`src/lib/communal-shelf.ts`) and stores it through `game_shelf_private.replace_draw_picks(draw, items)`. That function locks the draw and checks that the items come from current participants' own shelves in a fair split: everyone gives `min(per_member, shelf size)`, a short shelf's shortfall is made up by participants with spare items, and the spill-over is even (no participant who could give more has two fewer extras than another). The server re-selects whenever someone joins or leaves, a participant's shelf of that type changes, or the organizer changes the share size, until the deadline.
- **Swaps.** `game_shelf_private.reject_assignment(assignment)` lets a recipient swap a revealed assignment they say they've already played, watched or heard, until the next round opens. It picks at random another of the same contributor's picks nobody has, otherwise an item from the rest of their shelf (added to the communal shelf as a `replacement` pick). The title must not be assigned to anyone else in the draw, must not be one the recipient has had, and must suit their platforms if it's a game. The rejected title goes into `consumed_items`, and later draws never give it to them again. Notes keep a `pick_id`, so notes about a swapped-away item stay with it.
- **Pairing first (010).** Since migration 010 the server chooses the pairing before the picks; see [Pairing-first draws](#pairing-first-draws-migration-010). The fairness rule above is unchanged.
- **Rooms.** `room_layouts` stores each member's room design as JSON (palette and furniture), validated by `parseRoomDesign()` in `src/lib/room-design.ts`; the database bounds its shape and size. Owners write their own; club members can read them.
- **Opening rounds.** An organizer can open the next round once the latest round's deadline has passed. Its draws that ran become `archived` (ending swaps), and draws never run become `skipped`. `admin_create_round` does the same, and creates the three draws with its `nomination_limit` as the share size.
- **Data migration.** In the same transaction: each member's latest copy of every nominated title becomes a shelf item. Every round gets a game draw with the round's old status, its participants and its participants' game nominations as picks (keeping their IDs, so assignments map directly). Film and music draws are `open` in an open round and `skipped` in earlier ones. Assignments move to `draw_id` and `pick_id`, notes gain `pick_id`, and `nominations`, `participants`, `rounds.status` and `rounds.max_nominations` are dropped. The admin desk's JSON keeps its shape, reading the game draw. `tests/database/personal-rooms.test.ts` migrates a populated 007 database to check this.

## Assignment reviews migration (009)

`009_assignment_reviews.sql` adds the "finished it" review a member writes when they finish, or stop, the game, film or album they were assigned. Submitting it is the durable record that they have consumed the title.

- **Table.** `assignment_reviews` holds one review per assignment (keyed by `assignment_id`), with the reviewer (its recipient), draw, pick and media type. `rating` is 0–5 in half stars (`numeric(2,1)`, checked so `rating * 2` is whole; 0 is a valid rating). `body` is 1–600 characters, stored trimmed. `amount` says how much of it they got through, with a vocabulary per media type (checked by `assignment_reviews_amount_check`; labels in `src/lib/reviews.ts`): games `finished`, `most`, `half`, `little`, `barely`; films `all`, `most`, `part`, `barely`; music `many` (several times), `once` (once all the way through), `some` (a few tracks). `hours_played` is whole hours, for games only (0–5000). The column allows null, but `parseReview` requires it for games, because the club's play target (at least 15 hours, or to the end of a shorter game; `PLAY_TARGET_HOURS`) is measured in it. The target is shown, never enforced. `recommend` (would they recommend it to the club) is required, and `spoiler` flags a review the UI folds away until a member chooses to read it.
- **Writing.** The runtime has no INSERT, UPDATE or DELETE on the table. `game_shelf_private.save_review(assignment, rating, body, amount, hours, recommend, spoiler)` creates or edits the caller's review and, in the same transaction, inserts the title into `consumed_items` for that member and media type (`ON CONFLICT DO NOTHING`, so editing is idempotent). It refuses anyone but the assignment's recipient, draws that aren't revealed yet, and assignments whose progress isn't `Finished` or `Stopped`. It works on archived draws too, so last month's review can still be written or edited after the next round opens.
- **Consumed titles.** Because a review writes `consumed_items`, the existing checks apply to it unchanged: `drawType()` and `selectCommunalShelf()` pass consumed titles to the draw engine, `guard_assignment` refuses an assignment of a consumed title, and `reject_assignment` never swaps one in.
- **Swaps.** A reviewed assignment can no longer be swapped (`assignment_reviewed_guard` refuses changing its `pick_id`), so a review always describes the item its assignment points to. The snapshot's `canSwap` is false once reviewed.
- **Reading.** Club members can read a draw's reviews once it is revealed (reviewers can always read their own); other clubs see none. The member snapshot returns each draw's `reviews` and the member's own `review` on their assignment; they are the basis for a future history view.

## Pairing-first draws (migration 010)

Each draw is decided in three steps, so the communal shelf always supports the best pairing:

1. **Who gets whose media.** `choosePairing()` (`src/lib/club.ts`) picks the recipient→contributor pairing: nobody gets their own, every participant gives to exactly one other and receives from exactly one. A recipient is only paired with a contributor who has something they can receive (`canReceive`: platforms for games, never a title they've consumed), and the pairing must leave each recipient a distinct title. Among those it repeats as few of the club's recent pairings as possible (`clubs.pairing_history_rounds`), chosen at random among equally good pairings. When no pairing exists (for example two participants with nothing for each other), it explains why with the draw's usual messages.
2. **The communal shelf.** `selectCommunalShelf()` (`src/lib/communal-shelf.ts`) keeps the fair shares (`fairShares`, checked again by `replace_draw_picks`): an equal share per participant, a short shelf's shortfall spread evenly, random items, duplicate titles avoided, re-selected on every join, leave, shelf change or share-size change. Each contributor's share now includes one item their paired recipient can receive, and those reserved items have distinct titles, so no title is needed by two recipients. Reserved items prefer titles nobody else owns, so they rarely force a duplicate. If no pairing exists, the shelf is still built and shown, and the draw later reports the problem.
3. **The draw.** `drawAssignments()` (used by `drawType()`) runs the same two steps over the picks: `choosePairing()` with the club's history from `recent_pairings`, then `assignPairedItems()`, which gives each recipient a random receivable item from their paired contributor's picks, with distinct titles. Because the picks contain the shelf's pairing, the draw always succeeds with no more repeats than that pairing, unless the inputs changed after the last re-selection (as before 010).

**Where the pairing lives.** Nowhere: it is not persisted. The shelf builder computes it only to constrain the picks and then discards it; `drawType()` computes an equally good one from the picks (it may be a different, equally good pairing). That keeps the pairing secret until the reveal with no new private table, and nothing can go stale between a shelf change and the draw. Swaps (`reject_assignment`) still take the replacement from the same contributor, so the drawn pairing is preserved.

**History for the shelf builder.** Shelves are rebuilt in the transaction of whoever changed them, often an ordinary member, and `recent_pairings` only shows members their own revealed pairings. `010_pairing_first_draw.sql` adds `game_shelf_private.draw_pairing_history(draw)`, a `SECURITY DEFINER` function executable by the runtime. It returns `(recipient_id, contributor_id, rounds_ago)` from `recent_pairings` for one draw, only while the draw is open, only between its current participants, and only to members of its club (others get `42501`). The server uses it inside `reselect()` and never returns or stores it. Tables, grants, RLS and `replace_draw_picks` are unchanged.

## Round history migration (011)

`011_round_history.sql` lets members see earlier months: who received what from whom, and their progress.

- **Why a function.** `assignment_read` (008) lets a member read only their own assignments (organizers read all; until 013, even before the reveal). Rather than widening that policy, which would also change what the current month and the `recent_pairings` view show, `game_shelf_private.past_assignments(draw_ids uuid[])` returns `id, draw_id, recipient_id, contributor_id, pick_id, progress` for the given draws, only where the caller is a member of the draw's club (`is_member`), the draw is revealed (`draw_revealed`: drawn or archived, and `reveal_at` has passed), and a later round exists in that club. So the latest round keeps its existing privacy, unrevealed draws stay hidden from everyone (organizers too), and other clubs get nothing whatever IDs they pass. It returns no notes, `normalized_title` or swap history. Granted to `game_shelf_app` only.
- **Reading.** `getClubHistory()` (`src/server/club-history.ts`) runs under `withActor` in one repeatable-read transaction: the club's rounds before its latest (six per page, older pages with `before`), their draws, participants and communal shelves (club-readable since 008), reviews of revealed draws (RLS, 009), and assignments from `past_assignments`. `GET /api/club/history` serves it. The snapshot's `pastReviewsDue` lists the actor's own finished or stopped past assignments without a review (their own rows, under `assignment_read`).
- **Writing.** Nothing new: progress (`assignment_progress`, revealed draws including archived ones) and `save_review` (009) already work on past assignments, for their recipient only.
- **Demo seed.** `bun run db:seed` adds two past months before the demo club's latest round (from `src/lib/demo-history.ts`): last month's three draws revealed with progress and seven reviews (one a spoiler; Connor's game finished but unreviewed), and the month before with only its games draw run. It inserts them as a draw would have happened (open, drawn, then dated into the past and archived or skipped), so the triggers check each step, and skips any month that already has a round.
- **Checks.** `tests/database/round-history.test.ts` covers the latest round being excluded, unrevealed draws hidden (also for organizers), other clubs, non-members, paging and editing a past review. `/api/health` also calls the function, so a database without 011 reports unavailable.

## Member management (migration 012)

`012_member_management.sql` adds three things.

- **Your own platforms.** `game_shelf_private.set_own_platforms(platforms)` (executable by the runtime) sets the actor's platforms: one to four of PC, Switch, PlayStation and Xbox, de-duplicated. It refuses anyone without a current membership, and refuses while the actor is in a game draw whose deadline has passed but which hasn't been run (its shelf can no longer be re-selected and was built for their old platforms). It locks the actor's open game draws, and `setOwnPlatforms()` (`src/server/club-repository.ts`) then re-selects each of them in the same transaction, so the pairing-first communal shelf still offers the member something they can play. The runtime still has no `UPDATE` on `users`. In the app: **Our people → Change your platforms** on your own row (`POST /api/club {action: 'set-platforms'}`).
- **Removing a member.** `game_shelf_private.admin_remove_member(session_token, club, member)` is session-checked through `require_admin` like the 007 functions, and refuses removing yourself or the club's last organizer. Removal is soft, because draws, assignments, picks and reviews reference the membership and Past months must keep reading correctly:
  - `memberships.left_at` is set; the row, the user, and all earlier participation, picks, assignments, notes and reviews stay.
  - `is_member`, `is_organizer` and `session_member` ignore a left membership. Every policy, view and definer function goes through them, so the removed member's session resolves to no member at once, and row-level security, `past_assignments`, `draw_pairing_history`, `replace_draw_picks`, `save_review` and `reject_assignment` all refuse them. `shares_club` still lets current members read a former member's name, which Past months shows as "Name (former member)" (the snapshot's `formerMembers`).
  - Their Google identity is unlinked (unless they still belong to another club), and pending invitations they created for the club are revoked.
  - They leave the club's draws that haven't been run, even after the deadline (`guard_draw_participant` now allows only that late removal, for a left membership), which takes their picks off those communal shelves. The function returns those draws, and the admin desk re-selects them in the same transaction (below), so the remaining draw stays runnable.
  - Their own shelves and room design stay in the database, hidden from the club's snapshot, so an administrator can restore them ([migration 013](#restoring-members-and-reveal-privacy-migration-013)). Invited again with an ordinary invitation, the same Google account joins as a new member; `accept_invitation` also rejoins an identity that is still linked to a left membership instead of reporting `already_member`.
  - Assignments in draws already run are kept: a recipient whose contributor was removed still has their item, and can still swap it from that person's shelf.
- **Re-selection for administrators.** An administrator need not belong to the club, so they cannot use the member-scoped `replace_draw_picks`. The 008 body is now `apply_draw_picks` (not executable by the runtime); `replace_draw_picks` calls it after its member and deadline checks, and the session-checked `admin_replace_draw_picks` calls it for any draw that hasn't been run. `admin_draw_inputs(session_token, draw)` returns the participants, their items of that media type, consumed titles and pairing history that `reselect()` reads under a member's RLS, and `admin_member_open_draws(session_token, member)` the open game draws a member is in. `removeAdminMember()` and `updateAdminMember()` (`src/server/admin-repository.ts`) use them, so an admin's platform edit also reshuffles the member's open game draw.
- **Pairing window.** `clubs.pairing_history_rounds` (006) is set by organizers from **This month → Draw settings** (`POST /api/club {action: 'set-pairing-window', rounds}`, 0–24, `setClubPairingWindow()`), under the 006 policy. Saving re-selects the club's open draws, whose shelves depend on it. The snapshot's `club.pairingHistoryRounds` carries the value.
- **Checks.** `tests/database/member-management.test.ts` covers validation, the lock after the deadline, the runtime's lack of direct writes, non-admins and self/last-organizer removals being refused, a removed member losing sessions, snapshot, history, RLS reads and invitations, the open draw being re-selected (by an administrator outside the club, after the deadline) and still drawing a game the platform-changed member can play, Past months keeping the removed member's assignment and reviews, and re-inviting. `/api/health` also reads `memberships.left_at`.
- **Preview.** The browser-only preview keeps your platforms and the pairing window on the device and reshuffles the local game draw; removal is admin-only and the admin desk has no preview.

## Restoring members and reveal privacy (migration 013)

`013_member_restore_and_reveal_privacy.sql` closes gaps left by 012.

- **Restoring a removed member.** `game_shelf_private.admin_restore_member(session_token, club, member)` is session-checked through `require_admin` like the other admin functions. It clears `memberships.left_at`, so the *same* club user is a current member again: their past months, reviews, consumed titles, shelves and room design all come back under one record, with their old role and join date. It refuses a member who is already current (`They are already a current member of this club.`) or not found. It doesn't put them back in draws (they rejoin this month's draws themselves) or un-revoke invitations they had created. It returns whether they still have a linked Google identity, which they do only if they belonged to another club when removed.
- **Giving them back their sign-in.** Removal unlinked their identity, so a restored member can't sign in until either:
  - an administrator links the Google account they sign in with (the existing *Verified sign-in* menu, `admin_link_member` from 007; the account must have signed in once since), or
  - they accept a **sign-in link**: `admin_create_member_invitation(session_token, club, member, hash, days)` issues a single-use invitation (`invitations.for_user_id`, which the runtime can neither read nor write) for one existing club user without a linked identity, with their membership's role. `accept_invitation` links the signed-in Google account to *that* user instead of creating a new one and clears `left_at`, so it also works for a former member without restoring first; their saved platforms are kept. It returns `wrong_account` (HTTP 409) when the signed-in account is already linked to a different club user, or the target was meanwhile linked to a different account. The same link works for members created on the desk who have never signed in.
  - Removing a member also revokes pending sign-in links for them (`admin_remove_member` is redefined for that).
  - An ordinary invitation still makes a new club user (012 behaviour). If a removed person has already rejoined that way, restoring their old record gives a second, accountless member: remove one of them.
- **In the app.** */admin → People & access* lists **Former members** (`admin_snapshot` now also returns `formerMembers` with `leftAt`, and each invitation's `forUserId`) with **Restore**. If the restored member has no linked account the desk says so, and their row offers the *Verified sign-in* menu and **Create a sign-in link** (shown once). `POST /api/admin {action: 'restore-member' | 'create-member-invitation'}`.
- **Naming former members everywhere.** The member snapshot already carried `formerMembers` (012). `ClubProvider` now exposes `nameOf`/`memberOf` (`src/lib/member-names.ts`), which return "Name (former member)" for them, and every page uses them: this month's reveal and swap prompt, club reviews, communal-shelf details and the 3D box back, accepted invitations and Past months.
- **Reveal privacy for organizers.** `assignment_read` used to let organizers read every assignment in their club at any time. It is now `is_member(club) AND draw_revealed(draw) AND (recipient = actor OR is_organizer(club))`: nobody reads an assignment before its reveal; afterwards members read their own and organizers the club's, as before. What needed adjusting:
  - `drawType()` read the club's pairing history through `recent_pairings` (security invoker), which now hides unrevealed earlier draws from organizers too. It reads `draw_pairing_history(draw)` (010) instead, redefined to also serve the club's organizers for a draw that hasn't been run after its deadline (members still only while joining is open). It returns pairings only between the draw's current participants; the server never returns or stores them.
  - Inserting the draw's assignments needs no read access (no `RETURNING`). `guard_assignment`, the completeness trigger, `reject_assignment`, `save_review`, `past_assignments`, `admin_snapshot`'s counts and `/api/health` are definer functions or triggers and are unaffected. The member snapshot already returned only the actor's own revealed assignments.
  - `recent_pairings` read directly by an organizer now shows only revealed earlier draws.
- **Checks.** `tests/database/member-restore.test.ts` covers admin-only restore and sign-in links, refusing current members, history, shelves and own assignments returning after a relink or an accepted sign-in link, `wrong_account`, revocation on removal, organizers reading nothing before the reveal and the club's assignments after, the post-deadline draw still avoiding unrevealed recent pairings, swaps and Past months, and the prune script. `tests/database/pairing-history.test.ts` now checks the organizer's view of `recent_pairings` only after the reveal.
- **Pruning** is an owner command, not part of the migration: see [Pruning sign-ins that never joined](#pruning-sign-ins-that-never-joined).
