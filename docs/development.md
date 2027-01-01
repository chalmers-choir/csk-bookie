# Development

Start with [Run it locally](../README.md#run-it-locally). This guide covers what comes next. The [API](../apps/api/README.md), [web](../apps/web/README.md) and [native](../apps/ios/README.md) guides cover each app's internals.

## Sign in as staff locally

`.env.example` turns on local sign-in with `BOOKIE_LOCAL_STAFF_SIGN_IN=true`, so the [staff sign-in page](http://127.0.0.1:5174/staff) offers:

- **Sign in as Organizer**, who can do everything.
- **Sign in as Door Staff**, who works at the door of `winter-concert`.
- **Sign in as ordinary member**, which shows what a CSK Hub account without access to Bookie sees. Nobody is signed in.

`bun run dev` creates the first two with `bun run db:seed`. If your `.env` is older, add the setting and restart. It works only with `NODE_ENV=development`, which `bun run dev` and `bun run db:seed` set, and the API refuses to start with it unless `DATABASE_URL` is the local database. Keep this mode on loopback or a trusted rehearsal network. Volunteer sign-in codes work in the same mode; CSK Hub sign-in needs the settings in the [deploy guide](../deploy/README.md#enable-csk-hub-sign-in).

## Demo data

`bun run db:seed:demo` adds an event three weeks ahead with performances and bookings to the database in `DATABASE_URL`. If the demo event already exists, it is left alone. The command needs `ENVIRONMENT=development`, which `.env.example` sets, and refuses a database that has any event besides the demo event and `winter-concert`. Shared dev runs the same command in the API image after a [reset](https://github.com/chalmers-choir/csk-infra/blob/main/docs/dev.md).

## Checks

The [shared CI](https://github.com/chalmers-choir/.github/blob/main/docs/continuous-integration.md) runs these and the [database tests](#database-tests) on every pull request, and again on `main` before a release is published. CI does not check the native app: after changing `apps/ios` or the contract, run the [native checks](../apps/ios/README.md#test-and-format) locally.

```sh
bun run format:check
bun run lint
bun run typecheck
bun run test:unit
bun run db:check
bun run check:generated
bun run build
```

`bun run format` fixes formatting. `check:generated` regenerates the contract and the browser SDK and fails if they differ from what is committed.

## Database tests

Integration and browser tests need the separate test PostgreSQL server:

```sh
docker compose -f deploy/compose.dev.yaml up -d --wait postgres-test
bun run --cwd apps/web playwright install chromium
bun run test:integration
bun run test:e2e
```

The harness reads `TEST_DATABASE_URL` and refuses anything but a server on this machine. `.env.example` names the one that Compose starts. Each run creates a unique database, applies the committed migrations, loads fixtures and drops the database at teardown. Browser tests build the web app, start Hono and exercise the generated client over HTTP. Up to four run at once, each Playwright worker with a server and database of its own, so a test can't rely on data from another test. CI splits the browser journeys across two separate runners. They sign in with the development fixtures, so `test:e2e` makes a development build. CI uses PostgreSQL 17, like production.

## Storage tests

The database and browser tests inject in-memory object storage while exercising the same
managed file lifecycle. Run the image and website integration tests with a disposable,
loopback Garage node as well; the storage CI job does this on each pull request.

Put Garage 2.6.0 on PATH, set the local `TEST_DATABASE_URL`, and run from `apps/api`:

```sh
python3 /path/to/csk-infra/scripts/garage-test.py env TEST_IMAGE_GARAGE=1 bun test test/integration/event-images test/integration/website
```

The wrapper provisions two isolated buckets and keys and removes them on exit. Never use
deployed credentials. For manual local uploads, configure all five `S3_*` settings against a
local Garage instance and scoped bucket. With none set, local Bookie runs without media routes.

## Change the HTTP contract

The API's route definitions are the single source of the contract. Hey API needs the TypeScript 6 JavaScript compiler API, so the generator uses a separate frozen lockfile at `tools/openapi-client` while the applications use TypeScript 7. The generation command installs those dependencies automatically. After changing a route:

1. Run `bun run generate:api`. It exports [contracts/openapi.json](../contracts/openapi.json) (OpenAPI 3.0.3) from the assembled app, without listening or connecting to PostgreSQL, and regenerates the [browser SDK](../apps/web/src/api/generated/).
2. Run `bun run typecheck`. The web check covers the SDK and its callers.
3. Build the native app or run its package tests. The Swift package reads the same contract through a symlink and regenerates its client at build time.
4. Commit the contract and the SDK with the change. Keep `operationId`s stable, because they name the SDK functions.

[Add or change an endpoint](../apps/api/README.md#add-or-change-an-endpoint) has the route-level steps.

## Change the database

Define tables in the owning feature and re-export them from [src/db/schema.ts](../apps/api/src/db/schema.ts). Then:

```sh
bun run db:generate --name=describe-the-change
bun run db:migrate
```

Review the SQL and commit it with its snapshot. Never edit a migration that has reached a shared environment; append a new one. Keep migrations compatible with the API version that is still serving while they run.

## Code style

Oxfmt formats and Oxlint lints, with React rules for the web app, on the root TypeScript baseline.

- **Imports.** Use `~/` across features or layers in one app and relative imports for siblings. Use `import type` for type-only imports.
- **Names.** Kebab-case for TypeScript files and directories, PascalCase for components and their files. Keep tool-defined names (entry points, configs, shadcn primitives, generated files). Name functions by behaviour and data, such as `findPublishedEvent`, and document invariants a signature cannot show.
- **Placement.** Keep code with the feature that owns the behaviour. Move it to shared code only for an established common purpose. Wire dependencies in the composition layer (`createApp`, `runtime.ts`).
- **API boundary.** Derive request and response types from the route schema, select public fields explicitly, return the declared status with a stable error code, and use the [terms in the glossary](../GLOSSARY.md).
- **Web.** Call the API through the generated SDK. Keep query keys and result handling near the screen and render loading, unavailable and failure states. Use the shadcn primitives, semantic HTML, accessible names and visible focus.
- **Tests.** Bun unit tests for pure rules; real PostgreSQL and `app.request()` for database and HTTP behaviour, under `apps/api/test/unit` and `apps/api/test/integration`. Playwright in `apps/web/e2e` for browser journeys, with role and name locators. Give races independent connections. Name tests by the observable outcome.

## Releases

Ordinary PRs need no release edits. To release, follow [CSK's release guide](https://github.com/chalmers-choir/.github/blob/main/docs/releasing.md): change `VERSION`, and add the announcement for staff in the same PR as described in the [web guide](../apps/web/README.md#staff-release-notes). If staff won't notice the release, a reviewer can exempt it with the label `skip-whats-new`. The Release check validates both and previews them.

After the merge, the shared workflow publishes the images and the GitHub Release once the checks pass, and csk-infra deploys them ([deployment policy](https://github.com/chalmers-choir/csk-infra/blob/main/docs/deployment-policy.md)).

Maintainers with write access can deploy a trusted PR to [shared dev](https://github.com/chalmers-choir/.github/blob/main/docs/shared-dev.md) with a `/deploy` comment, and `main` or the latest stable release from Actions.
