# Development guide

Day-to-day setup, commands, testing and conventions. For how the code fits together read [ARCHITECTURE.md](ARCHITECTURE.md) first; for database and deployment specifics see [DATABASE.md](DATABASE.md); for Google/IGDB credential setup see the [README](../README.md).

## Prerequisites

- **Bun 1.3+** (pinned to 1.3.5 in the Dockerfile) — the package manager and script runner (`packageManager` in `package.json`; lockfile is `bun.lock`). Don't use npm/yarn/pnpm or commit another lockfile.
- **Node.js 20.9+** — still required: Next.js and the scripts under `scripts/` run on Node (`bun run dev` invokes Next's Node binary).
- **Docker with Compose** — only for the local PostgreSQL database.
- **Chromium for Playwright** — only for browser tests and capture scripts: `bunx playwright install chromium`.

## Choose a setup level

You can work at three levels; each adds to the previous one.

| Level | What works | Steps |
| --- | --- | --- |
| **1. UI preview** | All shelf, draw and reveal workflows on browser-local demo data. No login. | `bun install` → `bun run dev` |
| **2. + Database** | `/api/health`, repository and database tests, `test:auth`. Without Google credentials the UI is still the browser-local preview. | `bun run db:setup` (once), optionally `bun run db:seed` |
| **3. + Google sign-in / IGDB** | Real login and membership gate; the UI reads and writes the shared PostgreSQL club; live game search in *Add a game*. | Add credentials to `.env.local` per the README, restart `bun run dev`, then `bun run db:invite-organizer` and open the printed link |

Notes:

- `db:setup` writes generated database URLs/passwords into `.env.local` and refuses to overwrite existing database settings. Afterwards use `bun run db:start` / `db:stop`.
- Once Google credentials **and** `DATABASE_URL` are set, every club page requires sign-in **and a club membership**, even in dev. A signed-in account without a membership sees “You’re not a member yet”. Remove the `AUTH_GOOGLE_*` values to get back to the open preview.
- `db:seed` members have no Google identity, so they appear in the club but nobody can sign in as them. To use the club yourself, run `bun run db:invite-organizer` and open the link in the browser you sign in with — or use dev login (below).

### Dev login (dummy accounts)

For level 2 without Google credentials, set `DEV_LOGIN=true` in `.env.local`, run `bun run db:seed`, and restart `bun run dev`. *Sign in* then opens a list of dummy accounts instead of Google:

| Account | Signs in as |
| --- | --- |
| Connor | Organizer of the demo club, with the `/admin` desk |
| Maya, Sam, Alex | Demo club members |
| Riley | Signed in but not a member (shows the membership gate) |

Each dummy member signs in to the seeded demo club, where every member already has a full shelf of games, films and albums and has joined this month's draws. The seed also adds two past months with revealed draws and reviews, so **Past months** has something to show; as Connor, This month reminds you to review last month's game.

Each choice creates a real Better Auth session, so membership, RLS and admin checks run exactly as they do for Google accounts. The accounts are Google-shaped rows whose subject starts with `dev-login:`; the sign-in endpoint is server-only (no HTTP route) and refuses any other account. The toggle is ignored whenever `NODE_ENV=production`, which includes every `next build`/`next start`, so it cannot be enabled on Dokploy. Unset `DEV_LOGIN` to go back to Google sign-in (or the open preview).
- Use one hostname consistently (`localhost` vs `127.0.0.1` have separate cookies **and** separate `localStorage`, so you'll see different saved shelves).
- To open the dev server from another device on your LAN, add its host to `DEV_ALLOWED_ORIGINS`.

## Environment variables

All are server-only. None need `NEXT_PUBLIC_` or build-time values; they're read at runtime. Locally they go in `.env.local` (gitignored); in Dokploy, in the service's Environment settings.

| Variable | Used by | Required | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | App, scripts, tests | For levels 2–3 and production | Restricted `game_shelf_runtime` connection. Never the owner. |
| `MIGRATION_DATABASE_URL` | `db:migrate`, `db:role`, `db:seed`, database/auth tests | Migration jobs only | Owner connection. Must **not** be given to the running app in production. |
| `AUTH_URL` | Better Auth | Production | Exact public origin, no path. Must be HTTPS in production. Defaults to `http://localhost:3000` in dev. |
| `AUTH_SECRET` | Better Auth | With Google sign-in | ≥32 chars (`openssl rand -base64 32`). Changing it signs everyone out. |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Better Auth | With Google sign-in | Google OAuth Web client. |
| `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` | `/api/games` | Optional | Twitch app credentials. Without them, manual game entry still works. |
| `ARTWORK_STORAGE_DIR` | `/api/artwork` | Production | Where uploaded cover art is stored. Defaults to `./.data/artwork` in development. See [DATABASE.md](DATABASE.md#artwork-storage). |
| `DEV_ALLOWED_ORIGINS` | `next.config.js` | Optional, dev only | Comma-separated extra hosts allowed to load the dev server. |
| `DEV_LOGIN` | `/login`, `db:seed` | Optional, dev only | `true` swaps Google sign-in for a dummy-account picker. Ignored in production. See [Dev login](#dev-login-dummy-accounts). |
| `DATABASE_LOCAL_PORT` | `db:setup` | Optional | Local Postgres port (default `55432`). Set before first setup. |
| `POSTGRES_PASSWORD` / `DATABASE_OWNER_PASSWORD` / `DATABASE_APP_PASSWORD` | `compose.dokploy.yml`, `compose.database.yml` | Bundled Dokploy deploy (and generated by `db:setup` locally) | Superuser, non-superuser schema owner and runtime login. Generate independently with `openssl rand -hex 32`; keep stable. See [Database roles](DATABASE.md#database-roles). |
| `PLAYWRIGHT_BASE_URL` | `playwright.config.ts` | Optional | Point browser tests at a server other than `http://localhost:3000`. |

Templates: `.env.example` (local) and `.env.dokploy.example` (deployment).

## Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | Next dev server on `0.0.0.0:3000`. |
| `bun run build` / `bun run start` | Production build / serve. |
| `bun run typecheck` | `tsc --noEmit`. |
| `bun run test` | Unit tests: `src/lib/*.test.ts` via `tsx --test` (Node test runner). Fast, no services. |
| `bun run test:database` | Database suites in `tests/database/` against a fresh, randomly named database (dropped afterwards). Needs level 2. |
| `bun run test:auth` | Builds, then runs `scripts/verify-auth.mjs`: a production server with synthetic Google credentials and an isolated database. Needs level 2 + Chromium. Screenshots go to `.impeccable/review/auth/`. |
| `bunx playwright test` | Browser tests in `tests/*.spec.ts`. Start `bun run dev` first (the config has no `webServer`). |
| `bun run db:setup` | First-time local DB: container, migrations, runtime role, `.env.local`. |
| `bun run db:start` / `db:stop` | Start/stop the local DB container (volume preserved). |
| `bun run db:migrate` / `db:role` | Apply migrations / provision the runtime role (owner URL). |
| `bun run db:seed` | Optional demo data in the database. Never run in production. |
| `bun run db:grant-admin` | Owner-only: grants club administration (`/admin`) to a verified Google account that has signed in (`--email`, `--revoke`). |
| `bun run db:prune-auth-users` | Owner-only: deletes Google sign-ins older than `--days` (default 30) that never joined a club or the admin allowlist; `--dry-run` prints counts only. Run monthly. See [DATABASE.md](DATABASE.md#pruning-sign-ins-that-never-joined). |
| `bun run db:prune-artwork` | Owner-only: deletes stored artwork folders that no `artwork_assets` record or cover URL references and that haven't changed for `--days` (default 7), plus abandoned upload staging folders. `--dry-run` lists them only. Needs `MIGRATION_DATABASE_URL` and write access to `ARTWORK_STORAGE_DIR` (or `--dir`). See [DATABASE.md](DATABASE.md#pruning-orphaned-artwork). |
| `bun run db:invite-organizer` | Owner-only: creates the club if none exists and prints a single-use organizer invitation link (`--club <id>`, `--club-name`, `--days 1–30`, `--origin`). Also works inside the production image. |
| `node scripts/capture*.mjs` | Desktop + mobile screenshots of specific surfaces into `.impeccable/review/` (needs a running dev server). |

## Testing

Before handing off a change, run what applies:

```sh
bun run test
bun run typecheck
bun run build
```

Then, depending on what you touched:

- **UI, scene, navigation, persistence** → `bunx playwright test` (or a single file, e.g. `bunx playwright test tests/media-shelf.spec.ts`). Tests run Chromium with SwiftShader WebGL, so 3D tests work headless but are slower; most tests seed `localStorage` (`game-shelf-demo-v1`, `game-shelf-view`) via `addInitScript` to start from a known state.
- **SQL migrations, repository, RLS** → `bun run test:database`.
- **Anything under `src/lib/auth`, `src/auth.ts`, login, proxy, or headers** → `bun run test:auth`.

Database and auth tests never touch the working club database or a real Google account.

Playwright tests assume the **unauthenticated preview** (level 1 behaviour). If your `.env.local` enables Google sign-in, they'll be redirected to `/login` — run them against a server without the `AUTH_GOOGLE_*` values.

## Conventions

- **Next.js 16.** Read the relevant guide in `node_modules/next/dist/docs/` before using framework APIs; several conventions changed (e.g. `proxy.ts` replaces middleware). `next dev` re-adds a notice block to `AGENTS.md` — commit it rather than fighting it.
- **Server-only code** imports `'server-only'` (`src/server/*`, `src/lib/auth/server.ts`). Never import those from client components.
- **Pages stay thin.** A club route's `page.tsx` calls `requireMember('<path>')` (renders the not-a-member gate or redirects to sign-in) and renders a client component. The `proxy.ts` matcher already covers every page; add new protected routes to `safeReturnPath` if they should be valid post-login destinations.
- **New APIs** must check `isAuthRequired() && !await getAuthUser()` → 401, like `/api/games`. Member data APIs get the actor only from `getClubAccess()` (`src/server/club-access.ts`), which resolves it inside PostgreSQL from the verified session token; never accept a member, contributor, club or round ID as the actor. Cookie-authenticated mutations use `sameOriginJson()` from `src/server/member-api.ts`.
- **Schema changes** = new numbered SQL migration + matching `src/db/schema.ts` update, together. Never edit an applied migration.
- **Demo data changes** = bump `DEMO_SEED_VERSION` or `COLLECTION_SEED_VERSION` so existing browsers receive additions once (see [ARCHITECTURE.md](ARCHITECTURE.md#client-state-and-persistence)). Record provenance for new cover images in `public/covers/media/sources.json`.
- **Parity.** Every feature must work in Simple (2D) view, by keyboard, and with reduced motion. 3D is an enhancement; see `PRODUCT.md` and `DESIGN.md`.
- **One canvas.** Drive the existing room via `RoomPresentation` rather than mounting another `<Canvas>`.
- **Panels pop over the room; places are routes.** Changing the route changes the scene, so only things that *are* a different place in the room (the communal shelf, a member's room, the overview) get their own navigation. Anything that sits on top — a panel, list, dialog or detail view — must open over whatever scene is already showing. Declare a new panel in `src/lib/room-panels.ts` (`ROOM_PANELS`) and `src/components/room-panels.tsx` (`PANEL_CONTENT`), give it a thin route page for direct links and the 2D view, and open it with `<PanelLink panel="…">` (`src/components/panel-link.tsx`, also exported from `room-panels.tsx`; panel content imports it from `panel-link` to avoid an import cycle) or `openPanel(…)` from `useClub()` — never a plain `<Link href>` or `router.push` to its route. `src/lib/room-panels.test.ts` fails on direct links to panel routes and on panels missing their route, proxy matcher or return-path entry. Smaller UI (popovers, menus, toasts) should be component state, not a route.
- **External hosts** (images, scripts, APIs) need a CSP update in `src/lib/content-security-policy.ts`. Never add `'unsafe-inline'` to `script-src`: inline scripts need the request's nonce (read it from the `Content-Security-Policy` request header if a `<Script>` ever needs one).
- **Compatibility names.** Storage keys (`game-shelf-*`), Postgres schemas/roles (`game_shelf*`) and the `gameshelf.` domain are intentionally kept from earlier names; don't rename them without a migration plan for saved data and deployments.
- **Design work** uses the Impeccable skill and the files in `.impeccable/` plus `DESIGN.md`; keep `DESIGN.md` in sync with what ships.

## Deploying

Deployment is Dokploy Docker Compose (`compose.dokploy.yml`): `database` → one-shot `migrate` (runs `db:migrate` + `db:role` with the owner URL) → `app` (runtime URL only, healthchecked on `/api/health`). The `Dockerfile` builds with Bun on a Node 24 base.

**Base images are pinned by digest** (`node:24-bookworm-slim` and `oven/bun:1.3.5` in the `Dockerfile`, `postgres:17-alpine` in both compose files), written as `name:tag@sha256:…` so the tag stays readable while the digest decides what is pulled. A rebuild therefore never picks up a changed image silently, including security fixes, so bump them deliberately, for example monthly and after a Node, Bun or PostgreSQL security release:

```sh
for image in node:24-bookworm-slim oven/bun:1.3.5 postgres:17-alpine; do
  echo "$image"; docker buildx imagetools inspect "$image" | grep -m1 '^Digest:'
done
```

Use the multi-architecture index digest this prints (not a single-platform manifest digest from `docker inspect` on a classic image store), replace the `@sha256:` part in all three files, then `docker build .`, `bun run test:database` and deploy. Change the tag itself (`postgres:18-…`, a new Bun) only as a planned upgrade: a PostgreSQL major version needs a dump and restore, and the Bun version must match `packageManager` in `package.json`. Full steps, using an external Postgres, release order and backups are in [DATABASE.md](DATABASE.md#dokploy-deploy-the-bundled-app-and-database). After deploying, check `/api/health` returns 200 and sign-in works at `/login`.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every page redirects to `/login` locally | Google credentials and `DATABASE_URL` are both set, so auth is required. Sign in, or remove `AUTH_GOOGLE_*`. |
| Signed in but “You’re not a member yet” | The Google account has no club membership. Run `bun run db:invite-organizer` (first organizer) or ask an organizer for a link from *Our people*. |
| Production shows only `/login` and sign-in fails | Auth is required in production; check `AUTH_URL` is HTTPS with no path, `AUTH_SECRET` ≥32 chars, Google IDs set, database migrated and reachable. |
| `/api/health` returns 503 | Database unreachable, migrations not applied, or `DATABASE_URL` uses an owner/superuser role (refused by design). |
| `Applied migration … changed` | An existing migration file was edited. Revert it and add a new migration. |
| Game search says it isn't connected | `IGDB_CLIENT_ID`/`IGDB_CLIENT_SECRET` missing; restart dev after adding. |
| Cover image from a new source doesn't render | Blocked by CSP `img-src` in `src/lib/content-security-policy.ts`. |
| Starts in Simple view / 3D button disabled | Reduced motion is on, no WebGL2, or `game-shelf-view` is saved as `'2d'`. Expected. |
| Shelf data differs between tabs/URLs | In the preview, `localhost` and `127.0.0.1` have separate `localStorage`. Signed-in members always see the shared database. |
| Want a clean shelf | Clear site data, or `localStorage.removeItem('game-shelf-demo-v1')` in devtools. |
| `db:setup` port conflict | Set `DATABASE_LOCAL_PORT` before the first setup. |
