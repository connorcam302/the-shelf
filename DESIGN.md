---
name: The Shelf
description: A cozy shared bedroom shelf for a private club that shares games, films and music each month.
colors:
  paper: "oklch(97% 0.012 80)"
  surface: "oklch(99% 0.006 80)"
  ink: "oklch(29% 0.025 145)"
  muted: "oklch(48% 0.017 80)"
  green: "oklch(39% 0.055 155)"
  green-hover: "oklch(32% 0.05 155)"
  line: "oklch(86% 0.017 80)"
  sage: "oklch(91% 0.022 145)"
  focus: "oklch(53% .1 155)"
  room-wall: "oklch(85% .032 78)"
  walnut: "oklch(41% .06 55)"
  wood-edge: "oklch(51% .07 60)"
  nomination-fallback: "#405b4e"
  case-shell: "#191d20"
  case-hinge: "#282e32"
  case-seam: "#3d4347"
  case-tab: "#15191c"
  case-sleeve: "#e4e9ec"
  admin-ground: "oklch(95.5% .013 78)"
  admin-rail: "oklch(27% .035 150)"
  admin-rail-active: "oklch(35% .046 151)"
  admin-rail-text: "oklch(82% .018 145)"
  admin-walnut: "oklch(44% .055 55)"
  admin-walnut-soft: "oklch(72% .035 58)"
typography:
  display:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "clamp(27px, 2.6vw, 40px)"
    fontWeight: 500
    lineHeight: 1.18
    letterSpacing: "-.035em"
  title:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "27px"
    fontWeight: 500
    lineHeight: 1.17
  body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "12px"
    fontWeight: 500
  label-small:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "11px"
    fontWeight: 400
  admin-section:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "21px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-.025em"
  admin-operational:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "12px"
    fontWeight: 400
  printed-title:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "38px"
    fontWeight: 500
    lineHeight: 1.16
    letterSpacing: "-.025em"
  printed-body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "26px"
    fontWeight: 400
    lineHeight: 1.55
  printed-meta:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "24px"
    fontWeight: 400
    lineHeight: 1.65
  printed-narrow-body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "30px"
    fontWeight: 400
    lineHeight: 1.55
  printed-narrow-meta:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "28px"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  small: "4px"
  field: "6px"
  control: "7px"
  note: "8px"
  strip: "9px"
  overlay: "10px"
  panel: "12px"
spacing:
  tight: "4px"
  label-gap: "6px"
  small: "8px"
  control-gap: "10px"
  compact: "12px"
  form-gap: "14px"
  medium: "16px"
  inset: "20px"
  panel-gap: "22px"
  section-gap: "24px"
  wide: "28px"
  card-inset: "30px"
  large: "32px"
components:
  button-primary:
    backgroundColor: "{colors.green}"
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 17px"
  button-primary-hover:
    backgroundColor: "{colors.green-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 17px"
  button-secondary-hover:
    backgroundColor: "{colors.sage}"
  button-joined:
    backgroundColor: "{colors.sage}"
    textColor: "{colors.green}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 17px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "11px 10px"
  navigation:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    padding: "0 3px"
  navigation-active:
    textColor: "{colors.green}"
  participation-in:
    backgroundColor: "{colors.sage}"
    textColor: "{colors.green}"
    rounded: "{rounded.small}"
    padding: "4px 8px"
  detail-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "20px 23px"
  room-panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "24px 28px"
    width: "min(920px, calc(100% - 56px))"
  collection-search:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.overlay}"
    padding: "20px"
    width: "min(480px, calc(100% - 56px))"
  view-selected:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.small}"
    padding: "7px 10px"
  admin-rail:
    backgroundColor: "{colors.admin-rail}"
    textColor: "{colors.admin-rail-text}"
    width: "236px"
    padding: "30px 18px 20px"
  admin-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "24px"
  admin-status:
    backgroundColor: "{colors.sage}"
    textColor: "{colors.green}"
    typography: "{typography.admin-operational}"
    padding: "4px 7px"
---

# Design System: The Shelf

## Overview

**Creative North Star: "The Shared Bedroom Shelf"**

