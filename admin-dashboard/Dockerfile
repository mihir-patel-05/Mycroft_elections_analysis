# Admin Dashboard - multi-stage build
# Images are pinned by digest: the same commit always builds on the same base. Dependabot proposes newer ones.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder

WORKDIR /app

COPY package*.json .npmrc ./
RUN npm ci

COPY . .

# Vite inlines VITE_* at build time. Railway passes service variables as build
# args; declared ARGs are visible to the RUN below as environment variables.
ARG VITE_API_URL
# Without the address the app could not reach the API, so stop here rather than deploy it.
RUN test -n "$VITE_API_URL" || { echo "VITE_API_URL is not set: give the API's public address as a build argument" >&2; exit 1; }
RUN npm run build

# Serve with nginx
FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8 AS runner

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/templates/default.conf.template
# Fill in only these names, so no other variable can replace part of nginx.conf ($uri, for example).
ENV NGINX_ENVSUBST_FILTER='^(PORT|VITE_API_URL)$'
COPY 15-check-api-address.sh /docker-entrypoint.d/

# nginx.conf names the API as the only other site the page may talk to.
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

# Railway injects PORT at runtime; default to 80 elsewhere (e.g. docker-compose).
ENV PORT=80
EXPOSE 80

# For Docker and compose. Railway uses its own health check setting.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/healthz" || exit 1

CMD ["nginx", "-g", "daemon off;"]
