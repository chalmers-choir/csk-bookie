FROM oven/bun:1.4.3 AS build
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install --frozen-lockfile --filter @csk-bookie/api
COPY apps/api apps/api
RUN bun run --cwd apps/api build

FROM oven/bun:1.4.3
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/tsconfig.base.json ./
COPY --from=build /app/apps/api ./apps/api
WORKDIR /app/apps/api
USER bun
EXPOSE 3000
CMD ["bun", "dist/main.js"]