Warm paper, quiet forest green, and walnut shelving create a familiar place for a small group of friends. Real game covers supply the strongest color; the surrounding interface feels calm, personal, and lived in. Small serif headings give the collection a literary warmth while readable sans controls keep joining, recommending, and revealing straightforward.

Physical depth belongs to the shared room, its walnut furniture, and its boxes. In 3D, the room fills the viewport across the collection, monthly draw, people, and login routes. Warm-paper controls and readable task panels sit above it with modest corners and restrained separation shadows. The ordinary Simple view uses cream surfaces and fine dividers. The complete semantic 2D shelf is an equal way to use the product; reduced motion selects it and removes transitions. This documents the implemented local prototype, whose sample friends and device-local state are labeled in the interface.

The admin surface translates the same materials into a quieter operations desk: a deep forest rail frames warm paper, walnut dividers give dense records structure, and serif headings preserve the product voice without decorative eyebrow kickers. Access and round readiness stay explicit in compact rows, badges, counts, and plain-language labels.

**Key Characteristics:**

- Warm paper and forest-green controls.
- Real cover art surrounded by quiet, readable UI.
- Tactile walnut shelves and modest box selection motion.
- Small serif headings paired with practical sans labels.
- Complete 2D, keyboard, touch, and reduced-motion paths.
- A forest admin rail, warm operational ground, and compact text-labeled status rows.

## Colors

The palette is low-chroma and warm, with muted green marking actions and participation. The frontmatter preserves the canonical OKLCH values from `src/app/globals.css`; it does not convert them to approximate hex values.

### Primary

- **Forest green** (`green`): primary buttons, active navigation, links, checkbox accents, and participation text.
- **Deep forest green** (`green-hover`): enabled primary-button hover.
- **Soft sage** (`sage`): joined state, participation chips, secondary-button hover, small avatars, and the monthly reminder strip.
- **Focus green** (`focus`): shared visible keyboard outline.

### Neutral

- **Warm paper** (`paper`): page background, field fill, and reversed text on green controls.
- **Cream surface** (`surface`): details and monthly content panels, secondary buttons, selected view segment.
- **Forest ink** (`ink`): primary reading text.
- **Warm muted ink** (`muted`): supporting copy, metadata, unselected controls.
- **Paper divider** (`line`): quiet borders and separators.
- **Chalk wall** (`room-wall`): room-shell background and Simple view shelf room.
- **Walnut** (`walnut`) and **lit wood edge** (`wood-edge`): 2D shelf planks and their top edge.
- **Admin operational ground** (`admin-ground`): the slightly deeper warm paper beneath the back-office cards.
- **Admin rail** (`admin-rail`), **active rail** (`admin-rail-active`), and **rail text** (`admin-rail-text`): the persistent desktop navigation and its selected state; on narrow screens the same material becomes the top strip.
- **Admin walnut** (`admin-walnut`) and **soft admin walnut** (`admin-walnut-soft`): structural section rules and softened row dividers.

**The Cover Color Rule.** Let cover artwork provide visual variety; keep action and selection colors consistent with the warm green and paper UI.

**The Operational Material Rule.** Keep the admin desk inside the established forest, paper, sage, and walnut family; density comes from dividers and hierarchy, not a new dashboard palette.

Three.js uses its own sRGB material values rather than CSS variables: procedural wood begins with `#78563f`, is tinted by `#b99a77`, and receives warm lights. Preserve this material vocabulary inside the scene; it is not a second set of UI tokens. Cover fallback and index-dot colors belong to individual game data.

## Typography

**Display Font:** Fraunces (Georgia, serif fallback), self-hosted at weight 500.

**Body Font:** DM Sans (sans-serif fallback), self-hosted at weights 400, 500, and 600.

Fraunces gives the brand, page title, selected game, and monthly reveal a soft bookish character. DM Sans handles navigation, forms, metadata, and discussion with compact, clear labels. Font packages are imported locally through `@fontsource`; no external font request is required.

### Hierarchy

