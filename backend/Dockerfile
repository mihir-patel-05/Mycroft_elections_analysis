# Backend API for 2026 Midterms - multi-stage build
# Images are pinned by digest: the same commit always builds on the same base. Dependabot proposes newer ones.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder

WORKDIR /app

# Install dependencies
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci

# Build application
COPY src ./src/
COPY tsconfig.json ./
RUN npm run build

# Keep only what the server runs with. Pruning also removes the generated polls client, so both clients are
# generated again here, at build time, and nothing is written when the container starts.
RUN npm prune --omit=dev && npm run prisma:generate

# Runner stage
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS runner

WORKDIR /app

ENV NODE_ENV=production
EXPOSE 3001

# Copy built app and runtime deps (prisma CLI in node_modules for migrate deploy)
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules/
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/prisma ./prisma/

# The server does not need root. It writes only to .local, where result documents go when no bucket is set.
RUN mkdir -p .local && chown node:node .local
USER node

# For Docker and compose. Railway uses its own health check setting (railway.toml).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3001}/api/health/live" || exit 1

# Migrations are a separate, explicit step (`npm run prisma:deploy`).
CMD ["node", "dist/server.js"]
