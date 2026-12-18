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
5. From the repo root, run `bun run generate:api` and `bun run typecheck`. Include the OpenAPI 3.0.3 spec and the regenerated web SDK in the same change. Keep operation IDs stable because they name exported SDK functions.

## PostgreSQL and staff access

Define tables in the owning feature or in auth, and re-export the tables and enums through [src/db/schema.ts](src/db/schema.ts) for Drizzle Kit. For a schema change, run `bun run db:generate --name=describe-the-change` from the root. Review the SQL and commit it with the migration metadata. Append a new migration once a migration has been applied to a shared environment. Apply migrations locally with `bun run db:migrate` and keep development data in the seed.

The staff resolver reads an opaque session from the same-origin HTTP-only cookie or the Authorization bearer header. PostgreSQL stores the token digest and links the session to a stable Staff Actor and, for Door Staff, an Event grant. The resolver checks session expiry and the current grant on each request. Use `authorizeStaff` with the required role or Event for protected operations. `GET /api/staff/session` continues to return the effective role or a 401.

Enable the seeded identities on the local development database by running both commands from the repo root.

```sh
NODE_ENV=development BOOKIE_LOCAL_STAFF_SIGN_IN=true bun run db:seed
NODE_ENV=development BOOKIE_LOCAL_STAFF_SIGN_IN=true bun run dev
```

With this opt-in, `POST /api/staff/dev/sign-in` accepts a JSON body with role `organizer` or `door` and transport `cookie` or `bearer`. Seeded sessions last 24 hours. The Door Staff grant is for the `winter-concert` Event. Keep this mode on loopback or the trusted rehearsal network. The server omits the route and resolver by default. PostgreSQL integration and Playwright use disposable databases to exercise the same session path.

### Volunteer sign-in codes

The same opt-in enables named Door Staff grants for volunteers without a Hub account.

- **Issue** An Organizer calls `POST /api/staff/door-staff-grants` with an Event and a display name. Bookie creates a Staff Actor and a grant for that Event and returns a 16-character Volunteer sign-in code such as `K7QM-2XRP-9DTW-HC4N`. The code appears only in this response and in a rotation response. PostgreSQL stores its SHA-256 digest. The grant's cutoff is fixed at the Event's scheduled start plus six hours. Issuance after the cutoff returns 409.
- **Sign in** `POST /api/staff/sign-in` takes the code, with any case and separators, and a `cookie` or `bearer` transport. Each grant has one session. A new sign-in on web or iPhone ends the previous one. `POST /api/staff/sign-out` ends the current session, and the code stays usable. The code and session stop working at the cutoff.
- **Rotate and revoke** `POST /api/staff/door-staff-grants/{grantId}/rotate` replaces the code and ends the session. The grant, cutoff and Staff Actor stay the same. Rotation is rejected for revoked or expired grants. `.../revoke` ends the session and rejects the next request. Payments and check-ins keep their Staff Actor. `GET /api/staff/door-staff-grants?eventId=` lists an Event's grants without codes.
- **Limits** Sign-in, rotation and revocation lock the grant row, so concurrent requests leave at most one session. `hono-rate-limiter` allows 10 failed sign-ins per client address in 10 minutes and then returns 429 with `Retry-After`. Its counters live in memory, so they reset on restart and assume one API process. Requests through the Vite proxy share the proxy's address.

## Mollie checkout

Apply the database migration. Both payment modes are optional. Set these variables on the server only.

- `MOLLIE_TEST_API_KEY` enables the Organizer-only Spring concert simulation under **Staff → Online payments**. Test outcomes use separate records and never issue Tickets.
- `MOLLIE_LIVE_API_KEY` enables real checkout for published ticketed SEK Events whose Organizer has selected **Accept online payments with Mollie**. Existing and new Events default to off. Door reservations are independent.
- `MOLLIE_RETURN_ORIGIN` is the guest web origin. Use HTTPS for live checkout.
- `MOLLIE_WEBHOOK_ORIGIN` is the public HTTPS API origin. Forward POST requests under both `/api/mollie/webhook/` and `/api/mollie/demo/`. Use origins without paths, credentials or query strings.

