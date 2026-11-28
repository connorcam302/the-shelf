---
version: 1
slug: media-shelf
primary_target: src/components/shelf-page.tsx
related_targets: [src/components/shelf-scene.tsx, src/components/media-dressing.tsx, src/components/room-furnishings.tsx, src/lib/shelf-layout.ts, src/app/globals.css]
---

# Media Shelf extension

Mode: Operate. Established cozy bedroom world; code-led extension, no replacement comp.

## Direction contract

THESIS: Friends explore a furnished collection room; travelling between units reveals a comfortable place to sit, listen and share recommendations.
OWN-WORLD: Preserve warm chalk walls, forest green controls, paper UI and walnut games. Use charcoal and brass for film and oak for CDs; every unit has physically lit, spine-facing media with leaning row ends.
STORY: Navigation belongs inside the rendered room. Pull back gently to 66%, pan past the furnished corners, then move into the next unit. Select a spine to inspect a friend's recommendation. The monthly draw remains game-only.
FIRST VIEWPORT: Shared collection controls and active-media search above a large room. Arrows sit at the scene edges, with category choices along its bottom. Wall frames and recognizable equipment identify the collection; remove both printed cabinet names and descriptive room headings.
FORM: Established-world refinement, inheriting seed f981ecbe. One Canvas holds units at x=0,12,24 and a 2.2-second three-phase camera journey. Film uses DVD cases, an open-reel projector, slate and film tins. Music uses thinner square CD jewel cases, a CD stereo and headphones, with no vinyl or turntable. A continuous oak floor and skirting ground the units. A woven rug, moss armchair and warm floor lamp fill the first gap; a tall plant, walnut side table, books and mug fill the second. Framed media artwork decorates the wall between units as well as beside them. A fixed world-space shadow volume covers the whole room so shadows stay anchored during travel. Preserve the original readable media-case sizing. Enlarge the surrounding furniture to suit it, lift the travelling view enough to show the taller lamp and gallery, and reserve separate equipment bays for the complete tilted case bounds. Do not shrink the cases to make furnishings seem larger. Phones fit the whole cabinet and keep the complete Simple view.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Shipped refinement record

This ordinary refinement preserves the incumbent warm-paper, forest-green and sage UI, self-hosted Fraunces and DM Sans, visible focus and physical-object depth. Media Shelf remains the approved product name. The following facts describe this surface rather than replacing the global identity or creating a new UI palette.

### Furniture, cases and equipment

