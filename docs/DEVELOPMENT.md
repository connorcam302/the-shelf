# Development guide

Day-to-day setup, commands, testing and conventions. For how the code fits together read [ARCHITECTURE.md](ARCHITECTURE.md) first; for database and deployment specifics see [DATABASE.md](DATABASE.md); for Google, IGDB, TMDB and MusicBrainz setup see the [README](../README.md).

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
| **3. + Google sign-in / catalogues** | Real login and membership gate; the UI reads and writes the shared PostgreSQL club; live search in *Add a game*, *Add a film* and *Add an album*. | Add credentials to `.env.local` per the README, restart `bun run dev`, then `bun run db:invite-organizer` and open the printed link |

Notes:

- `db:setup` writes generated database URLs/passwords into `.env.local` and refuses to overwrite existing database settings. Afterwards use `bun run db:start` / `db:stop`.
- Once Google credentials **and** `DATABASE_URL` are set, anyone with a verified Google account can sign in. Club pages still require a club membership; a signed-in account without a club sees “You’re not in a club yet”, where they can join with a club's code or start their own club. Remove the `AUTH_GOOGLE_*` values to get back to the open preview.
- `db:seed` members have no Google identity, so they appear in the club but nobody can sign in as them. To use the club yourself, run `bun run db:invite-organizer` and open the link in the browser you sign in with — or use dev login (below).

### Dev login (dummy accounts)

For level 2 without Google credentials, set `DEV_LOGIN=true` in `.env.local`, run `bun run db:seed`, and restart `bun run dev`. *Sign in* then opens a list of dummy accounts instead of Google:

| Account | Signs in as |
| --- | --- |
| Connor | Organizer of the demo club, with the `/admin` desk |
| Maya, Sam, Alex | Demo club members |
| Riley | Signed in but not in a club (shows the “not in a club yet” gate, where they can join with a code) |

Each dummy member signs in to the seeded demo club, where every member already has a full shelf of games, films and albums and has joined this month's draws.

**Practising the new-member journey.** Each dummy member has a *Reset* button beside it on `/login`. It turns that member back into a brand-new one — empty shelves, out of any draw that's still open, the default room, and the intro walkthrough unseen — so signing in as them starts the guided setup again. Draws that already ran are left alone. The reset uses the owner connection (`MIGRATION_DATABASE_URL`, like `db:seed`), so it needs that in `.env.local`; it only works while dev login is on and only for `dev-login:` accounts. A freshly seeded Connor starts as a new member already; anyone can replay the walkthrough from *Tour* in the header without resetting.

