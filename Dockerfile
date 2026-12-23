# syntax=docker/dockerfile:1
# AutoSphere API (NestJS + Prisma). Build: docker build -t autosphere-api .
# Run:   docker run --env-file .env -p 5000:5000 autosphere-api

ARG NODE_VERSION=24

# ---- 1. Install every dependency (the build needs the dev tools) ----
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
# openssl: Prisma's migration engine needs it at runtime and on install.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# ---- 2. Generate the Prisma client and compile TypeScript ----
FROM deps AS build
COPY . .
# `prisma generate` reads prisma.config.ts, which wants a URL; it never connects during generate.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run build \
 && npm prune --omit=dev

# ---- 3. Small runtime image ----
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=5000

# Production dependencies only (prisma CLI included, for `migrate deploy`).
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
# The logo used on invoices and in emails.
COPY --chown=node:node assets ./assets
COPY --chown=node:node docker-entrypoint.sh ./

USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Applies pending database migrations, then starts the API.
ENTRYPOINT ["sh", "./docker-entrypoint.sh"]
