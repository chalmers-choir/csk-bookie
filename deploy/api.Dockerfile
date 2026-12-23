FROM oven/bun:1.4.3 AS dependencies
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install --frozen-lockfile

FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY --from=dependencies /app ./
COPY VERSION ./
COPY releases releases
COPY releases-organizers releases-organizers
COPY apps/web apps/web
RUN npm run build --workspace @csk-bookie/web

FROM dependencies AS build
COPY apps/api apps/api
RUN bun run --cwd apps/api build

FROM oven/bun:1.4.3
WORKDIR /app
# The release's version (the shared release workflow passes it), reported on /api/health.
ARG APP_VERSION=dev
ENV NODE_ENV=production
ENV APP_VERSION=${APP_VERSION}
ENV WEB_HTML_FILE=/app/web-index.html
COPY --from=web /app/apps/web/dist/index.html /app/web-index.html
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/tsconfig.base.json ./
COPY --from=build /app/apps/api ./apps/api
WORKDIR /app/apps/api
# Bind runtime reporting to this image even if Compose overrides APP_VERSION.
RUN printf '%s\n' "$APP_VERSION" > /app/build-version.txt
USER bun
ENTRYPOINT ["sh", "-ec", "APP_VERSION=$(cat /app/build-version.txt); export APP_VERSION; exec \"$@\"", "release"]
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["bun", "-e", "const { PORT, API_PORT } = process.env; const r = await fetch(`http://127.0.0.1:${PORT || API_PORT || 3000}/api/health`); if (!r.ok) process.exit(1)"]
CMD ["bun", "dist/main.js"]
