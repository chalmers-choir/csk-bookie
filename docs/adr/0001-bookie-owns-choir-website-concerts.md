# Bookie owns the concerts on the Choir website

Bookie is the only place concerts are written. The Choir website keeps no concert data. It reads published Events from a public Bookie feed and caches them. When an Organizer changes something the site shows, Bookie calls the website to revalidate that cache. Ownership sits with the system that already holds the Events, the Performances and the Organizer role, so a concert never has two copies that can drift apart.

To make this work, Bookie also stores the website's presentation of an Event: summary, body, image, poster, Location, performing Subchoirs and payment note. It also has Free-entry Events, so concerts without tickets live in Bookie too.

## Considered options

- **The website keeps its own concert editor and links to Bookie by slug.** This leaves two places to edit the same concert, with two publish steps.
- **Bookie pushes snapshots into the website's database.** This keeps a concert schema on the website, which is what we are removing.
- **The website reads Bookie's database directly.** This couples two deployments to one schema and bypasses Bookie's publication rules.

## Consequences

- The feed carries only data that is already public through Bookie's guest pages, so it needs no authentication. It is a contract with another app: change it the same way as the OpenAPI contract.
- The feed and Bookie's guest pages must agree on publication. An Event appears on the website exactly when it appears to guests.
- If Bookie is unreachable, the website keeps serving its last cached concerts.
- The revalidation call is authenticated as described in [ADR 0002](0002-service-calls-use-hub-client-credentials.md).
