# Code style

Use the root TypeScript baseline, Oxfmt and Oxlint. The lint config applies React rules to the web app. Use `bun run format` to format changes and `bun run format:check`, `bun run lint` and `bun run typecheck` to check them.

## Imports, names and modules

- Prefer `~/` when importing across features or layers in the same app. Use relative imports for sibling files. Use `import type` when an import only supplies types.
- Use kebab-case for ordinary TypeScript files and directories. Name feature components and their files in PascalCase. Preserve the tool-defined names for app entry points, configs, shadcn primitives and generated files.
- Prefer named functions for entry points, screens and feature operations. Use names that state the behavior and the data involved, such as `findPublishedEvent`. Document contracts or invariants when callers need more than a name and signature.
- Keep code near the feature that owns the behavior. Move pieces into shared code when they serve an established common purpose. Keep dependency wiring in the app entry point or composition layer and use feature modules for the behavior.

## Boundaries in code

- Derive API request and response types from the route schema. Select public fields explicitly and keep the HTTP status and error body in sync with the contract. Return stable error codes for the browser to interpret.
- Use the generated browser SDK at the HTTP boundary. Keep feature query keys and result handling close to the relevant screen, and render loading, unavailable and failure states according to the route contract.
- Use the shared shadcn primitives for controls they cover. Keep layout and feature-specific presentation with the screen. Use semantic HTML, accessible control names and visible keyboard focus.
- Edit the owning contract and regenerate the OpenAPI spec and SDK together. Oxfmt excludes both outputs and Oxlint excludes the SDK. Check regenerated files into Git with the source change.

## Tests

- Use Bun unit tests for pure rules. Use real PostgreSQL and Hono `app.request()` for database and HTTP behavior. API test files use `.test.ts` and live under `apps/api/test/unit` or `apps/api/test/integration`.
- Use Playwright for browser journeys involving routing, API requests and rendered states. Browser tests live in `apps/web/e2e`. Prefer user-facing locators such as roles and accessible names.
- Keep fixtures specific to the behavior under test and name tests by the observable outcome. See the [root README](../README.md#development-checks) for the local database and browser setup.
