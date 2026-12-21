# CSK Bookie changelog

## Unreleased

- Signed-in staff can open English and Swedish release notes from staff home or at `/changelog`. The browser remembers which release they opened or dismissed.

- After [shared dev setup](https://github.com/chalmers-choir/csk-infra/blob/main/docs/dev.md),
  maintainers with write access can deploy a trusted PR from this repository by posting
  a new `/deploy` comment or running **Deploy PR to shared dev** on main.

- Operators can run `bun cli.ts` in the application container for read-only health and database checks.

### Deployment

- **Configuration:** Volunteer sign-in limits now apply per visitor IP behind Traefik.
  Set `TRUSTED_PROXIES` on web and `BOOKIE_WEB_PROXY` on the API as described in the deployment guide.

- **The self-hosted deployment files are gone.** `deploy/compose.yaml`, `deploy/deploy.sh`,
  `deploy/init-db.sh` and `deploy/.env.example` served a stand-alone host. Bookie deploys through
  csk-infra, whose `base/csk-bookie` stack, shared PostgreSQL roles and Portainer variables replace
  them. Release images are no longer tagged with the bare commit SHA, which only `deploy.sh` used;
  they keep the version and `sha-<commit>` tags.

## v0.0.6 — 2026-12-19

The health check now checks the database and reports the version, like every CSK app.

### Deployment

- **`/api/health` checks the database and reports the version.** It answers 200 with
  `{"status":"ok","version":…}` once the database answers, and 503 with `"status":"unavailable"`
  before, the same shape as every CSK app. Nothing to change in the stack.

## v0.0.5 — 2026-12-19

### Configuration

- **Vercel is no longer supported.** The Vercel config, function entry and `vercel-build` script
  are gone, and so are the Vercel-only workarounds: the `waitUntil` delivery and revalidation
  scheduling, the `VERCEL_URL` origin fallback (set `BOOKIE_ORIGIN`), the Preview `noindex`
  header, and the Preview exceptions for Hub settings and Mollie live keys.
- **Breaking: Preview Organizer codes are removed.** The one-time `ORG-` codes, `db:seed:preview`
  and the `preview_organizer_codes` table (dropped by a migration) are gone. `/api/staff/sign-in`
  accepts Volunteer codes only. Organizers sign in through Hub, or locally in development.

## v0.0.4 — 2026-12-19

The API starts without its optional integrations. Nothing changes for staff or organizers.

### Configuration

- **Missing optional settings no longer stop the API.** Hub sign-in, website revalidation and
  ticket mail now stay off, with a warning in the log that names the missing settings, until all
  of their settings are present. For example, `CHOIR_WEBSITE_URL` without the `BOOKIE_HUB_*`
  settings now only turns revalidation off. A setting that is present but invalid still stops the
  API. Nothing changes for staff or organizers.

## v0.0.3 — 2026-12-19

The first release from the `chalmers-choir` organization. Nothing changes for staff or organizers.

### Before upgrading

- **The images move.** The repository now lives in the `chalmers-choir` organization, so releases
  publish `ghcr.io/chalmers-choir/csk-bookie-api` and `csk-bookie-web`. Earlier versions stay under
  `ghcr.io/liamcco`.

## v0.0.2 — 2026-12-18

The first release published as container images, for running on CSK's own server. Nothing
changes for members or administrators.

### Before upgrading

- **New images.** Each release is published as `ghcr.io/<owner>/csk-bookie-api` and `csk-bookie-web`, tagged with its version.

## v0.0.1 — 2026-12-18

This first beta covers the full trip from publishing an Event to admitting each Ticket at the door. An Organizer can run several Performances from one public link while keeping capacity, bookings and admission separate.

### Guests and ticket delivery

- Open a published Event, compare times and locations and select a Performance. Free-entry Events need no Booking.
- Combine Price classes in one Booking, apply eligible Discount codes and see the amount due. A single Booking contact receives the group’s QR Ticket PDFs by email.
- Reserve for door payment where offered, or use online checkout for eligible Events. Temporary Seat holds protect capacity and code limits during checkout. Resending a delivery keeps the same Tickets.

### Organizers

- Prepare and preview Events, add images, descriptions, Locations and performing Subchoirs, and publish one or more Performances. The choir website reads published concerts from Bookie.
- Configure capacity, booking windows, online and door prices, code-only classes and code expiry or limits. Pause new bookings while keeping existing Tickets valid.
- Grant named volunteers access to selected Performances with sign-in codes. Door Staff access ends six hours after each assigned start time.
- Review online payment attempts and refresh their status. The Organizer test flow uses separate records and issues no real Tickets.

### At the door

- Find a Booking by reference or contact name, check the balance and record one door payment for the Booking.
- Admit Tickets individually as guests arrive, see existing check-ins and undo mistakes. Retried check-in commands preserve the recorded outcome.
- Staff home now includes a dismissible release history. Door Staff see admission guidance and Organizers also see management changes. Guest booking pages stay focused on tickets.

### Beta setup and limits

Live Mollie checkout is opt-in for configured SEK Events. Confirm paid exceptions with Mollie. Bookie does not initiate refunds or reverse door payments. Verify mail delivery, Hub access, payment callbacks and the website integration before live use. See the [operations guide](https://github.com/liamcco/csk-bookie/blob/v0.0.1/apps/api/README.md) and [production checklist](https://github.com/liamcco/csk-bookie/blob/v0.0.1/docs/production-review.md).
