# Deploy CSK Bookie

Caddy serves the Vite assets over HTTPS, forwards `/api` and `/api/*` to Hono before SPA fallback, and persists TLS state. PostgreSQL and Hono have no published ports. The one-off migrator uses the same release image as the API with separate credentials.

## Host setup

- Provision an x86-64 Linux Docker host with Docker Compose v2, Bash, `flock`, `curl` and `jq`. Configure DNS for the ticket host and allow inbound TCP 80 and 443 for Caddy.
- Copy [the production environment template](.env.example) to a protected directory outside the checkout. Set `SITE_ADDRESS` to the public hostname and set unique passwords for Postgres, the migrator and the API. Use random hexadecimal passwords so they also work in the database URLs. Keep the file path stable for the deployment lock and restrict file access to the deployment account.
- Authenticate the deployment account to GHCR with pull access to both private release images. Set `IMAGE_PREFIX` to match the publishing repository. The manual Deploy workflow publishes API and web images tagged with the selected Git SHA. To use its rollout job, register a dedicated runner with the `csk-bookie-production` label, configure the `production` GitHub environment and restrict it to trusted branches, and set its `CSK_BOOKIE_DEPLOY_ENV_FILE` variable to that absolute file path.

Postgres runs [init-db.sh](init-db.sh) on an empty volume. It provisions the `csk_migrator` role with schema creation rights and the `csk_api` role with data access in the app schema. Manage credential rotation explicitly on existing installations. Keep the database and Caddy named volumes on the host across releases.

## Roll out a release

Use the checkout for the Git SHA being deployed when you run the deployment script.

```sh
bash deploy/deploy.sh /path/to/csk-bookie-production.env "$RELEASE_SHA"
```

The entry point locks deployments, pulls the release images, waits for PostgreSQL, and runs `docker compose run --rm -T migrate`. A failed migration stops the rollout. On success it runs `docker compose up -d --wait api web` and smoke-tests the HTTPS health endpoint and the web root. The development seed belongs on the local development database.

Keep migrations compatible with the outgoing API while it still serves requests. Schedule incompatible changes outside booking and admission hours with a verified database recovery path. Test future data migrations against representative existing rows.
