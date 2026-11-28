---
target: home page
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/home/connor/Documents/ChatGPT/game-shelf/src/components/shelf-page.tsx"
target_fingerprint: "sha256:858b49f7f41577d23e3b1a880fd45ce06da7ca7f6175f38fe7c64b89dfba953b"
target_path: /home/connor/Documents/ChatGPT/game-shelf/src/components/shelf-page.tsx
timestamp: 2026-10-06T11-00-02Z
slug: src-components-shelf-page-tsx
closed: true
---
Method: dual-agent (A: /root/design_review · B: /root/detector_review)

The home page has a distinctive, convincing identity. Its biggest weakness is explaining what a member should do next, especially after the monthly draw. Design health: **25/40 — Acceptable**, with a stronger visual foundation than the interaction score suggests.

## Design specificity

The walnut shelf, physical cases, taped note, and friends’ recommendations belong to this product. The warm paper, restrained green, and serif headings support the artwork beautifully. Preserve that world.

The deterministic scan found **six advisory `design-system-color` findings**: one fallback color in `src/components/shelf-page.tsx:60`, and five case-material colors in `src/components/shelf-scene.tsx:71–75`. The case-shell color is already documented in the design sidecar, making that a false positive. The other physical materials are purposeful; the findings concern token/documentation coverage and do not justify a palette redesign. The scan does not diagnose the main usability issues.

## Design health

Scores use 0–4; all ten heuristics apply to this Operate surface.

| Heuristic | Score | Main finding |
|---|---:|---|
| System status | 2 | Drawn state disables actions without explanation. |
| Match with real world | 4 | Shelf metaphor and personal recommendations fit exceptionally well. |
| User control | 2 | Removal and form dismissal lack recovery. |
| Consistency | 3 | Cohesive controls, navigation, and visual language. |
| Error prevention | 2 | Useful validation; accidental loss remains possible. |
| Recognition over recall | 3 | Clear labels and artwork; mobile inspection cue disappears. |
| Flexibility and efficiency | 2 | Arrow navigation works; finding a game among 64 is cumbersome. |
| Aesthetic and minimalist design | 3 | Calm composition; full title index repeats the collection. |
| Error recovery | 2 | Plain-language errors, but no draft or removal recovery. |
| Help and guidance | 2 | Basic cues; no explanation of the locked month. |
| **Total** | **25/40** | **Acceptable** |

Browser checks cover Simple view at desktop and 390px mobile. Form and removal findings are source-derived because the saved drawn state prevented opening the form. Live 3D and assistive-technology behavior remain unverified.

## What works

- **The shelf is a meaningful shared place.** Physical materials and familiar artwork make the collection memorable.
- **The recommendation rewards curiosity.** Attribution and a friend’s note give each game a human reason to exist here.
- **Simple view is a complete path.** Semantic controls, selected states, platform facts, and recommendations remain available without WebGL.

## Priority issues

1. **[P1] Explain the completed draw and expose the next action.** In the saved drawn state, “Add a game” and “You’re in for October” are disabled without an adjacent explanation. A member cannot tell whether nominations are closed or the app is failing. Show “October’s draw is complete,” explain the lock, and promote **“See your game.”** Source: `src/components/club-shell.tsx:37–39`. Suggested command: `$impeccable clarify`.

2. **[P2] Give the 64-game collection a usable index.** Two horizontal cover rows are followed by 64 equally weighted titles. Simple view exposes **128 game-selection Tab stops** across both representations, despite working arrow-key navigation. This makes known-game lookup and keyboard browsing tedious and pushes the monthly prompt down. Keep the shelf; add compact title search and contributor narrowing, disclose the full index on demand, and give the keyboard index one entry point. Suggested command: `$impeccable shape`.

3. **[P2] Make mobile selection lead visibly to the recommendation.** After selecting Firewatch at 390×844, the details panel began around **735px down the viewport**, with its title farther below. The phone layout also hides “Tap a cover to take a closer look.” Selection updates content without directing attention or announcing the detail change. Retain a short cue and expose **“Read Firewatch’s recommendation”** near the shelf, linking directly to the details. Review accessible selection feedback. Index and view controls are only **32px tall** on mobile; bring them to the project’s 44px touch-target goal. Suggested command: `$impeccable adapt`.

4. **[P2] Recover accidental nomination removal.** Source review shows Remove immediately deletes the nomination and displays a message without Undo. A personal note and uploaded cover can disappear through a small text action. Add **Undo** that restores the full nomination and selection. This behavior was not exercised against saved data. Suggested command: `$impeccable harden`.

5. **[P2] Preserve a recommendation draft while browsing.** Source review shows selecting a cover closes and unmounts the form; closing it also discards inputs. A member can lose a carefully written note while inspecting another game. Retain the draft, separate explicit discard from ordinary close, and return focus to the opener. Suggested command: `$impeccable harden`.

## Cognitive load and emotional journey

**Moderate cognitive load: 3/8 checklist failures** — chunking, minimal choices, and progressive disclosure. The issue is the ungrouped 64-title decision surface, rather than the collection’s size itself.

The opening feels welcoming, and a friend’s recommendation is the emotional reward. Unexplained locks interrupt that confidence; on mobile, the reward arrives too far from the selection. Make the monthly state and recommendation response as clear as the shelf is evocative.

## Persona red flags

- **Alex, power user:** locating a known title requires scanning the full index; duplicated Tab stops slow navigation.
- **Sam, keyboard/screen-reader user:** labels and pressed states are strengths, but the duplicate control sequence and silent detail update need attention. No screen-reader session was performed.
- **Casey, distracted mobile user:** selection barely exposes its result, some controls are small, and switching back to browsing can lose a nomination draft.

## Minor observations

The mobile page has no document-wide horizontal overflow; scrolling stays within the shelf rows. “Search IGDB” could describe the task more clearly as “Search for a game.” Validation notifications use the same check icon as successes; distinguish those meanings.

## Questions to consider

What should a friend see first after the draw: the familiar shelf, or a clear invitation to their waiting game? Could contributor identity help narrow the collection before inspection?
