<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Hosting and database

The user confirmed on 6 October 2026 that The Shelf will be self-hosted using Dokploy.
Use Drizzle ORM over direct PostgreSQL with server-only connections; do not introduce hosted Supabase or Vercel assumptions.
The typed query mappings are in `src/db/schema.ts`; versioned SQL migrations remain authoritative for schema changes, RLS, grants and triggers.
See `docs/DATABASE.md` for setup, migrations, role separation, and deployment.
The runtime connection must not own the schema or bypass row-level security.
Resolve database actor IDs from verified server sessions when connecting member-facing APIs.
