# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Hosting

Self-hosted using Dokploy, confirmed by Connor on 6 October 2026. Use direct PostgreSQL for shared club data and server-only database connections.

## Register

product

## Users

One private group of friends who share games, films and music and take part in a recurring monthly game exchange. Members submit games, join a monthly draw, receive a unique game chosen from another member's submissions, and discuss what they played together.

## Product Purpose

Give a small friend group a warm, memorable room for sharing games, films and music and running a games-style book club. The product should make browsing contributions, revealing monthly assignments, tracking participation, and returning for discussion feel like gathering around a shared bedroom media collection. Success means the monthly ritual is easy to manage and enjoyable enough that members look forward to opening the shelf.

## Brand Personality

Cozy, authentic, and personal. The interface should feel lived-in and affectionate toward physical game collections, with the quiet character of a real bedroom shelf rather than a polished store or competitive gaming platform.

## Anti-references

Avoid neon RGB gaming aesthetics, cyberpunk interfaces, arcade styling, pixel-art overload, exaggerated cartoon visuals, generic SaaS dashboards, and glossy storefront presentation. Do not sacrifice clarity or accessibility for 3D spectacle.

## Design Principles

1. Make the shelf the shared place: the collection is the product's memorable center, not decorative scenery around a dashboard.
2. Turn the monthly draw into a ritual: anticipation, reveal, and discussion should each have a distinct but restrained moment.
3. Preserve the marks of friendship: names, recommendations, history, and small personal details should make the shelf feel owned by this group.
4. Keep essential actions obvious: joining, submitting, drawing, and viewing an assignment must remain simpler than exploring the scene.
5. Offer equal paths through the room: keyboard, touch, screen-reader and reduced-motion use must provide the full workflow.

## Accessibility & Inclusion

Target WCAG 2.2 AA for the standard interface. The 3D room is the only view, so its HTML controls (Find a title, unit buttons, panels) must give semantic structure, keyboard navigation, visible focus states, screen-reader labels, adequate contrast, and touch-friendly controls. Respect `prefers-reduced-motion`, avoid camera movement in reduced-motion mode, tell browsers without WebGL2 how to open the room, and never encode state through color or spatial position alone.
