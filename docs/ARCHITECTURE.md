# Architecture

How The Shelf is put together, where state lives, and the boundaries to respect when changing it. For setup and workflow see [DEVELOPMENT.md](DEVELOPMENT.md); for the database in depth see [DATABASE.md](DATABASE.md).

## At a glance

- **Framework:** Next.js 16 (App Router), React 19, TypeScript. This Next.js version differs from older releases — e.g. request interception lives in `src/proxy.ts` (not `middleware.ts`). Check `node_modules/next/dist/docs/` before relying on remembered APIs.
- **3D:** Three.js via React Three Fiber and Drei, loaded client-side only.
- **Auth:** Better Auth with Google sign-in; sessions stored in PostgreSQL (`game_shelf_auth` schema).
- **Data:** PostgreSQL via Drizzle ORM (`pg` driver), server-only, with row-level security. Signed-in members read and write it through the member API; the unconfigured dev preview keeps fictional demo data in the browser (see [Membership and member APIs](#membership-and-member-apis)).
- **Hosting:** self-hosted on Dokploy (Docker Compose). No Vercel or Supabase assumptions.

## Directory map

| Path | What lives there |
| --- | --- |
| `src/app/` | Routes. Each club `page.tsx` is a thin server component that calls `requireMember()` and renders a client component from `src/components/`. |
| `src/app/api/auth/[...all]/` | Better Auth handler (OAuth redirects, callback, session, sign-out). |
| `src/app/api/club/` | Member API. `GET` returns the actor's club snapshot; `POST {action}` adds/removes shelf items, joins/leaves a media type's draw, joins a started one late, draws, swaps a consumed assignment, saves progress/notes, rates and reviews a finished assignment, and saves room designs, opens rounds and replaces the club's join code. Actor from the session only. |
| `src/app/api/admin/` | Admin desk API. `GET` returns the admin snapshot; `POST {action}` creates/updates/links members, creates rounds, issues/revokes invitations and runs draws. Owner-granted admins only. |
| `src/app/api/invitations/accept/` | `POST {token, platforms}`: accepts an owner- or admin-issued invitation for the signed-in Google account. |
| `src/app/api/join/` | `POST {code, platforms}`: joins the club with that join code, for the signed-in Google account. |
| `src/app/api/clubs/` | `POST {name, platforms}`: starts a club for a signed-in account that isn't in one; they become its organizer (`create_club`, migration 018). |
| `src/app/api/games/` | `GET ?q=` IGDB search proxy. Auth-gated when auth is required. |
| `src/app/api/films/`, `src/app/api/albums/` | `GET ?q=` TMDB / MusicBrainz search and `GET ?id=` details (director or artist, length, art) for the add form, via `src/server/catalog-route.ts`. Auth-gated when auth is required. |
| `src/app/api/health/` | Database readiness probe used by the Dokploy healthcheck. |
| `src/app/api/artwork/` | `POST` cover-art upload and `GET [key]/[variant].webp` serving, both requiring a verified session. Logic lives in `src/lib/artwork.ts`. |
| `src/app/auth/actions.ts` | Server actions for sign-in / sign-out. |
| `src/proxy.ts` | Next 16 proxy: sets `Cache-Control: private, no-store` on club pages and APIs. It does **not** do auth — each page/API verifies the session itself. |
| `src/auth.ts` | Better Auth instance factory (`getAuth()`), bound to the shared `pg` pool. |
| `src/lib/auth/` | Auth config from env (`config.ts`), session helpers (`server.ts`), safe redirect handling (`redirect.ts`), user shaping and storage keys (`user.ts`). |
| `src/components/` | All client UI: shell, provider, pages, 3D scene parts. |
| `src/lib/` | Pure, testable logic and demo data: draw engine (`club.ts`), communal-shelf sampling and swaps (`communal-shelf.ts`), room designs (`room-design.ts`), member API types and request validation (`club-api.ts`), media types (`media.ts`), shelf geometry (`shelf-layout.ts`), reveal timing (`reveal.ts`), IGDB, TMDB and MusicBrainz clients (`igdb.ts`, `tmdb.ts`, `musicbrainz.ts`, sharing `catalog.ts`), demo catalogues. Unit tests sit next to them as `*.test.ts`. |
| `src/server/` | Server-only DB access: pool + actor transactions (`database.ts`), club repository (`club-repository.ts`), artwork file store (`artwork-store.ts`, sharp + filesystem) and asset records (`artwork-repository.ts`), membership, join codes, invitations and snapshots (`club-membership.ts`), admin desk operations (`admin-repository.ts`), per-request member and admin access resolution (`club-access.ts`), page guard (`require-member.tsx`), API helpers (`member-api.ts`). |
| `src/db/schema.ts` | Drizzle table mappings (types for queries only — not the source of truth for schema). |
| `db/migrations/` | Numbered, checksummed SQL migrations. **Authoritative** schema, RLS, grants, triggers. |
| `scripts/database/` | Local setup, migrate, runtime-role provisioning, demo seed, owner-run organizer invitation (`invite-organizer.mjs`) and admin grants (`grant-admin.mjs`). |
| `scripts/capture*.mjs`, `profile-shelf.mjs` | Playwright screenshot/profiling helpers that write to `.impeccable/review/`. |
| `scripts/verify-auth.mjs` | End-to-end auth verification against an isolated database (`bun run test:auth`). |
| `tests/*.spec.ts` | Playwright browser tests (need a running server). |
| `tests/database/` | Node test-runner suites against a throwaway PostgreSQL database. |
| `public/covers/` | Demo cover art; `public/covers/media/sources.json` records image provenance. |
| `.impeccable/`, `.claude/`, `.agents/`, `.codex/`, `.opencode/` | Design-tooling state and agent skill copies. Not part of the app build (excluded by `.dockerignore`). |

## Routes

| Route | Component | Notes |
| --- | --- | --- |
| `/` | `home-page.tsx` | The room overview (3D zoomed out). Reached from the logo; it has no nav tab. |
| `/collection` | `shelf-page.tsx` | The common room (the **Common room** tab): this month's communal shelf, the picks for each draw. Browse games/films/music and inspect cases. |
| `/room`, `/room/[memberId]` | `room-page.tsx` + `shelf-page.tsx` + `room-editor.tsx` | Someone's room and own shelves, at a shareable `/room/<user id>` address (`/room` redirects to yours). Anyone with the link can look around, signed in or not: rooms outside your club come from `game_shelf_private.public_room` (migration 020) and are handed to `ClubProvider` as a visit. In 3D it opens on the whole room (`atShelf` false in `ClubProvider`, reset on entering each room); floor labels take you up to a shelf. In your own room you add and take off items, and customise colours and furniture on a floor plan. |
| `/draws` | `draws-page.tsx` + `monthly-reveal.tsx` | The games, films and music draws: the organizer opens one and shares its link (`/draws?join=<id>`), members join, the organizer starts it (anyone who missed it can still join late until the next one opens, migration 034), and each member unwraps their assignment, swaps one they've already had, tracks progress and private notes, and once it's finished or stopped rates it (one to five stars, in halves) and reviews it for the club. *What the club thought* lists everyone's reviews from that draw. Opens as a panel over the room in 3D, and pops up by itself on a member's next visit after a draw starts. `/month` redirects here. |
| `/members` | `members-page.tsx` | Members directory: visit a member's room; organizers share the club's join code and link, or make a new code. Also a panel over the room. `/people` redirects here. |
| `/login` | `app/login/page.tsx` | Google sign-in. |
| `/admin` | `app/admin/page.tsx` + `admin-panel.tsx` | Club administration desk (Overview, People & access, Rounds). A 404 for anyone who isn't an owner-granted admin; it renders outside the room shell. |
| `/join` | `app/join/page.tsx` + `join-club.tsx` | Join a club with its code, typed in or from a `/join#XXXX-XXXX` link. The code is moved into `sessionStorage` so it survives Google sign-in. |
| `/invite` | `app/invite/page.tsx` + `invite-accept.tsx` | Accept a single-use owner or admin invitation. The token is in the URL fragment (`/invite#<token>`), moved into `sessionStorage` so it survives Google sign-in and never reaches the server until the accept request. |

`requireMember(returnTo)` redirects anonymous visitors to `/login?next=…` when auth is required, and returns the “You’re not in a club yet” gate (`club-gate.tsx`) for signed-in accounts that have not accepted a club invitation. A separate unavailable state is shown when an existing club can’t load. `safeReturnPath` limits return destinations to the club pages, `/invite` and `/join`.

## Rendering and the persistent room

```
RootLayout (server)          getClubAccess() + loadClubSnapshot() once per request (React cache)
└─ AuthSession (client)      renews the session cookie via /get-session
└─ ClubProvider (client)     mode preview | club | closed; club state via /api/club or localStorage
   └─ ClubShell (client)     header, nav, account control, panels
      ├─ RoomWorld           the ONE <Canvas>, kept mounted across navigation
      │  └─ ShelfScene       dynamic(import, { ssr: false }); wrapped in SceneBoundary
      └─ {page}              route content (HTML UI; may drive the scene)
```

Key points:

- **One canvas for the whole app.** `RoomWorld` lives in the shell, so client navigation never tears down WebGL. Routes that need custom scene choreography (e.g. the monthly reveal) render `<RoomPresentation …/>` (`club-scene.tsx`), which pushes props into `ClubProvider.scenePresentation`; `RoomWorld` uses those instead of its defaults and restores them on unmount. Don't add a second `<Canvas>`.
- **Client-only 3D.** `ShelfScene` is imported with `ssr: false`. If it throws, `SceneBoundary` shows a reload message in place of the room.
- **3D only.** The room is the only view. `webgl` in `club-provider.tsx` records whether the browser has WebGL2; without it `RoomWorld` shows a note saying how to open the room. Reduced motion keeps the 3D room; the scene itself drops camera flights, parallax, hover lifts and the intro instead.
- **Scene pieces.** `shelf-scene.tsx` owns the camera, cases and inspection; `shelf-dressing.tsx`, `media-dressing.tsx` and `room-furnishings.tsx` are static set dressing; geometry constants are in `src/lib/shelf-layout.ts`; camera travel easing is `cameraJourney()` in `src/lib/media.ts`. The canvas is demand-rendered, so animations must invalidate frames rather than assume a render loop. Changing whose room is shown (`roomOwnerId`) plays `useRoomPassage()` in `room-world.tsx`: it holds the previous room's props while a veil covers the scene, swaps, and lifts once `ShelfScene` reports via `onLoadingChange` that the new cases are ready.

## Client state and persistence

`ClubProvider` (`src/components/club-provider.tsx`) holds everything the UI shows: collection, selection/inspection, drafts per media type, opt-in, the actor's assignment, reveal, progress, notes, removed nominations, view mode. The layout chooses its **mode**:

| Mode | When | Club data |
| --- | --- | --- |
| `preview` | Auth not configured and not production (`!isAuthRequired()`) | Fictional `demoMembers`/demo catalogue, the viewer is the `you` id, saved in `localStorage['game-shelf-demo-v1']`. |
| `club` | A verified session that resolves to a club member | A `ClubSnapshot` rendered by the layout, replaced by the snapshot every `/api/club` response returns. Re-fetched when the tab becomes visible. No club data in `localStorage`. |
| `closed` | Signed out, not a member, or the club failed to load | None. The shell renders only the page (sign-in, invite or gate). Production never falls back to `preview`. |

Components call provider actions (`setJoined`, `joinStartedDraw`, `setDrawSize`, `addRecommendation`, `removeNomination`, `undoRemoval`, `runDraw`, `rejectAssignment`, `reveal`, `setProgress`, `addNote`, `saveReview`, `removeReview`, `saveRoom`, `resetJoinCode`, `openRound`; the draw actions take a media type) rather than setting state directly; each does the local thing in preview and calls the member API in club mode. Use `meId` (never `'you'`) to recognise the viewer, and `roundName`/`roundTitle` for month copy. The 3D scene receives contributor names and the viewer through the `labels` prop.

**Intro walkthrough.** `IntroTour` (`src/components/intro-tour.tsx`, steps and their checks in `src/lib/intro-tour.ts`) is a non-modal guide docked over the room that walks a new member through their room, filling a shelf to the club minimum, joining a draw, customising and the communal shelf, doing each step for real. It opens by itself in club mode while `snapshot.me.introDone` is false (migration 010), tucks into a pill while a form, panel, editor or case has the member's attention, walks to places with the router and opens panels with `openPanel`, and calls `finishIntro()` when finished or skipped. The preview only shows it from *Tour* in the header. The current step is kept in `sessionStorage['game-shelf-intro-step:<member id>']` so a reload resumes it.

Other `localStorage` keys: `game-shelf-unwrapped:<assignment id>` (whether this device has played the unwrap presentation; the assignment itself lives in PostgreSQL).

**Seed versioning (preview only).** Saved state records `seedVersion` and `collectionSeedVersion`. On load, `upgradeDemoGames()` (`src/lib/club.ts`) and `upgradeMediaCollection()` (`src/lib/media.ts`) add newly shipped demo items exactly once, preserving custom nominations, edits and removals. If you add demo items to a catalogue, add them to the "additional" list and bump the matching constant (`DEMO_SEED_VERSION` / `COLLECTION_SEED_VERSION`), or existing browsers won't see them. `tests/e2e.spec.ts` covers this upgrade path.

## The draw

`generateAssignments(members, games)` in `src/lib/club.ts` is the constraint solver used by the browser prototype: one game per participant, no self-assignment, each game and each contributor used at most once, platform compatibility, normalized-title uniqueness, and the pairings form a single circle through everyone (following who each person receives from visits every participant once, so nobody in a group of three or more swaps with someone). The database enforces the same invariants independently via constraints and `drawRound()` in the repository (which holds a round row lock until the full draw commits). Keep the two in agreement when changing rules. Each media type has its own draw (`drawAssignments(..., { mediaType })`): platforms constrain games only, and a recipient is never drawn a title they've had: one they rejected, or anything they were drawn in an earlier draw of that type (`had_titles`, migration 032). Anything drawn in the last draw of a type sits out the next one for everyone (`cooling_titles`, migration 033). Draws use their communal shelf, a fair random share of participants' own shelves from `selectCommunalShelf()` (`src/lib/communal-shelf.ts`), which the database checks again in `replace_draw_picks`. `drawAssignments(members, games, { recentPairings, historyRounds, random })` adds the soft pairing-history preference: among valid draws it picks one with the fewest repeated recent recipient→contributor pairings, reporting them as `repeatedPairings`, with `repeatsMinimal` false only if the search work cap stopped it early. Pass `seededRandom(seed)` for reproducible draws. `drawType()` feeds it the club's history for that media type from the `recent_pairings` view. See [DATABASE.md](DATABASE.md#personal-rooms-migration-008) for shelves, communal shelves and swaps.

## Authentication flow

1. `getGoogleAuthConfig()` returns config only when `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET` (≥32 chars) and a valid `AUTH_URL` are set (HTTPS required in production).
2. `isAuthRequired()` is true if auth is configured **or** `NODE_ENV=production`. Production therefore fails closed: misconfigured auth means nobody gets in, never everyone.
3. `getAuthUser()` (React `cache`d per request) reads the Better Auth session from the database with refresh disabled (RSCs can't set cookies), requires a verified email, then maps it to the Google `accountId`. Any error returns `null` — outages never bypass auth.
4. Unconfigured `bun run dev` (no Google credentials) is an open local preview with the demo user.
5. `getClubAccess()` (`src/server/club-access.ts`, cached per request) passes the verified session's database token to `game_shelf_private.session_member()`, which checks the session, verified email and Google account **inside PostgreSQL** and returns the linked club user only if they hold a membership. The result is `preview`, `anonymous`, `outsider`, `unavailable` or `member` (with `memberId`).

The signed-in user is an identity. Club membership comes only from starting a club, joining with a club's join code, or accepting an owner or admin invitation.

## Server data layer

- `getPool()` creates one global `pg` pool from `DATABASE_URL` (the restricted `game_shelf_runtime` role). The owner URL (`MIGRATION_DATABASE_URL`) is used only by migration/role scripts and tests.
- `withActor(actorId, fn)` opens a transaction, asserts the connection is not an owner/superuser/RLS-bypassing role, sets the actor id transaction-locally, and passes a typed Drizzle transaction to `fn`. All member queries must go through that transaction so RLS applies.
- `club-repository.ts` exposes the shelf, round, draw participation, communal-shelf, draw, swap, progress, notes, review and room-design operations, each taking an `actorId` first.

Schema changes: add a new numbered SQL file in `db/migrations/` and update `src/db/schema.ts` in the same change. Never edit an applied migration (its checksum is verified). There is no Drizzle Kit `push`/generate workflow.

## Membership and member APIs

- **Identities.** `game_shelf_private.identities` links a Google subject to a `game_shelf.users` row. The runtime role cannot read or write it, or create users or memberships, directly.
- **Invitations** (`game_shelf.invitations`, migration 004) store only a SHA-256 hash of a random 32-byte token, an expiry (at most 30 days; links from the app and the bootstrap script default to 7) and single-use acceptance. Organizer invitations come from the owner-run `bun run db:invite-organizer` (which also creates the first club) and the admin desk. Since migration 019 organizers no longer create invitations; they share the club's join code instead.
- **Join codes** (`game_shelf.club_join_codes`, migration 019): one permanent, unlimited-use code per club, readable by its organizers only and replaced with `reset_join_code()`. `join_club(session_token, code, platforms)` re-verifies the session, refuses accounts already in a club and adds a **member** membership.
- **Accepting** calls `game_shelf_private.accept_invitation(session_token, token_hash, platforms)`: it re-verifies the live session, locks the invitation row (concurrent accepts admit one account), refuses expired/revoked/used tokens, creates the user and identity on first use, and adds the membership. An existing member accepting again is a no-op.
- **Actor resolution.** Pages, the layout and `/api/club` get the actor only from `getClubAccess()`. `parseClubAction()` (`src/lib/club-api.ts`) discards any other fields, so a request cannot name an actor, contributor, club or round; the server uses the actor's current round (latest by month). Every query then runs in `withActor()` under RLS.
- **Organizer checks.** `create-draw`, `cancel-draw`, `draw`, `set-draw-size` and `reset-join-code` are refused with 403 by the route for members, and RLS/repository checks enforce the same rule independently.
- **Draws.** An organizer opens a draw for a media type (one open per type), shares its link, and starts it whenever they like; they can also cancel it. Starting archives the previous started draw of that type (ending swaps). Members can join a started draw late, which adds an assignment and changes no others (migration 034). Saved draws otherwise stay immutable, so the preview's new draw has no shared equivalent beyond opening the next one. Assignments are readable by their recipient as soon as the draw starts, and never appear in anyone else's ordinary view (migration 012).
- **CSRF.** Cookie-authenticated POSTs require a same-origin `Origin` header, reject any `Sec-Fetch-Site` other than `same-origin`, and require a JSON content type (`sameOriginJson()`); sessions are also `SameSite=Lax`.
- **Admin desk.** Administrators are a separate, owner-granted allowlist (`game_shelf_private.admin_accounts`, migration 007, `bun run db:grant-admin`), independent of club roles. `getAdminAccess()` checks the session; every `admin_*` function then takes the session token and re-checks the session and allowlist inside PostgreSQL, so naming an account or member ID never grants admin rights. Admins can add members, edit names/initials/platforms/roles (a club keeps at least one organizer), link or unlink a signed-in Google account to a member, open rounds (one open round per club), issue member or organizer invitation links and revoke them. Draws from the desk run as the admin's own organizer membership under RLS. `/api/admin` uses the same `sameOriginJson()` checks and fixed error messages.
- **Errors.** `errorResponse()` maps repository/PostgreSQL errors to fixed messages and logs only error codes. Session tokens, invitation tokens and join codes are never logged.

Not yet built: removing members entirely (owner SQL), members editing their own platforms, multiple clubs per account (the oldest membership is used), shared discussion, scoping artwork uploads and reads to club members (see [DATABASE.md](DATABASE.md#artwork-storage)), scheduled automation and history of past rounds (the UI shows the latest round only).

## Security headers

`next.config.js` sets a CSP and standard hardening headers for every route. Allowed external sources are deliberately narrow: images from `images.igdb.com`, form posts to `accounts.google.com`, `blob:` workers for Drei's text renderer. If you add an external image host, font, script or API called from the browser, update the CSP there or it will be silently blocked. Dev mode additionally allows `unsafe-eval` and websocket connections for HMR.