- **Display:** the responsive page heading uses the frontmatter display role. On narrow phones it becomes 31px and wraps within 13ch.
- **Title:** the selected-game title uses the frontmatter title role; it becomes 29px on phones. Other serif titles range from 25px to 32px according to their surface.
- **Body:** 14px DM Sans is the base. Paragraph line height is 1.65; quotes use 1.8, and form textareas use 1.6. The draw explanation is limited to 55ch.
- **Label:** enabled action text is 12px at weight 500. Form labels and supporting metadata use 10–12px; supporting quotes become 13px on phones.
- **Navigation:** 13px by default, weight 600 when active; 11px below 800px, then 12px when the phone navigation takes its own row (11px at 360px and below). Labels never wrap.
- **Admin hierarchy:** the page title remains responsive Fraunces at 28–40px; card section titles use 21px Fraunces. Operational copy, metadata, field labels, statuses, counts, and actions render at a 12px minimum in the admin shell.

**The Two Voices Rule.** Use Fraunces for named places, games, and ritual headings; use DM Sans for tasks, facts, and controls.

**The Operational Type Floor Rule.** In the admin shell, do not render supporting or actionable text below 12px. Start sections directly with a serif heading; do not add eyebrow kickers above them.

**Printed case type** is a separate projection-aware scale, not ordinary page typography: the physical back starts from 38px title, 24px facts/contributor/footer, and 26px recommendation/return control in its 390 × 564px HTML texture. Below 360px, facts use 28px and recommendation/control text uses 30px. Back facts render at least 16px in tested 390px and 320px monthly views. A single keyboard-focusable scrolling content area keeps long titles, platforms, and recommendations readable without squeezing or truncation; the return control stays outside it.

Spine printing uses self-hosted DM Sans 600 as a separate SDF text mesh at 0.15 scene units, with 128px glyph distance fields and warm `#f5efe4` lettering. The wrapped game artwork remains beneath a full-spine charcoal scrim (`rgba(18, 27, 31, 0.78)`), without a pale label rectangle. Keep the lettering depth-tested and attached to the rotating case, not baked into the artwork texture. Measure and ellipsize long spine titles rather than stretching them; the full title remains in the semantic index and on the back. The font is bundled at `/fonts/dm-sans-latin-600-normal.woff` with its SIL Open Font License; suspend only the lettering while it loads. Case depth is 0.20 scene units, leaving more label width while retaining DVD proportions. The orthographic camera fits the whole cabinet and its adjacent wall frames on narrow views using viewport-based zoom; inspected cases expand to fit the reading viewport. Inspected cases use up to 94% of the available width/height.

## Layout

In Simple view, the shell is centered at a maximum width of 1600px, with 5% horizontal padding. Its header is 98px tall, followed by 46px of main top padding. Spacing is a practical observed vocabulary rather than a strict mathematical scale; reuse the frontmatter steps before introducing new ones.

DVD cases remain stored spine-out in small groups; inspection reveals the recommendation on the physical back. In Simple view, the 2D shelf and the submission form pair a flexible room with a 302px details panel across a 22px gap. At 1120px and below, shell padding becomes 4%, the panel becomes 270px, and the gap becomes 16px. At 800px and below, shelf and monthly content become one column, with 2D details following the room and the game index expanding to full width. The header shrinks to 80px and main top padding to 32px.

At 540px and below, shell padding is 20px, the header wraps navigation into its own single-line 40px row within a 100px header, and welcome actions sit side by side. The shelf room is 420px tall; 2D case rows scroll horizontally with 62px cases, preserving recognizable covers. The toolbar stacks, footer stacks, and assignment artwork moves above its text. From 1450px, the room grows to 600px and details artwork to 245px high.

In 3D, the shell fills `100dvh` with a 520px minimum height, clips overflow, and owns one persistent Canvas. The header sits 20px from the top and 28px from the sides, with a 64px height and 20px horizontal inset. Search/display controls sit at top 104px on the left; participation actions sit on the right. The central room remains pointer-accessible through noninteractive layout wrappers. Unit choices sit at bottom 68px; preview disclosure remains at the lower edge. The collection route retains a visually hidden semantic heading directly inside main, so it remains available to assistive technology while the shelf leads visually.

