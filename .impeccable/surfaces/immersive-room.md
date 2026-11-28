---
version: 1
slug: immersive-room
primary_target: src/components/club-shell.tsx
related_targets: [src/components/room-world.tsx, src/components/shelf-page.tsx, src/components/month-page.tsx, src/components/club-provider.tsx, src/app/globals.css]
---

# Full-screen shared room

Mode: Operate within an immersive room. Code-led extension of the existing, user-pinned bedroom world.

## Direction contract

THESIS: The room is the website's continuous setting. Navigation, browsing and club tasks live over the same rendered world.

OWN-WORLD: Inherit walnut furniture, chalk walls, real media covers, forest-green controls, warm paper panels, Fraunces and DM Sans. Use opaque paper for readable controls; keep the center open for physical browsing.

STORY: Pick a spine, change shelving units, or open search. Add recommendations in a side panel. Open the monthly draw and people as readable panels above the persistent room, as explicitly selected by the user. Preserve local-preview disclosure, routes and all club workflows.

FIRST VIEWPORT: Edge-to-edge 3D room. Compact brand and navigation at the top, title and participation actions below, search and display controls near the top edge, unit choices at bottom center, quiet preview disclosure at the bottom. The shelf gets the center of the viewport. Panels scroll internally and close back to the room. Phones retain reachable controls; Simple view and reduced motion retain the complete semantic layout.

FORM: User-pinned full-screen room with HTML UI overlays. Extend the incumbent visual world directly; no new concept seed or replacement identity. Share one Canvas through route changes and the monthly reveal.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance


## Documentation record — 15 October 2026

The implemented extension preserves The Shared Bedroom Shelf identity and canonical palette/type tokens. DESIGN.md and its schema-v2 sidecar now record the shell-owned full-viewport room, opaque paper overlays, route panels, phone layout, and inspection reading insets. The monthly choreography drives the same Canvas through RoomPresentation; the wall and floor geometry extend beyond the viewing area. Supported phones initially enter 3D, while saved Simple view, reduced motion, and WebGL fallback retain the complete semantic workflow.

Source checked: club-shell, room-world, club-scene, club-provider, shelf-page, month-page, monthly-reveal, shelf-scene, room-furnishings, and the room overrides in globals.css. No new shipping raster assets were added for this extension. Source-derived documentation does not substitute for the separate finish review or its current screenshots.

Not canonized or repaired: pre-existing sidecar drift in legacy component samples and printed-type metadata, the incumbent noncanonical Home workflow refinements section, and compact room display segments below the general 44px target; these remain outside this scoped documentation merge or belong to finish review.

Final source reconciliation: the immersive home heading remains a semantic, visually hidden h1 directly under main. During phone case inspection, the Simple view action moves from its external position into the route-panel heading with a 44px minimum height, avoiding collision with the presented case. These finish fixes are recorded in DESIGN.md and its sidecar.

## Verification — 15 October 2026

Production build and TypeScript passed. All 27 unit checks passed. The five existing navigation checks and two new immersive-room browser checks passed together; after the final reviewer corrections, both immersive-room checks passed again, including the accessible home heading and phone reveal display-control placement. The desktop walkthrough confirmed one persistent Canvas through people, month, and reveal, with no page errors; the phone walkthrough reported no horizontal overflow. Desktop and phone captures are in `.impeccable/review/immersive/`.

The fresh finish review requested two corrections: mobile reveal control overlap and an inaccessible home heading. Its bounded verdict in `finish-verdict.md` scored both resolved and returned `ship` for those fixes. Documentation was reconciled after the corrections. No new shipping rasters were created. Detector findings for incumbent physical-case borders/fonts and off-ramp advisory values remain recorded in `detector.json`; this task did not repair unrelated design drift.
