# UI presentation audit

Audited 6 October 2026, before the presentation changes. References below identify the original source lines. Routes, data, persistence, draw rules, event handlers and reveal timing were outside scope.

## Findings and resolutions

| Finding | Original file and lines | Resolution |
| --- | --- | --- |
| Three generic page slogans and three rhythmic subtitles | `src/components/club-shell.tsx:35–36` | Replaced titles with destination names; deleted subtitles. |
| Two footer slogans and decorative controller icon | `src/components/club-shell.tsx:52`; `src/app/login/page.tsx:45` | One factual product description. |
| Decorative uppercase shelf note, slogan and taped-paper treatment | `src/components/shelf-page.tsx:143`; `src/app/globals.css:131–134` | Deleted. |
| Form eyebrow, vague heading and filler sentence | `src/components/shelf-page.tsx:150–151` | Deleted eyebrow; named the task. Kept nomination limit and draft retention, including its reload limit. |
| Selected-game eyebrow and decorative dot | `src/components/shelf-page.tsx:163` | Deleted. |
| Revealed-game eyebrow | `src/components/month-page.tsx:56` | Moved month information into metadata below the title. |
| Monthly reminder slogan and rhythmic subtitle | `src/components/shelf-page.tsx:172` | Factual month heading; deleted subtitle. |
| Both monthly introductory slogans | `src/components/month-page.tsx:51` | Kept the year as plain date text; deleted slogans. |
| Three-step numbered explainer, check icons, vague stage names | `src/components/month-page.tsx:52`; `src/app/globals.css:212–217` | Plain status rows preserve participation, draw and reveal state, nomination limit and draw instructions. |
| Both draw headings and padded explanatory copy | `src/components/month-page.tsx:54` | Concrete task names; retained assignment and local-storage information. |
| Mystery-box slogan and reveal filler | `src/components/month-page.tsx:55`; `src/app/globals.css:247–248` | Deleted decorative box; stated saved assignment and reveal action. |
| Three reveal status slogans, both heading variants and both footer slogans | `src/components/monthly-reveal.tsx:68,71,76` | Concrete reveal status and month heading; deleted footer. |
| Vague people heading and repeated demo introduction | `src/components/people-page.tsx:11` | Removed duplicate heading; concise sample-data disclosure. |
| Unverified invitation/shared-shelf roadmap claim | `src/components/people-page.tsx:11` | Removed the claim. |
| Login slogan, introductory filler, obvious password explanation and decorative caption | `src/app/login/page.tsx:25–28,42` | Task heading and a factual monthly-swap description; deleted redundant explanation and caption. |
| Browser-title slogan | `src/app/layout.tsx:9–10` | Factual product title and description. |
| Obvious search instructions and padded result status | `src/components/game-search.tsx:21,34` | Concise result count; kept manual-entry alternative and autofill feedback. |
| Repeated recommendation placeholder | `src/components/shelf-page.tsx:158` | Deleted; persistent label remains. |
| Repeated browse result count | `src/components/shelf-page.tsx:137–138` | Count remains in the summary; retained keyboard instruction and no-results recovery. |
| Three-part playthrough placeholder | `src/components/month-page.tsx:57` | One direct question. |
| “No X. No Y.” rules construction and repeated final claim | `src/components/month-page.tsx:59` | Plain rules preserve platform compatibility, other-member assignment and unique games/contributors. |
| Icons beside already explicit text controls | `src/components/club-shell.tsx:30,37–39,48,52`; `src/components/shelf-page.tsx:132–134,144,146,159,172`; `src/components/month-page.tsx:54–57,59`; `src/components/monthly-reveal.tsx:74,81–83`; `src/components/people-page.tsx:11`; `src/app/login/page.tsx:29,45` | Removed. Kept icon-only close/dismiss controls, Google's real identity mark and meaningful cover fallbacks. |
| Brand icon tile and monthly reminder icon block | `src/components/club-shell.tsx:26`; `src/app/login/page.tsx:22`; `src/components/shelf-page.tsx:172`; `src/app/globals.css:72,174` | Deleted; existing wordmark remains. |
| Decorative preview, title-index, room, panel and nomination dots | `src/components/club-shell.tsx:44`; `src/components/shelf-page.tsx:139,146,163,168` | Deleted; explicit state text remains. |
| Repeated 12px panel rounding and nested monthly/shelf surfaces | `src/app/globals.css:16,130,150,173,206,234` | Common 6px interface radius; flat monthly and rules sections; unboxed reminder. |
| Game-count badge, boxed month stamp and selected-view shadow | `src/app/globals.css:101,104,208–209` | Plain count/date, flat selected control. Actual participation badges remain. |
| Centred reveal instructions/actions and mobile assignment artwork | `src/app/globals.css:239,246,373` | Left aligned. Shelf objects and progress remain centred. |
| Tooltip repeats enabled 3D label | `src/components/shelf-page.tsx:133` | Removed enabled tooltip; kept disabled-state explanations. |
| Floating toast repeats visible join/add/note/reset/remove/undo results | `src/components/club-shell.tsx:38,50`; `src/components/shelf-page.tsx:82`; `src/components/month-page.tsx:57,59`; `src/components/club-provider.tsx:84,104`; `src/app/globals.css:271–274` | Shared feedback rendered inline without floating card, shadow or decorative icon. Existing triggers, dismiss action, validation messages and live announcements remain. |
| Decorative loading icon and padded loading copy | `src/components/scene-loading.tsx:6–7` | Plain loading status and real progress bar. |

