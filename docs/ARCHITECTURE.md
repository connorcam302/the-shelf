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
| `src/app/api/club/` | Member API. `GET` returns the actor's club snapshot; `POST {action}` adds/removes shelf items, joins/leaves a media type's draw, sets its share size, draws, swaps a consumed assignment, saves progress/notes, "finished it" reviews and room designs, sets the actor's own platforms, opens rounds, sets the pairing window and manages invitations. Actor from the session only. |
| `src/app/api/club/history/` | Past months. `GET [?before=YYYY-MM]` returns up to six earlier rounds (newest first, never the latest) with `hasMore` for the next page. Lazy: the Past months panel calls it, not the layout. Actor from the session only (`clubMember()` in `src/server/club-actor.ts`). |
| `src/app/api/admin/` | Admin desk API. `GET` returns the admin snapshot; `POST {action}` creates/updates/links/removes/restores members, creates rounds, issues/revokes invitations and runs draws. Owner-granted admins only. |
| `src/app/api/invitations/accept/` | `POST {token, platforms}`: accepts an invitation for the signed-in Google account. |
| `src/app/api/games/` | `GET ?q=` IGDB search proxy. Auth-gated when auth is required. |
| `src/app/api/health/` | Database readiness probe used by the Dokploy healthcheck. |
| `src/app/api/artwork/` | `POST` cover-art upload and `GET [key]/[variant].webp` serving, both restricted to club members; uploads are rate-limited per member in memory. Logic lives in `src/lib/artwork.ts`. |
| `src/app/auth/actions.ts` | Server actions for sign-in / sign-out. |
| `src/proxy.ts` | Next 16 proxy: gives every page a per-request nonce CSP (see [Security headers](#security-headers)) and sets `Cache-Control: private, no-store` on pages and member APIs. It does **not** do auth — each page/API verifies the session itself. |
| `src/auth.ts` | Better Auth instance factory (`getAuth()`), bound to the shared `pg` pool. |
| `src/lib/auth/` | Auth config from env (`config.ts`), session helpers (`server.ts`), safe redirect handling (`redirect.ts`), user shaping and storage keys (`user.ts`). |
| `src/components/` | All client UI: shell, provider, pages, 3D scene parts. |
| `src/lib/` | Pure, testable logic and demo data: draw engine, pairing-first (`club.ts`), communal-shelf selection for the pairing and swaps (`communal-shelf.ts`), room designs (`room-design.ts`), member API types and request validation (`club-api.ts`), review validation and wording (`reviews.ts`), media types (`media.ts`), shelf geometry (`shelf-layout.ts`), reveal timing (`reveal.ts`), IGDB client (`igdb.ts`), demo catalogues. Unit tests sit next to them as `*.test.ts`. |
| `src/server/` | Server-only DB access: pool + actor transactions (`database.ts`), club repository (`club-repository.ts`), artwork file store (`artwork-store.ts`, sharp + filesystem) and asset records (`artwork-repository.ts`), membership, invitations and snapshots (`club-membership.ts`), admin desk operations (`admin-repository.ts`), per-request member and admin access resolution (`club-access.ts`), page guard (`require-member.tsx`), API helpers (`member-api.ts`). |
| `src/db/schema.ts` | Drizzle table mappings (types for queries only — not the source of truth for schema). |
| `db/migrations/` | Numbered, checksummed SQL migrations. **Authoritative** schema, RLS, grants, triggers. |
| `scripts/database/` | Local setup, migrate, runtime-role provisioning, demo seed, owner-run organizer invitation (`invite-organizer.mjs`), admin grants (`grant-admin.mjs`), artwork backfill (`backfill-artwork.mjs`) and orphaned-artwork pruning (`prune-artwork.mjs`). |
| `scripts/capture*.mjs`, `profile-shelf.mjs` | Playwright screenshot/profiling helpers that write to `.impeccable/review/`. |
| `scripts/verify-auth.mjs` | End-to-end auth verification against an isolated database (`bun run test:auth`). |
| `tests/*.spec.ts` | Playwright browser tests (need a running server). |
| `tests/database/` | Node test-runner suites against a throwaway PostgreSQL database. |
| `public/covers/` | Demo cover art; `public/covers/media/sources.json` records image provenance. |
| `.impeccable/`, `.claude/`, `.agents/`, `.codex/`, `.opencode/` | Design-tooling state and agent skill copies. Not part of the app build (excluded by `.dockerignore`). |

## Routes

| Route | Component | Notes |
| --- | --- | --- |
| `/` | `home-page.tsx` | The room overview (3D zoomed out, or a simple landing in 2D). |
| `/collection` | `shelf-page.tsx` | The communal shelf: this month's picks for each draw. Browse games/films/music and inspect cases. |
| `/room`, `/room/[memberId]` | `room-page.tsx` + `shelf-page.tsx` + `room-editor.tsx` | A member's room and own shelves. In your own room you add and take off items, and customise colours and furniture on a floor plan. |
| `/month` | `month-page.tsx` + `monthly-reveal.tsx` + `review-form.tsx` | The games, films and music draws: join each, run it, unwrap the assignment, swap one you've already had, track progress and notes, and review it when finished or stopped (a modal dialog over whatever is showing, with a reminder until it's done). Opens as a panel over the room in 3D. |
| `/people` | `people-page.tsx` | Members directory. Also a panel over the room. |
| `/history` | `history-page.tsx` | Past months: earlier rounds' draws, communal shelves, who received what (once revealed), progress and reviews; members write or edit their own past reviews here. A panel over the room, opened from This month and from the overview. |
| `/login` | `app/login/page.tsx` | Google sign-in. |
| `/admin` | `app/admin/page.tsx` + `admin-panel.tsx` | Club administration desk (Overview, People & access, Rounds). A 404 for anyone who isn't an owner-granted admin; it renders outside the room shell. |
| `/invite` | `app/invite/page.tsx` + `invite-accept.tsx` | Accept an invitation. The token is in the URL fragment (`/invite#<token>`), moved into `sessionStorage` so it survives Google sign-in and never reaches the server until the accept request. |

`requireMember(returnTo)` redirects anonymous visitors to `/login?next=…` when auth is required, and returns the “You’re not a member yet” gate (`club-gate.tsx`) for signed-in accounts without a membership or when the club can’t load. `safeReturnPath` limits return destinations to the club pages and `/invite`.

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
- **Client-only 3D.** `ShelfScene` is imported with `ssr: false`. If it throws, `SceneBoundary` falls back to Simple view (`changeView('2d')`).
- **3D vs Simple view.** `view` is `'3d' | '2d'`, persisted in `localStorage['game-shelf-view']`. 3D is chosen on first load only when WebGL2 is available and `prefers-reduced-motion` is off; turning reduced motion on later switches to Simple view (`club-provider.tsx`). Every workflow must work in Simple view — it is a first-class path, not a fallback (see `PRODUCT.md` accessibility principles).
- **Scene pieces.** `shelf-scene.tsx` owns the camera, cases and inspection; `shelf-dressing.tsx`, `media-dressing.tsx` and `room-furnishings.tsx` are static set dressing; geometry constants are in `src/lib/shelf-layout.ts`; camera travel easing is `cameraJourney()` in `src/lib/media.ts`. The canvas is demand-rendered, so animations must invalidate frames rather than assume a render loop.

## Client state and persistence

`ClubProvider` (`src/components/club-provider.tsx`) holds everything the UI shows: collection, selection/inspection, drafts per media type, opt-in, the actor's assignment, reveal, progress, notes, removed nominations, view mode. The layout chooses its **mode**:

| Mode | When | Club data |
| --- | --- | --- |
| `preview` | Auth not configured and not production (`!isAuthRequired()`) | Fictional `demoMembers`/demo catalogue, the viewer is the `you` id, saved in `localStorage['game-shelf-demo-v1']`. Runs the current month (`currentMonth()`, worked out by the layout per request and passed as `ClubProvider`'s `month`), with the two months before it as sample history. |
| `club` | A verified session that resolves to a club member | A `ClubSnapshot` rendered by the layout, replaced by the snapshot every `/api/club` response returns. Re-fetched when the tab becomes visible. No club data in `localStorage`. |
| `closed` | Signed out, not a member, or the club failed to load | None. The shell renders only the page (sign-in, invite or gate). Production never falls back to `preview`. |

Components call provider actions (`setJoined`, `setDrawSize`, `addRecommendation`, `removeNomination`, `undoRemoval`, `runDraw`, `rejectAssignment`, `reveal`, `setProgress`, `addNote`, `saveReview`, `saveRoom`, `setPlatforms`, `setPairingWindow`, `createInvitation`, `revokeInvitation`, `openRound`; the draw actions take a media type) rather than setting state directly; each does the local thing in preview and calls the member API in club mode. Use `meId` (never `'you'`) to recognise the viewer, and `roundName`/`roundTitle` for month copy. The 3D scene receives contributor names and the viewer through the `labels` prop.

**Hydration.** Club pages are server-rendered, so a client component's first render must match the server's. Read `localStorage`, `matchMedia`, WebGL support and the clock in effects, not during render; the preview's first communal shelves come from a fixed seed (`seededRandom`), and later reshuffles are random. Dates shown in the viewer's time zone use `LocalTime` (`src/components/local-time.tsx`), which renders UTC for the server render and hydration and the local time straight after; use `currentMonth` from `useClub()` rather than `new Date()` for the month. The 3D scene receives contributor names and the viewer through the `labels` prop.

Other `localStorage` keys: `game-shelf-view` (`'3d'`/`'2d'`) and `game-shelf-unwrapped:<assignment id>` (whether this device has played the unwrap presentation; the assignment itself lives in PostgreSQL).

**Seed versioning (preview only).** Saved state records `seedVersion` and `collectionSeedVersion`. On load, `upgradeDemoGames()` (`src/lib/club.ts`) and `upgradeMediaCollection()` (`src/lib/media.ts`) add newly shipped demo items exactly once, preserving custom nominations, edits and removals. If you add demo items to a catalogue, add them to the "additional" list and bump the matching constant (`DEMO_SEED_VERSION` / `COLLECTION_SEED_VERSION`), or existing browsers won't see them. `tests/e2e.spec.ts` covers this upgrade path.

## The draw

`generateAssignments(members, games)` in `src/lib/club.ts` is the constraint solver used by the browser prototype: one game per participant, no self-assignment, each game and each contributor used at most once, platform compatibility, normalized-title uniqueness. The database enforces the same invariants independently via constraints and `drawRound()` in the repository (which holds a round row lock until the full draw commits). Keep the two in agreement when changing rules. Each media type has its own draw (`drawAssignments(..., { mediaType })`): platforms constrain games only, and a recipient's consumed titles are never drawn for them. Draws are pairing-first. `choosePairing()` picks who gets whose media (a derangement in which each contributor has something their recipient can receive, with the fewest repeated recent pairings, random among equally good ones). `selectCommunalShelf()` (`src/lib/communal-shelf.ts`) then builds the communal shelf for that pairing: a fair random share of participants' own shelves, which the database checks again in `replace_draw_picks`, where each contributor's share includes an item their recipient can receive. At draw time `drawAssignments()` chooses a pairing again from the picks and `assignPairedItems()` gives each recipient a random receivable item from their contributor. The pairing is never stored, so it stays secret until the reveal; see [DATABASE.md](DATABASE.md#pairing-first-draws-migration-010). `drawAssignments(members, games, { recentPairings, historyRounds, random })` adds the soft pairing-history preference: among valid draws it picks one with the fewest repeated recent recipient→contributor pairings, reporting them as `repeatedPairings`, with `repeatsMinimal` false only if the search work cap stopped it early. Pass `seededRandom(seed)` for reproducible draws. `drawType()` feeds it the club's history for that media type from the `recent_pairings` view; the shelf builder gets the same history from `game_shelf_private.draw_pairing_history()` (migration 010), because members can't read others' pairings. See [DATABASE.md](DATABASE.md#personal-rooms-migration-008) for shelves, communal shelves and swaps.

## Authentication flow

1. `getGoogleAuthConfig()` returns config only when `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET` (≥32 chars) and a valid `AUTH_URL` are set (HTTPS required in production).
2. `isAuthRequired()` is true if auth is configured **or** `NODE_ENV=production`. Production therefore fails closed: misconfigured auth means nobody gets in, never everyone.
3. `getAuthUser()` (React `cache`d per request) reads the Better Auth session from the database with refresh disabled (RSCs can't set cookies), requires a verified email, then maps it to the Google `accountId`. Any error returns `null` — outages never bypass auth.
4. Unconfigured `bun run dev` (no Google credentials) is an open local preview with the demo user.
5. `getClubAccess()` (`src/server/club-access.ts`, cached per request) passes the verified session's database token to `game_shelf_private.session_member()`, which checks the session, verified email and Google account **inside PostgreSQL** and returns the linked club user only if they hold a membership. The result is `preview`, `anonymous`, `outsider`, `unavailable` or `member` (with `memberId`).

The signed-in user is an identity. Club membership comes only from accepting an invitation.

## Server data layer

- `getPool()` creates one global `pg` pool from `DATABASE_URL` (the restricted `game_shelf_runtime` role). The owner URL (`MIGRATION_DATABASE_URL`) is used only by migration/role scripts and tests.
- `withActor(actorId, fn)` opens a transaction, asserts the connection is not an owner/superuser/RLS-bypassing role, sets the actor id transaction-locally, and passes a typed Drizzle transaction to `fn`. All member queries must go through that transaction so RLS applies.
- `club-repository.ts` exposes the shelf, round, draw participation, communal-shelf, draw, swap, progress, notes, review and room-design operations, each taking an `actorId` first.

Schema changes: add a new numbered SQL file in `db/migrations/` and update `src/db/schema.ts` in the same change. Never edit an applied migration (its checksum is verified). There is no Drizzle Kit `push`/generate workflow.

## Membership and member APIs

- **Identities.** `game_shelf_private.identities` links a Google subject to a `game_shelf.users` row. The runtime role cannot read or write it, or create users or memberships, directly.
- **Invitations** (`game_shelf.invitations`, migration 004) store only a SHA-256 hash of a random 32-byte token, an expiry (at most 30 days; links from the app and the bootstrap script default to 7) and single-use acceptance. Organizers can list and revoke their club's invitations (never the hashes) and create **member** invitations only. Organizer invitations come only from the owner-run `bun run db:invite-organizer`, which also creates the first club.
- **Accepting** calls `game_shelf_private.accept_invitation(session_token, token_hash, platforms)`: it re-verifies the live session, locks the invitation row (concurrent accepts admit one account), refuses expired/revoked/used tokens, creates the user and identity on first use, and adds the membership. An existing member accepting again is a no-op.
- **Actor resolution.** Pages, the layout and `/api/club` get the actor only from `getClubAccess()`. `parseClubAction()` (`src/lib/club-api.ts`) discards any other fields, so a request cannot name an actor, contributor, club or round; the server uses the actor's current round (latest by month). Every query then runs in `withActor()` under RLS.
- **Organizer checks.** `draw`, `set-draw-size`, `open-round`, `invite` and `revoke-invitation` are refused with 403 by the route for members, and RLS/repository checks enforce the same rule independently.
- **Rounds.** An organizer opens a round with a month, joining deadline, reveal time and each draw's share size. The next round can open once the latest round's deadline has passed; its run draws are archived (ending swaps) and draws never run are skipped. Saved draws stay immutable (existing database rule), so the preview's “Reset demo draw” has no shared equivalent; the organizer opens the next round instead. Assignments are hidden until `reveal_at`, including from the organizer's ordinary view.
- **CSRF.** Cookie-authenticated POSTs require a same-origin `Origin` header, reject any `Sec-Fetch-Site` other than `same-origin`, and require a JSON content type (`sameOriginJson()`); sessions are also `SameSite=Lax`.
- **Admin desk.** Administrators are a separate, owner-granted allowlist (`game_shelf_private.admin_accounts`, migration 007, `bun run db:grant-admin`), independent of club roles. `getAdminAccess()` checks the session; every `admin_*` function then takes the session token and re-checks the session and allowlist inside PostgreSQL, so naming an account or member ID never grants admin rights. Admins can add members, edit names/initials/platforms/roles (a club keeps at least one organizer), link or unlink a signed-in Google account to a member, remove a member (`admin_remove_member`, migration 012: a soft removal that keeps their history; never yourself or the last organizer), restore a former member (`admin_restore_member`, 013) and give an accountless member a sign-in link tied to their record (`admin_create_member_invitation`, 013), open rounds (one open round per club), issue member or organizer invitation links and revoke them. Draws from the desk run as the admin's own organizer membership under RLS. When removing a member or editing their platforms changes an open draw, the desk re-selects its communal shelf with the same `selectCommunalShelf()` builder, reading through `admin_draw_inputs` and writing through `admin_replace_draw_picks`, both session-checked, in the same transaction. `/api/admin` uses the same `sameOriginJson()` checks and fixed error messages.
- **Errors.** `errorResponse()` maps repository/PostgreSQL errors to fixed messages and logs only error codes. Session tokens and invitation tokens are never logged.

Not yet built: multiple clubs per account (the oldest membership is used), shared discussion, and scheduled automation.

**Past months.** `getClubHistory()` (`src/server/club-history.ts`) reads the actor's club's rounds before the latest one, a page at a time (`HISTORY_PAGE_SIZE`, `src/lib/history.ts`), under `withActor`. Communal shelves and participants are club-readable already; assignments come only from `game_shelf_private.past_assignments()` (migration 011), which returns revealed draws of the caller's club in rounds before its latest, so the current month and anything unrevealed stay private (organizers included; since 013 `assignment_read` also hides unrevealed assignments from organizers). Names come from `nameOf`/`memberOf` in `ClubProvider` (`src/lib/member-names.ts`), which mark removed members as "Name (former member)" from the snapshot's `formerMembers`, on every page. Reviews are RLS-filtered (009) and filtered again to revealed draws. The main snapshot stays small: it only adds `pastReviewsDue`, the actor's own finished or stopped past assignments without a review, for the month page's reminder. `ClubProvider` loads history on first view of the panel (`loadHistory`), drops it when a new round opens, and applies the actor's own progress and review saves (the existing `progress` and `review` actions) to it in place. The preview shows `demoHistory()` (`src/lib/demo-history.ts`) with this device's changes saved under `past` in `game-shelf-demo-v1`.

## Security headers

Pages get a nonce-based Content Security Policy built per request by `src/proxy.ts` from `src/lib/content-security-policy.ts`: `script-src 'self' 'nonce-…' blob:` with no `'unsafe-inline'`. The proxy puts the policy on the request too, so Next.js stamps the nonce on its own scripts while rendering; this needs dynamic rendering, which every page already has (the root layout awaits `connection()`). `style-src` keeps `'unsafe-inline'` because React style attributes can't carry a nonce. The proxy matcher is a catch-all, so new routes get the policy automatically; it skips build assets, public files, `/api/auth`, `/api/health` and stored artwork. `next.config.js` sets the other hardening headers (HSTS, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`) on every route, plus a lock-down `default-src 'none'` CSP on `/api/*` and public files; keep those paths disjoint from the proxy's pages, or two policies would both apply and block the page's scripts. Allowed external sources are deliberately narrow: images from `images.igdb.com`, form posts to `accounts.google.com`, `blob:` workers and scripts for Drei's text renderer. If you add an external image host, font, script or API called from the browser, update `src/lib/content-security-policy.ts` or it will be silently blocked. Dev mode additionally allows `unsafe-eval` and websocket connections for HMR. `src/lib/content-security-policy.test.ts` and `bun run test:auth` (which fails on any CSP violation, including in the 3D room) check it.
