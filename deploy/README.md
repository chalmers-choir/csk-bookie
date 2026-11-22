# Deploy CSK Bookie

Caddy serves the Vite assets over HTTPS, forwards `/api` and `/api/*` to Hono before SPA fallback, and persists TLS state. PostgreSQL and Hono have no published ports. The one-off migrator uses the same release image as the API with separate credentials.

## Host setup

- Provision an x86-64 Linux Docker host with Docker Compose v2, Bash, `flock`, `curl` and `jq`. Configure DNS for the ticket host and allow inbound TCP 80 and 443 for Caddy.
- Copy [the production environment template](.env.example) to a protected directory outside the checkout. Set `SITE_ADDRESS` to the public hostname and set unique passwords for Postgres, the migrator and the API. Use random hexadecimal passwords so they also work in the database URLs. Keep the file path stable for the deployment lock and restrict file access to the deployment account.
- Authenticate the deployment account to GHCR with pull access to both private release images. Set `IMAGE_PREFIX` to match the publishing repository. The manual Deploy workflow publishes API and web images tagged with the selected Git SHA. To use its rollout job, register a dedicated runner with the `csk-bookie-production` label, configure the `production` GitHub environment and restrict it to trusted branches, and set its `CSK_BOOKIE_DEPLOY_ENV_FILE` variable to that absolute file path.

Postgres runs [init-db.sh](init-db.sh) on an empty volume. It provisions the `csk_migrator` role with schema creation rights and the `csk_api` role with data access in the app schema. Manage credential rotation explicitly on existing installations. Keep the database and Caddy named volumes on the host across releases.

## Enable CSK Hub sign-in

Follow these steps in order once CSK Hub [PR #169](https://github.com/herr-ek/csk-hub/pull/169) is deployed.

1. In Hub under **Admin → OIDC clients**, edit Bookie's client. Turn sign-in on, set the profile scope to **Basic profile**, and enable the **Bookie access control** claim group. Register the exact redirect URI `https://<bookie-host>/api/staff/hub/callback`. Bookie requests only `openid profile`. Web and iOS use the same Hub client.
2. Hub then sends `https://chalmerssangkor.se/claims/bookie-roles` in UserInfo, a JSON array of role strings. Bookie grants Organizer access only when that array contains `"organizer"`. A User with no role gets no claim and is denied. Volunteer sign-in codes are unaffected and never grant Organizer access.
3. Confirm the client with an eligible account, such as a Hub Admin or a Konsertmästare, on web and iPhone.
4. Only then set the Hub variables below in Bookie's protected deployment environment file to enable Hub sign-in.

Hub sign-in needs these values in Bookie’s protected deployment environment file.

| Variable                   | Value                                                            |
| -------------------------- | ---------------------------------------------------------------- |
| `BOOKIE_ORIGIN`            | The public Bookie origin, such as `https://tickets.example.org`. |
| `BOOKIE_HUB_ISSUER`        | The exact `issuer` value from the Hub discovery document.        |
| `BOOKIE_HUB_CLIENT_ID`     | The Bookie client ID from Hub.                                   |
| `BOOKIE_HUB_CLIENT_SECRET` | The Bookie client secret from Hub, stored on the API host.       |

The Bookie Organizer session lasts four hours. At the next sign-in, Hub checks current eligibility again. For a staging smoke test, use both web and a physical iPhone. Confirm that a Hub Admin, the 1:a Konsertmästare and a Choir Konsertmästare can sign in, and that an ordinary Hub member sees an access message. Confirm that a Volunteer sign-in code still opens only its assigned Event.

## Roll out a release

Use the checkout for the Git SHA being deployed when you run the deployment script.

```sh
bash deploy/deploy.sh /path/to/csk-bookie-production.env "$RELEASE_SHA"
```

The entry point locks deployments, pulls the release images, waits for PostgreSQL, and runs `docker compose run --rm -T migrate`. A failed migration stops the rollout. On success it runs `docker compose up -d --wait api web` and smoke-tests the HTTPS health endpoint and the web root. The development seed belongs on the local development database.

Keep migrations compatible with the outgoing API while it still serves requests. Schedule incompatible changes outside booking and admission hours with a verified database recovery path. Test future data migrations against representative existing rows.
