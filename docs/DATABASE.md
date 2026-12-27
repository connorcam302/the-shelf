# Shared database and Dokploy deployment

## Confirmed hosting choice

On 6 October 2026, Connor confirmed that Media Shelf will be **self-hosted using Dokploy**.
The database is direct PostgreSQL, accessed from the Next.js server using Drizzle ORM with the `pg` driver.
Supabase and Vercel are no longer the deployment plan. Google sign-in remains independent of the database.

## What is implemented

- PostgreSQL tables for users, clubs, memberships, members' own shelves (`shelf_items`), draws per media type that organizers open and start on demand (`draws`; older ones belong to monthly `rounds`), draw participation, each draw's communal shelf (`draw_picks`), assignments, consumed titles, each person's one room design (`rooms`, not tied to a club) and private playthrough notes.
- Row-level security scoped to a member ID supplied by trusted server code.
- Restricted runtime access, separate from the database owner used for migrations.
- Database constraints for unique recipients, picks and normalized titles per draw, one gift per contributor when a draw starts (people joining late can add to it, migration 034), no self-assignment, platform compatibility for games, shelf capacity, fair communal-shelf shares and complete draws.
- Round locks prevent a submission or participation change racing with a draw. A saved draw cannot be reopened.
- What every member was drawn is readable by the whole club once its recipient has unwrapped it (migrations 025 and 026), so a member's room and the common room's club computer can show it: the item, whose shelf it came from and their progress. Until then only the recipient can read it, organizers included. The club can still see that it's there (`wrapped_draws`, migration 027): who was drawn something, of which media type and when, never the item or whose shelf it came from, so the club computer shows it as a wrapped present. Migration 028 marked every draw started before then as unwrapped (dated to the draw's start), because unwrapping had only been remembered in each member's browser until 026; draws started since begin wrapped. Unwrapping is the `unwrap` action (`markUnwrapped()`); the database sets `unwrapped_at` once and `progress_at` whenever the progress changes, and moving off Not started counts as unwrapping. Pairing history (`recent_pairings`) still sees every pairing, wrapped or not, so draws keep avoiding repeats. Only the recipient can change an assignment, playthrough notes stay private to their author, and the snapshot's `assignments` still holds only the actor's own (`drawn` holds everyone's history, and `wrapped` other members' draws they haven't unwrapped).
- Typed Drizzle table mappings in `src/db/schema.ts` and transactional server functions in `src/server/club-repository.ts` for shelves, rounds, draw participation, communal shelves, draws, swaps, progress, notes and room designs.
- `GET /api/health`: HTTP 200 when the restricted database connection and schema are ready; HTTP 503 otherwise. Responses contain no member data or connection details.
- Versioned, checksummed SQL migrations, an optional demo seed, local Docker setup and a Dokploy Compose deployment.

- Invitation-only membership: hashed, expiring, single-use invitations; verified Google identities mapped to club users inside PostgreSQL; an owner-run script for the first organizer (migration 004).
- Member API routes (`/api/club`, `/api/invitations/accept`) that resolve the actor from the verified session and call the repository under the restricted role and RLS. The shelf UI uses them for signed-in members.

The unconfigured development preview (no Google credentials) still uses browser-local demo data; it never touches the database. Do not use the demo's `you` ID, an email from a request body, or a browser-supplied UUID as the database actor: `getClubAccess()` is the only source of actors (see [ARCHITECTURE.md](ARCHITECTURE.md#membership-and-member-apis)).

## Starting a club

Anyone signed in who isn't in a club yet can start one from the home page (**Start a club**) and becomes its organizer. `game_shelf_private.create_club` (migration 018) resolves the person from the verified session, refuses anyone already in a club, and creates the club and organizer membership together; the runtime still can't insert clubs or memberships directly. Members of the new club join with its join code (below).

## Bootstrapping a club from the command line

The database owner can also create a club and its first organizer invitation:

```sh
bun run db:invite-organizer --club-name "The Shelf"
```

