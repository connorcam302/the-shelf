---
version: 1
slug: home-room
primary_target: src/components/home-page.tsx
related_targets: [src/app/page.tsx, src/app/collection/page.tsx, src/components/club-shell.tsx, src/components/room-world.tsx, src/components/shelf-scene.tsx, src/components/room-furnishings.tsx, src/app/globals.css]
---

# The whole room

Mode: Persuade. Code-led extension of the established bedroom world, with composition explicitly pinned by the user.

THESIS: The home page introduces a private media club by showing its entire shared room, all three shelves at once.
OWN-WORLD: Keep the real furnished WebGL room, walnut/charcoal/oak cabinets, chalk wall, forest-green actions and Fraunces/DM Sans.
STORY: One direct heading identifies friends sharing games, films and music. Join the monthly game swap is the primary action, confirmed by the user. Games, Films and Music links enter the existing closer collection at /collection. The home brand returns to the overview.
FIRST VIEWPORT: Quiet top navigation, centered heading and one swap action above a wide view of the complete furnished room. Three direct shelf links sit below the cabinets. No tagline, supporting marketing paragraph, eyebrow, feature cards or invented claims. Compact preview disclosure and display choice remain reachable. Phones fit the complete room horizontally; the equal Simple view shows three semantic mini shelves with the same actions.
FORM: Same shell-owned Canvas with an overview camera. Preserve authenticated route policy and existing collection, recommendation, monthly draw and people workflows.
FINISH: Inspect desktop and phone, verify routing and reduced motion, complete a fresh finish review and documentation comparison. No new raster assets.

## Implemented surface record — 15 October 2026

This is an ordinary extension of The Shared Bedroom Shelf. The composition is local to `/`; it does not replace the global visual identity or redefine the global display ramp. The shipped heading reads “Our games, films & music. On the same shelf.” Its only accompanying action joins October’s game swap and opens `/month`; joined and locked states change that action’s wording. Games, Films and Music links select the corresponding media type, close the recommendation form and enter `/collection`. The brand returns to `/`. Both route entry points retain server-side authentication checks.

### Typography and layout

The heading inherits the existing Fraunces family, weight 500 and negative tracking (-.035em). This route increases its display size to `clamp(36px, 4.1vw, 60px)` with line-height 1.12. At widths up to 700px it becomes `clamp(29px, 7.5vw, 42px)` with line-height 1.18; short desktop viewports up to 700px high use 36px. DM Sans remains the control and count face. The swap action uses 13px desktop/12px phone text and a 48px minimum height; shelf destinations use 24px desktop/20px phone Fraunces labels with 11px/10px counts. These sizes describe this landing surface, not additional reusable type tokens.

The overview shell fills `100dvh` with a 640px minimum height and clipped internal overflow. Its transparent header sits 20px from the top and 36px from the sides; at 700px and below the header uses 12px insets and a 104px height. The centered introduction starts at `clamp(116px, 14vh, 165px)` on desktop and `clamp(144px, 19vh, 180px)` on phones. Three shelf links remain in equal columns, under the cabinets, with 66px minimum-height targets and existing 7px link corners. The display control has a 44px minimum height. Preview disclosure stays at the bottom edge; no marketing paragraph, eyebrow or feature cards were added. The phone disclosure is 9px in the shipped source; this is a local implementation fact, not a recommended text-size token.

### Camera, material and alternate view

`ClubShell` continues to own one `RoomWorld` and its Canvas. `/` sets the scene’s overview flag; only `/collection` enables direct collection interaction. The orthographic overview centers at scene x=12 and fits all three cabinets plus the furnished gaps using `min((width - inset) / 34.8, height / 14)`, where inset is 24px below 700px and 80px otherwise. Its vertical lift is `1.3 + height * .05 / overviewZoom`, reserving the upper wall for the heading and action. The overview exits before collection pointer-panning logic. `/collection` keeps its existing closer camera and inspection behavior.

The procedural wooden floor now spans 256 × 400.6 scene units, centered at `[12, FLOOR_Y, 199.7]`, with roughness .93. This extends background coverage for the zoomed-out camera; the 64 × 64 chalk wall, walnut/charcoal/oak furniture language, warm lighting and existing cover artwork remain. No new shipping raster assets were introduced.

