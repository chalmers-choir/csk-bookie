# Architecture

Bookie is a Bun workspace with the API and the React web app, plus a separately built SwiftUI app. The API owns the data and every business rule. Both clients reach it over HTTP through one OpenAPI contract.

```mermaid
flowchart LR
    Browser["Browser · React SPA"] -->|"Generated SDK · /api/*"| Proxy["Vite dev proxy / Caddy"]
    Proxy --> API["API · Bun / Hono"]
    API -->|"Drizzle · postgres.js"| PG["PostgreSQL 17"]
    API --> Mollie["Mollie"]
    API --> SMTP["SMTP"]
    API --> Hub["CSK Hub"]
    API -->|"revalidate"| Site["Choir website"]
    API -->|"Export route schemas"| Spec["OpenAPI 3.0.3 spec"]
    Spec -->|"Hey API codegen"| SDK["TypeScript fetch SDK"]
    SDK --> Browser
    Spec -->|"Swift OpenAPI Generator"| SwiftSDK["BookieAPI package"]
    SwiftSDK --> Native["SwiftUI app"]
    Native -->|"URLSession · /api/*"| API
```

## Repository map

| Path                                                                     | Responsibility                                                                          |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [apps/api](../apps/api/README.md)                                        | Hono app, feature services, staff identity, Drizzle tables and migrations               |
| [apps/web](../apps/web/README.md)                                        | Vite app, routing, feature screens, browser data fetching and shared UI primitives      |
| [apps/ios](../apps/ios/README.md)                                        | SwiftUI app and the generated Swift API client                                          |
| [contracts/openapi.json](../contracts/openapi.json)                      | The committed HTTP contract, input to both client generators                            |
| [deploy](../deploy/README.md)                                            | Local services, production images and Caddy routing                                     |
| [releases](../releases/), [releases-organizers](../releases-organizers/) | [Release notes](../apps/web/README.md#staff-release-notes) for staff and for Organizers |

## API features

Each feature under [apps/api/src/features](../apps/api/src/features/) owns its routes, schemas, services and tables. [The domain guide](domain.md) describes the rules they enforce.

| Feature                                   | Owns                                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| `events`                                  | Events, Performances, Price classes, publication, capacity and the reservation count   |
| `bookings`                                | Booking and Ticket rows, pricing, door reservations and guest data retention           |
| `payments`                                | Online checkout with Mollie, refunds, cancellations, reconciliation and payment review |
| `discounts`                               | Discount codes and their quotas                                                        |
| `ticket-delivery`                         | The mail worker, Ticket PDFs and resends                                               |
| `door`                                    | Lookup, Door payment, Check-in and undo, and the outage admission list                 |
| `audit`                                   | The audit trail of financial and privacy-sensitive actions                             |
| `venues`                                  | The Organizers' list of saved Venues                                                   |
| `website`, `public-pages`, `event-images` | The Choir website feed, server-rendered pages and images                               |

`auth` owns staff identity, sessions and Door Staff grants. [runtime.ts](../apps/api/src/runtime.ts) wires features to configuration and starts the background work: the ticket mail worker and the [maintenance jobs](../apps/api/src/maintenance.ts) (payment reconciliation, delivery backlog check, retention). [main.ts](../apps/api/src/main.ts) connects to PostgreSQL and listens. `createApp` takes its dependencies as arguments, so tests and the contract exporter can assemble the app without a server.

## Boundaries

- Handlers read validated input and translate outcomes to HTTP. Services own database access and transactions. A write that spans features has one service that owns its transaction and takes the locks in a fixed order: the Performance, then the Booking, then the Ticket.
- The web app owns navigation, presentation, local state and the server-data cache. Feature folders own their screens, queries and mutations. Shared UI supplies primitives such as buttons and alerts.
- The browser and native app cross the API boundary only through the generated clients.
- Logs are one JSON object per line on stdout, written through [log.ts](../apps/api/src/log.ts). [Operations](operations.md#alerts) lists the events worth alerting on.

## Trace the public Event read

1. The web [router](../apps/web/src/app/router.tsx) matches `/events/$slug` and renders [PublicEventScreen](../apps/web/src/features/events/PublicEventScreen.tsx).
2. The screen queries the generated `getPublicEvent` operation against the browser's origin.
3. Vite proxies `/api/` in development. In production, Caddy serves the Vite assets and routes API and document requests to Hono, which renders the home and Event HTML before React loads.
4. The [event route](../apps/api/src/features/events/routes.ts) reads the slug and the [service](../apps/api/src/features/events/service.ts) returns only published Events, projecting the declared fields. Draft and missing Events return the same 404.

In production, PostgreSQL sits on an internal network. Releases apply migrations with a schema-owning role before the new API starts, and the API connects with a role that only has data access. See [deploy](../deploy/README.md).

## Event image storage

PostgreSQL remains the active provider until the controlled cutover. With `IMAGE_STORAGE=garage`
the server validates the environment binding, keeps versioned URLs unchanged and writes immutable
`event-images/<uuid>` objects. A pending row precedes each write. The Event transaction promotes
the verified candidate and retires its predecessor. The independent image_cleanup job takes row
locks, skips live references, retries failures and logs waiting and deleted counts. Alert on
job.failed or sustained backlog. Pending uploads get a day and retired versions 90 days.
Do not enable if paired restore windows plus lag exceed that retention.

### Cutover

First verify [paired recovery](https://github.com/chalmers-choir/csk-infra/issues/70) in isolation.
Stop all API versions, image writers and cleanup. Keep them stopped through verification.
Apply the schema normally. In a maintenance container from apps/api, with the intended database
and scoped Garage binding, run `bun scripts/copy-images.ts --copy-quiesced` then
`bun scripts/copy-images.ts --verify`. Investigate missing sources, orphans and any mismatch.
The operation checks both reference types and never replaces an existing mismatched object.
Rerun after interruption. Keep image_files intact. Start only Garage-enabled API instances,
check the images feature and sample public and organizer reads before reopening writes.
Before new writes, revert by restarting all instances in postgres mode. After new writes,
keep Garage mode, stop writers and recover the matching pair plus verified later writes forward.
Never switch back to stale image_files. Do not delete source data in this operation.

For local verification use a disposable loopback TEST_DATABASE_URL and the
[Garage wrapper](https://github.com/chalmers-choir/csk-infra/blob/main/docs/storage.md#disposable-tests)
with `bun scripts/test-images.ts` from apps/api.
Run the same wrapper with `env TEST_IMAGE_GARAGE=1 bun test test/integration/event-images test/integration/website`
to exercise authenticated and public HTTP behavior against Garage. Without this switch the same
suite checks the original provider.