## Flagged data, unchanged

- `src/lib/club.ts:31–36`: four seeded member profiles. Sample identities, platforms and attribution require actual member data before production use.
- `src/lib/club.ts:38–88`: eight seeded games with illustrative playtimes, platform lists and attributed recommendations. Recommendation notes occur at lines 43, 49, 55, 61, 67, 73, 79 and 85.
- `src/lib/demo-catalog.ts:4–341`: 56 additional seeded games. Each six-line record contains title/attribution, artwork/platforms, playtime and recommendation text; notes run from line 9 through line 339 in six-line increments.

These are demo records, not verified member contributions. They were not rewritten or replaced. The UI retains explicit sample-data and device-local-storage disclosures. No fake testimonials, usage statistics or invented brand logos were found.

## Deliberate exceptions

- Existing Fraunces headings and DM Sans controls already establish a serif/sans hierarchy. The detector's font-popularity warning alone did not justify replacing the product's typography.
- Case-edge borders, shelf-edge highlights and object shadows describe physical game cases and walnut planks, not generic decorated cards.
- Cover-backed gradients and text shadow protect printed recommendation contrast; they are not decorative background gradients.
- Hover movement belongs to clickable game cases. Loading animation tracks actual loading; monthly reveal animation presents an already-saved result. Both reduced-motion paths remain.
- Participation badges carry actual state. Account tooltip includes signed-in identity/email rather than merely repeating a label.

## Patterns absent

No listed marketing buzzwords, em-dash tics, title-case controls, cheerful empty states, emoji, AI/smart/magic labels, fake usage statistics/logos, neon gradients, glowing blobs, glassmorphism, grid textures, glowing borders, pulsing fake-live indicators, generic feature-card grids, checkmark feature lists, scroll entrances, noninteractive hover lifts, repeated primary/secondary CTA pairs, social-login separators or nonexistent shortcut badges were found.

## Verification

- Production build and TypeScript passed.
- All 20 unit tests passed.
- All 26 selected browser tests passed across the initial run and the rerun of five outdated copy assertions after updating them. Coverage includes submission, draft retention, Undo, routes/history, keyboard focus, draw persistence, 3D inspection, reveal/skip, reduced motion and narrow-screen readability.
- Screenshots and overflow measurements were captured for all four routes at 1440px, 390px and 320px; none had document overflow. Visual inspection covered the desktop monthly view, phone shelf and narrow login, followed by the desktop 3D shelf and phone submission form.
- UI event-handler ASTs match the saved originals when copy strings are excluded. No event-handler behavior was changed.
