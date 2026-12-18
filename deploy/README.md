# Deploy CSK Bookie

Caddy serves Vite assets over HTTPS and forwards document routes, `/robots.txt`, `/sitemap.xml`, and `/api` requests to Hono. The API image includes the built Vite HTML template and Caddy persists TLS state. PostgreSQL and Hono have no published ports. The one-off migrator uses the same release image as the API with separate credentials.

## Host setup

- Provision an x86-64 Linux Docker host with Docker Compose v2, Bash, `flock`, `curl` and `jq`. Configure DNS for the ticket host and allow inbound TCP 80 and 443 for Caddy.
- Copy [the production environment template](.env.example) to a protected directory outside the checkout. Set `SITE_ADDRESS` to the public hostname. Bookie uses its HTTPS origin for canonical URLs and the sitemap unless you set `BOOKIE_ORIGIN` explicitly. Set unique passwords for Postgres, the migrator and the API. Use random hexadecimal passwords so they also work in the database URLs. Keep the file path stable for the deployment lock and restrict file access to the deployment account.
- Authenticate the deployment account to GHCR with pull access to both private release images. Set `IMAGE_PREFIX` to match the publishing repository. The [release workflow](#release-images) publishes the API and web images.

Postgres runs [init-db.sh](init-db.sh) on an empty volume. It provisions the `csk_migrator` role with schema creation rights and the `csk_api` role with data access in the app schema. Manage credential rotation explicitly on existing installations. Keep the database and Caddy named volumes on the host across releases.

Only the database settings are required. Hub sign-in, website revalidation, ticket mail and Mollie stay off until all of their settings are present: the API starts without them and logs each feature that is off and which settings it is missing. A setting that is present but invalid, such as an `http://` Hub issuer or a non-numeric `SMTP_PORT`, still stops the API.

## Enable CSK Hub sign-in

Deploy a Hub release that includes the merged [CSK Hub PR #169](https://github.com/herr-ek/csk-hub/pull/169) before enabling Bookie sign-in. Set up and verify the integration in staging first.

1. In Hub under **Admin → OIDC clients**, create or edit Bookie's client. Enable **Users sign in through this client**, **Basic profile**, and **Bookie access control**. Register the exact redirect URI `${BOOKIE_ORIGIN}/api/staff/hub/callback`, substituting the public Bookie origin. Web and iOS use the same Hub client and callback.
2. Set the four values below in Bookie's protected deployment environment file, then roll out Bookie so its API loads the settings.
3. In staging, sign in from Bookie web and the iPhone app. Check access with a Hub Admin, the 1:a Konsertmästare, a Choir Konsertmästare, and a regular Hub member. The first three should receive Organizer access, and the regular member should see an access message. Confirm that a Volunteer sign-in code still opens only its assigned Event. Once staging passes, repeat the configuration and rollout for production.

Bookie requests `openid profile`. The Hub releases `https://chalmerssangkor.se/claims/bookie-roles` in UserInfo when the claim group is enabled and the signed-in user qualifies. Bookie grants Organizer access when the array of role strings contains `"organizer"`.

Hub sign-in needs these values in Bookie’s protected deployment environment file.

| Variable                   | Value                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `BOOKIE_ORIGIN`            | The public Bookie origin, such as `https://tickets.example.org`.                                               |
| `BOOKIE_HUB_ISSUER`        | The exact `issuer` value from the discovery document linked in Hub's OIDC client admin, including `/api/auth`. |
| `BOOKIE_HUB_CLIENT_ID`     | The Bookie client ID from Hub.                                                                                 |
| `BOOKIE_HUB_CLIENT_SECRET` | The Bookie client secret from Hub, stored on the API host.                                                     |

The Bookie Organizer session lasts four hours. Hub checks current eligibility again at the next sign-in.

## Connect the Choir website

The Choir website reads its concerts from the public feed at `/api/website/concerts`. The feed needs no setup. Its image and booking links use `BOOKIE_ORIGIN`, or the Vercel hostname when that is unset.

After an Organizer change that the website shows, Bookie calls `POST ${CHOIR_WEBSITE_URL}/api/revalidate/concerts` so that the website refreshes its cache. The call is best effort: Bookie retries briefly and logs a failure, and the website still picks up changes when its cache expires. Bookie authenticates with a CSK Hub access token from the `client_credentials` grant, requested with the scope `api:website.revalidate` and `resource=${CHOIR_WEBSITE_URL}` ([ADR 0002](../docs/adr/0002-service-calls-use-hub-client-credentials.md)).

1. Set up Hub sign-in as above. The call uses the same Hub client.
2. In Hub, register the website as a resource and grant `api:website.revalidate` to Bookie's client under **Client credentials** ([csk-hub#15](https://github.com/liamcco/csk-hub/issues/15)).
3. Set `CHOIR_WEBSITE_URL` to the website's HTTPS origin without a path, such as `https://chalmerssangkor.se`, and roll out Bookie. Leave it empty to turn the call off.

## Enable online payments

Follow the [payment rollout checklist](../docs/production-review.md). Compose forwards the optional server keys in the deployment environment and defaults both origins to the HTTPS site address. For Vercel, set the origins explicitly and scope the live key to production.

## Release images

Move the Unreleased entries in [CHANGELOG.md](../CHANGELOG.md) into a section headed `## vX.Y.Z — YYYY-MM-DD`, merge, then tag that commit and push the tag:

```sh
git tag -a v0.1.0 -m "CSK Bookie v0.1.0" origin/main
git push origin v0.1.0
```

The [release workflow](../.github/workflows/release.yml) builds both Dockerfiles once for `linux/amd64` and pushes `ghcr.io/<owner>/csk-bookie-api` and `-web`, each tagged with the version, `sha-<commit>` and the bare commit SHA. It then drafts a GitHub Release from the changelog section, the image digests and generated PR notes, marked as a pre-release for `0.x` and `-rc` versions. Review the draft, title it `CSK Bookie vX.Y.Z — Short description`, and publish it. The workflow runs no tests, so tag a commit whose checks passed locally. A tag or a published release changes nothing in production by itself.

## Roll out a release

Use the checkout for the Git SHA being deployed when you run the deployment script.

```sh
bash deploy/deploy.sh /path/to/csk-bookie-production.env "$RELEASE_SHA"
```

The entry point locks deployments, pulls the release images, waits for PostgreSQL, and runs `docker compose run --rm -T migrate`. A failed migration stops the rollout. On success it runs `docker compose up -d --wait api web` and smoke-tests the HTTPS health endpoint and the web root. The development seed belongs on the local development database.

Keep migrations compatible with the outgoing API while it still serves requests. Schedule incompatible changes outside booking and admission hours with a verified database recovery path. Test future data migrations against representative existing rows.

## Temporary Vercel deployment

Use the repository root and the Vite framework preset. [The root Vercel config](../vercel.json) builds the web app, embeds its HTML template in the Hono function, and routes document and same-origin API requests to that function. Vercel serves the built assets directly. Connect a dedicated PostgreSQL database to the deployment environment as `DATABASE_URL`. Apply the committed migrations against that database with `bun run --cwd apps/api db:migrate` using its direct connection URL as `DATABASE_URL`.

Set `BOOKIE_ORIGIN` to the public origin if the deployment uses a custom canonical domain. Vercel otherwise supplies the hostname through its system environment variables. Preview deployments send `X-Robots-Tag: noindex` on pages. Set the four `BOOKIE_*` sign-in variables from [the environment template](../.env.example) and register the Vercel origin's `/api/staff/hub/callback` URL in CSK Hub to enable Hub sign-in. Vercel Preview can also use seeded Organizer codes without Hub settings. Ticket deliveries are queued on Vercel. Sending them requires the long-running API worker described in [the API guide](../apps/api/README.md#ticket-delivery).

To create a test Event and both sign-in codes, run the following from the repository root after migrating the Preview database. Paste the direct connection URL for the `csk-bookie-preview` Neon resource at the hidden prompt.

```zsh
(
  read -rs 'preview_db_url?Preview database URL: ' || exit
  printf '\n'
  BOOKIE_PREVIEW_DATABASE_URL="$preview_db_url" bun run db:seed:preview
)
```

Each run creates a new published test Event with bookings paused and a start time seven days away. At `/staff` in Preview, use the Volunteer code for Door Staff access to that Event until its printed expiry. Use the `ORG-` code to start a four-hour Organizer session. The Organizer code expires after 15 minutes and can be redeemed once.

## Verify public pages after a rollout

- Fetch the home page and a published Event with `curl`. Check the visible copy, the canonical URL, and Open Graph tags in the returned HTML. Confirm a draft or nonexistent Event returns HTTP 404 and staff, preview, and checkout pages send `X-Robots-Tag: noindex`.
- Check that `/robots.txt` points to the live `/sitemap.xml` and that the sitemap reflects which Events have a published Performance. Submit the sitemap in Google Search Console and inspect the Swedish home URL and a representative Event URL.
- Measure Core Web Vitals for the home and Event pages after the rollout. Record lab LCP and CLS with PageSpeed Insights and check field LCP, INP, and CLS in Search Console as data becomes available.

Bookie emits a Schema.org MusicEvent for each published Performance using its recorded time and venue name. Google’s Event rich results require a detailed venue address and a page focused on a single occurrence. Bookie currently stores venue names and can group multiple Performances on one Event URL. [Google Event structured data requirements](https://developers.google.com/search/docs/appearance/structured-data/event)

The Swedish Event URL is canonical. [Issue #35](https://github.com/chalmers-choir/csk-bookie/issues/35) tracks translation of Organizer-supplied Event content.