It creates the club if none exists (or use `--club <id>`; it refuses to guess when several exist, which is normal once people start their own clubs), stores only the token's SHA-256 hash, and prints a single-use link such as `https://the-shelf.connorcampbell.dev/invite#…` that expires in 7 days (`--days 1–30`; `--origin` overrides `AUTH_URL`). Open it in the organizer's browser and sign in with Google. In Dokploy, run it in a one-off `migrate` container or with `MIGRATION_DATABASE_URL` set for that command only; see [Running owner commands on the server](#running-owner-commands-on-the-server). The long-running app never receives the owner URL.

To use the admin desk, sign in once, then grant yourself admin rights with `bun run db:grant-admin --email you@example.com` (`--revoke` removes them). Admins open `/admin` from the header's **Admin** link.

The organizer then shares the club's **join code** from **Members** (shown as `XXXX-XXXX`, with a `/join#XXXX-XXXX` link that fills it in). Every club has one, made when the club is. It doesn't expire and works for any number of people, so share it only with people you want in the club. **Make a new code** replaces it, and the old code and its links stop working. People join at `/join`, choose their platforms and become members; an account already in a club can't join another. Admins can still issue single-use, expiring member or organizer links from **/admin → People & access**, edit roles and platforms, and link a member to an account that has signed in. Removing a member entirely is currently owner SQL. Members appear as soon as they accept; the organizer opens each month's round from **This month**.

## Local development

Requires Docker with Compose, and the project's Node.js dependencies.

```sh
bun install
bun run db:setup
bun run db:seed
bun run dev
```

`db:setup` starts PostgreSQL 17 on `127.0.0.1:55432`, applies migrations, creates a restricted `game_shelf_runtime` login and saves independently generated passwords in ignored `.env.local` with owner-only file permissions.
It preserves existing environment settings and refuses to overwrite an existing database configuration.
`db:seed` is optional: it inserts four sample members with full shelves, and an open games, films and music draw that everyone with a full shelf has joined, and preserves existing data on subsequent runs. It never runs during production deployment.
Because a second `db:seed` changes nothing, use `db:restore-demo` to refill demo members emptied by the dev-login *Reset* buttons (see [DEVELOPMENT.md](DEVELOPMENT.md#dev-login-dummy-accounts)).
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
   - `POSTGRES_PASSWORD` and `DATABASE_APP_PASSWORD`: generate each independently with `openssl rand -hex 32`. Hex passwords can safely be interpolated into the provided connection URLs. Deploy refuses to start without them.
   - `AUTH_URL` (the public `https://` origin), `AUTH_SECRET` (`openssl rand -base64 32`, at least 32 characters), `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`. See the Google sign-in instructions in `README.md`. Without all four the app still starts and `/api/health` is OK, but every club page redirects to `/login` and sign-in is unavailable (fail-closed).
   - Optionally `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET`.
3. In Dokploy's Domains tab, route `the-shelf.connorcampbell.dev` to service `app`, port **3000**, with HTTPS. Dokploy manages the domain routing labels. [Dokploy domain documentation](https://docs.dokploy.com/docs/core/docker-compose/domains).
4. Deploy. The database must become healthy first. The one-shot `migrate` service applies migrations 001–011 and creates the restricted `game_shelf_runtime` login, then exits with code 0; only then does `app` start. The app receives only the restricted `DATABASE_URL` and stores uploaded artwork on the `artwork_data` volume.
5. Check `/api/health` for HTTP 200 (`{"status":"ok","database":"ready"}`). This checks database readiness, separately from Google login configuration.
6. Create the first organizer invitation and open it in the organizer's browser (see [Bootstrapping the club](#bootstrapping-the-club) and the commands below).
7. After you have signed in once with Google, grant yourself the admin desk with `db:grant-admin` (commands below), then open `/admin`.

### Running owner commands on the server

The owner scripts need the owner connection, which only the `migrate` service has. Either:

- **Server shell (SSH).** Dokploy keeps the service's checkout and its generated `.env` in `/etc/dokploy/compose/<app-name>/code` and deploys it with the service's **App Name** as the Compose project name. From that directory, run a one-off `migrate` container (it also has `AUTH_URL`, so printed links use the public origin):

  ```sh
  docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:invite-organizer --club-name "The Shelf"
  docker compose -p <app-name> -f compose.dokploy.yml run --rm migrate bun run db:grant-admin --email you@example.com
  ```

  Always pass `-p <app-name>`. Without it Compose uses a different project, with new empty volumes.
- **Dokploy's container terminal.** Open a terminal in the running `app` container and pass the owner URL to that one command only, so the long-running app process never receives it:

  ```sh
  MIGRATION_DATABASE_URL="postgresql://game_shelf_owner:<POSTGRES_PASSWORD>@database:5432/game_shelf" bun run db:invite-organizer --club-name "The Shelf"
  MIGRATION_DATABASE_URL="postgresql://game_shelf_owner:<POSTGRES_PASSWORD>@database:5432/game_shelf" bun run db:grant-admin --email you@example.com
  ```

The database has no published production port. Only the application receives a public domain.
The named `postgres_data` volume preserves database contents across container replacements.
Keep both database password settings stable across deploys. Changing an environment value does not update a password stored in an existing PostgreSQL volume or role; rotate it through PostgreSQL first and update settings together.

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

Application members cannot create identities, grant themselves membership or promote themselves to organizer. Membership comes only from owner-defined functions that re-verify the Better Auth session inside the transaction: `create_club()`, `join_club()` (a club's join code) and `accept_invitation()` (owner and admin links).
`withActor()` passes a typed Drizzle transaction to its callback and uses the same pooled connection for the runtime-role check, transaction-local actor setting, all queries and `COMMIT`/`ROLLBACK`; actor state is not reused for the next request.
Use that callback's transaction for every member query. Round-state reads use repeatable-read isolation, and draws hold the round's row lock until the complete draw commits.
Repository responses preserve string dates/timestamps and numeric media durations and IGDB IDs. PostgreSQL errors retain their original codes and messages for repository callers.
The server refuses owner, superuser and RLS-bypassing connections. Do not grant the schema-owner role to `game_shelf_runtime`.

Notes are private to their author in this milestone. Shared discussion, invitation email delivery and member removal/role changes in the UI remain future work. Draw notifications are covered under [Draw notifications (023)](#draw-notifications-023).
Uploaded artwork is stored on a self-hosted volume; see [Artwork storage](#artwork-storage). The `cover` column still accepts a cover URL or bounded data URI for existing rows.

### Pairing history (migration 006)

`drawType()` avoids repeating recipient→contributor pairings from the club's recent draws of the same media type. `clubs.pairing_history_rounds` (default 3, 0–24, 0 disables) sets how many earlier drawn rounds count, ordered by round month; organizers change it with `setPairingHistoryRounds()`.
The `game_shelf.recent_pairings` view (redefined per media type in 008) lists, for each draw, the pairings from those earlier draws with `rounds_ago` (1 is the most recent). It uses `security_invoker`, so the caller's row-level security applies: organizers see the club's history, members only their own revealed pairings.
This is a soft preference: hard rules are never relaxed. The draw uses the fewest repeats possible, still succeeds when repeats are unavoidable, and returns them as `repeatedPairings`. A work cap (`DEFAULT_REPEAT_SEARCH_LIMIT`) bounds the repeat-minimising search for pathological pools; if it is reached, the draw still satisfies every hard rule and `repeatsMinimal` is `false`.

## Backup and recovery

Configure scheduled database backups in Dokploy and retain an off-server copy. A persistent Docker volume is not a backup.
For the bundled Compose deployment, from the server shell in the service's code directory (`<app-name>` is the Dokploy App Name; see [Running owner commands on the server](#running-owner-commands-on-the-server)):

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T database pg_dump -U game_shelf_owner -d game_shelf -Fc > game-shelf.dump
```

For recovery, restore into a **fresh** database rather than overwriting the live club:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T database createdb -U game_shelf_owner game_shelf_restore
docker compose -p <app-name> -f compose.dokploy.yml exec -T database pg_restore -U game_shelf_owner -d game_shelf_restore < game-shelf.dump
```

The destination cluster needs the `game_shelf_app` group and a restricted runtime login before restore, because the dump contains grants to that group. Recreate login passwords separately; database dumps do not include cluster roles.
Check restored migrations, row-security grants and readiness before switching the app's connection URL. Store dumps privately: they contain club data.

Uploaded artwork lives on the `artwork_data` volume, not in the database, so back it up as well, at the same time as the dump:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T app tar -C /app/data -czf - artwork > game-shelf-artwork.tar.gz
```

To restore, extract into the running app's volume. Files are content-addressed and never modified, so extracting over existing files is safe:

```sh
docker compose -p <app-name> -f compose.dokploy.yml exec -T app tar -C /app/data -xzf - < game-shelf-artwork.tar.gz
```

A database restore without the matching artwork leaves asset records whose images return 404, and the shelf shows its placeholder cover. Store artwork archives privately too: they are members' uploads.

### Covers uploaded before club-scoped artwork

Uploaded images are served only to members of a club that recorded them, and a shelf item can use an uploaded cover only if its club recorded that image. Covers uploaded before this rule existed have no record, so they return 404 until backfilled. Run this once after deploying, in the `app` container (it has the artwork volume), passing the owner URL to that command only:

```sh
MIGRATION_DATABASE_URL="postgresql://game_shelf_owner:<POSTGRES_PASSWORD>@database:5432/game_shelf" bun run db:backfill-artwork
```

It records each such image for its shelf item's or communal-shelf pick's club, attributed to the owner, and links it, including in past draws. It lists items whose image file is missing. Re-running it is safe.

### Catalogue covers added before 031

Since 031 the app keeps its own copy of covers chosen from IGDB, TMDB or the Cover Art Archive (see [Stored catalogue covers](#stored-catalogue-covers)). Covers already on shelves still load from those sites until stored. Run this once after deploying, in the `app` container, passing the owner URL to that command only:

```sh
MIGRATION_DATABASE_URL="postgresql://game_shelf_owner:<POSTGRES_PASSWORD>@database:5432/game_shelf" bun run db:store-covers
```

Add `--dry-run` to count the covers first. It downloads each distinct cover once, three at a time, stores it, records it for each owner (or communal-shelf contributor) using it, and links their items and picks. Covers that fail to download keep their catalogue URL and are listed; re-running retries only those.

## Artwork storage

Members' cover art is uploaded to the app server and stored on a local volume. There is no hosted storage service.

- **Upload:** `POST /api/artwork` with the raw image file as the request body (not multipart). It requires a verified session and an `Origin` header matching `AUTH_URL`, and accepts at most 2 MB. The limit is enforced from `Content-Length` and again while streaming. The type is detected from the file's signature (JPEG, PNG or WebP), never from the file name or declared MIME type, and must match what the decoder finds.
- **Processing:** [`sharp`](https://sharp.pixelplumbing.com/) auto-orients the image and re-encodes three WebP variants, `display` (up to 1200 px), `shelf` (512 px, for 3D textures) and `thumb` (160 px). Aspect ratios are preserved and images are never enlarged. Re-encoding drops EXIF (including GPS), XMP, ICC and comments, and the original upload is not kept. Decoding is capped at 25 megapixels; each upload decodes once, and at most two uploads are processed at a time.
- **Layout:** `ARTWORK_STORAGE_DIR/<key[0:2]>/<key>/<variant>.webp`. The key is the SHA-256 of the processing version and the original bytes, so identical uploads share files and files never change. Variants are staged and renamed into place together.
- **Serving:** `GET /api/artwork/<key>/<variant>.webp` requires a verified session and responds with `Cache-Control: private, max-age=31536000, immutable`, an `ETag` and `Cross-Origin-Resource-Policy: same-origin`. Errors are `no-store`. Images are same-origin, so the CSP `img-src 'self'` already allows them.
- **Stored catalogue covers:** see [below](#stored-catalogue-covers).
- **Records:** `005_artwork_assets.sql` adds `game_shelf.artwork_assets` and `nominations.artwork_asset_id`. Members may record and read assets for their own clubs only; the runtime role cannot update or delete them. A composite foreign key keeps a nomination's artwork in the same club. Since 008, `shelf_items` and `draw_picks` carry the same link and foreign key.

### Stored catalogue covers

Covers chosen from IGDB, TMDB or the Cover Art Archive are stored like uploads (031), because loading them from those sites was slow: each Cover Art Archive cover redirects twice before the image arrives, and the redirects can't be cached, so an album shelf took about two seconds on a first visit and over half a second on every return.

- **When:** after `add-item` responds, `storeShelfCover` (`src/server/shelf-covers.ts`) downloads the cover in an `after()` callback, so adding never waits on a catalogue. `next start` runs pending callbacks before a graceful shutdown.
- **Download:** `fetchRemoteCover` (`src/lib/remote-cover.ts`) accepts only the catalogue URL shapes the app offers, follows redirects itself and checks each hop is HTTPS on `images.igdb.com`, `image.tmdb.org`, `coverartarchive.org`, `archive.org` or a subdomain of `archive.org`, gives up after 4 redirects or 20 seconds, reads at most 2 MB, and requires a JPEG, PNG or WebP signature. The image then goes through the same processing as an upload.
- **Records:** the image is recorded as an artwork asset of the shelf's owner, so the usual visibility rules apply. `linkStoredCover` points the item at it and sets `cover` to the display variant, but only if the item still has that catalogue cover. `shelf_items.cover_source` keeps the catalogue URL, for attribution and so a lost copy can be downloaded again. Uploading a cover clears it.
- **Failures:** a cover that can't be downloaded stays on its catalogue URL, which still works. `bun run db:store-covers` retries it. The CSP still allows the catalogue hosts, for search results and covers not yet stored.
- **Communal shelves:** picks copied before the cover was stored keep the catalogue URL until the next re-selection or the backfill.

### Configuration

| Variable | Where | Value |
| --- | --- | --- |
| `ARTWORK_STORAGE_DIR` | app | Directory for stored variants. `compose.dokploy.yml` sets `/app/data/artwork`, backed by the `artwork_data` named volume. Defaults to `./.data/artwork` (ignored by git) in development. In production, uploads return 503 if it is unset. |

The Docker image creates `/app/data/artwork` owned by the `node` user, so a new named volume is writable without extra setup. If you mount a host directory instead, make it writable by UID 1000.
Like `postgres_data`, the volume survives container replacement but is not a backup; see [Backup and recovery](#backup-and-recovery).

### Current access boundary

Until verified sessions are mapped to member UUIDs, uploads are not yet recorded against a club. **Any signed-in Google account, member or not, can upload images and can read a stored image if it knows the key.** Uploads are size-capped but not rate-limited. Keys are unguessable hashes, but this is not yet membership-scoped. The club integration should wire `recordArtworkAsset` and `canActorReadArtwork` from `src/server/artwork-repository.ts` into `src/app/api/artwork/deps.ts`, after which images without a record visible to the member return 404. Uploads should then also require a member, not just a session.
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
They cover invitation acceptance, reuse, expiry, revocation and concurrent acceptance, forged/expired/unverified sessions, organizer-only operations, membership removal, outsiders, role restrictions, artwork asset scoping, members' own shelves, concurrent shelf capacity, fair communal shelves and re-selection, independent per-type draws, swaps, room designs, the 007→008 upgrade, atomic and concurrent draws, reveal privacy, persisted progress/notes, impossible draws and transaction actor isolation.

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

## Rooms, shelves and artwork per person (015–017)

Rooms, shelves and uploaded artwork belong to people, not clubs, so one person keeps one room and one set of shelves whichever clubs they're in.

- **Rooms (015).** `rooms` holds one design per user. The owner can always read and change it; anyone who shares a club with them can read it (`shares_club`).
- **Shelves and artwork (016).** `shelf_items` and `artwork_assets` lose `club_id`. A shelf is unique per owner, media type and title. Owners change their own items; people who share a club with them can see them. Draws still copy picks onto a club's communal shelf (`draw_picks.club_id`), choosing from participants' own shelves, and artwork stays visible wherever it reached a communal shelf (`artwork_visible`).
- **Everyone signed in is a person (016).** `session_person(token)` returns the user for a live, verified Google session, creating it (and its identity) on first use, so people who haven't joined a club can fill their shelves and design their room. Memberships still come only from invitations, and `session_member` still requires one. Accepting an invitation keeps that user and applies the platforms chosen there. When an administrator links an account that already has a club-less user to a member they created, its shelves, room and artwork fold into that member. 015's interim `waiting_rooms` became users' rooms and was dropped.
- **Empty rooms (017).** A new room is empty: no shelving units, furniture or decor until its owner adds them (`EMPTY_ROOM_DESIGN`; a design's `shelves` lists only the units placed). Members who had never saved a room were given the furnished room they had been seeing.

## Personal rooms migration (008)

`008_personal_rooms.sql` replaces round nominations with members' own shelves and gives every round one independent draw per media type.

- **Shelves.** `shelf_items` holds each member's lasting games, films and albums (the nomination columns and checks, keyed by `owner_id`). Only the owner can add, edit or remove them; club members can read them. A trigger normalizes titles and caps each shelf at 40 per media type, serialized per shelf so concurrent requests cannot overfill it.
- **Draws.** `draws` has one row per round and media type with `per_member` (1–10, set when the round opens, defaulting to the previous round's) and `status` (`open`, `drawn`, `archived`, `skipped`; status moved here from `rounds`). Members opt into each draw separately through `draw_participants`, and need enough items of that type on their shelf to join (one in 008; five by default since 009, see below).
- **Communal shelves.** `draw_picks` is each draw's communal shelf: copies of the chosen shelf items, so history survives later shelf edits. The runtime cannot write it directly. The server picks a random sample with `selectCommunalShelf()` (`src/lib/communal-shelf.ts`) and stores it through `game_shelf_private.replace_draw_picks(draw, items)`. That function locks the draw and checks that the items come from current participants' own shelves in a fair split: everyone gives `min(per_member, shelf size)`, a short shelf's shortfall is made up by participants with spare items, and the spill-over is even (no participant who could give more has two fewer extras than another). The server re-selects whenever someone joins or leaves, a participant's shelf of that type changes, or the organizer changes the share size, until the deadline.
- **Swaps.** `game_shelf_private.reject_assignment(assignment)` lets a recipient swap a revealed assignment they say they've already played, watched or heard, until the next round opens. It picks at random another of the same contributor's picks nobody has, otherwise an item from the rest of their shelf (added to the communal shelf as a `replacement` pick). The title must not be assigned to anyone else in the draw, must not be one the recipient has had, and must suit their platforms if it's a game. The rejected title goes into `consumed_items`, and later draws never give it to them again. Notes keep a `pick_id`, so notes about a swapped-away item stay with it.
- **Rooms.** `room_layouts` stores each member's room design as JSON (palette and furniture), validated by `parseRoomDesign()` in `src/lib/room-design.ts`; the database bounds its shape and size. Owners write their own; club members can read them. Anyone can see one person's room by its link: `game_shelf_private.public_room(id)` (migration 020) returns only that person's display name, initials, room design and shelves, without an actor, and `artwork_public(key)` lets cover art on a shelf be served to signed-out visitors. The runtime still can't list people, shelves or rooms directly.
- **Opening rounds.** An organizer can open the next round once the latest round's deadline has passed. Its draws that ran become `archived` (ending swaps), and draws never run become `skipped`. `admin_create_round` does the same, and creates the three draws with its `nomination_limit` as the share size.
- **Data migration.** In the same transaction: each member's latest copy of every nominated title becomes a shelf item. Every round gets a game draw with the round's old status, its participants and its participants' game nominations as picks (keeping their IDs, so assignments map directly). Film and music draws are `open` in an open round and `skipped` in earlier ones. Assignments move to `draw_id` and `pick_id`, notes gain `pick_id`, and `nominations`, `participants`, `rounds.status` and `rounds.max_nominations` are dropped. The admin desk's JSON keeps its shape, reading the game draw. `tests/database/personal-rooms.test.ts` migrates a populated 007 database to check this.

## Shelf minimum (009)

`009_shelf_minimum.sql` adds `clubs.min_shelf_items` (1–40, default 5, matching `MIN_SHELF_ITEMS` in `src/lib/media.ts`). A member can join a draw only once their shelf of that type holds at least that many items; `setDrawParticipation()` checks it with a friendly message, and the `draw_participant_guard` trigger checks it again. Only joining is checked: taking items off later doesn't remove anyone from an open draw. The runtime can read the value (it's in the club snapshot) but not change it; the database owner can, and the database tests lower it for scenarios built on one-item shelves.

## Intro walkthrough (010)

`010_intro_walkthrough.sql` adds `memberships.intro_completed_at`, set when a member finishes or skips the intro walkthrough (`finish-intro` → `finishIntro()`); the club snapshot exposes it as `me.introDone`. Existing memberships are backfilled to their `joined_at`, so only members who join afterwards are greeted by it. The runtime may update only that column, and only on the actor's own membership (`membership_intro_update` policy). In development, the *Reset* buttons on the dev-login list clear it again (see [DEVELOPMENT.md](DEVELOPMENT.md#dev-login-dummy-accounts)).

## Film and album catalogue IDs (011)

`011_film_album_catalogues.sql` adds `tmdb_id` (films picked from TMDB) and `musicbrainz_id` (albums picked from MusicBrainz: the release-group MBID) to `shelf_items` and `draw_picks`, alongside the existing `igdb_id`. A check keeps each ID on its own media type. Rather than redefine the 008 pick functions, a `BEFORE INSERT` trigger on `draw_picks` (`copy_pick_catalog_ids`) copies both IDs from the pick's shelf item, so communal-shelf picks and swaps carry them. The runtime may insert both columns and update them on the actor's own shelf items, under the existing shelf policies.

## Draws on demand (012)

`012_draws_on_demand.sql` drops monthly rounds as the unit of a draw. An organizer opens a draw for a media type whenever they like (`create-draw` → `createDraw()`), shares its link (`/draws?join=<draw id>`, which only works for signed-in members), and starts it when everyone's in (`draw` → `drawType()`). There are no joining deadlines or reveal times: assignments are readable as soon as the draw is saved (by their recipient until migration 025, by the whole club since, once unwrapped since 026), and the UI opens the reveal the next time each member visits.

- **Draws.** `draws.round_id` and `assignments.round_id` are nullable; new draws have no round. A partial unique index allows one `open` draw per club and media type. `drawn_at` is set by `guard_draw` when a draw starts (a check ties it to `drawn`/`archived`), and orders `recent_pairings` instead of round months.
- **Transitions.** `open → drawn` (started), `open → skipped` (cancelled with `cancel-draw`), `drawn → archived` (a later draw of the same type started, which ends swaps). `draw_open()` and `draw_revealed()` now depend only on status.
- **Existing data.** Draws already run keep their assignments, with `drawn_at` taken from their round's reveal time (never later than the migration). Only the newest open draw of each type stays open.
- **Admin desk.** `admin_create_round` still opens three draws at once; it now refuses while any draw is open instead of waiting for a deadline.

`013_carry_over_participants.sql` starts each new draw with everyone from the club's previous draw of the same type who is still a member and whose shelf meets the minimum (`carry_over_participants`, organizer-only, called by `createDraw()`). They can leave before it starts. Since 030, only people who finished or stopped what they got in that draw and asked to stay in are carried over (see below).

`014_share_from_participants.sql` removes the organizer's share setting. Each person puts in one item per person in the draw, at least five and at most 40 (`drawShare()` in `src/lib/club-api.ts`). `replace_draw_picks` works it out from the participant count on every re-selection and stores it in `draws.per_member`; the runtime can no longer update that column.

## Join codes (019)

`019_join_codes.sql` replaces organizers' single-use member invitations with one permanent join code per club, in `game_shelf.club_join_codes`. Codes are eight characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no 0, O, 1 or I), generated inside PostgreSQL from `gen_random_uuid()`'s random bytes. Every existing club gets one, and a trigger gives every new club one, however it is created.

- **Reading.** RLS shows a club's code to its organizers only; the snapshot's `joinCode` is `null` for members.
- **Replacing.** `reset_join_code(club)` (organizer only, checked inside the function) swaps in a new code. The runtime has no write access to the table.
- **Joining.** `join_club(session_token, code, platforms)` resolves the person from the verified session (`session_person`), accepts the code in any case and with spaces or dashes, and returns `joined`, `already_member`, `in_other_club`, `unauthenticated` or `invalid`. It takes the same per-person lock as `create_club`, so one account can't end up in two clubs. Codes only ever make members.
- **Invitations.** Organizers can no longer insert invitations (the runtime's insert policy and grant are dropped). Owner bootstrap and admin-desk links (`accept_invitation`) are unchanged, including organizer links; links organizers made earlier keep working until they expire.

## Draw notifications (023)

When an organizer runs a draw (from **Draws** or the admin desk), everyone in it is told the draw has run and their assignment is waiting in their room. The message never says who got what, so the reveal isn't spoiled. Both channels are optional and off until their environment variables are set in Dokploy (see `.env.example`):

- **Discord:** `DISCORD_WEBHOOK_URL`, a channel webhook. One message goes to the channel, with an @mention for each participant who has a Discord user ID; the others are named in plain text. `allowed_mentions` limits pings to exactly those IDs.
- **Email:** `SMTP_URL` and `MAIL_FROM`. Each participant gets their own email at their verified Google sign-in address. Members without a linked sign-in are skipped.

Admins set Discord user IDs from **/admin → People & access**: open a member and fill in **Discord user ID**. (In Discord, turn on *Settings → Advanced → Developer Mode*, then right-click the person and choose **Copy User ID**.)

`023_draw_notifications.sql` stores the IDs in `game_shelf_private.discord_accounts`, which the runtime can't read or write directly. `admin_set_discord(session_token, member, id)` sets or clears one (admins only), and `admin_snapshot` now includes each member's `discordId`. `draw_notice(draw)` returns the club name, media type and each participant's name, verified email and Discord ID. Only the club's organizer can call it, and only for a draw that has run. `drawType()` calls it in the draw's own transaction. The routes then send the messages with Next.js `after()` once the response has gone (`src/server/draw-notifications.ts`). A failed send is logged without addresses or IDs and never affects the saved draw.

## Scheduled draws (029)

Once 65% of a started draw's participants are done with what they were drawn (marked **Finished** or **Stopped**), the next draw of that type is scheduled for three days later. Nobody has to press anything:

- **Scheduling.** `updateProgress()` calls `game_shelf_private.check_draw_progress(assignment)` in the same transaction as the recipient's change. The first time the draw reaches 65% it sets `draws.next_draw_at` to `now() + 3 days` and returns a countdown notice: the club, the counts, and the names, verified emails and Discord IDs of the people who aren't done yet. Otherwise it returns `NULL`, so those details leave the database once per draw. The draw row is locked, so two people finishing at once schedule it once. The time never moves afterwards, even if someone's progress changes. The snapshot's `draws[].nextDrawAt` says when, for the started draw.
- **Announcing.** The club route sends the notice with `after()` (`sendCountdownNotifications()` in `src/server/draw-notifications.ts`), on the same channels and settings as [draw notifications](#draw-notifications-023). The Discord message tells the channel the next draw runs automatically in three days, and @mentions only the people still going, with how long they have. Only they are emailed.
- **Running.** `src/instrumentation.ts` starts `startDrawScheduler()` (`src/server/draw-scheduler.ts`) when the Node server starts. Every five minutes it calls `game_shelf_private.claim_due_draws()`, which clears each due schedule (`FOR UPDATE SKIP LOCKED`, so with several app instances only one takes it) and names the club's longest-standing organizer. The scheduler then does what that organizer would: opens the next draw if none is open (`createDraw()`, which carries people over) and starts it (`drawType()`), then sends the usual draw notifications. A draw that can't run, for example because too few people are in it, is logged and not retried; the organizer can start it by hand. Set `DRAW_SCHEDULER=off` to keep an instance from running scheduled draws.

Starting the next draw by hand before then archives this one, which ends its schedule.

## Completing to stay in (030)

`030_finish_to_stay_in.sql` makes completing what you were drawn the price of the next draw. Someone who was drawn something in the latest started draw of a type can't be in the next draw of that type until they've marked it **Finished** or **Stopped** (`COMPLETED_PROGRESS` in `src/lib/club-api.ts`). People who weren't in that draw can join as before, so sitting one out lasts a single draw.

- **Joining.** `guard_draw_participant` refuses the insert (`unfinished_previous(draw, member)`, which looks at `previous_started_draw(draw)`). `setDrawParticipation()` asks the same function first, for a clear message.
- **Staying in.** When a member marks their item finished or stopped, the draws panel asks whether to put them in the next draw of that type. The answer is stored on the assignment as `assignments.enrol_next` (null until answered); the runtime may update that column on the recipient's own assignment. The member API's `enrol-next` action uses `setEnrolNext()`. Saying yes while the next draw is already open puts them in it straight away.
- **Carry-over.** `carry_over_participants` now starts a new draw with only the people from the latest started draw of its type who finished or stopped it and said yes, are still members, and whose shelf meets the minimum.
- **Starting.** `drawType()` calls `remove_unfinished_participants(draw)` (organizer only, open draws only) before it assigns anything, then re-selects the communal shelf. This catches people who joined before 030 or changed their progress back after joining.
- **Snapshot.** Each open draw's `unfinishedIds` lists who from the previous draw hasn't finished or stopped. Tracking progress unwraps an assignment (026), so row-level security already shows the club every completed one. Each of the member's own assignments carries `enrolNext`.

## Never drawn twice (032)

`032_never_drawn_twice.sql` stops anyone being drawn a title they've had before. Items stay on their owner's shelf after a draw, and until now only titles a member rejected (`consumed_items`) were ruled out, so last draw's albums could come round to the same people again.

- **The rule.** `has_had(club, member, media type, title)` is true when the title is in `consumed_items` or is the current title of one of the member's assignments from any draw of that type in that club. A title swapped away by `reject_assignment` is already in `consumed_items`. `guard_assignment` and `reject_assignment` now use it.
- **The app.** `reselect()` and `drawType()` read the same list for an open draw's participants with `had_titles(draw)` and pass it to `selectCommunalShelf()` and `drawAssignments()` as `consumedTitles`. It bypasses row-level security, because wrapped draws (026) are hidden even from organizers, but it only answers a member of the draw's club, only for an open draw, and gives titles alone. The app never sends the list to a browser.
- **One circle.** Independently of the database, `drawAssignments()` now only accepts draws whose pairings form one circle through every participant, so in a draw of three or more nobody receives from the person they give to. A pool that only allows smaller loops can't be drawn.

## One-draw cooldown (033)

`033_one_draw_cooldown.sql` makes anything drawn sit out the next draw of its type, for everyone. After one draw it's eligible again, except for the people who've had it (032).

- **What cools.** `cooling(draw)` is the current titles of the assignments in `previous_started_draw(draw)`. Titles count, not shelf items, so another member's copy of the same album sits out too. A title swapped away isn't cooling, because it was never really drawn.
- **The shelf.** `replace_draw_picks` refuses cooling titles and measures each participant's fair share against their eligible items only, so someone whose shelf is mostly cooling gives what they can and the rest spills over as usual. `reselect()` leaves cooling items out before `selectCommunalShelf()`, reading them with `cooling_titles(draw)`. That function is `SECURITY DEFINER` like `had_titles`: open draws only, members of the club only, titles alone.
- **Late swaps.** A swap in the last draw can change what's cooling after the next shelf was selected, so `drawType()` re-selects the shelf before drawing if any pick has started cooling.
- **Swaps.** A replacement `reject_assignment` takes from the contributor's shelf can't be cooling for that draw either.

## Joining a started draw (034)

`034_join_started_draws.sql` lets a member join the latest started draw of a type part-way through (`join-started-draw` → `joinStartedDraw()` → `game_shelf_private.join_started_draw(draw)`). They're drawn something straight away, wrapped like anyone else's, and nobody else's assignment changes.

- **Who gives.** Everyone in a started draw already gives to someone, so the latecomer's item comes from whoever gives least: an earlier latecomer, who gives to nobody yet, goes first. Ties prefer someone they weren't recently drawn from, then go at random. The item is one of that person's unused picks, otherwise something from the rest of their shelf (added as a `replacement` pick). A latecomer's own items join the communal shelf only when one is given to the next latecomer.
- **Who can join.** Their shelf must meet the minimum (009), and they can't have left the draw before this one unfinished (030). The item can't be one they've had (032), one that's cooling (033), one already drawn in this draw, or a game on platforms they don't play. If nothing is left, they aren't added. While the next draw of that type is open, joining the started one is refused, so people join that instead.
- **Constraint.** `assignments_draw_contributor_key` is gone, because a contributor can now give twice. `guard_assignment` still refuses a second gift from anyone while a draw is being started.
- **Access.** The runtime can't add participants to a started draw itself (`draw_participant_join` still needs an open one). The function checks the actor's membership and locks the draw, so people joining at once take turns.
- **Schedule.** Latecomers count towards the 65% (029), but a next draw that's already scheduled doesn't move.
- **Snapshot.** A started draw's `unfinishedIds` lists who didn't complete the one before it. A started draw's link (`/draws?join=<id>`) keeps working until the next draw opens.

## Ratings and reviews (024)

`024_reviews.sql` adds `game_shelf.reviews`: one rating and optional review per assignment, which the recipient writes once the assignment's progress is **Finished** or **Stopped**. Unlike playthrough notes, which stay private to their author, reviews are readable by every member of the club (`review_read`), since sharing one is the reviewer's choice. Only the author can insert, update (`half_stars`, `body`, `spoiler` only) or delete their review. Ratings are one to five stars in halves, stored as `half_stars` 2–10. The `review_guard` trigger sets the club, draw and pick from the assignment and re-checks that the draw has started and the assignment is finished or stopped. When `reject_assignment` swaps an assignment to another item, `assignment_clear_review` deletes the review of the item it replaced. The member API's `review` and `remove-review` actions use `saveReview`/`removeReview`, and the snapshot's `reviews` lists everyone's reviews from the latest started draws.