Simple view replaces the Canvas with three miniature two-row cover arrangements, showing up to sixteen covers per media type. Those miniature arrangements are decorative (`aria-hidden`); the semantic navigation directly below exposes each media name and its full collection count, and leads to the complete collection workflow. Thus the direction’s phrase “semantic mini shelves” lands as decorative miniatures paired with semantic links, rather than independently interactive miniature covers. The monthly action and display choice remain present. Reduced motion selects this alternate path, disables a return to 3D while the preference applies, and removes the shelf-link arrow transition. Missing WebGL also prevents selecting 3D.

### Global-system comparison

Compared `PRODUCT.md`, `DESIGN.md` and `.impeccable/design.json` with `globals.css` root properties, shared button/navigation rules, the home-specific rules, `home-page.tsx`, `club-shell.tsx`, `room-world.tsx`, the overview camera in `shelf-scene.tsx`, `room-furnishings.tsx`, and both route entry points. Canonical paper, ink, forest green, hover green, sage, line and chalk-wall CSS values remain the incumbent values. Self-hosted Fraunces 500 and DM Sans 400/500/600, the 3px green focus outline with 4px offset, warm material depth, existing active-navigation treatment and the demand-rendered shared scene remain in use. The Cover Color, Two Voices and Material Depth rules still describe this extension. No source-derived global design-system change is necessary: the larger heading, whole-room camera, minimum shell height and three-column destinations are surface-local decisions. Global visual tokens were preserved. The existing floor-dimension facts in DESIGN.md and its sidecar were reconciled to 256 × 400.6 units because this extension changed that geometry.

Pre-existing documentation drift is reported, not repaired: the global button token/snippet records 7px corners while shared `.button` resolves the existing `--radius` to 6px. The global file also carries an incumbent extra “Home workflow refinements” section outside the canonical eight-section sequence. None of these discrepancies is promoted into a new system rule by this pass. Tiny preview-disclosure text is likewise not canonized as a reusable type size.

### Verification evidence and limits

The implementation verification record at `.impeccable/review/home-room/verification.md` reports nine home/navigation/immersive browser checks and 27 unit checks passing, six authentication checks re-passing after `/collection` was added to the return-path whitelist, and a passing final production build. Media draft persistence and scene render-budget/demand-idle checks also passed. The all-media physical picking/travel check exceeded its five-second camera-phase assertion during parallel software WebGL execution, then passed unchanged in an isolated rerun (47.8 seconds). This documentation pass reviewed source and persisted reports; it did not rerun those suites.

The persisted `.impeccable/review/home-room/results.json` records no browser errors or horizontal overflow in desktop, mobile and compact captures, the expected heading, a retained Canvas when entering the film collection, a joined swap state, and a reduced-motion state with three mini shelves and zero Canvases. Captures are stored beside it as `desktop.png` (1440 × 1000), `mobile.png` (390 × 844), `compact.png` (1280 × 720), `simple-mobile.png` (390 × 844) and `collection.png`. The independent finish reviewer records `ship` with no material fixes in `.impeccable/review/home-room/finish-review.md`; that review owns visual acceptance and notes that still captures alone do not establish motion quality. This pass records its supplied verdict rather than making a second visual-review claim.

## Signed-out guest home — 1 December 2026

Mode: Persuade. Code-led extension of the established bedroom world for anonymous visitors only.

THESIS: Let the communal shelf prove the product before asking a visitor to sign in; refuse the generic authentication gate as the first impression.
OWN-WORLD: Warm chalk wall, walnut cabinet, forest action, paper controls, Fraunces display and local cover art. Anonymous visitors reuse the existing WebGL room with fictional local-demo data; the static responsive set is its equal fallback.
STORY: A visitor understands that friends collect personal recommendations, sees a shelf already full of recognizable cases, and signs in with the account their friend invited.
FIRST VIEWPORT: Brand and Sign in sit at the top. A large, direct promise and two actions occupy the left over the upper wall; the full furnished communal room and its three prepopulated cabinets remain visible behind and beside it. Phones keep the copy first while the room stays visible below without horizontal overflow.
FORM: Reuse the shell-owned RoomWorld and populate it with the fictional local-demo games, films, albums, members and default room. Guest data is session-only and cannot reach member APIs. Anonymous `/` renders this guest surface; preview and member modes retain their existing homes, while signed-in outsiders and unavailable clubs retain their gates. Reduced motion or missing WebGL uses the static semantic room. Seed key is not applicable because this was a precise, user-pinned extension for which the workflow explicitly skips concept seeding.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
