# The Shelf Project Plan

## Build Progress: 5 October 2026

The initial local prototype is implemented. It includes the responsive Three.js bedroom shelf, real demo box art, complete 2D shelf, game submissions and uploads, monthly opt-in, unique contributor/title assignment, reveal, progress, and local playthrough notes. Browser data persists on this device. The technical foundation uses Next.js, TypeScript, React Three Fiber, and Three.js.

The first shelf milestone is complete, with the local workflows needed to evaluate the experience. Direct Google authentication through Better Auth, PostgreSQL sessions, protected pages/API and sign-out are implemented; Google OAuth credentials and Dokploy environment configuration are still needed to activate and verify a real login. Shared discussions, scheduled reveal, and multi-month history remain pending; pairing history and self-hosted artwork storage are implemented; invitations, membership authorization and shared PostgreSQL data are implemented (see the 29 November 2026 update). The application is self-hosted on Dokploy at gameshelf.connorcampbell.dev. See README.md for startup instructions, Google sign-in setup and prototype boundaries.

## Build Progress: 29 November 2026 (personal rooms)

Each member now has their own room (`/room`) with lasting games, films and music shelves, and can customise its wall, woodwork, floor and curtain colours and add, recolour, move and turn furniture on a top-down floor plan. Every month has three independent draws (games, films, music). Each draw's communal shelf is a random, equal share of its participants' shelves, set by the organizer per round. A short shelf's shortfall spills over evenly to the others, and the shelf is reshuffled whenever someone joins or leaves. A recipient who has already played, watched or heard their assignment can swap it for another item from the same contributor, and won't be drawn that title again. See [docs/DATABASE.md](docs/DATABASE.md#personal-rooms-migration-008).

## 1. Product Summary

The Shelf is a private, invite-only game club for one group of friends. Each month, members opt in and submit games they recommend. When the submission period closes, every participant receives one game submitted by someone else.

The assignment must satisfy all of these rules:

- Every participating member receives exactly one game.
- Nobody receives their own submission.
- A submitted game is assigned to no more than one person.
- No two recipients receive games from the same contributor in the same round.
- Assignments should respect platform compatibility and other declared constraints.
- Recent recipient-to-contributor pairings should be avoided where possible.

The product's defining experience is a shared, cozy bedroom game shelf. Games appear as physical 3D boxes with cover art, while a complete 2D interface provides the same functionality for reduced-motion, keyboard, screen-reader, touch, and lower-powered contexts.

## 2. Product Goals

### Primary goals

- Make the monthly game exchange simple to organize.
- Make submitting and receiving games feel like a recurring group ritual.
- Give the group a shared history of recommendations, assignments, discussions, and ratings.
- Make the shelf feel personal to this specific friend group.
- Keep essential actions clear even when the 3D scene is unavailable.

### Non-goals for the first release

- Public club discovery.
- Multiple public communities or social-network features.
- Game purchasing or marketplace functionality.
- Real-time multiplayer features.
- Complex collection management comparable to a commercial game database.
- Native mobile applications.

## 3. Confirmed Product Direction

- The product is for one private friend group.
- The primary platform is the web.
- The central visual reference is an authentic bedroom game shelf.
- The atmosphere is cozy, personal, warm, and lived-in.
- Neon RGB, cyberpunk, arcade, pixel-art-heavy, cartoon, and glossy storefront aesthetics are explicitly excluded.
- The product must include a fully functional 2D and reduced-motion experience.
- The standard interface should target WCAG 2.2 AA.

## 4. Proposed Technical Direction

These choices are recommended but not yet treated as irreversible product decisions.

- **Application:** Next.js with TypeScript.
- **3D rendering:** Three.js through React Three Fiber and Drei.
- **Application data:** Self-hosted PostgreSQL.
- **Authentication:** Better Auth with direct Google sign-in and restricted PostgreSQL session storage; private, single-use invitations and server-side membership authorization.
- **File storage:** Self-hosted storage for member avatars and user-supplied box art; box art is implemented (local volume, club-scoped, rate-limited uploads; see `docs/DATABASE.md`), member avatars are pending.
- **Deployment:** Dokploy, with the application at https://gameshelf.connorcampbell.dev.
- **Testing:** Vitest for unit tests and Playwright for end-to-end and accessibility checks.

The application should keep domain logic independent from the rendering layer. The 3D and 2D shelves must consume the same game, round, and assignment data rather than implementing separate behavior.

## 5. Core User Roles

### Organizer

- Invites members.
- Creates and configures a monthly round.
- Sets submission and reveal deadlines.
- Reviews whether the pool can produce a valid assignment.
- Runs or schedules the draw.
- Resolves exceptional cases before assignments are revealed.

### Member

- Accepts a private invitation.
- Sets platforms and relevant play preferences.
- Opts into a monthly round.
- Submits one or more games.
- Receives one assigned game.
- Records progress and joins the discussion.
- Rates or reflects on the game at the end of the round.

One person may be both organizer and member.

## 6. Monthly Workflow

### Phase A: Round setup

1. The organizer creates a new monthly round.
2. The organizer sets joining, submission, and reveal deadlines.
3. Optional rules are set for price, estimated playtime, platforms, ownership, and subscription services.

### Phase B: Join and submit

1. Members opt in for the month.
2. Each participant submits a shortlist of games.
3. A submission includes title, box art, platforms, approximate playtime, optional price information, and a personal recommendation.
4. Members can mark games they have already played or cannot access.

### Phase C: Validate

Before the draw, the system checks:

- Every participant has at least one eligible submission.
- Every participant can receive at least one compatible game.
- A complete one-to-one assignment exists.
- No assignment would give someone their own game.

The organizer sees actionable conflicts, such as “Alex can only receive games submitted by Sam, but Sam is already the only compatible contributor for Jo.”

### Phase D: Draw and reveal

1. The assignment engine produces a complete valid matching.
2. The result is stored atomically so a partial draw cannot be published.
3. The organizer confirms the result.
4. Assignments become visible at the reveal time.
5. Each participant receives one game box on the current-month shelf.

### Phase E: Play and discuss

1. Members can record a lightweight status: not started, playing, finished, or stopped.
2. Discussion posts support spoiler marking.
3. At the end of the month, members can add a rating or short reflection.
4. The round moves to the history shelf.

## 7. Assignment Model

The assignment is best represented as a constrained bipartite matching problem.

- The left side contains recipients.
- The right side contains contributors.
- An edge exists when a recipient can receive at least one eligible game from that contributor.
- A perfect matching assigns every recipient exactly one unique contributor.
- After matching contributors, one compatible submission is selected from each matched contributor.

### Hard constraints

- Recipient and contributor must be different people.
- Each recipient appears exactly once.
- Each contributor appears at most once.
- Each selected submission appears at most once.
- The selected game must be compatible with the recipient's declared platforms and exclusions.

### Soft constraints

Soft constraints influence scoring but must never invalidate the hard rules:

- Avoid recipient-to-contributor pairings used in recent rounds.
- Prefer games within the stated playtime and price ranges.
- Prefer submissions that have not remained unselected for many rounds, if the group wants backlog fairness.
- Avoid assigning a title the recipient has already played.

### Failure behavior

If no complete assignment exists, the system must not publish a partial or silently weakened result. It should identify blocking constraints and let the organizer amend submissions, participant preferences, or round rules before trying again.

## 8. Information Architecture

### Shelf

The signed-in home screen and main product surface.

- Current month status.
- Assigned game after the reveal.
- Upcoming submissions before the draw.
- Clear access to join, submit, and discuss.

### Current Round

- Dates and rules.
- Participant readiness.
- The member's submissions.
- Draw status.
- Assigned game and progress after reveal.

### Submit a Game

- Game title.
- Box art upload.
- Supported platforms.
- Approximate playtime.
- Optional price or subscription availability.
- Personal recommendation.
- Content or accessibility notes where relevant.

### Game Details

- Box art and title.
- Contributor's recommendation.
- Platform and playtime information.
- Assignment and play status.
- Discussion and final reflections.

### Club History

- Previous monthly shelves.
- Past pairings and assignments.
- Ratings and reflections.
- Games that were submitted but not selected.

### Club Settings

- Members and invitations.
- Organizer permissions.
- Default round rules.
- 3D, sound, and motion preferences.

## 9. Visual and Interaction Direction

### Physical scene

The scene should suggest friends opening the site on a laptop in the evening, with a softly lit wooden shelf against a familiar bedroom wall. The light is warm, the materials are imperfect, and the scene feels collected over time rather than staged for a shop.

The shelf may include restrained personal objects such as a controller, handwritten club note, mug, small plant, or keepsake. These objects support atmosphere but must not compete with the games.

### Game boxes

- Use reusable case geometry with unique cover and spine textures.
- Allow small differences in rotation and spacing so the collection does not feel procedurally perfect.
- Display title, platform, and selection state without relying on cover art alone.
- Keep case types limited in the first release rather than recreating every historic package format.

### Desktop interaction

- Hover gives a box a subtle lift or lean.
- Selection moves the box forward and turns it toward the viewer.
- Details and actions appear in semantic HTML adjacent to the canvas.
- Camera movement is constrained and never required for navigation.
- Arrow keys change the selected box, Enter opens it, and Escape returns it.

### Touch interaction

- Tap selects a game.
- Horizontal swiping browses a shelf.
- Free camera controls and precision gestures are avoided.
- Touch targets meet accessibility sizing requirements.

### Monthly reveal

The reveal should be brief and skippable:

1. The shelf light changes subtly.
2. The assigned case becomes available.
3. The case slides forward and turns to reveal its cover.
4. A physical-looking note identifies the contributor.
5. The game settles into the current-month shelf.

In reduced-motion mode, the result appears immediately with a textual announcement.

## 10. Accessible 2D Experience

The 2D shelf is a complete product surface, not an error state.

- Use semantic headings, lists, buttons, and forms.
- Present shelves as clearly labeled horizontal groups.
- Display cover art with useful alternative text.
- Provide visible focus states and predictable keyboard order.
- Respect `prefers-reduced-motion` on first visit.
- Allow manual switching between 3D and 2D modes.
- Remember the user's choice.
- Never encode assignment, progress, or validation state only through color or 3D position.
- Announce draw completion and assignment reveal through an appropriate live region.

## 11. Proposed Data Model

### User

- id
- display name
- email
- avatar
- accessibility and display preferences

### Club

- id
- name
- created by
- default rules

### Membership

- club id
- user id
- role
- invitation status
- joined at

### Platform Preference

- user id
- platform
- availability or ownership state

### Round

- id
- club id
- title or month
- join deadline
- submission deadline
- reveal time
- status
- round-specific rules

### Round Participant

- round id
- user id
- participation status
- readiness state

### Game Submission

- id
- round id
- contributor id
- title
- cover-art asset
- platforms
- estimated playtime
- optional price information
- recommendation
- eligibility status

### Assignment

- id
- round id
- recipient id
- contributor id
- submission id
- revealed at
- progress status

Database uniqueness constraints should enforce one assignment per recipient, contributor, and submission within a round.

### Discussion Post

- id
- round or assignment id
- author id
- body
- spoiler status
- created at

### Reflection

- assignment id
- author id
- optional rating
- summary
- completed at

## 12. Box Art Strategy

For the first release, members upload box art with their submissions. The product should:

- Explain that members should upload artwork they are permitted to use within the private group.
- Store an optimized display copy rather than hotlinking remote images.
- Generate thumbnail and shelf-sized variants.
- Provide a tasteful placeholder cover when art is missing.
- Preserve the original aspect ratio without stretching.

A licensed game metadata provider can be evaluated later. Provider terms, caching rules, attribution requirements, rate limits, and permitted use of cover art must be reviewed before integration.

## 13. Performance Plan

- Render the 3D scene on demand rather than continuously when idle.
- Cap device pixel ratio on lower-powered devices.
- Use baked or inexpensive lighting.
- Avoid physics simulation.
- Reuse geometry and materials where practical.
- Lazy-load historical shelves and off-screen textures.
- Use compressed, appropriately sized textures.
- Pause the canvas when hidden or when the 2D view is active.
- Detect lack of WebGL support and move directly to the 2D experience.
- Treat mobile thermal load and battery use as release criteria.

Initial performance targets:

- Useful 2D interface available without waiting for the 3D bundle.
- Smooth shelf interaction on an ordinary recent phone and laptop.
- No essential action blocked by scene loading.
- No unbounded texture growth as club history expands.

## 14. Security and Privacy

- Clubs are private by default.
- Membership requires an invitation.
- Server-side authorization protects every club-scoped operation.
- Storage policies prevent unrelated users from reading private uploads.
- Assignment results remain inaccessible until the reveal condition is met.
- Organizer privileges are checked server-side.
- Uploads are validated by type and size.
- Application logs must not expose invitation tokens or unrevealed assignments.

## 15. Testing Strategy

### Unit tests

- Matching algorithm hard constraints.
- Soft-constraint scoring.
- Impossible-pool detection.
- Deadline and round-state transitions.
- Permission rules.

Use property-based tests for the assignment engine. Generate many group sizes and compatibility graphs, then assert that every successful result preserves all uniqueness and self-assignment rules.

### Integration tests

- Invitation and sign-in.
- Joining a round.
- Submitting and editing a game.
- Running a valid draw.
- Handling an impossible draw.
- Revealing assignments at the correct time.

### End-to-end tests

- Complete organizer workflow.
- Complete member workflow.
- 3D-to-2D switching.
- Keyboard-only navigation.
- Reduced-motion behavior.
- Phone-sized layouts.

### Visual and performance checks

- Desktop and mobile screenshots for primary states.
- Missing and failed box-art states.
- Empty shelf and first-round states.
- Long titles and unusually shaped cover art.
- Slow network and 3D loading fallback.
- Automated accessibility checks plus manual keyboard and screen-reader review.

## 16. Delivery Milestones

### Milestone 0: Foundation

- Confirm stack and deployment target.
- Establish the design direction and durable design tokens.
- Scaffold the application and test environment.
- Define database migrations and authorization policies.

### Milestone 1: Shelf vertical slice

- Render one cozy shelf with placeholder game cases.
- Provide an equivalent 2D shelf.
- Select a game and inspect its details.
- Switch between 3D and 2D modes.
- Verify desktop, touch, keyboard, and reduced-motion behavior.

This milestone establishes visual quality and technical feasibility before backend breadth.

### Milestone 2: Private club foundation

- Authentication.
- Private invitations.
- Member list and organizer role.
- Member platforms and display preferences.

### Milestone 3: Monthly submissions

- Round creation.
- Monthly opt-in.
- Submission form and box-art upload.
- Round readiness and validation.

### Milestone 4: Assignment and reveal

- Constraint-based matching engine.
- Explainable draw failures.
- Atomic assignment persistence.
- Organizer confirmation.
- Timed reveal and accessible instant reveal.

### Milestone 5: Playing and discussion

- Progress status.
- Spoiler-aware discussion.
- Ratings and reflections.
- Notifications for meaningful deadlines and reveal availability.

### Milestone 6: History and hardening

- Previous-month shelves.
- Pairing history used by assignment scoring.
- Performance tuning.
- Security review.
- Accessibility review.
- Backup, recovery, and operational documentation.

## 17. First Release Acceptance Criteria

The first release is ready when:

- An organizer can invite the complete friend group.
- Members can sign in and set compatible platforms.
- The organizer can create a monthly round.
- Every participant can submit eligible games with box art.
- The system refuses an impossible draw and explains why.
- A successful draw gives every participant one game from a unique other contributor.
- No game is assigned twice.
- Assignments remain private until reveal.
- Members can use every essential workflow without 3D or motion.
- The 3D shelf is smooth enough on the agreed target devices.
- Keyboard, touch, reduced-motion, and screen-reader paths have been manually verified.
- The club can complete one entire month and retain its history.

## 18. Open Decisions

These decisions should be resolved before or during Milestone 0:

1. Use the Next.js and React Three Fiber app with self-hosted PostgreSQL and Dokploy.
2. Configure Google OAuth credentials; implement private invitations and membership authorization.
3. Confirm member-uploaded box art as the first-release source.
4. Product name confirmed: The Shelf, covering games, films and music.
5. Decide how many games each member may submit per month. Three is the current recommendation.
6. Decide whether recipients must already own assigned games.
7. Decide the default maximum price and estimated playtime.
8. Decide whether contributors are revealed immediately or at the end of the month.
9. Decide how many recent months should be considered when avoiding repeat pairings.
10. Decide whether an organizer may manually replace an assignment before reveal.

### First-round rules, decided 30 November 2026

- **5. Shelf share:** the organizer sets it per draw; the default stays at 3.
- **6. Ownership:** recipients are not required to own their game. They're expected to buy it if they don't have it, so members should keep the price in mind when adding games. There's no ownership check or price field; the add-a-game form and the reveal say so.
- **7. Length and play target:** games can be any length. Recipients are expected to play at least 15 hours, or to the end if the game is shorter. The target is shown on the reveal and in the review form, which now requires hours played for games; it isn't enforced.
- **8. Contributors:** shown at the reveal, unchanged.
- **9. Repeat pairings:** avoided across the last 3 rounds.
- **10. Swaps:** organizers can't replace an assignment. Recipients keep their own swap for something they've already played, watched or heard.

## 19. Immediate Next Step

Complete Milestone 0 by confirming the proposed stack and the three access/content defaults. Then build the shelf vertical slice before implementing the full backend. This validates the defining experience early while keeping the application architecture grounded in real interactions.

## Shared database update: 6 October 2026

Connor confirmed self-hosting on Dokploy. Direct PostgreSQL is the database choice; hosted Supabase and Vercel are superseded.
The shared database foundation is implemented and verified locally: versioned migrations, eight domain tables, restricted runtime credentials, membership-scoped row security, nomination limits, complete atomic draws, reveal privacy and a transactional server repository.
Local Docker setup and production Dokploy Compose files are included; see `docs/DATABASE.md`.
The existing browser-local UI still needs verified Google accounts mapped to database members and authenticated member APIs connected before it can save to shared storage.
Shared invitations, discussions, optimized artwork storage, scheduled reveals and pairing history remain pending. (Later updates: invitations, artwork storage and pairing history are now implemented; see the 29 November 2026 update.)

## Club foundation update: 29 November 2026

Invitations, club membership authorization and the shared-data UI switch are implemented. Verified Google accounts become members only by accepting a hashed, expiring, single-use invitation; the first organizer is bootstrapped by an owner-run script and organizers invite members with copyable links. Signed-in non-members see a “not a member” page. Member API routes resolve the actor from the verified session inside PostgreSQL and call the repository under the restricted role and row security; organizer-only operations (invitations, opening rounds, running the draw) are checked by the server and the database. The shelf UI now reads and writes nominations, opt-in, draw, reveal, progress and notes through those APIs for members, while the unconfigured development preview keeps browser-local demo data and production fails closed.
An owner-granted admin desk at `/admin` (migration 007) adds member creation, role and platform editing, account linking, round creation and organizer/member invitation links, with every operation re-verified against the live session inside PostgreSQL.
Remaining: invitation email delivery, member removal and self-service platform editing, shared discussion, scheduled draw/reveal automation, multi-month history, and an in-app setting for the pairing-history window. Pairing history (migration 006: `clubs.pairing_history_rounds`, default 3, set with `setPairingHistoryRounds()`) and self-hosted artwork storage (migration 005, club-scoped and rate-limited per member) are implemented.
