# Deploy CSK Bookie

Caddy, in the web image, serves Vite assets and forwards document routes, `/robots.txt`, `/sitemap.xml`, and `/api` requests to Hono. The API image includes the built Vite HTML template. The one-off migrator uses the same release image as the API with separate credentials.

## Where it runs

Production and staging run the release images from
[chalmers-choir/csk-infra](https://github.com/chalmers-choir/csk-infra): its
`base/csk-bookie/compose.yml` defines the stack and a pins file per environment selects the images
by digest. The database is `csk_bookie` on the shared PostgreSQL, whose provision job creates the
roles: `csk_bookie` owns the schema and `migrate` applies migrations with it; the API connects as
`csk_bookie_app`, with data access only. Traefik terminates TLS and routes the public host to `web`,
which serves plain HTTP on port 80 (`SITE_ADDRESS=":80"`).

The stack's settings are Portainer environment variables, listed in csk-infra's
`base/csk-bookie/stack.env.example`. Set `TRUSTED_PROXIES` on web to Traefik’s address or subnet in both environments.
Caddy reads the forwarded chain from right to left and sends one client IP to the API.
Compose sets `BOOKIE_WEB_PROXY=bookie-web-proxy` on the API, matching web’s private network
alias. Only requests from that peer use the forwarded address for Volunteer sign-in limits.
Without this setting or if resolution fails, the API limits by the connection address.

Hub sign-in is optional when all three OIDC settings are empty; incomplete or invalid Hub settings prevent startup. For other integrations, see [API configuration](../apps/api/README.md#configuration).

This directory holds the image builds (`api.Dockerfile`, `web.Dockerfile`), the `Caddyfile` the web
image serves, and `compose.dev.yaml` for local development.

## Enable CSK Hub sign-in

Set it up and verify it in staging first.

1. In Hub under **Admin → OIDC clients**, create or edit Bookie's client. Enable **Users sign in through this client**, **Basic profile**, and **Bookie access control**. Register the exact redirect URI `${APP_ORIGIN}/api/staff/hub/callback`, substituting the public Bookie origin. Web and iOS use the same Hub client and callback.
2. Set the values below in the Bookie stack's environment variables, then redeploy the stack so its API loads them.
3. In staging, sign in from Bookie web and the iPhone app. Check access with a Hub Admin, the 1:a Konsertmästare, a Choir Konsertmästare, and a regular Hub member. The first three should receive Organizer access, and the regular member should see an access message. Confirm that a Volunteer sign-in code still opens only its assigned Performances. Once staging passes, repeat the configuration and rollout for production.

Bookie requests `openid profile`. The Hub releases `https://chalmerssangkor.se/claims/bookie-roles` in UserInfo when the claim group is enabled and the signed-in user qualifies. Bookie grants Organizer access when the array of role strings contains `"organizer"`.

Hub sign-in needs these values. In csk-infra's stack, `APP_ORIGIN` comes from `PUBLIC_HOST`.

| Variable             | Value                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `APP_ORIGIN`         | The public Bookie origin, such as `https://bookie.chalmerssangkor.se` (production) or its `staging-` / `dev-` variants.        |
| `OIDC_ISSUER`        | The matching Hub tier, e.g. `https://portal.chalmerssangkor.se/api/auth` in production.                                        |
| `OIDC_CLIENT_ID`     | The Bookie client ID from Hub.                                                                                                 |
| `OIDC_CLIENT_SECRET` | The Bookie client secret from Hub, stored on the API host.                                                                     |
| `COOKIE_SECRET`      | A separate random secret of at least 32 characters (for example `openssl rand -base64 32`). Never reuse the Hub client secret. |

The shared auth package validates the app origin and issuer at startup. Local loopback development can omit Hub settings. Rotating the cookie secret invalidates in-progress Hub login transactions; existing staff sessions use opaque tokens and native and Volunteer flows keep their existing access rules. OIDC back-channel logout is deferred to separate work.

The shared package uses its standard host-only login transaction cookie; Bookie deliberately retains the existing opaque staff session cookie scoped to `/api/staff` with `SameSite=Strict`, since Organizer and Volunteer staff use the same database-backed session mechanism. This avoids broadening cookie scope or changing volunteer sign-in and native bearer flows during adoption.

The Bookie Organizer session lasts four hours. Hub checks current eligibility again at the next sign-in. Session tokens are stored as digests in the shared auth tables, with verified Hub issuer, subject and session ID (if provided). Volunteer and local sessions have no Hub identity; live grant and Performance checks still govern access.

## Connect the Choir website

The Choir website reads its concerts from the public feed at `/api/website/concerts`. The feed needs no setup. Its image and booking links use `APP_ORIGIN`.

After an Organizer change that the website shows, Bookie calls `POST ${CHOIR_WEBSITE_URL}/api/revalidate/concerts/`. The call uses the shared API client and is best effort: Bookie retries a website 5xx at most twice, never an authorization or configuration failure, and logs only a safe status or reason, and the website's cache still expires normally. The public feed remains independent.

1. In the existing same-tier Hub Admin UI, remove the machine grant from Bookie's Login Client before deploying the Hub release that requires separate Login and Service Clients. Keep its client ID, secret, redirect URIs and sign-in claims unchanged. Automatic website refresh may be temporarily unavailable; Organizer sign-in and the public concert feed are unaffected.
2. Deploy the website's shared service-token verifier. Register the website's HTTPS origin as an API resource with the scope `api:website.revalidate`, and create a separate Bookie Service Client with only that scope. Use csk-infra's service-client wizard for the Bookie settings. The public `OIDC_ISSUER` remains common to both clients.
3. Set `CHOIR_WEBSITE_URL` to the exact same-tier website origin, without a path, and set `API_CLIENT_ID` and `API_CLIENT_SECRET` to the new Service Client credentials. Deploy Bookie. In DEV, use the corresponding split Hub demo seed and configuration after database resets.
4. Verify Organizer sign-in, a successful 204 revalidation and a published synthetic Concert change becoming visible on the website. The production website verification must wait until the domain switch is complete.

Leave the target or the credential pair unset to disable notifications; do not reuse Login Client credentials or send tokens across tiers.

## Enable online payments

Set the variables in the [API configuration](../apps/api/README.md#configuration) and follow [Before taking payments](../docs/operations.md#before-taking-payments). csk-infra's stack passes the optional Mollie keys through and sets both Mollie origins to `https://${PUBLIC_HOST}`. A live key is allowed only with `ENVIRONMENT=production` and `NODE_ENV=production`; the API refuses to start if a live key is set elsewhere. Use the test key for Organizer demos in DEV or staging.

## Release images

Releases follow the [organization's release process](https://github.com/chalmers-choir/.github/blob/main/docs/releasing.md); [Releases](../docs/development.md#releases) has Bookie's part. Images are `ghcr.io/chalmers-choir/csk-bookie-api` and `csk-bookie-web`, tagged with the version and `sha-<commit>`.

Bookie's requirements on a rollout:

- Run the migrator before the new API starts. Keep each migration compatible with the API version still serving, and schedule incompatible ones outside booking and admission hours with a verified recovery path.
- `GET /api/health` is the readiness check: 200 with the image's `version` and the deployment's `environment` when the API reaches the database, 503 when it does not.
- Run one API process. The rate limits count in memory and assume it.

## Verify public pages after a rollout

- Fetch the home page and a published Event with `curl`. Check the visible copy, the canonical URL, and Open Graph tags in the returned HTML. Confirm a draft or nonexistent Event returns HTTP 404 and staff, preview, and checkout pages send `X-Robots-Tag: noindex`. Every page sends it outside production, and in production until Bookie opens for guests.
- Check that `/robots.txt` points to the live `/sitemap.xml` and that the sitemap reflects which Events have a published Performance. Submit the sitemap in Google Search Console and inspect the Swedish home URL and a representative Event URL.
- Measure Core Web Vitals for the home and Event pages after the rollout. Record lab LCP and CLS with PageSpeed Insights and check field LCP, INP, and CLS in Search Console as data becomes available.

Bookie emits a Schema.org MusicEvent for each published Performance using its recorded time and venue name. Google’s Event rich results require a detailed venue address and a page focused on a single occurrence. Bookie currently stores venue names and can group multiple Performances on one Event URL. [Google Event structured data requirements](https://developers.google.com/search/docs/appearance/structured-data/event)

The Swedish Event URL is canonical. [Issue #35](https://github.com/chalmers-choir/csk-bookie/issues/35) tracks translation of Organizer-supplied Event content.