Search expands into a paper overlay at top 162px, left 28px, with a 480px maximum width. Submission opens on the right at the same top edge with a 370px maximum width and bottom 68px. Month and people use internally scrolling route panels above the same room; the month panel reaches 920px, the people panel 650px. Below 1000px, month content becomes one column and its panel reaches 620px. Panel scrolling contains overscroll. Close links return to the shelf; opening a route panel focuses its heading, and Escape closes it when no case is being inspected.

At 700px and below, the room header sits 12px from the edges and becomes 92px high: a 52px brand row and a single-line 40px navigation row. Participation actions move to top 112px and search/display controls to 166px. Route and submission panels begin at 166px (112px over the overview, which has no action row) and search at 222px, with 12px side insets. Room panels end at `--room-bottom` (68px, or 52px on phones), above the preview notice and footer, and sit above the room's own controls; the preview notice shortens to one line on phones so panels keep that space. Between 701px and 1120px the room's participation actions stay side by side so the panel never covers them. Unit choices move to bottom 80px and the arrows become bottom-edge controls. At 360px and below, navigation and unit spacing tighten. The room initially prefers 3D at every supported width when reduced motion is off and no saved Simple view choice exists. WebGL failure or reduced motion selects the complete semantic Simple view.

Case inspection fits within the remaining reading rectangle rather than the entire canvas. Insets are top/right/bottom/left: desktop `162/28/148/28px`, or `162/28/148/416px` during monthly presentation; phones use `128/12/148/12px`, or `128/12/330/12px` during monthly presentation. The camera-aligned case centers inside that rectangle and uses at most 94% of its width or height. Phone inspection hides the welcome actions and shelf toolbar; navigation and return controls remain reachable. During monthly case presentation, the phone panel docks near the bottom with a 220px maximum height and omits secondary headings/status/sidebar so the winner remains visible. The external Simple view control is hidden during phone inspection; a 44px-minimum-height Simple view button appears within the panel heading beside its title and close link, preserving the exit from 3D without covering the case.

Login keeps the room setting behind a paper reading form up to 490px wide, with 30px inset (24px on phones) and internal overflow. No new raster imagery is required by these overlays.

The operations desk uses a 236px sticky rail beside a fluid work area. The main area has 28–64px responsive horizontal padding; its overview starts with three equal metrics, then uses a 1.4fr/.8fr working grid with 20px gaps. The attention queue spans both columns, while access rows and readiness share the next line. At 900px the rail becomes a top strip, navigation becomes a horizontal row, content becomes one column, and the user control moves to the top-right. At 650px metrics stack, cards use 20px inset, status moves beneath member identity, and round actions take a full row.

## Elevation & Depth

Depth is a hybrid: physically lit wood and cases in the room, flat cream reading surfaces in Simple view, and opaque paper overlays above the full-screen Canvas. Small shadows lift the selected view segment and tactile paper objects. Room overlays use a shared soft separation shadow so text remains legible over physical scenery; ordinary cream reading panels retain their flat treatment.

### Shadow Vocabulary

- **Selected view:** `0 2px 6px oklch(25% .02 60 / .07)`.
- **Pinned paper note:** `0 4px 10px oklch(35% .03 60 / .09)`.
- **Details cover:** `3px 5px 12px oklch(25% .025 70 / .16)`.
- **2D case:** `4px 4px 10px oklch(23% .035 55 / .3)`.
- **Shelf plank:** `0 9px 15px oklch(26% .04 60 / .16)`.
- **Mystery box:** `5px 9px 20px oklch(30% .03 60 / .12)`.
- **Revealed cover:** `4px 7px 20px oklch(25% .03 70 / .15)`.
- **Status message (Simple view):** `0 6px 25px oklch(25% .03 155 / .18)`.
- **Room overlay:** `0 12px 32px oklch(25% .025 70 / .15)` for search, submission, and route panels.
- **Room feedback:** `0 8px 24px oklch(25% .025 70 / .15)` for notification and removal recovery.
- **Admin card:** `0 10px 28px oklch(40% .025 70 / .035)` gives operational cards only a trace of separation from the warm ground.

**The Material Depth Rule.** Use shadows to ground physical objects, temporary feedback, and paper overlays above the room; keep ordinary Simple view reading panels flat.

