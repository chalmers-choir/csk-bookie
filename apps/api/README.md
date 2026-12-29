# API

The API runs on Bun and uses Hono with `@hono/zod-openapi` for routing, Zod input validation and OpenAPI generation. Drizzle with the postgres.js driver handles PostgreSQL access. Keeping route definitions in one place lets the server validate requests, type its handlers and export the browser contract from the same source.

## Where code goes

| Path                          | Responsibility                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| [src/main.ts](src/main.ts)    | Read server configuration, connect to PostgreSQL, assemble the app and start the listener |
| [src/app.ts](src/app.ts)      | Build the `OpenAPIHono` app, register routes and configure common error handling          |
| [src/features](src/features/) | Feature-owned route contracts, handlers, services and tables                              |
| [src/auth](src/auth/)         | Staff actor and role types, session endpoint and staff identity schema                    |
| [src/db](src/db/)             | Database connection and schema exports used by Drizzle Kit                                |
| [drizzle](drizzle/)           | Committed migration SQL, snapshots and journal                                            |
| [test](test/)                 | Bun unit tests, integration tests and disposable database support                         |

## Add or change an endpoint

1. Define the route in the feature's `contracts.ts` using `createRoute` and the `z` export from `@hono/zod-openapi`. Give it a stable `operationId`. Describe request inputs and status-specific response bodies, including expected errors. OpenAPI path parameters use braces, as in `/api/events/{slug}`.
2. Register it in `routes.ts` with `app.openapi`. Read validated values with `c.req.valid("param")`, `c.req.valid("query")` or `c.req.valid("json")` as appropriate. Call the feature service and return the declared status and payload using `c.json`. App-level validation failures return HTTP 400 with `INVALID_REQUEST`. The common error handler returns HTTP 500 with `INTERNAL_ERROR`.
3. Wire dependencies in `createApp` and the production entry point when needed. The [OpenAPI exporter](scripts/generate-openapi.ts) reads the assembled route metadata without listening or connecting to PostgreSQL. Keep database and server startup in the entry point.
4. Check status codes and response bodies with `app.request()` tests. Follow the [public event route](src/features/events/routes.ts) and its [integration test](test/integration/events/public-event.test.ts) for an example.
5. Regenerate and commit the contract and clients as in [Change the HTTP contract](../../docs/development.md#change-the-http-contract).

## Tables and staff access

Define tables in the owning feature or in auth and re-export them through [src/db/schema.ts](src/db/schema.ts) for Drizzle Kit. [Change the database](../../docs/development.md#change-the-database) has the migration workflow.

The staff resolver reads an opaque session from the same-origin HTTP-only cookie or the `Authorization` bearer header. PostgreSQL stores the token's digest and links it to a Staff Actor and, for Door Staff, a grant for selected Performances; expiry and the grant are checked on every request. Protect an operation with `authorizeStaff` and the role or Performance it needs, and Organizer-only finance routes with `organizerOnly`. Writes that a browser can send cross-site also use the same-origin guard. `GET /api/staff/session` returns the effective role or 401. The [domain guide](../../docs/domain.md#staff-access) describes the sign-in methods.

## Configuration

`DATABASE_URL` is required. `API_HOST` and `PORT` change the listener (default `127.0.0.1:3000`, and port 3102 with `bun run dev`). Each optional feature stays off, with a log line naming what is missing, until all its settings are present. A present but invalid setting stops the API. Event images and posters require S3 storage on deployed stacks; local development may omit storage. [.env.example](../../.env.example) has local values.

The server validates common runtime settings with `@chalmers-choir/runtime` before connecting to the database. Deployed builds require `NODE_ENV=production`, their exact tier-specific `APP_ORIGIN` and a non-empty image version. Local runs use `NODE_ENV=development` with an optional loopback origin; tests set `NODE_ENV=test`. The listener port is a decimal integer from 1 through 65535.

The names follow the [application contract](https://github.com/chalmers-choir/.github/blob/main/docs/application-contract.md#configuration).

| Feature              | Settings                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Event images         | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (all required on deployed stacks)          |
| Ticket mail          | `EMAIL_MODE=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `TICKET_SUPPORT_EMAIL`; `SMTP_USERNAME` and `SMTP_PASSWORD` together |
| Online payments      | `MOLLIE_LIVE_API_KEY`, `MOLLIE_RETURN_ORIGIN` (guest web origin), `MOLLIE_WEBHOOK_ORIGIN` (public API origin)                  |
| Organizer demo       | `MOLLIE_TEST_API_KEY`, with the same origins                                                                                   |
| Hub sign-in, website | See [deploy](../../deploy/README.md)                                                                                           |
| Public rate limits   | On by default; `PUBLIC_RATE_LIMITS=off` turns them off                                                                         |
| Retention            | `CHECKOUT_CONTACT_RETENTION_DAYS` (30), `GUEST_DATA_RETENTION_DAYS` (30)                                                       |
| Local staff sign-in  | `BOOKIE_LOCAL_STAFF_SIGN_IN=true` with `NODE_ENV=development`, which `bun run dev` sets                                        |

Mollie origins have no path, credentials or query string, and live checkout needs HTTPS and the production deployment. The [shared sender](https://github.com/chalmers-choir/csk-shared/tree/main/packages/mail) requires TLS. For local Mailpit, add `SMTP_TLS=plaintext` to existing local settings on port 1025. Incomplete SMTP settings stop startup in smtp mode. With `EMAIL_MODE=log` (the default) or without a support address, deliveries stay queued.

Ticket PDFs use the built-in Helvetica font, which covers Swedish and Western European text; other characters such as emoji print as `?`.

## Develop and test

Follow the [root setup](../../README.md#run-it-locally). `GET /api/health` answers 200 when the API and its database are up and 503 when the database is not, and `GET /api/events/winter-concert` checks the seeded read. From the repo root, run `bun run test:unit`, `bun run test:integration` or `bun run --cwd apps/api build`; the [development guide](../../docs/development.md#database-tests) covers the test database. The bundle starts with `bun apps/api/dist/main.js`.

[Hono OpenAPI integration](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) · [Drizzle migrations](https://orm.drizzle.team/docs/migrations)
