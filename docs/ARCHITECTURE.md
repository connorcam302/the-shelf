# Architecture

How The Shelf is put together, where state lives, and the boundaries to respect when changing it. For setup and workflow see [DEVELOPMENT.md](DEVELOPMENT.md); for the database in depth see [DATABASE.md](DATABASE.md).

## At a glance

- **Framework:** Next.js 16 (App Router), React 19, TypeScript. This Next.js version differs from older releases — e.g. request interception lives in `src/proxy.ts` (not `middleware.ts`). Check `node_modules/next/dist/docs/` before relying on remembered APIs.
- **3D:** Three.js via React Three Fiber and Drei, loaded client-side only.
- **Auth:** Better Auth with Google sign-in; sessions stored in PostgreSQL (`game_shelf_auth` schema).
- **Data:** PostgreSQL via Drizzle ORM (`pg` driver), server-only, with row-level security. **The UI does not use it yet** — club data in the UI is still browser-local (see [The integration boundary](#the-integration-boundary)).
- **Hosting:** self-hosted on Dokploy (Docker Compose). No Vercel or Supabase assumptions.

## Directory map

| Path | What lives there |
| --- | --- |
| `src/app/` | Routes. Each `page.tsx` is a thin server component that calls `requireAuth()` and renders a client component from `src/components/`. |
| `src/app/api/auth/[...all]/` | Better Auth handler (OAuth redirects, callback, session, sign-out). |
| `src/app/api/games/` | `GET ?q=` IGDB search proxy. Auth-gated when auth is required. |
| `src/app/api/health/` | Database readiness probe used by the Dokploy healthcheck. |
| `src/app/auth/actions.ts` | Server actions for sign-in / sign-out. |
| `src/proxy.ts` | Next 16 proxy: sets `Cache-Control: private, no-store` on club pages and APIs. It does **not** do auth — each page/API verifies the session itself. |
| `src/auth.ts` | Better Auth instance factory (`getAuth()`), bound to the shared `pg` pool. |
| `src/lib/auth/` | Auth config from env (`config.ts`), session helpers (`server.ts`), safe redirect handling (`redirect.ts`), user shaping and storage keys (`user.ts`). |
| `src/components/` | All client UI: shell, provider, pages, 3D scene parts. |
| `src/lib/` | Pure, testable logic and demo data: draw engine (`club.ts`), media types (`media.ts`), shelf geometry (`shelf-layout.ts`), reveal timing (`reveal.ts`), IGDB client (`igdb.ts`), demo catalogues. Unit tests sit next to them as `*.test.ts`. |
| `src/server/` | Server-only DB access: pool + actor transactions (`database.ts`), club repository (`club-repository.ts`). |
| `src/db/schema.ts` | Drizzle table mappings (types for queries only — not the source of truth for schema). |
| `db/migrations/` | Numbered, checksummed SQL migrations. **Authoritative** schema, RLS, grants, triggers. |
| `scripts/database/` | Local setup, migrate, runtime-role provisioning, demo seed. |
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
| `/collection` | `shelf-page.tsx` | The shelves: browse games/films/music, inspect cases, add/remove nominations. |
| `/month` | `month-page.tsx` + `monthly-reveal.tsx` | Join the draw, run it, unwrap the assignment, track progress and notes. Opens as a panel over the room in 3D. |
| `/people` | `people-page.tsx` | Members directory. Also a panel over the room. |
| `/login` | `app/login/page.tsx` | Google sign-in. |

`requireAuth(returnTo)` redirects to `/login?next=…` only when auth is required; `safeReturnPath` limits return destinations to the club pages.

## Rendering and the persistent room

```
RootLayout (server)          getAuthUser() once per request
└─ AuthSession (client)      renews the session cookie via /get-session
└─ ClubProvider (client)     all club state + localStorage persistence  (keyed by user id)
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

`ClubProvider` (`src/components/club-provider.tsx`) holds everything the UI shows: collection, selection/inspection, drafts per media type, opt-in, assignments, reveal, progress, notes, removed nominations, view mode.

Persisted to `localStorage` under:

| Key | Contents |
| --- | --- |
| `game-shelf-demo-v1` | Guest/preview state (no signed-in user). |
| `game-shelf-account-v1:<google subject>` | State for a signed-in account. Keyed by the verified Google subject, **not** a database member UUID. |
| `game-shelf-view` | `'3d'` or `'2d'`. |

Guest and account data are never merged. `ClubProvider` is keyed by user id in the layout, so signing in/out remounts it with the right key.

**Seed versioning.** Saved state records `seedVersion` and `collectionSeedVersion`. On load, `upgradeDemoGames()` (`src/lib/club.ts`) and `upgradeMediaCollection()` (`src/lib/media.ts`) add newly shipped demo items exactly once, preserving custom nominations, edits and removals. If you add demo items to a catalogue, add them to the "additional" list and bump the matching constant (`DEMO_SEED_VERSION` / `COLLECTION_SEED_VERSION`), or existing browsers won't see them. `tests/e2e.spec.ts` covers this upgrade path.

## The draw

`generateAssignments(members, games)` in `src/lib/club.ts` is the constraint solver used by the browser prototype: one game per participant, no self-assignment, each game and each contributor used at most once, platform compatibility, normalized-title uniqueness. The database enforces the same invariants independently via constraints and `drawRound()` in the repository (which holds a round row lock until the full draw commits). Keep the two in agreement when changing rules. Only games are drawn; films and albums are collection-only. `drawAssignments(members, games, { recentPairings, historyRounds, random })` adds the soft pairing-history preference: among valid draws it picks one with the fewest repeated recent recipient→contributor pairings, reporting them as `repeatedPairings`, with `repeatsMinimal` false only if the search work cap stopped it early. Pass `seededRandom(seed)` for reproducible draws. `drawRound()` feeds it the club's history from the `recent_pairings` view.

## Authentication flow

1. `getGoogleAuthConfig()` returns config only when `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET` (≥32 chars) and a valid `AUTH_URL` are set (HTTPS required in production).
2. `isAuthRequired()` is true if auth is configured **or** `NODE_ENV=production`. Production therefore fails closed: misconfigured auth means nobody gets in, never everyone.
3. `getAuthUser()` (React `cache`d per request) reads the Better Auth session from the database with refresh disabled (RSCs can't set cookies), requires a verified email, then maps it to the Google `accountId`. Any error returns `null` — outages never bypass auth.
4. Unconfigured `bun run dev` with no `DATABASE_URL` is an open local preview with the demo user.

The signed-in user is an **identity only**. It grants no club membership.

## Server data layer

- `getPool()` creates one global `pg` pool from `DATABASE_URL` (the restricted `game_shelf_runtime` role). The owner URL (`MIGRATION_DATABASE_URL`) is used only by migration/role scripts and tests.
- `withActor(actorId, fn)` opens a transaction, asserts the connection is not an owner/superuser/RLS-bypassing role, sets the actor id transaction-locally, and passes a typed Drizzle transaction to `fn`. All member queries must go through that transaction so RLS applies.
- `club-repository.ts` exposes the round/nomination/participation/draw/progress/notes operations, each taking an `actorId` first.

Schema changes: add a new numbered SQL file in `db/migrations/` and update `src/db/schema.ts` in the same change. Never edit an applied migration (its checksum is verified). There is no Drizzle Kit `push`/generate workflow.

## The integration boundary

The biggest open seam in the codebase:

- The **UI** runs entirely on browser-local state in `ClubProvider` with fictional demo members (`demoMembers`, the current user is the `you` id).
- The **database and repository** are implemented and tested but **no member-data API is exposed yet**.

Connecting them requires (in order): mapping a verified Better Auth user to a `game_shelf` user and club membership (provisioned by the owner, not self-service), then adding server actions/route handlers that resolve the actor from the verified server session and call the repository. Never take the actor from the request body, an email, a browser-supplied UUID, or the demo `you` id. See [DATABASE.md](DATABASE.md#migrations-and-member-access) and `PROJECT_PLAN.md` for the remaining milestones (invitations, scheduled reveal, shared discussion, artwork storage).

## Security headers

`next.config.js` sets a CSP and standard hardening headers for every route. Allowed external sources are deliberately narrow: images from `images.igdb.com`, form posts to `accounts.google.com`, `blob:` workers for Drei's text renderer. If you add an external image host, font, script or API called from the browser, update the CSP there or it will be silently blocked. Dev mode additionally allows `unsafe-eval` and websocket connections for HMR.
