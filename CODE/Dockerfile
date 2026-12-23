# Frontend - multi-stage build
# Images are pinned by digest: the same commit always builds on the same base. Dependabot proposes newer ones.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder

WORKDIR /app

COPY package*.json .npmrc ./
RUN npm ci

COPY . .

# Vite inlines VITE_* at build time. Railway passes service variables as build
# args; declared ARGs are visible to the RUN below as environment variables.
# Every import.meta.env.VITE_* name in src needs an ARG here, or setting it on
# Railway does nothing. `npm run check:build-args` fails when one is missing.
ARG VITE_API_URL
ARG VITE_FEATURE_ELECTION_DASHBOARD
ARG VITE_RESULTS_PROVIDER_MOCK_ENABLED
ARG VITE_FEATURE_NEW_FRONTEND
ARG VITE_MAP_STYLE_URL
# Monitoring (specs/014-monitoring): Sentry is off until VITE_SENTRY_DSN is set. Release and environment fall back to
# Railway's own build variables (vite.config.ts).
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_RELEASE
ARG VITE_SENTRY_ENVIRONMENT
ARG RAILWAY_GIT_COMMIT_SHA
ARG RAILWAY_ENVIRONMENT_NAME
# Cookieless analytics (Umami), off until VITE_UMAMI_WEBSITE_ID is set.
ARG VITE_UMAMI_WEBSITE_ID
ARG VITE_UMAMI_SCRIPT_URL
ARG VITE_UMAMI_DOMAINS
ARG VITE_FEATURE_DEMOGRAPHICS
ARG VITE_FEATURE_NEWS
ARG VITE_FEATURE_MARKET_HISTORY
ARG VITE_FEATURE_MOVERS
ARG VITE_FEATURE_ECONOMY
ARG VITE_FEATURE_PAST_RESULTS
ARG VITE_FEATURE_SIMULATOR
ARG VITE_FEATURE_ODDS_MAP
ARG VITE_FEATURE_POLLS
ARG VITE_FEATURE_NATIONAL_POLLS
ARG VITE_FEATURE_WAR_ROOM
ARG VITE_RESULTS_LIVE_ENABLED
ARG VITE_FEATURE_LIVE_STREAMS
ARG VITE_FEATURE_COST_OF_LIVING
ARG VITE_FEATURE_EARLY_VOTE
# The 2028 view (docs/plans/phase-2c-implementation.md), on unless "false".
ARG VITE_FEATURE_2028
# The 2028 view's News tab (specs/021-2028-news), off unless "true".
ARG VITE_FEATURE_2028_NEWS
# Sign in with Google before Whitehall opens (specs/015-google-sign-in). The client ID is public.
ARG VITE_FEATURE_ACCOUNTS
ARG VITE_GOOGLE_CLIENT_ID
RUN npm run build

# Serve with nginx
FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8 AS runner

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/templates/default.conf.template
# Fill in only these names, so no other variable can replace part of nginx.conf ($uri, for example).
ENV NGINX_ENVSUBST_FILTER='^(PORT|VITE_API_URL)$'
COPY 15-api-address.envsh /docker-entrypoint.d/

# nginx.conf names the API in its content policy.
ARG VITE_API_URL=http://localhost:3001
ENV VITE_API_URL=$VITE_API_URL

# Railway injects PORT at runtime; default to 80 elsewhere (e.g. docker-compose).
ENV PORT=80
EXPOSE 80

# For Docker and compose. Railway uses its own health check setting.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/healthz" || exit 1

CMD ["nginx", "-g", "daemon off;"]