The furnished room extends its chalk wall across a 64 × 64 scene-unit plane and its procedural wooden floor across 256 × 400.6 units, with a continuous skirting board. These oversized surfaces keep the background complete through the full-room home overview, viewport changes and cabinet travel. The floor stays rough and receives contact shadows.

The 3D room's warm directional light and shadow coverage stay fixed across all three shelving units. Zooming out or panning between cabinets preserves complete wall and contact shadows; the shadow volume follows the room's extent rather than the viewing camera. Shadow maps update when scene objects move, while camera motion alone reuses the existing map.

## Shapes

Containers are gently curved, with 12px Simple view room and reading-panel corners; the full-screen Canvas itself is edge-to-edge. The paper room header and search overlay use 10px corners. Controls are tighter at 7px, fields at 6px, notes and status messages at 8px, and the monthly strip at 9px. Small 4px corners serve icon controls and participation badges. Avatars and status dots are circular.

Admin cards reuse the 6px field radius, while rail items, inline edit surfaces, date tiles, and access notes use compact 5px corners. Status labels are short capsules and identity marks remain circular. Walnut rules, not extra containers, divide headings and rows.

The 3D cases use the tall 135:190 proportion of DVD/PS2-style packaging, with a slim black plastic shell, tight corners, a molded hinge, a two-part closure seam, and a clear cover sleeve. The printed insert wraps around to a titled spine and an artwork-backed recommendation layout; there is no invented console branding. Game cases keep an asymmetric physical silhouette in 2D: 2px on left corners and 4px on right corners, with a dark right edge. Details artwork uses a slightly larger 5px right edge. The taped room note has square paper corners and a small rotation; the 2D plank has a thin highlighted top edge.

## Components

### Buttons

Quiet, substantial controls make the next action clear. Primary buttons use forest green with warm-paper text; secondary buttons use cream with a fine divider border. Both have 7px corners, 12px × 17px padding, a 44px minimum height, and a 9px icon gap. Enabled hover darkens primary buttons or adds sage to secondary ones; active buttons move down 1px. Joined buttons use sage with green text. Disabled controls use half opacity and a not-allowed cursor.

All buttons, links, and fields share a 3px green focus outline offset by 4px. Text buttons remain unfilled and underline on hover. Icon buttons use 4px corners and sage hover fill.

### Fields

Paper-filled inputs, textareas, and selects use 6px corners, a 1px divider border, 11px × 10px padding, and 12px text. Labels are persistent and sit 6px above their fields. Textareas resize vertically and have an 80px minimum height. Native checkboxes use the green accent; do not replace them with decorative toggles. Validation messages are plain-language status feedback rather than invented red error styling.

### Navigation

The five destinations (The room, Communal shelf, Your room, This month, Our people) are text links. Active navigation combines green text, weight 600, and a 3px underline. Hover uses ink. On phones navigation occupies a separate full-width header row on one line, with short visible labels (The room, Shelf, Your room, Month, People); each link's accessible name stays the full label, which contains the short one. The game index offers semantic pressed buttons, selected text underlining, and Arrow Left/Right, Home, and End selection.

### View Switch

A compact segmented group with 7px outer corners, fine border, 3px padding, and 4px inner corners. The selected segment receives cream fill and the selected-view shadow. Both choices use `aria-pressed`; the 3D option is disabled when WebGL is unavailable or reduced motion is active.

### Panels and Participation

In Simple view, the details panel is a flat cream surface with 12px corners and 20px × 23px padding. It presents cover, title, facts, contributor, and personal recommendation as one reading sequence; the same panel hosts the submission form. Monthly main content uses the same material with a 30px inset. Participation uses a compact 4px-corner sage badge with green text and 4px × 8px padding; explicit words accompany the color.

### Room Overlays

Opaque paper makes search, submission, month, and people readable above the same room. Search has a close control, persistent field labels, a contributor filter, and a collapsed semantic title index. Opening search focuses its field; Escape restores focus to its opener. Selecting an indexed title closes search and brings its physical case forward. Submission keeps the shared draft and returns focus to its opener on close. Route panels use a close link to the shelf, a focused serif heading (30px desktop, 28px phone), and internal scrolling. Their shared depth treatment is separation from the scene, not an invitation to shadow every ordinary panel.

