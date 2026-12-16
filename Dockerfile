FROM node:24-bookworm-slim AS base
COPY --from=oven/bun:1.3.5 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

FROM base AS build
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build

FROM base AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && rm -rf /root/.bun/install/cache
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/next.config.js ./next.config.js
COPY --chown=node:node scripts/database ./scripts/database
# The catalogue-cover backfill (bun run db:store-covers) shares the app's download and storage code.
COPY --chown=node:node src/lib/artwork.ts src/lib/remote-cover.ts ./src/lib/
COPY --chown=node:node src/server/artwork-store.ts ./src/server/
COPY --chown=node:node db ./db
# Mount point for the artwork volume; a new named volume inherits this ownership.
RUN mkdir -p /app/data/artwork && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["bun", "run", "start"]
