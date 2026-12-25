# syntax=docker/dockerfile:1
FROM node:22-slim AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @baun-staj/api build && pnpm --filter @baun-staj/web build

# API: Node + poppler (PDF sayfalarını görüntüye çevirmek için)
FROM base AS api
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/migrations ./apps/api/migrations
COPY --from=build /app/apps/api/assets ./apps/api/assets
COPY --from=build /app/apps/api/package.json ./apps/api/
COPY --from=build /app/config ./config
WORKDIR /app/apps/api
ENV MIGRATIONS_DIR=/app/apps/api/migrations CHECKLIST_PATH=/app/config/kontrol-listesi.yaml KNOWLEDGE_DIR=/app/config/bilgi-tabani STORAGE_DIR=/data/storage
EXPOSE 3000
CMD ["node", "dist/server.js"]

# Web: Caddy statik dosyaları sunar ve /api isteklerini API'ye aktarır
FROM caddy:2-alpine AS web
COPY infra/site.caddy infra/Caddyfile /etc/caddy/
COPY --from=build /app/apps/web/dist /srv

# Web + DuckDNS: 80/443 doluyken HTTPS (docker-compose.duckdns.yml). Yalnız o dosya kullanılınca derlenir.
FROM caddy:2-builder AS caddy-duckdns
RUN xcaddy build --with github.com/caddy-dns/duckdns@v0.5.0

FROM web AS web-duckdns
COPY --from=caddy-duckdns /usr/bin/caddy /usr/bin/caddy
COPY infra/Caddyfile.duckdns /etc/caddy/Caddyfile
