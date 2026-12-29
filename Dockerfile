# syntax=docker/dockerfile:1

# Stufe 1: Arbeitsbereich mit allen Abhängigkeiten, Grundlage für Build und Tests
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json tsconfig.build.json ./
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
COPY packages/media/package.json ./packages/media/
COPY packages/metadata/package.json ./packages/metadata/
COPY packages/jellyfin/package.json ./packages/jellyfin/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/
RUN pnpm install --frozen-lockfile

# Stufe 2: Nur Laufzeit-Abhängigkeiten, ohne Entwicklungswerkzeuge und Oberflächenbibliotheken
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
COPY packages/media/package.json ./packages/media/
COPY packages/metadata/package.json ./packages/metadata/
COPY packages/jellyfin/package.json ./packages/jellyfin/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/
RUN pnpm install --prod --frozen-lockfile --filter "!@sonovavi/web"

# Stufe 3: Server-Pakete und Web-Oberfläche bauen
FROM deps AS build
COPY packages ./packages
RUN pnpm exec tsc -b tsconfig.build.json && \
    pnpm --filter @sonovavi/web build

# Stufe 4: Schlanke Laufzeit mit ffmpeg und Nutzer node
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

# ffmpeg aus Debian bringt Chromaprint (Audio-Fingerabdruck) und libzimg mit.
# VAAPI-Treiber: Mesa für AMD und andere, Intel-Treiber nur auf amd64 (ist frei verfügbar, non-free nicht nötig).
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg ca-certificates mesa-va-drivers && \
    if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
      apt-get install -y --no-install-recommends intel-media-va-driver; \
    fi && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /data /filme /serien /videos /media /mnt && \
    chown -R node:node /app /data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8096 \
    DATA_DIR=/data \
    MEDIA_ROOTS=/filme,/serien,/videos,/media,/mnt

VOLUME ["/data"]

# Node-Module je Paket kopieren: pnpm legt dort Symlinks in node_modules/.pnpm an, die sonst ins Leere zeigen.
# Native Module (better-sqlite3, sharp) liegen so mit den passenden Binärdateien im Image.
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=prod-deps /app/packages/core/node_modules ./packages/core/node_modules
COPY --chown=node:node --from=prod-deps /app/packages/db/node_modules ./packages/db/node_modules
COPY --chown=node:node --from=prod-deps /app/packages/media/node_modules ./packages/media/node_modules
COPY --chown=node:node --from=prod-deps /app/packages/metadata/node_modules ./packages/metadata/node_modules
COPY --chown=node:node --from=prod-deps /app/packages/jellyfin/node_modules ./packages/jellyfin/node_modules
COPY --chown=node:node --from=prod-deps /app/packages/server/node_modules ./packages/server/node_modules
COPY --chown=node:node --from=prod-deps /app/package.json ./package.json

COPY --chown=node:node --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --chown=node:node --from=build /app/packages/core/dist ./packages/core/dist
COPY --chown=node:node --from=build /app/packages/db/package.json ./packages/db/package.json
COPY --chown=node:node --from=build /app/packages/db/dist ./packages/db/dist
COPY --chown=node:node --from=build /app/packages/db/migrations ./packages/db/migrations
COPY --chown=node:node --from=build /app/packages/media/package.json ./packages/media/package.json
COPY --chown=node:node --from=build /app/packages/media/dist ./packages/media/dist
COPY --chown=node:node --from=build /app/packages/metadata/package.json ./packages/metadata/package.json
COPY --chown=node:node --from=build /app/packages/metadata/dist ./packages/metadata/dist
COPY --chown=node:node --from=build /app/packages/jellyfin/package.json ./packages/jellyfin/package.json
COPY --chown=node:node --from=build /app/packages/jellyfin/dist ./packages/jellyfin/dist
COPY --chown=node:node --from=build /app/packages/server/package.json ./packages/server/package.json
COPY --chown=node:node --from=build /app/packages/server/dist ./packages/server/dist
COPY --chown=node:node --from=build /app/packages/server/assets ./packages/server/assets
COPY --chown=node:node --from=build /app/packages/web/dist ./packages/web/dist

USER node
EXPOSE 8096 7359/udp

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '8096') + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/server/dist/bin.js"]