Read [Mollie's payment flow](https://docs.mollie.com/docs/accepting-payments) and the [rollout checklist](../../docs/production-review.md). Organizers can refresh pending or expired attempts. The amount shown is the expected order total. For a paid exception, verify the actual amount and payment ID in Mollie before deciding on a refund. Bookie does not initiate refunds.

## Ticket delivery

A Booking commits with a queued initial delivery. After the commit, a worker in the API process sends one email in the Booking's saved language to the Booking contact. The email attaches one printable PDF per Ticket. Each PDF shows the Ticket number, such as Ticket 2 of 4, the stored Event details and the Booking reference. Its QR code contains only the Ticket's scan code.

- **Claims** A worker claims a due delivery with `FOR UPDATE SKIP LOCKED` and a two-minute lease, so concurrent workers never send it together. If a worker stops mid-send, the lease expires and the next pass retries it. The guest may then receive a duplicate email with the same Tickets.
- **Retries** Network faults, timeouts and SMTP 4xx replies are retried after 30 s, 1, 2, 4 and 8 minutes. Authentication failures, SMTP 5xx replies and rendering failures are definitive. A definitive failure, or a sixth failed attempt, marks the delivery as needing attention. Only a sanitized error category is stored and returned.
- **Status** `queued` waits for a send or a retry. `accepted` records the mail service's acknowledgement and does not prove the message reached the inbox. `needs_attention` asks an Organizer to check the address and resend.
- **Resend** `POST /api/staff/bookings/{bookingId}/ticket-delivery/resend` queues the original Tickets and language for the saved address and records the Organizer. While any delivery for the Booking is queued, the request returns 200 and queues nothing new. `GET /api/staff/bookings/{bookingId}/ticket-delivery` returns the saved recipient and every delivery. Both operations are Organizer-only. A failed delivery never changes the Booking.

The worker starts when `SMTP_SERVER` and `SMTP_PORT` are set, and also requires `TICKET_MAIL_FROM` and `TICKET_SUPPORT_EMAIL`. Set `SMTP_USERNAME` and `SMTP_PASSWORD` together for authenticated SMTP. Gmail uses `smtp.gmail.com`, port `587`, the full account email, and a Google app password; port `465` uses implicit TLS. The support address is the Reply-To and appears in the email and on every Ticket. Without SMTP configured, deliveries stay queued and are sent once mail is configured. Locally, [.env.example](../../.env.example) points SMTP at the Mailpit service in [compose.dev.yaml](../../deploy/compose.dev.yaml), which accepts unauthenticated SMTP on port `1025`. Open [the Mailpit inbox](http://127.0.0.1:8025) to view each message and its PDFs. Production SMTP through CSK-managed Gmail is part of the [live rollout](https://github.com/chalmers-choir/csk-bookie/issues/16).

On Vercel, the API schedules a delivery pass with `waitUntil()` after a Booking or resend is queued. Vercel runs that task within the function's remaining execution time; this gives the immediate send a chance to finish without delaying the API response. Since Vercel does not keep the worker process alive between requests, a transiently failed delivery's delayed retry waits for another request to trigger a pass. Use a scheduled worker or long-running API deployment if retries must run without further traffic.

Ticket PDFs use the built-in Helvetica font, which covers Swedish and Western European text. Characters it cannot encode, such as emoji, print as `?`.

## Door operations

Door routes live under `/api/staff/door/events` and `/api/staff/events/{eventId}/…`. Every request resolves the Staff Actor and checks the Event: Organizers can operate any published Event, and Door Staff only the Event in their grant. Draft or unknown Events return `404 EVENT_NOT_FOUND`. Responses are `no-store` and never include the Booking contact's email or a Ticket's scan code.

- **Lookup** Search by exact Booking reference or by part of the contact name, both case-insensitive. Results are capped at 50 per page with offset paging. The Booking detail lists opaque Ticket IDs with each Ticket's active check-in.
- **Payment** `PUT …/door-payment` sets `bookings.paid_at` and `paid_by_user_id` once under the Booking lock. A repeat returns the original mark. A free Booking returns `409 PAYMENT_NOT_REQUIRED`. V1 has no payment reversal.
- **Check-in and undo** `ticket_check_ins` holds one row per admission. Undo sets `undone_at` and `undone_by_user_id` once. A partial unique index allows one active check-in per Ticket. Commands lock the Booking and then the Ticket.
- **Receipts** Check-in and undo require an `Idempotency-Key`. `door_command_receipts` stores each completed outcome per Event, Staff Actor and key, in the same transaction as the change. A retry replays the outcome with `replayed: true` and the Ticket's current state. Reusing a key for different input returns `409 IDEMPOTENCY_CONFLICT`. The receipt is claimed first, so a concurrent duplicate waits and then replays.

## Develop and test

Follow the [root setup](../../README.md#run-locally) for PostgreSQL, migration and seed. The API listens on `127.0.0.1:3000` by default. `DATABASE_URL` is required. Set `API_HOST` or `API_PORT` to change the listener. Use `GET /api/health` to check liveness and `GET /api/events/winter-concert` to check the seeded database read.

From the repo root, run `bun run test:unit`, `bun run test:integration` or `bun run --cwd apps/api build`. Integration tests require the dedicated [test database server](../../README.md#development-checks).

[Hono OpenAPI integration](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) · [Drizzle migrations](https://orm.drizzle.team/docs/migrations)
