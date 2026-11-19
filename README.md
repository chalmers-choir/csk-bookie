# CSK Bookie

A ticket booking scaffold for Chalmers Sångkör. The working slice reads a published performance from PostgreSQL through Hono and displays it in the React app. Staff navigation is wired to the session boundary and access stays closed until CSK Hub sign-in is configured.

## Run locally

Use Bun 1.4.3, Node 22.12 or later on the Node 22 line, and Docker Compose v2. Bun manages the workspaces. Node runs Vite, Hey API, and Playwright.

```sh
bun install --frozen-lockfile
cp .env.example .env
docker compose -f deploy/compose.dev.yaml up -d --wait postgres
bun run db:migrate
bun run db:seed
bun run dev
```

Open [the example performance](http://127.0.0.1:5173/events/winter-concert). The web app goes through Vite's same-origin `/api/` proxy to Hono on port 3000. The API's liveness endpoint is `/api/health`. The seed is local-only and safe to rerun. Set `API_PORT` and `VITE_API_PROXY_TARGET` together when changing the API port.

Use `bun run --cwd apps/api build` or `bun run --cwd apps/web build` to build either app independently. The API bundle starts with `bun apps/api/dist/main.js` and requires `DATABASE_URL`. The Vite build outputs static assets to `apps/web/dist`. Any static host serving the web build needs the reverse-proxy and SPA fallback rules in [deploy/Caddyfile](deploy/Caddyfile).

## Development checks

```sh
bun run format:check
bun run lint
bun run typecheck
bun run test:unit
bun run db:check
bun run build
```

After changing an HTTP contract, run `bun run generate:api` and commit both [the spec](contracts/openapi.json) and [the browser SDK](apps/web/src/api/generated/). The exporter reads route metadata from the assembled app without listening on a port or connecting to PostgreSQL. OpenAPI 3.0.3 is supported by the pinned Hono exporter and Hey API generator. CI uses `bun run check:generated` on a clean checkout to detect changes, including added and deleted files. The web type check covers the generated SDK and its callers.

Generate a named migration using `bun run db:generate --name=describe-the-change`. Review and commit the SQL and metadata. Append migrations after they reach any shared environment.

Start the separate local PostgreSQL server before running the database-backed suites.

```sh
docker compose -f deploy/compose.dev.yaml up -d --wait postgres-test
bun run --cwd apps/web playwright install chromium
bun run test:integration
bun run test:e2e
```

The harness reads `TEST_DATABASE_URL` and requires a loopback server with the dedicated control database and role from `.env.example`. Integration and browser invocations each create a unique database, apply committed migrations, load fixtures, and drop that database at teardown. Browser tests launch Hono and Vite and exercise the generated client over HTTP. CI uses PostgreSQL 17, matching the development and production images.

## Architecture

Both apps use `~/` to import from their own `src` directory. Use relative imports for sibling files.

- The API owns validation, public projections, staff actor resolution, authorization and database transactions. Hono routes validate inputs and delegate to feature services. Drizzle tables live with their owning feature and are re-exported for migrations.
- The web app uses code-based TanStack Router routes and keeps TanStack Query calls near each feature screen. It imports the generated fetch SDK for HTTP.
- Each event is one bookable performance with its own capacity, booking window and door list. Each guest booking snapshots the currency and per-place price. Its ticket rows determine quantity and each ticket carries a stable, opaque scan code. Event reads project only public performance fields.
- The API's `ResolveStaffActor` boundary is where Better Auth will read and verify a same-origin HttpOnly session. Map the verified CSK Hub issuer and subject to a local staff actor and resolve the current role server-side for each protected operation. Hub provider configuration and role provisioning await integration. The web route guard controls navigation. Hono must enforce the role policy on every protected operation.

See [the booking design notes](docs/booking-design.md) for planned transactions, staff permissions, online payment and iOS. See [the deployment guide](deploy/README.md) for release preparation and migration.

## Web UI

The web app uses shadcn/ui with the Base UI Luma style and the CSK palette in `apps/web/src/styles.css`. Keep reusable primitives in `apps/web/src/shared/ui` and import them through `~/shared/ui`. Keep event, booking and check-in screens and their workflow logic in their feature folders.

Run the shadcn CLI from the web workspace to add a primitive. Its `components.json` points to the shared UI folder.

```sh
cd apps/web
bunx shadcn@4.23.0 add input
```