Past months is a 760px panel, opened from a secondary “Past months” button (history icon) beside the month's heading, a “Look back at past months” link under the overview's call to action, or the sage review reminder in This month. Each month is a native disclosure (newest open) with a serif month name and a muted summary; each draw lists who received what as 56px covers (44px on phones) beside plain sentences, progress in words, and the shared review card with spoilers folded. The member's own assignment sits on a cream inset with its progress select and Write/Edit review action; a reminder link scrolls to it (instantly under reduced motion) and focuses it. The communal shelf is a second, collapsed disclosure of titles and contributors. Empty, loading, error and “Show earlier months” states are plain text with secondary buttons.

### Scene Loading

A centered forest-green loading bar appears while the 3D scene downloads. It becomes a percentage bar tracking each game’s cover and rendered spine lettering, then the first complete scene frame. Missing covers count as resolved and keep their existing fallback material. The shelf and its printed backs stay hidden and inert until ready, avoiding a partially assembled scene. The loader fits desktop and phone widths; its indeterminate animation respects reduced motion. The monthly Unwrap control stays disabled until its shelf is ready.

### Signature Shelf

The preview starts with 64 distinct games, 64 films and 64 albums with local cover artwork. Simple view keeps two cover rows with horizontal scrolling at every screen width, so the larger collection stays inside the room without shrinking covers. Safe centering preserves the small-collection layout and keeps the first and last covers reachable when a row overflows.

The two-tier walnut shelf contains real cover art, small books, a plant, and a controller. The rightmost three upper-row cases and two lower-row cases lean left against their neighbours at roughly 9° and 11°. Their contact spacing and rotated height keep them resting on the plank; they straighten during inspection and settle back into the lean on return. When a case is pulled out for viewing, its immediate right-hand neighbour in the same row eases left into the gap around its lower corner. The extra lean fits within the vacant slot, adds to any existing end-case lean, and eases away when the viewed case returns or selection changes. The last case in a row never affects the other row. Smaller collections use a single leaning end case when a row has at least three games. The orthographic camera starts centered on the cabinet. The resting view uses a stronger fixed angle from above and to the right. Mouse movement across the page gently pans the view horizontally, translating the camera and its target together so its angle never changes. There is no mouse-driven yaw, pitch, or roll. The pan eases back to center when the pointer leaves the page or the window loses focus. Actual mouse events enable movement without relying on hover or fine-pointer media queries. Camera motion pauses during case inspection and the monthly reveal, respects reduced motion, and stays inactive for touch input. Rendering stops once the motion settles. Selecting a 3D case moves it toward the camera, centres it, scales it to fit the viewport, and spins it through a half-turn to its back. Each back is mounted before selection, attached to the case throughout the turn, and physically occluded when facing away; there is no delayed text reveal. A cropped section of the existing game cover supplies its artwork. A charcoal scrim protects cream-colored title, platforms, playtime, contributor, recommendation, nomination status, and applicable removal action. The semantic HTML remains inert and hidden from assistive technology outside the active back view. The shelf dims behind the focused case. Show cover flips it again; Return to shelf, Escape, or clicking the backdrop returns it. The 3D room has no separate details panel. Damped interpolation stops when the case settles, and the scene renders on demand. In 2D, hover and selection straighten a lightly angled cover and raise it 9px over 240ms.

The UI transition easing is `cubic-bezier(.22, 1, .36, 1)`: buttons use 180ms, cases 240ms, and the assignment entrance 400ms. Reduced motion disables CSS transitions, animations, and case transforms, uses ordinary scrolling, and switches to the full 2D workflow even when the preference changes during a session.

### Monthly Shelf Reveal

The monthly draw saves every assignment before the reveal begins. Unwrap your game starts a bounded sequence on the same spine-out shelf: up to four distinct, playable nominations from friends ease partway out and back, 650ms apart, then the already-assigned case comes forward and turns to its cover. The winning entrance lasts 1000ms; the whole sequence is at most 3.72 seconds. No new assignment is selected by the animation. Skip animation reveals that same result, and leaving the page cancels the sequence without changing the draw. Hidden tabs finish without continuing animation work.

