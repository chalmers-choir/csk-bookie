# CSK Bookie

Bookie sells tickets for Chalmers Sångkör concerts and admits guests at the door. Organizers publish Events and their Performances, guests book online or reserve for door payment, Tickets arrive by email with a QR code, and door staff scan them on an iPhone or the staff web. Bookie is also the only source of the concerts on the Choir website.

| App                          | What it does                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| [API](apps/api/README.md)    | Bun and Hono. Owns the data and every business rule; talks to PostgreSQL, Mollie, SMTP and Hub |
| [Web](apps/web/README.md)    | React SPA for guests, Organizers and door staff                                                |
| [Native](apps/ios/README.md) | SwiftUI app for iPhone, iPad and Mac, used mostly at the door                                  |
| [Deploy](deploy/README.md)   | Images and the contract with csk-infra, which runs production                                  |

## Run it locally

Use Bun 1.5.0, Node 26.15 or later on the Node 26 LTS line, and Docker Compose v2.

```sh
bun install --frozen-lockfile
cp .env.example .env
bun run dev
```

`bun run dev` starts PostgreSQL and Mailpit, applies migrations and adds the example Event when it is missing.

Open [the example Event](http://127.0.0.1:5174/events/winter-concert). Ticket emails land in [Mailpit](http://127.0.0.1:8025) and the contract is browsable in [Scalar](http://127.0.0.1:5174/api/docs). On the [staff page](http://127.0.0.1:5174/staff), sign in as Organizer, Door Staff or an ordinary member with one click. [Development](docs/development.md) covers the checks and the tests.

## Find your way

| I want to…                                           | Read                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| Understand what a Booking, Ticket or Refund is       | [Glossary](GLOSSARY.md), then [domain rules](docs/domain.md)            |
| See how the code fits together                       | [Architecture](docs/architecture.md)                                    |
| Set up, change an endpoint, migrate or run the tests | [Development](docs/development.md) and the app guides above             |
| Know why something works the way it does             | [Decisions](docs/adr/)                                                  |
| Take payments, fix a delivery or survive a bad night | [Operations runbooks](docs/operations.md)                               |
| Deploy or release                                    | [Deploy](deploy/README.md) and [releases](docs/development.md#releases) |
| Pick up or report work                               | [GitHub Issues](https://github.com/chalmers-choir/csk-bookie/issues)    |

Organization-wide conventions live in [chalmers-choir/.github](https://github.com/chalmers-choir/.github), infrastructure in [csk-infra](https://github.com/chalmers-choir/csk-infra) and shared packages in [csk-shared](https://github.com/chalmers-choir/csk-shared).
