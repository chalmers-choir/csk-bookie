# Service-to-service calls use CSK Hub client credentials

When one CSK app calls a protected endpoint on another, the caller gets an access token from CSK Hub with the `client_credentials` grant, scoped to an `api:` scope. The receiver verifies the token's issuer, audience, expiry and scope against Hub. The first such call is Bookie asking the Choir website to revalidate its concerts, under a scope such as `api:website.revalidate`.

Hub issues a dedicated Service Client, separate from a Login Client, with the required API scope. The shared API package requests, caches and presents those tokens. Using it means apps share no secrets with each other, Hub Admins can grant or revoke a caller in one place, and the next integration reuses the same pattern.

## Considered options

- **A shared HMAC secret for each pair of apps.** This is simpler for a single webhook, but every new pair adds another secret to issue, store and rotate, and Hub cannot see or revoke any of them.

## Consequences

- A protected call depends on Hub being available. The revalidation call is only an optimisation: if it fails, the website picks up changes when its cache expires.
- Public, read-only endpoints such as the website feed stay unauthenticated. A token would protect nothing there, and page rendering would start depending on Hub.
