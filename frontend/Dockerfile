# COMPUTER_VIEWER=off builds a chat-only dashboard without the desktop image (the desktop viewer shows "unavailable").
# With the default (on), the pinned Selkies browser client is copied from the approved desktop image.
ARG COMPUTER_VIEWER=on
ARG SELKIES_SOURCE_IMAGE=agent-swarm-default:stage2
FROM node:22-bookworm-slim AS base
COPY --from=oven/bun:1.3.14 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json
RUN bun install --frozen-lockfile --network-concurrency=8
COPY tsconfig.base.json ./
COPY frontend frontend
WORKDIR /app/frontend

FROM base AS development
EXPOSE 5173
# Inside the dev container only (reached through caddy-dev on loopback); on a host, dev listens on 127.0.0.1.
CMD ["bun", "run", "dev:container"]

FROM base AS build
ARG VITE_COMPUTER_PORTAL_FREE=false
ENV VITE_COMPUTER_PORTAL_FREE=$VITE_COMPUTER_PORTAL_FREE
RUN bun run build

# Keep the pinned browser-client adaptation independent of app source changes
# so both package extraction and the audited HTTP/JPEG patch cache separately.
FROM ${SELKIES_SOURCE_IMAGE} AS selkies-source
FROM node:22-bookworm-slim AS trusted-selkies-client-on
COPY --from=selkies-source /opt/selkies/lib/python3.12/site-packages/selkies/selkies_web /srv/selkies
COPY scripts/patch-selkies-http-client.mjs /tmp/patch-selkies-http-client.mjs
RUN node /tmp/patch-selkies-http-client.mjs /srv/selkies

FROM node:22-bookworm-slim AS trusted-selkies-client-off
RUN mkdir -p /srv/selkies

FROM trusted-selkies-client-${COMPUTER_VIEWER} AS trusted-selkies-client

# Caddy is rebuilt from source so its Go dependencies can be raised past the release binary's: x/net v0.64.0
# (CVE-2026-97044 IDNA length and CVE-2026-97047 HTTP/2 trailer DoS), klauspost/compress v1.20.2 (CVE-2026-116591,
# zstd DoS) and go-jose v4.1.6 (CVE-2026-116587, JWK RSA parameter DoS). The builder image's toolchain is at least
# Go 1.27.5 (the December 2026 net/http, mime, IDNA and crypto/tls fixes). Bump the pins together and re-run
# `govulncheck -mode=binary` (or the vulnerability scan) on the result.
FROM caddy:2.11.9-builder-alpine@sha256:9b3b78b3c3217d80a9c3b1ed0bef225f88a08b13b6ab49d2acb9c25236ce2d8b AS caddy-build
RUN xcaddy build v2.11.9 --replace golang.org/x/net=golang.org/x/net@v0.64.0 \
  --replace github.com/klauspost/compress=github.com/klauspost/compress@v1.20.2 \
  --replace github.com/go-jose/go-jose/v4=github.com/go-jose/go-jose/v4@v4.1.6 --output /usr/bin/caddy

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS production
# Alpine's security updates land long before the next Caddy image (brotli, busybox, curl, OpenSSL): take them now.
RUN apk upgrade --no-cache
COPY --from=caddy-build /usr/bin/caddy /usr/bin/caddy
COPY frontend/Caddyfile /etc/caddy/Caddyfile
COPY frontend/Caddyfile.computers /etc/caddy/ComputerRoutes
COPY --from=build /app/frontend/dist /srv
# Runtime guest sudo cannot edit this immutable client copy. Update the pinned
# Selkies version, hashes, and trusted wrapper together on upstream upgrades.
COPY --from=trusted-selkies-client /srv/selkies /srv/selkies
# The commit this image was built from (scripts/compose.sh). At start it is handed to the backend through the shared
# versions volume, so a frontend-only update is announced too (docs/notifications.md).
ARG APP_VERSION=dev
ARG APP_SUMMARY=
RUN printf '{"version":"%s","summary":"%s"}\n' "$APP_VERSION" "$(printf '%s' "$APP_SUMMARY" | sed 's/["\\]//g')" > /etc/caddy/version.json
CMD ["sh", "-c", "cp /etc/caddy/version.json /versions/frontend.json 2>/dev/null || true; exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]
EXPOSE 80 443
