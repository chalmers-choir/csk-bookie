FROM oven/bun:1.5.0 AS dependencies
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install --frozen-lockfile --filter @csk-bookie/web

FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY --from=dependencies /app ./
COPY VERSION ./
COPY releases releases
COPY releases-organizers releases-organizers
COPY apps/web apps/web
RUN npm run build --workspace @csk-bookie/web

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
ARG APP_VERSION=dev
RUN printf '%s\n' "$APP_VERSION" > /srv/build-version.txt