To undo resets, run `bun run db:restore-demo`. Any demo member with empty shelves gets their seeded items back (Connor stays empty, as seeded), the friends' intro is marked done again, and they rejoin the club's open draws, whose communal shelves are resampled. Members who still have items, draws that already ran, and saved room layouts are left alone (a reset room comes back as the default one). It is safe to run at any time.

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
| `TMDB_READ_ACCESS_TOKEN` | `/api/films` | Optional | TMDB API Read Access Token. Without it, manual film entry still works. |
| `MUSICBRAINZ_CONTACT` | `/api/albums` | Optional | A URL or email for MusicBrainz's required User-Agent. Without it, manual album entry still works. |
| `ARTWORK_STORAGE_DIR` | `/api/artwork` | Production | Where uploaded cover art is stored. Defaults to `./.data/artwork` in development. See [DATABASE.md](DATABASE.md#artwork-storage). |
| `DEV_ALLOWED_ORIGINS` | `next.config.js` | Optional, dev only | Comma-separated extra hosts allowed to load the dev server. |
| `DEV_LOGIN` | `/login`, `db:seed` | Optional, dev only | `true` swaps Google sign-in for a dummy-account picker. Ignored in production. See [Dev login](#dev-login-dummy-accounts). |
| `DATABASE_LOCAL_PORT` | `db:setup` | Optional | Local Postgres port (default `55432`). Set before first setup. |
| `POSTGRES_PASSWORD` / `DATABASE_APP_PASSWORD` | `compose.dokploy.yml` | Bundled Dokploy deploy | Generate independently with `openssl rand -hex 32`; keep stable. |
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

- **UI, scene, navigation, persistence** → `bunx playwright test` (or a single file, e.g. `bunx playwright test tests/media-shelf.spec.ts`). Tests run Chromium with SwiftShader WebGL, so 3D tests work headless but are slower; most tests seed `localStorage` (`game-shelf-demo-v1`) via `addInitScript` to start from a known state.
- **SQL migrations, repository, RLS** → `bun run test:database`.
- **Anything under `src/lib/auth`, `src/auth.ts`, login, proxy, or headers** → `bun run test:auth`.

Database and auth tests never touch the working club database or a real Google account.

Playwright tests assume the **unauthenticated preview** (level 1 behaviour). If your `.env.local` enables Google sign-in, they'll be redirected to `/login` — run them against a server without the `AUTH_GOOGLE_*` values.

## Conventions

- **Next.js 16.** Read the relevant guide in `node_modules/next/dist/docs/` before using framework APIs; several conventions changed (e.g. `proxy.ts` replaces middleware). `next dev` re-adds a notice block to `AGENTS.md` — commit it rather than fighting it.
- **Server-only code** imports `'server-only'` (`src/server/*`, `src/lib/auth/server.ts`). Never import those from client components.
- **Pages stay thin.** A club route's `page.tsx` calls `requireMember('<path>')` (renders the not-a-member gate or redirects to sign-in) and renders a client component. New protected routes must also be added to the `proxy.ts` matcher and to `safeReturnPath` if they should be valid post-login destinations.
- **New APIs** must check `isAuthRequired() && !await getAuthUser()` → 401, like `/api/games`. Member data APIs get the actor only from `getClubAccess()` (`src/server/club-access.ts`), which resolves it inside PostgreSQL from the verified session token; never accept a member, contributor, club or round ID as the actor. Cookie-authenticated mutations use `sameOriginJson()` from `src/server/member-api.ts`.
- **Schema changes** = new numbered SQL migration + matching `src/db/schema.ts` update, together. Never edit an applied migration.
- **Demo data changes** = bump `DEMO_SEED_VERSION` or `COLLECTION_SEED_VERSION` so existing browsers receive additions once (see [ARCHITECTURE.md](ARCHITECTURE.md#client-state-and-persistence)). Record provenance for new cover images in `public/covers/media/sources.json`.
- **Parity.** Every feature must work by keyboard, by touch, with a screen reader and with reduced motion. The 3D room is the only view; see `PRODUCT.md` and `DESIGN.md`.
- **One canvas.** Drive the existing room via `RoomPresentation` rather than mounting another `<Canvas>`.
- **Panels pop over the room; places are routes.** Changing the route changes the scene, so only things that *are* a different place in the room (the communal shelf, a member's room, the overview) get their own navigation. Anything that sits on top — a panel, list, dialog or detail view — must open over whatever scene is already showing. Declare a new panel in `src/lib/room-panels.ts` (`ROOM_PANELS`) and `src/components/room-panels.tsx` (`PANEL_CONTENT`), give it a thin route page for direct links and new tabs, and open it with `<PanelLink panel="…">` or `openPanel(…)` from `useClub()` — never a plain `<Link href>` or `router.push` to its route. `src/lib/room-panels.test.ts` fails on direct links to panel routes and on panels missing their route, proxy matcher or return-path entry. Smaller UI (popovers, menus, toasts) should be component state, not a route.
- **Clicking the room closes what's over it.** Anything that pops over the room (room panels, Find a title, the add form) closes on a click outside it, through `useOutsideDismiss` in `src/components/use-outside-dismiss.ts`: give it the overlay's element and the same close function as its × button. Only the newest overlay closes, a press on the room is kept from the 3D scene so it never also picks a case, and focus goes back to where it was. Pass `ignore` for the button that toggles the overlay. The room editor is deliberately left out: you work on the room beside it, and its close button saves your changes.
- **External hosts** (images, scripts, APIs) need a CSP update in `next.config.js`.
- **Compatibility names.** Storage keys (`game-shelf-*`) and Postgres schemas/roles (`game_shelf*`) are intentionally kept from earlier names; don't rename them without a migration plan for saved data and deployments.
- **Design work** uses the Impeccable skill and the files in `.impeccable/` plus `DESIGN.md`; keep `DESIGN.md` in sync with what ships.

## Deploying

Deployment is Dokploy Docker Compose (`compose.dokploy.yml`): `database` → one-shot `migrate` (runs `db:migrate` + `db:role` with the owner URL) → `app` (runtime URL only, healthchecked on `/api/health`). The `Dockerfile` builds with Bun on a Node 24 base. Full steps, using an external Postgres, release order and backups are in [DATABASE.md](DATABASE.md#dokploy-deploy-the-bundled-app-and-database). After deploying, check `/api/health` returns 200 and sign-in works at `/login`.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every page redirects to `/login` locally | Google credentials and `DATABASE_URL` are both set, so auth is required. Sign in, or remove `AUTH_GOOGLE_*`. |
| Signed in but “You’re not in a club yet” | The Google account hasn't joined a club. Use **Start a club** on that page, run `bun run db:invite-organizer`, or join with a club's code at `/join` (organizers find it in *Members*). |
| Production shows only `/login` and sign-in fails | Auth is required in production; check `AUTH_URL` is HTTPS with no path, `AUTH_SECRET` ≥32 chars, Google IDs set, database migrated and reachable. |
| `/api/health` returns 503 | Database unreachable, migrations not applied, or `DATABASE_URL` uses an owner/superuser role (refused by design). |
| `Applied migration … changed` | An existing migration file was edited. Revert it and add a new migration. |
| Game search says it isn't connected | `IGDB_CLIENT_ID`/`IGDB_CLIENT_SECRET` missing; restart dev after adding. |
| Film or album search says it isn't connected | `TMDB_READ_ACCESS_TOKEN` or `MUSICBRAINZ_CONTACT` missing; restart dev after adding. |
| Album search says it's busy | MusicBrainz allows one request a second for the whole server; wait a moment. |
| Cover image from a new source doesn't render | Blocked by CSP `img-src` in `next.config.js`. |
| “This browser can’t show the room” | No WebGL2: hardware acceleration is off, or it's an in-app browser. “The room couldn’t load” means the scene threw; check the console. |
| Shelf data differs between tabs/URLs | In the preview, `localhost` and `127.0.0.1` have separate `localStorage`. Signed-in members always see the shared database. |
| Want a clean shelf | Clear site data, or `localStorage.removeItem('game-shelf-demo-v1')` in devtools. |
| `db:setup` port conflict | Set `DATABASE_LOCAL_PORT` before the first setup. |
