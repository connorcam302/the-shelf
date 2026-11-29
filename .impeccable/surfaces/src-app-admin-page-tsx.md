---
version: 1
slug: "src-app-admin-page-tsx"
primary_target: "src/app/admin/page.tsx"
related_targets: ["src/components/admin-panel.tsx","src/app/globals.css","src/lib/auth/admin.ts"]
---

# Club operations desk

Mode: Operate. Build path: code. Selected concept: Operations desk from decision round 031a6221.

## Direction contract

THESIS: Club administration is an exception-handling job: show the few things that block the next round, then keep member, access, and round controls within one move.

OWN-WORLD: The existing warm paper, forest green, walnut, and restrained serif world becomes a quieter back-office desk. It must still feel like The Shelf, but denser, more explicit, and less theatrical than the member-facing room.

STORY: An authorized administrator arrives at a concise attention queue, confirms club and current-round health, links signed-in accounts to members, maintains roles and platforms, and prepares the next round without using shell commands.

FIRST VIEWPORT: A slim branded admin rail, an operational summary with the current club and round, and a short attention queue. Member and access management follows immediately in a compact registry; round creation and readiness sit beside it on wide screens and stack on small screens.

FORM: Seed 6bddffc6, dealt candidate 6, corroborated the selected Operations desk. A desktop operations desk has three persistent sections: Overview, People, and Rounds. Tables remain semantic and readable; editing happens in compact drawers or inline forms, never hidden hover controls. Status uses text plus restrained color. Mobile collapses the rail into a top navigation strip and turns dense rows into labeled cards.

PERMISSION BOUNDARY: The surface is inaccessible without a verified server session whose stable Google subject is present in the owner-managed admin allowlist. The restricted runtime role can call only narrow security-definer admin procedures; each one re-verifies the live session token and the allowlist inside PostgreSQL before touching protected data. Admin identity is always derived from the server session and never accepted from client input. The panel cannot grant admin access to itself.

FINISH: unreviewed and undocumented is unfinished; this build ends with responsive screenshots, a finish review, correction pass, and refreshed design documentation.