Draw feedback is inline so no notification covers Unwrap or Skip. Once revealed, cover/back controls, Return to shelf, and Escape remain available; the playtime, recommendation, progress, and notes follow below. The monthly route drives the existing room through `RoomPresentation`, retaining all three media cabinets and a single Canvas. Its inline scene container is hidden in immersive mode. The monthly paper panel narrows to 360px on the left while presentation is active; phone case presentation uses the compact bottom panel described in Layout. Simple view, reduced motion, and missing WebGL use a direct semantic reveal without anticipation. The scene continues to render on demand and occlusion tests only each case's own shell.

### Feedback

In Simple view, device-local actions announce a fixed green status message near the bottom center, with 8px corners, 12px × 16px padding, and a dismiss button. Its maximum width respects the viewport. In the full-screen room, status and undo feedback use warm paper with ink text, a soft separation shadow, and a bottom-center position above the room controls. Keep the visible demo banner and contextual preview wording (on phones in the room it reads “Local preview · Sample data · Saved on this device”); visual documentation must not imply accounts, invitations, or shared persistence already exist.

### Admin Operations Desk

The desktop rail holds the brand, three persistent destinations, counts, signed-in administrator, and return action. Its active destination combines a deeper forest fill with a 3px warm-walnut inset marker; at 900px it becomes the mobile top navigation strip without changing the destinations.

Operational cards use cream fill, a fine paper border, 24px inset, 6px corners, and a walnut heading rule. Access rows are compact, directly actionable records: circular initials, identity and verified-email text, a worded access state, and a visible Manage action. Member edit controls expand below their row rather than hiding behind hover.

Readiness always names the measured condition and states the count in words alongside the progress bar. Participation, nominations, assignments, deadlines, link state, role, and restricted-session state remain visible text; color and icons reinforce those labels but never replace them.

## Do's and Don'ts

### Do:

- **Do** reuse the canonical warm-paper, forest-green, and sage roles.
- **Do** let recognizable cover art be the collection's primary visual color.
- **Do** pair serif ritual headings with readable sans controls and metadata.
- **Do** keep the complete semantic 2D shelf and visible keyboard focus available.
- **Do** show state with words or shapes as well as color.
- **Do** preserve honest sample-data and device-local preview labels.
- **Do** keep admin access rows compact and directly actionable, with identity, link state, role, and action visible together.
- **Do** label readiness and restricted access in words alongside color, icons, counts, or progress.

### Don't:

- **Don't** introduce neon RGB, cyberpunk, arcade, or pixel-art overload.
- **Don't** turn the shelf into an exaggerated cartoon or glossy storefront.
- **Don't** replace the personal shelf with a generic SaaS dashboard.
- **Don't** sacrifice clarity or access for 3D spectacle or camera motion.
- **Don't** add room-overlay separation shadows to ordinary Simple view cream panels.
- **Don't** add eyebrow kickers above admin section headings or shrink operational/supporting admin text below 12px.
- **Don't** collapse the mobile admin navigation into an undiscoverable menu; preserve the visible top strip and its three destinations.


## Home workflow refinements

The completed draw explains that recommendations and participation are locked and offers “See your game” when the member has an assignment. The physical shelf stays intact; title search, a contributor filter, and a collapsed title index provide a compact alternative. Both the cover toolbar and disclosed index use one Tab entry point with Left/Right, Home, and End selection. Index and view controls have a 44px minimum touch target.

Simple view keeps a visible selection cue and a “Read [game]’s recommendation” link that scrolls and focuses the selected title. A polite live region announces selection. The recommendation draft—including an uploaded File—lives in the shared client provider across closing, browsing, and route changes; it clears only after successful submission or explicit discard. This draft is session memory and does not survive a page reload. Escape closes the form and returns focus to its opener.

Removed nominations retain their original position and full content in the existing device-local preview storage. A persistent Undo action restores the latest removal, supports multiple removals, and respects the three-slot limit and draw lock. General notifications use an information icon rather than a success check for validation problems.

The color inventory above includes existing physical material values, separate from CSS action colors: black case shell, hinge, seam, and tab; the sleeve uses its pale value at 0.045 opacity. The nomination fallback is the existing muted green data color. These values document the incumbent materials; they do not introduce a new palette.
