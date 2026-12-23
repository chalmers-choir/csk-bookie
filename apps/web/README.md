# Web app

The browser app uses React and Vite to build a static single-page app. TanStack Router owns typed, code-based routes and layouts. TanStack Query owns server-data fetching and caching. The TypeScript fetch SDK is generated from the API's OpenAPI contract by Hey API. Tailwind CSS v4 and shadcn/ui provide styling and shared UI primitives.

## Where code goes

| Path                             | Responsibility                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| [src/app](src/app/)              | Route tree, providers, public and staff layouts                                       |
| [src/features](src/features/)    | Event, booking, door and Ticket delivery screens with their queries and workflow code |
| [src/auth](src/auth/)            | Staff session, sign-in and sign-out, and the staff home screen                        |
| [src/api](src/api/)              | Same-origin client setup and committed generated SDK                                  |
| [src/shared/ui](src/shared/ui/)  | Reusable shadcn primitives                                                            |
| [src/styles.css](src/styles.css) | Tailwind setup, CSK theme tokens and app-wide styles                                  |
| [e2e](e2e/)                      | Playwright browser tests                                                              |

## Add a screen or data request

Register routes in [src/app/router.tsx](src/app/router.tsx) and put the screen in its feature. Use TanStack Router's typed links and route params. The shared query client is wired in [src/app/providers.tsx](src/app/providers.tsx). Staff event routes use `beforeLoad` to consult the same session query as the staff screen. The API enforces permissions for protected operations.

Use route params for values that identify the screen, TanStack Query for server data and React state for local interactions. Keep query keys, result handling and mutations near the feature or screen that uses them. Call the generated operation with the client from `~/api/client` and pass TanStack Query's abort signal to reads. Handle documented statuses as explicit UI states. The [public event screen](src/features/events/PublicEventScreen.tsx) distinguishes a typed 404 from a failed request and provides retry for failures.

[openapi-ts.config.ts](openapi-ts.config.ts) reads the root contract and generates `src/api/generated`. Change the API contract at the source and run `bun run generate:api` from the root when new types or operations are needed.

## Add shared UI

The app uses shadcn's Base UI Luma style and the CSK color palette. Import shared primitives from `~/shared/ui/<component>`. Keep feature-specific layouts, copy and workflows in their feature modules. Style shared components through the theme tokens in [src/styles.css](src/styles.css).

Run the pinned shadcn CLI in the web workspace. Preview where a component will land before adding it. The CLI reads the shared UI path from [components.json](components.json).

```sh
cd apps/web
bunx shadcn@4.23.0 add input --dry-run
bunx shadcn@4.23.0 add input
```

Review generated components and dependency changes, then run the root format, lint and type checks.

## Run and build

Use the [root setup](../../README.md#run-it-locally) to launch the web app and API together. Vite proxies relative `/api/` requests to the API on port 3000. Set `VITE_API_PROXY_TARGET` to point Vite at a different listener. The browser SDK sends requests to the current origin with same-origin credentials.

From the root, use `bun run --cwd apps/web build` to build static assets into `apps/web/dist`. The production host sends HTML and API requests to Hono and serves the bundled assets directly. See the [deployment guide](../../deploy/README.md) for Caddy configuration. Use `bun run test:e2e` with the [test database and Chromium setup](../../docs/development.md#database-tests) to test the full browser path.

[Vite](https://vite.dev/guide/) · [TanStack Router](https://tanstack.com/router/latest/docs/framework/react/routing/code-based-routing) · [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview) · [shadcn/ui with Vite](https://ui.shadcn.com/docs/installation/vite) · [Hey API](https://heyapi.dev/)

### Staff release notes

Add a file like [v0.0.6.json](../../releases/v0.0.6.json) in the root
`releases/` directory with English (`en`) and Swedish (`sv`) notes.
The web build includes every matching `v*.json` file. The newest date wins,
with version numbers breaking ties. Only add notes ready to publish.
Set `"organizer": true` on a change in both translations to hide it from
door staff. All notes ship in the browser bundle, so keep them non-sensitive.
