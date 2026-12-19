# Codebase architecture

CSK Bookie's Bun workspace contains the API and React web app. The independently buildable SwiftUI app targets iOS and macOS. The API owns data and business rules, and both clients call it over HTTP.

```mermaid
flowchart LR
    Browser["Browser · React SPA"] -->|"Generated SDK · /api/*"| Proxy["Vite dev proxy / Caddy"]
    Proxy --> API["API · Bun / Hono"]
    API -->|"Drizzle · postgres.js"| PG["PostgreSQL 17"]
    API -->|"Export route schemas"| Spec["OpenAPI 3.0.3 spec"]
    Spec -->|"Hey API codegen"| SDK["TypeScript fetch SDK"]
    SDK --> Browser
    Spec -->|"Swift OpenAPI Generator"| SwiftSDK["BookieAPI package"]
    SwiftSDK --> Native["SwiftUI app"]
    Native -->|"URLSession · /api/*"| API
```

## Repository map

| Path                                                | Responsibility                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [apps/api](../apps/api/README.md)                   | Hono app, feature services, staff identity boundary, Drizzle tables and migrations            |
| [apps/web](../apps/web/README.md)                   | Vite app, code-based routing, feature screens, browser data fetching and shared UI primitives |
| [apps/ios](../apps/ios/README.md)                   | SwiftUI app for iOS and macOS and the generated Swift API client                              |
| [contracts/openapi.json](../contracts/openapi.json) | Committed HTTP contract and input to browser and native client generation                     |
| [deploy](../deploy/README.md)                       | Local database services, production images, Caddy routing and the csk-infra rollout           |
| [.github/workflows](../.github/workflows/)          | CI checks and the manual deployment workflow                                                  |

## Boundaries and dependencies

- The API process entry point opens the database connection and starts Bun's HTTP listener. App assembly accepts dependencies and can be used by integration tests and the contract exporter.
- API feature modules own their routes, input and response schemas, queries and tables. Handlers read validated inputs and translate outcomes into HTTP responses. Feature services own database access and transaction boundaries. Auth owns staff identity and role lookup. Cross-feature write workflows should have an explicit transaction owner.
- The web app owns navigation, presentation, local interaction state and the server-data cache. App composition owns layouts and providers. Feature modules own their screens, API queries and mutations. Shared UI supplies reusable primitives such as buttons and alerts.
- The browser and native app both cross the API boundary through the shared OpenAPI contract. The [Swift package](../apps/ios/README.md#swift-package-and-openapi) reads that contract through a symlink and generates the native client during the build.
- A browser feature imports the generated SDK and response types from the web workspace. The Playwright launcher is test infrastructure and starts the Hono app against a disposable database.

## Trace the public event read

1. The web [router](../apps/web/src/app/router.tsx) matches `/events/$slug` and passes the slug to [PublicEventScreen](../apps/web/src/features/events/PublicEventScreen.tsx).
2. The screen runs a TanStack Query query using the generated `getPublicEvent` operation. The client targets the browser's origin.
3. Vite proxies `/api/` requests in development. In production, Caddy routes API and document requests to Hono and serve Vite assets directly. Hono renders the home and Event HTML from the published Event read model before React loads.
4. The [event route](../apps/api/src/features/events/routes.ts) reads the validated slug. The [service](../apps/api/src/features/events/service.ts) fetches only published events and projects the fields declared in the public response. Draft and missing events return the same typed 404.

PostgreSQL has its own internal network in production. Releases apply migrations using a schema-capable role before updating the API and web services. The running API uses a separate role with application data access. See the [deployment guide](../deploy/README.md); the production stack lives in [csk-infra](https://github.com/chalmers-choir/csk-infra).

## Current product scope

An event represents one bookable performance with its own capacity, booking window and door list. Bookings snapshot the price per place and currency. Their ticket rows determine quantity, and each ticket has a stable scan code.

The public event read works end to end. Guests book from the shared Event page in Swedish by default or in English with `?lang=en`, and see an on-screen receipt. Staff web signs in with a Volunteer sign-in code or, in local development, a seeded identity, and rechecks the server-owned session on every staff navigation. Organizers create and edit Event drafts with the schedule in the Event's time zone, preview them privately in the guest layout, publish with a copyable stable link, and unpublish, pause or resume bookings. Organizers issue, rotate and revoke Door Staff grants per Event. Staff operations can check the session and Event grant at the API boundary. After a Booking commits, an in-process worker emails its QR Ticket PDFs. Organizers can check delivery status and resend. The staff API supports door Event selection, Booking lookup, Door payment, check-in and undo. The iPhone app runs that door workflow with volunteer code sign-in and QR scanning. Staff web has a manual door page to find a Booking, record payment, check in one verified Ticket and undo a check-in. Organizers review Ticket delivery and resend from the same Booking detail. The [booking design](booking-design.md) describes future writes, payment, ticket issuance, admission and CSK Hub sign-in.
