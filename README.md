# The Shelf

A shared games, films and music collection for a private, invite-only club, with monthly draws. The cozy bedroom shelf uses Three.js, React Three Fiber, and real cover art. An accessible HTML shelf provides the same workflows without 3D.

## Run locally

Requires Node.js 20.9 or newer and Bun 1.3 or newer. Docker is only needed for the local database. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for setup levels, environment variables, scripts, testing and conventions.

```sh
bun install
bun run dev
```

Open http://localhost:3000. The room overview lives at `/`, the shelves at `/collection`, the draws at `/draws`, and the members directory at `/members`. Each has its own page and can be opened directly or bookmarked; navigation supports browser Back and Forward.

## Try it locally

1. Browse the 64 preloaded games, eight films and six albums. Use Games, Films, Music or the previous/next buttons to move between units. All three units share a single 3D scene; the camera zooms out, pans across and zooms in. Browse the active unit and select a cover or game title. In Simple view, scroll either shelf row to see more covers. In 3D, the case moves forward and spins to show its details on the back. Use Show cover to flip it, or Return to shelf / Escape to put it back.
2. Toggle between 3D and Simple view. Reduced motion and phone screens start in Simple view.
3. Add a game, film or album to its own unit, with optional JPG, PNG, or WebP artwork up to 2 MB. Connor already has two sample nominations; each member may nominate three of each media type. Films have a director and runtime; albums have an artist and length. Each unit retains its own draft.
4. Join October's draw.
5. Open Draws, join the games draw and start it, then choose Unwrap your game. In 3D, a few spine-out cases pull forward and return before your assigned case comes out and turns to its cover. Skip animation reveals the same saved result immediately. Simple view and reduced motion reveal directly.
6. Save progress and playthrough notes. Reload to check persistence.
7. Start a new draw from Draws to try another assignment (local preview only).

## Implemented

- Responsive, demand-rendered 3D room with three persistent shelving units: walnut game shelves, a charcoal cinema cabinet with a film projector and slate, and oak CD shelves with a stereo and headphones. All cases face spine-out with leaning row ends. A continuous oak floor, woven rug, armchair, floor lamp, plant and side table furnish the gaps between units. Framed artwork decorates the walls, and navigation inside the room follows a gentler 2.2-second pull-back, travel and arrival sequence.
- DVD-style game/film cases and square album sleeves, printed spines, real cover art, and preloaded semantic details on the physical backs.
- Complete HTML shelf and semantic game selection, including arrow-key navigation.
- Local submissions, artwork upload, and nomination removal before the draw.
- Monthly game opt-in, constraint-based draw, reveal, and progress tracking. Films and albums are collection recommendations; the current monthly draw selects games.
- Unique recipients, contributors, and normalized game titles; no self assignments; platform compatibility.
- Browser persistence and local playthrough notes.
- Older saved shelves receive the expanded game collection and the new film/album samples once, preserving custom recommendations, removed original nominations, and draw progress.
- Loading states, missing-cover fallbacks and draw failure messages; sample members and nominations for the local preview.

## How it runs

**Two modes.** Without Google OAuth credentials, `bun run dev` is a local preview: the sample friends are fictional and club data is stored in this browser on this device. With Google sign-in configured (always in production), The Shelf is invite-only and every club page reads and writes the shared PostgreSQL club through member APIs. Production never falls back to the preview.

