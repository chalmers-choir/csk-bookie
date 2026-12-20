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

Hub sign-in, website revalidation, ticket mail and Mollie stay off until all of their settings are present: the API starts without them and logs each feature that is off and which settings it is missing. A setting that is present but invalid, such as an `http://` Hub issuer or a non-numeric `SMTP_PORT`, still stops the API.

This directory holds the image builds (`api.Dockerfile`, `web.Dockerfile`), the `Caddyfile` the web
image serves, and `compose.dev.yaml` for local development.

## Enable CSK Hub sign-in

Deploy a Hub release that includes the merged [CSK Hub PR #169](https://github.com/herr-ek/csk-hub/pull/169) before enabling Bookie sign-in. Set up and verify the integration in staging first.

1. In Hub under **Admin → OIDC clients**, create or edit Bookie's client. Enable **Users sign in through this client**, **Basic profile**, and **Bookie access control**. Register the exact redirect URI `${BOOKIE_ORIGIN}/api/staff/hub/callback`, substituting the public Bookie origin. Web and iOS use the same Hub client and callback.
2. Set the values below in the Bookie stack's environment variables, then redeploy the stack so its API loads them.
3. In staging, sign in from Bookie web and the iPhone app. Check access with a Hub Admin, the 1:a Konsertmästare, a Choir Konsertmästare, and a regular Hub member. The first three should receive Organizer access, and the regular member should see an access message. Confirm that a Volunteer sign-in code still opens only its assigned Event. Once staging passes, repeat the configuration and rollout for production.

Bookie requests `openid profile`. The Hub releases `https://chalmerssangkor.se/claims/bookie-roles` in UserInfo when the claim group is enabled and the signed-in user qualifies. Bookie grants Organizer access when the array of role strings contains `"organizer"`.

Hub sign-in needs these values. In csk-infra's stack, `BOOKIE_ORIGIN` comes from `PUBLIC_HOST`.

| Variable                   | Value                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `BOOKIE_ORIGIN`            | The public Bookie origin, such as `https://tickets.example.org`.                                               |
| `BOOKIE_HUB_ISSUER`        | The exact `issuer` value from the discovery document linked in Hub's OIDC client admin, including `/api/auth`. |
| `BOOKIE_HUB_CLIENT_ID`     | The Bookie client ID from Hub.                                                                                 |
| `BOOKIE_HUB_CLIENT_SECRET` | The Bookie client secret from Hub, stored on the API host.                                                     |

The Bookie Organizer session lasts four hours. Hub checks current eligibility again at the next sign-in.

## Connect the Choir website

The Choir website reads its concerts from the public feed at `/api/website/concerts`. The feed needs no setup. Its image and booking links use `BOOKIE_ORIGIN`.

After an Organizer change that the website shows, Bookie calls `POST ${CHOIR_WEBSITE_URL}/api/revalidate/concerts` so that the website refreshes its cache. The call is best effort: Bookie retries briefly and logs a failure, and the website still picks up changes when its cache expires. Bookie authenticates with a CSK Hub access token from the `client_credentials` grant, requested with the scope `api:website.revalidate` and `resource=${CHOIR_WEBSITE_URL}` ([ADR 0002](../docs/adr/0002-service-calls-use-hub-client-credentials.md)).

1. Set up Hub sign-in as above. The call uses the same Hub client.
2. In Hub, register the website as a resource and grant `api:website.revalidate` to Bookie's client under **Client credentials** ([csk-hub#15](https://github.com/liamcco/csk-hub/issues/15)).
3. Set `CHOIR_WEBSITE_URL` to the website's HTTPS origin without a path, such as `https://chalmerssangkor.se`, and redeploy the stack. Leave it empty to turn the call off.

## Enable online payments

Follow the [payment rollout checklist](../docs/production-review.md). csk-infra's stack passes the optional Mollie keys through and sets both Mollie origins to `https://${PUBLIC_HOST}`.

## Release images

Move the Unreleased entries in [CHANGELOG.md](../CHANGELOG.md) into a section headed `## vX.Y.Z — YYYY-MM-DD`, merge, then tag that commit and push the tag:

```sh
git tag -a v0.1.0 -m "CSK Bookie v0.1.0" origin/main
git push origin v0.1.0
```

The [release workflow](../.github/workflows/release.yml) builds both Dockerfiles once for `linux/amd64` and pushes `ghcr.io/<owner>/csk-bookie-api` and `-web`, each tagged with the version and `sha-<commit>`. It then drafts a GitHub Release from the changelog section, the image digests and generated PR notes, marked as a pre-release for `0.x` and `-rc` versions. Review the draft, title it `CSK Bookie vX.Y.Z — Short description`, and publish it. The workflow runs no tests, so tag a commit whose checks passed locally. A tag or a published release changes nothing in production by itself; see [Roll out a release](#roll-out-a-release).

## Roll out a release

Publishing a release runs [propose-deployment.yml](../.github/workflows/propose-deployment.yml), which asks csk-infra to open a deployment PR that pins the release's images by digest. Merging that PR deploys production: Portainer redeploys the stack, `migrate` applies pending migrations with the new API image and exits, and `api` starts only if it succeeded. See csk-infra's `docs/releases.md` and, when GitHub Actions is down, `docs/emergency.md`.

Keep migrations compatible with the outgoing API while it still serves requests. Schedule incompatible changes outside booking and admission hours with a verified database recovery path. Test future data migrations against representative existing rows.

## Verify public pages after a rollout

- Fetch the home page and a published Event with `curl`. Check the visible copy, the canonical URL, and Open Graph tags in the returned HTML. Confirm a draft or nonexistent Event returns HTTP 404 and staff, preview, and checkout pages send `X-Robots-Tag: noindex`.
- Check that `/robots.txt` points to the live `/sitemap.xml` and that the sitemap reflects which Events have a published Performance. Submit the sitemap in Google Search Console and inspect the Swedish home URL and a representative Event URL.
- Measure Core Web Vitals for the home and Event pages after the rollout. Record lab LCP and CLS with PageSpeed Insights and check field LCP, INP, and CLS in Search Console as data becomes available.

Bookie emits a Schema.org MusicEvent for each published Performance using its recorded time and venue name. Google’s Event rich results require a detailed venue address and a page focused on a single occurrence. Bookie currently stores venue names and can group multiple Performances on one Event URL. [Google Event structured data requirements](https://developers.google.com/search/docs/appearance/structured-data/event)

The Swedish Event URL is canonical. [Issue #35](https://github.com/chalmers-choir/csk-bookie/issues/35) tracks translation of Organizer-supplied Event content.
