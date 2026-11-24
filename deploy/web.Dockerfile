# syntax=docker/dockerfile:1
# Istemci: Vite build imajda, servis Caddy (statik + /ws ve /api ters vekil)
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY client ./client
# Public Application ID (sir degil); deploy/.env'den derleme argumani olarak gelir
ARG VITE_DISCORD_CLIENT_ID
RUN test -n "$VITE_DISCORD_CLIENT_ID" \
 && VITE_DISCORD_CLIENT_ID="$VITE_DISCORD_CLIENT_ID" npx vite build --config client/vite.config.js

FROM caddy:2-alpine
# 8080 ayricaliksiz port: dosya yetkisini kaldir (cap_drop ALL ile execve dusmesin)
RUN apk add --no-cache libcap && setcap -r /usr/bin/caddy 2>/dev/null || true; apk del libcap >/dev/null 2>&1 || true
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/client/dist /srv