All three 3D units present spines in two rows, with leaning row ends and a neighboring-case gap response during inspection. Games and films preserve their original black 1.04 × 1.47 × 0.20 cases; CDs preserve square 1.04 × 1.04 × 0.12 jewel cases with silver-colored shells (#a1adb1), dark hinges and a clear sleeve. CD spine lettering uses the existing self-hosted DM Sans 600 at 0.09 scene units; DVD spines retain 0.15. End lean is 0.16 radians in the upper row and 0.19 in the lower row. The restored layout retains readable media sizing and adapts the surrounding furniture, rather than reducing every case to a common scale.

For the current 64-item collections, display scales are approximately 0.727273 for games, 0.561080 for films and 0.881696 for CDs. Sparse collections can use their natural scale up to 1. Layout accounts for the complete tilted silhouette, uses straight spine-out yaw, corrects shelf contact height and places cases at z=0.24. Games use tighter straight-case spacing to retain their earlier size. Bays start at x=−3.12 for games and −3.08 for films/CDs, ending at x=2.0, 1.10 and 1.09 respectively. Film tins are placed at local x=1.63, the left music speaker at 1.49 and the CD stack at 1.64, reserving clearance beside the row ends.

- Games preserve walnut shelving, controller, books, plant, framed game artwork and clock.
- Films retain charcoal procedural wood (#454b49), pale tint (#eee3cd) and brass rails (#bca471). The equipment is an 8 mm projector with genuinely open, spoked reels, supported slate and stacked film tins. Portrait cover artwork appears in frames on both sides of the cabinet.
- Music retains oak procedural wood (#c8ac7b) and pale tint, using continuous planks without record-cubby dividers. A brushed-silver CD stereo with tray, display, transport controls and paired speakers occupies the upper shelf; headphones on a stand and stacked jewel cases occupy the lower shelf. Square album artwork appears in both wall frames. The scene contains no turntable or vinyl records.

Props batch by matte, metal and plastic finish, with roughness 0.84, 0.45 and 0.32 respectively; metal uses metalness 0.45. Frames reuse existing collection artwork, with warm wood borders (#65584a) and paper mounts (#eee7d8). Equipment, cases, artwork and materials identify the units. Printed cabinet names and descriptive room headings have been removed as the user requested; accessible section names and explicit Games/Films/Music navigation remain.

### Shared floor and furnished gaps

The three units share a continuous plank floor at y=−0.055 and warm skirting along the wall, extending 64 scene units. Floor colors are muted timber tones; the skirting uses #e0d4bf and #cabba2 against a #daccb7 wall. The floor's 1024 × 256 texture and the rug's 512 × 384 texture are generated on runtime canvases and disposed with their scene. No new shipped raster was added by the furnishings.

The first gap has a 5.25 × 4.6 rug centered at [5.8, floor y + 0.018, 1.95], with terracotta ground (#a76f57), paper-colored borders and green woven diamonds. An upholstered green armchair and brass floor lamp form a group at x=5.80 with scale 2.1. The chair's local seat cushion is 1.17 × 0.23 × 1.19, giving a displayed width of about 2.46 scene units. Timber legs, rounded cushions, a terracotta pillow and a folded throw make the chair readable as furniture. The lamp is at local x=0.99; its 0.62-high linen shade reaches about 6.51 scene units after the group transform and has a restrained warm emissive glow. A warm point light at [7.879, 5.1635, 0.273] uses intensity 2.2, distance 5 and decay 2.

The second gap has a plant and round side table in a group at x=17.6 with scale 2.1. The plant is at local x=−0.55. The table top's local diameter is 1.12, giving a displayed diameter of about 2.35; three splayed legs support it. Two books and a ceramic mug sit on top. The mug's local height is 0.19, giving a displayed height of 0.399. A terracotta pot, curved stems and eleven shaped leaves provide the taller organic silhouette beside it. Furniture is batched by finish with separate culling bounds; it does not create a new floating-panel shadow style.

Four additional gallery frames reuse existing local covers above the gaps: game art at [5.00, 5.40, −0.472] and film art at [6.25, 5.60, −0.472], each 0.84 × 1.26; music art at [17.90, 4.53, −0.472], sized 0.95 × 0.95; and film art at [19.30, 4.43, −0.472], sized 0.72 × 1.08. Their slight alternating tilt, wood borders and paper mounts continue the incumbent framing language. Frames join the existing scene-ready artwork tracking. Partial neighboring furnishings at settled cabinet edges make the wider room visible; the furnished gaps become the center during camera travel.

### Navigation, framing and motion

One demand-rendered Canvas keeps units mounted at x=0, 12 and 24. Previous and next arrows overlay the room, with direct Games/Films/Music choices centered along its bottom. Arrows are 48px circular paper controls, becoming 44px below 540px; category buttons have a 44px minimum height and sage/forest-green pressed state. Arrow hover uses cream and ink, and press scales to 0.95 over the incumbent 180ms easing. Existing visible focus applies throughout. Below 1000px arrows move to the bottom row; below 540px counts are hidden, and below 360px category icons are hidden while text remains. During inspection category choices are hidden and arrows remain available.

Travel lasts 2.2 seconds: the first quarter zooms from 1 to 0.66 at the starting x, the middle half pans at 0.66 zoom, and the final quarter restores zoom to 1 at the destination. Segments use smoothstep, t²(3−2t). Camera position and target translate together. The travelling view also lifts smoothly by up to 0.95 scene units as zoom reaches 0.66, using (1 − zoom) / (1 − 0.66) × 0.95; it restores the original settled camera height as zoom returns to 1. This keeps the enlarged lamp and raised gallery in view. Unit controls and physical selection are disabled during travel. Simple view changes units directly, and reduced motion retains the complete Simple view instead of camera travel.

The Canvas fills the room. Base orthographic zoom is min(viewport width / 10.8, viewport height / 5.05), retaining both wall frames as well as the cabinet and cast shadow across the checked sizes. Phone browse scenes have a 340px minimum height; inspection keeps its full reading frame. Search and contributor filtering remain above the room.

### Light and physical depth

Ambient light is #fff7ed at intensity 0.9; a hemisphere fill uses #f3f2e9 and #b8aa96 at intensity 0.65. The key light is #fff1dd at intensity 1.7. Its world position is fixed at [center−3, 7, 6], with a fixed target at [center, 1.8, 0], where center is the midpoint of the mounted unit positions. It does not follow the viewing camera.

Percentage-closer shadows use a 4096 × 2048 map for the three-unit room (2048 × 2048 for a single-unit scene), radius 8, bias −0.00015 and normal bias 0.025. Shadow half-width is half the room's unit span plus 6; half-height is 5 plus one quarter of that span. With units at 0, 12 and 24 this yields horizontal bounds −18 to 18 and vertical bounds −11 to 11 around the fixed light volume, with near 0.5 and far 40. The wall receives shadows at opacity 0.12; floor and furniture receive contact shadows. Maps are dirtied by relevant object or scene changes and remain idle when settled; camera travel alone reuses the room-wide map. These facts reconcile the concurrent fixed-lighting change and replace the earlier camera-following description.

### Inspection and equivalent reading

The established pull-forward and turn-to-back interaction works across all three media types. Printed backs keep semantic HTML, cover/back controls, a scrolling reading area, separate return control and the dimmed shelf backdrop. The square CD back uses 32px title, 20px facts and recommendation, 18px footer and a 52px minimum-height return control; below 540px its reading text and return control become 28px. These projection-aware sizes remain separate from ordinary page typography.

Simple view retains cover-facing selection, square album artwork, material-colored planks, the recommendation link and cream details panel. Film and music facts show director or artist and minutes; games retain platforms and hours. Monthly draws remain game-only.

### Evidence and disposition

Checked source: src/components/room-furnishings.tsx, src/components/shelf-scene.tsx, src/components/media-dressing.tsx, src/components/shelf-dressing.tsx, src/lib/shelf-layout.ts and src/lib/media.ts, with incumbent controls in src/components/shelf-page.tsx and src/app/globals.css. Compared with PRODUCT.md, DESIGN.md, .impeccable/design.json and the original src-app-page-tsx surface authority. DESIGN.md preserves the incumbent identity and concurrent fixed-room-lighting rule; only its stale narrow-view cropping sentence was reconciled with whole-cabinet framing. The sidecar restores the original 0.20 DVD depth. UI tokens, component samples and unrelated global rules remain unchanged.

Checked twelve captures in .impeccable/review/: room-desktop-games.png, room-desktop-zoom-out.png, room-desktop-seating.png, room-desktop-films.png, room-desktop-plant-table.png, room-desktop-music.png, room-phone-seating.png, room-phone-films.png, room-phone-plant-table.png, room-tablet-seating.png, room-tablet-plant-table.png and room-tablet-music.png. room-layout-results.json reports no page errors or overflow. The fresh readable-room reviewer reported fidelity matching the user’s restored case-sizing direction and no visual material fixes. Its initial disposition was fix solely for the three stale documentation records. After reconciliation, the bounded verdict scored that persistence fix resolved, found no documentation regressions and returned ship; this verdict covers the scored persistence fix. The earlier furnished-room-review.md verdict describes the superseded common-scale build and is not the current disposition. Captures document travel states; still images alone do not establish smooth motion.

The corrected build and 27 unit checks passed. Four targeted browser checks freshly passed: game physical inspection/flip/return, all-media navigation and picking, media draft persistence, and render budget/demand-idle behavior. The broader seventeen checks passed before this sizing correction, including the isolated monthly navigation rerun; they are prior evidence rather than a fresh full-suite claim. The detector's only advisories concern existing silver-case (#a1adb1) and walnut-tint (#b99a77) scene materials, already described as physical materials rather than added UI tokens.

Not canonized or repaired: incumbent game-specific/local-prototype prose and the sidecar details-panel sample eyebrow remain pre-existing drift outside this extension. Furnishing measurements document the implemented room; they do not establish defect-derived global tokens or new system-wide prohibitions.

### Collection expansion — 6 October 2026

The sample collection now contains 64 games, 64 films and 64 albums. Added 56 film recommendations and 58 album recommendations, preserving the original film and music ordering. The new examples belong to the three sample friends, leaving the current member's recommendation slots available. Every new title has local artwork, director or artist, duration and an illustrative recommendation; artwork and metadata sources are recorded in `public/covers/media/sources.json`.

Collection seed version 2 appends the expansion once to saved previews. It retains existing edits and does not restore removed version-one recommendations; saving the current seed version also preserves removals from the new expansion. The expansion now uses the readable case-sizing and reserved-bay layout recorded above, reserving the right side for the projector, stereo, film tins and headphones across all three media types.

Inspected `full-media-desktop-film.png`, `full-media-desktop-music.png`, `full-media-mobile-film.png` and `full-media-mobile-music.png` in `.impeccable/review/`. All four captures show 64 active titles without page overflow or browser errors. Both mobile rows keep the final cover reachable, with no broken artwork. The dense cases remain clear of the existing equipment. This content expansion preserves the shipped visual identity and existing navigation.


### Connected plant refinement — 6 October 2026

The large plant now constructs each branch from a sampled point on the actual curved trunk. Each petiole ends at the pointed base of its leaf blade, with overlapping tube radii keeping the trunk-to-petiole and petiole-to-blade joints visibly continuous. Ten lateral leaves and one terminal leaf replace the detached ellipsoid construction. Blades taper from their attached base, fold gently around a central rib and use a continuous midrib following the same transformed surface. Leaf geometry is double-sided and remains in the existing material batches.

This is a local geometry correction in src/components/room-furnishings.tsx. The pot, corner placement, enlarged furniture scale, readable media sizing and other room geometry retain their recorded behavior. DESIGN.md and .impeccable/design.json were compared and preserved; the refinement does not add global tokens or rules. It adds no shipping raster assets.

Checked plant-desktop-films.png, plant-desktop-plant-table.png, plant-phone-plant-table.png and plant-tablet-plant-table.png in .impeccable/review/. plant-layout-results.json reports no page errors or overflow; plant-detector.json is empty. The fresh plant finish reviewer returned ship with no material fixes. Production build and scene-performance.spec.ts passed, including the render budget and idle rendering checks. This evidence applies to the connected-plant refinement.

Not canonized or repaired: unrelated incumbent prose and sidecar sample drift remain outside this correction; disconnected leaves were fixed rather than recorded as a reusable design rule.