**Membership.** Signing in identifies a Google account; it does not grant access. A signed-in account without a membership sees “You’re not a member yet” and no club data. The first organizer is bootstrapped by the database owner with `bun run db:invite-organizer` (see [Bootstrapping the club](docs/DATABASE.md#bootstrapping-the-club)); organizers then create single-use, 7-day invitation links from **Members** and send them privately. Invitations are copyable links: there is no email delivery. Organizers open each month's round, run the draw and manage invitations; the server and database check the organizer role independently. Owner-granted administrators (`bun run db:grant-admin`) also get an admin desk at `/admin` to add members, edit roles and platforms, link a signed-in Google account to a member, open rounds and issue member or organizer links.

**Still pending.** Removing members entirely (owner SQL for now), members editing their own platforms, shared discussion (notes are private), scheduled draw/reveal automation (the organizer runs the draw; assignments appear at the round's reveal time), history of previous rounds (the UI shows the latest round), pairing-history scoring and server-side artwork storage. Saved shared draws can't be reset; only the local preview can start a draw over. Browser-local preview data is never imported into the shared club. See [Database setup and Dokploy deployment](docs/DATABASE.md).

## Google sign-in

1. In the [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure the consent screen and create an OAuth client of type **Web application**. Add `https://the-shelf.connorcampbell.dev` to Authorized JavaScript origins. Add **`https://the-shelf.connorcampbell.dev/api/auth/callback/google`** to Authorized redirect URIs. For local development, also add `http://localhost:3000` and `http://localhost:3000/api/auth/callback/google` respectively. If Google keeps the app in Testing mode, add the accounts that should be able to sign in as test users.
2. In Dokploy, open the The Shelf application's **Environment** settings and add the variables in `.env.dokploy.example`:

   ```dotenv
   AUTH_URL=https://the-shelf.connorcampbell.dev
   AUTH_GOOGLE_ID=<Google OAuth client ID>
   AUTH_GOOGLE_SECRET=<Google OAuth client secret>
   AUTH_SECRET=<a persistent random secret of at least 32 characters>
   ```

   Generate the session secret once with `openssl rand -base64 32`. Keep it consistent across redeployments and replicas. Changing it signs everyone out. All auth values are server-only runtime variables; they do not need to be available during the image build. Keep existing IGDB and database environment variables.
3. Configure Dokploy's domain as `the-shelf.connorcampbell.dev`, enable HTTPS, and route traffic to the application's port (3000 by default). The app listens on `0.0.0.0`. Dokploy's proxy must pass the public host and HTTPS scheme through its forwarded headers. Keep the container's app port private to the proxy. For rate limiting, the proxy must overwrite `X-Real-IP` with the actual client IP; `X-Forwarded-For` is a fallback for a single IP. Avoid trusting client-supplied forwarded headers (see [Traefik forwarded-header configuration](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/#forwarded-headers)). Better Auth uses the explicit `AUTH_URL` and accepts only that origin; it does not infer the public URL from arbitrary forwarded hosts.
4. Apply the database migrations (`bun run db:migrate` using the owner connection, then `bun run db:role`). The bundled Dokploy Compose migration job does this before starting the app. Once, after the first deploy, create the first organizer invitation with `bun run db:invite-organizer` using the owner connection, and after signing in grant yourself the admin desk with `bun run db:grant-admin --email …` (see [Running owner commands on the server](docs/DATABASE.md#running-owner-commands-on-the-server)). The app uses the restricted `DATABASE_URL`; it must not receive the owner connection. With `compose.dokploy.yml`, Dokploy builds the `Dockerfile` (which runs `bun install --frozen-lockfile && bun run build`) and starts `bun run start`; redeploy after changing runtime environment settings. Open [The Shelf sign-in](https://the-shelf.connorcampbell.dev/login) and choose **Continue with Google**. You'll return to the requested club page, and the header will show your Google display name and **Sign out**.
5. For local development, put the same Google credentials and a development session secret in `.env.local`, set `AUTH_URL=http://localhost:3000`, and restart `bun run dev`. Use the same hostname consistently; `localhost` and `127.0.0.1` have separate cookies.

Better Auth handles Google OpenID Connect, PKCE and OAuth state validation. Only verified Google accounts can sign in. Users, Google accounts, sessions, OAuth state and rate limits are stored in PostgreSQL's `game_shelf_auth` schema. Session cookies are signed, HTTP-only and Secure on HTTPS. Protected pages and APIs verify sessions against the database, with cookie caching disabled so revocation takes effect immediately. Sessions expire after 30 days and renew at most once per day through browser session requests. Return destinations are restricted to the three club pages. Sign-out deletes this browser's session from PostgreSQL and clears its cookie while leaving other devices signed in.

The existing `AUTH_URL`, `AUTH_SECRET`, `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` names remain supported directly by our configuration. `AUTH_TRUST_HOST` is no longer used. Auth configuration is read at runtime, so secrets are not required during image builds. Google sign-in requires a migrated PostgreSQL database; the unconfigured development preview remains available, and production fails closed.

After migrating from NextAuth, existing cookie sessions are invalid and users must sign in again. Authentication does not grant a club membership: an account becomes a member only by accepting an invitation, which maps its verified Google subject to a club user inside PostgreSQL. Signed-in accounts no longer use browser-local shelf data.

The login UI and database-session boundary can be tested locally with synthetic credentials in an isolated test database. A real end-to-end Google login still requires your Google OAuth client. Its callback URL is unchanged. See the official [Better Auth Google provider](https://better-auth.com/docs/authentication/google), [Next.js integration](https://better-auth.com/docs/integrations/next) and [PostgreSQL integration](https://better-auth.com/docs/adapters/postgresql).

## Verify

```sh
bun run test
bun run typecheck
bun run build
bun run test:auth
```

With a local server running, browser tests can be run with:

```sh
bunx playwright install chromium
bunx playwright test
```

`bun run test:auth` builds and starts a temporary production server with synthetic Google credentials and an isolated, randomly named PostgreSQL database. Configure local database access first with `bun run db:setup`. It checks protected pages/API, OAuth redirects, PKCE/state, denied consent, the not-a-member gate, organizer bootstrap and member invitations (single use, expiry), impersonation and cross-site attempts against the member API, the organizer draw, reveal timing, progress and notes through the UI, session renewal, sign-out, revocation, expired/forged sessions, runtime permissions and desktop/mobile layout. It never signs in a real Google account or modifies the working club database. Auth screenshots are saved in `.impeccable/review/auth/`.

The screenshot helper `node scripts/capture.mjs` captures desktop and mobile evidence into `.impeccable/review/`.

## Project references

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): code map, rendering and state model, auth flow, data layer, membership and member APIs.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md): setup levels, environment variable reference, scripts, testing, conventions and troubleshooting.
- [`docs/DATABASE.md`](docs/DATABASE.md): PostgreSQL, migrations, roles and Dokploy deployment.
- `PROJECT_PLAN.md`: product requirements, milestones, and open decisions.
- `PRODUCT.md`: durable product direction.
- `DESIGN.md`: the implemented visual system.
- `src/lib/club.ts`: local-preview sample data and assignment engine.
- `src/components/shelf-scene.tsx`: Three.js scene.
- `src/components/club-provider.tsx`: shared club state: member API calls, or browser persistence in the preview.
- `src/components/club-shell.tsx`: shared navigation and page shell.
- `src/components/shelf-page.tsx`, `draws-page.tsx`, and `members-page.tsx`: individual page workflows.

## IGDB game search

The Add a game form searches IGDB and fills in the selected title, cover and platform families. Playtime and the personal recommendation remain user-entered. Titles can also be entered manually, and an optional uploaded image replaces the imported cover.

1. Register a **Confidential** application in the [Twitch Developer Console](https://dev.twitch.tv/console/apps). Twitch requires two-factor authentication; IGDB's [setup guide](https://api-docs.igdb.com/#account-creation) explains registration.
2. Copy `.env.example` to `.env.local` and fill in `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` with that application's credentials.
3. Restart the development server. For deployment, add the same two server environment variables to your host.

Credentials and access tokens stay on the server. Searches are debounced, results are cached for five minutes, and the server renews tokens automatically. Without credentials, the form explains that search is not connected and still allows manual nominations. IGDB platform names are grouped into The Shelf's PC, Switch, PlayStation and Xbox families; review the checked platforms before submitting. IGDB IDs are saved with imported nominations.

IGDB is free for non-commercial use under the Twitch Developer Service Agreement; commercial use requires an IGDB partnership. See the [official documentation](https://api-docs.igdb.com/) for terms and rate limits.

## Film and album search

*Add a film* searches [TMDB](https://www.themoviedb.org/) and *Add an album* searches [MusicBrainz](https://musicbrainz.org/), the open music database, with covers from the [Cover Art Archive](https://coverartarchive.org/). Choosing a result fills in the title, the director or artist, the runtime or album length, and the poster or cover; check them before saving. Everything stays editable, titles can still be entered manually, and an uploaded image replaces the imported art. TMDB IDs and MusicBrainz release-group IDs are saved with imported items (migration 011).

1. **Films:** sign in to TMDB, request an API key under [Settings → API](https://www.themoviedb.org/settings/api), and copy the **API Read Access Token** (the long one, not the API key) into `TMDB_READ_ACCESS_TOKEN`.
2. **Albums:** MusicBrainz needs no account, but asks every client to identify itself. Set `MUSICBRAINZ_CONTACT` to a URL or email address where whoever runs this deployment can be reached. It is sent in each request's User-Agent.
3. Restart the development server. For deployment, add both server environment variables to your host.

The token and contact stay on the server. Searches are debounced and cached for five minutes, and chosen details for an hour. MusicBrainz allows one request a second, so album requests are spaced out across all members, and a burst of searches is told to try again in a moment. The album length comes from the album's earliest official release and is left blank when any of its tracks has no length. Without the variables, each form explains that search is not connected and still allows manual entry.

TMDB is free for non-commercial use with attribution: the film form credits TMDB and carries its required notice. Commercial use requires a TMDB agreement; see the [API terms](https://www.themoviedb.org/api-terms-of-use). MusicBrainz data is CC0; see its [API rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting).

## Naming and artwork

The product and package are now **The Shelf**. Existing local-storage keys, PostgreSQL schema/role names, OAuth domain and deployment identifiers remain compatible with saved data and configured deployments. The repository directory does not affect the displayed product name.

Sample media recommendations are illustrative. Film posters are sourced from Wikipedia and album covers from Apple’s catalogue; source URLs are recorded in `public/covers/media/sources.json` and embedded in the images. Members' own films and albums can be searched on TMDB and MusicBrainz, or entered manually with optional artwork upload.
