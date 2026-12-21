# CSK Bookie

A ticket booking scaffold for Chalmers Sångkör. The working slice reads a published performance from PostgreSQL through Hono and displays it in the React app. The API supports [opt-in local staff sessions](apps/api/README.md#postgresql-and-staff-access) for development and rehearsal.

## Run locally

Use Bun 1.4.3, Node 22.12 or later on the Node 22 line, and Docker Compose v2. Bun manages the workspaces. Node runs Vite, Hey API, and Playwright.

```sh
bun install --frozen-lockfile
cp .env.example .env
docker compose -f deploy/compose.dev.yaml up -d --wait postgres mailpit
bun run db:migrate
bun run db:seed
bun run dev
```

Open [the example performance](http://127.0.0.1:5173/events/winter-concert). The web app goes through Vite's same-origin `/api/` proxy to Hono on port 3000. The API's liveness endpoint is `/api/health`. The seed is local-only and safe to rerun. Set `API_PORT` and `VITE_API_PROXY_TARGET` together when changing the API port.

Ticket emails go to the local [Mailpit inbox](http://127.0.0.1:8025), which shows each QR Ticket PDF. See [Ticket delivery](apps/api/README.md#ticket-delivery).

Open [Scalar API docs](http://127.0.0.1:5173/api/docs) to browse the OpenAPI contract and send requests to the local API.

Use `bun run --cwd apps/api build` or `bun run --cwd apps/web build` to build either app independently. The API bundle starts with `bun apps/api/dist/main.js` and requires `DATABASE_URL`. The Vite build outputs static assets to `apps/web/dist`. Production hosts serve those assets directly and route public documents and API requests to Hono. See the [deployment guide](deploy/README.md).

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

The Swift package reads the same contract through a symlink and regenerates its client at build time. See the [native OpenAPI workflow](apps/ios/README.md#swift-package-and-openapi).

Generate a named migration using `bun run db:generate --name=describe-the-change`. Review and commit the SQL and metadata. Append migrations after they reach any shared environment.

Start the separate local PostgreSQL server before running the database-backed suites.

```sh
docker compose -f deploy/compose.dev.yaml up -d --wait postgres-test
bun run --cwd apps/web playwright install chromium
bun run test:integration
bun run test:e2e
```

The harness reads `TEST_DATABASE_URL` and requires a loopback server with the dedicated control database and role from `.env.example`. Integration and browser invocations each create a unique database, apply committed migrations, load fixtures, and drop that database at teardown. Browser tests launch Hono and Vite and exercise the generated client over HTTP. CI uses PostgreSQL 17, matching the development and production images.

## Project guides

| Guide                                                  | What it covers                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------- |
| [Codebase architecture](docs/codebase-architecture.md) | App boundaries, feature ownership and the public event request  |
| [Code style](docs/code-style.md)                       | Naming, imports, module placement, UI and tests                 |
| [API guide](apps/api/README.md)                        | Hono, Zod and OpenAPI, Drizzle migrations and staff access      |
| [Web guide](apps/web/README.md)                        | Vite, TanStack Router and Query, generated client and shadcn/ui |
| [Native guide](apps/ios/README.md)                     | SwiftUI on iOS and macOS, plus the generated Swift client       |
| [Booking design](docs/booking-design.md)               | Planned booking, payments, check-in and native app              |
| [Deployment](deploy/README.md)                         | Production topology, release preparation and migration          |

## Portainer maintenance

Open a console in `api` in its default working directory. Run `bun cli.ts` for the interactive menu or `bun cli.ts --simple` for numbered choices. Choose Back or Exit to leave. Verify the target against the stack, since the banner uses `BOOKIE_ORIGIN`.

Use `bun cli.ts health` or `bun cli.ts db check` for individual checks (exit 1 on failure). Table access does not prove all migrations ran. See `bun cli.ts db migration-help` for the separate migration job.

## Releases

Change only `VERSION` to declare a release. Review the PR preview before merging.
Ordinary PRs need no release edits. See [releasing](https://github.com/chalmers-choir/.github/blob/main/docs/releasing.md)
and [deployment policy](https://github.com/chalmers-choir/csk-infra/blob/main/docs/deployment-policy.md).

[Archived technical history](docs/release-history.md)
