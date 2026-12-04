/**
 * This oracle owns shared Event capacity at the door Booking and Mollie
 * checkout routes, and the effect of paid callbacks on a seat hold. It
 * checks responses, checkout status and issuance after each relevant request.
 *
 * ```http
 * POST /api/events/concert/checkout   → 200 for the last seat
 * POST /api/events/concert/bookings   → 409 while that seat is held
 * POST /api/mollie/webhook/{id}      → 200 for a verified paid callback
 * GET  /api/events/concert/checkout/{id} → confirmed if the hold was active
 *                                         even during a booking pause
 * GET  /api/events/concert/checkout/{id} → needs_review if the hold expired
 * ```
 *
 * A callback can enter while the last seat is held and finish verification
 * after a door Booking takes that seat. The expiry frees the hold even
 * during verification. Decision by Liam Cotton (GitHub liamcco), 2026-12-04.
 *
 * For every valid new reservation at the current price and during the open
 * window, the request succeeds exactly when issued Tickets and active seat
 * holds leave room, as specified in docs/booking-design.md, Booking and admission
 * and Mollie test checkout. For every matching paid callback processed within
 * an active hold, the transaction issues one Booking, the held number of Tickets
 * and one initial delivery. Replays preserve that outcome, as specified by the
 * booking design and the concurrent replay test in online-checkout.test.ts.
 * For every matching paid callback whose hold has expired once it acquires
 * the Event lock, checkout goes to reconciliation without online issuance
 * and the expired hold releases its seats. Decision by Liam Cotton (GitHub
 * liamcco), 2026-12-04, and apps/api/README.md, Mollie test checkout.
 * For every Event paused with an active checkout hold, the pause blocks new
 * reservations and the existing hold can still confirm when a matching paid
 * callback is processed before expiry. Decision by Liam Cotton (GitHub
 * liamcco), 2026-12-04, and GLOSSARY.md, Booking pause.
 *
 * A running count predicts reservation responses and distinguishes sold-out
 * Events from requests that exceed the remaining places. Callback histories
 * predict cumulative issuance from the hold quantity, and the driver reads
 * checkout status and rows while another hold can still reserve places. The
 * provider checks the checkout amount independently and sends the callback
 * to the webhook URL Bookie supplied.
 * The driver can expire a hold or pause an Event while Mollie verification
 * awaits its response. A dedicated PostgreSQL connection pins time at the
 * expiry boundary and advances it while a callback waits on a real Event lock.
 * The pause history sets the stored Event flag independently of Organizer
 * schedule formatting.
 * Mollie transport, hold duration, other payment outcomes and mail sending
 * are separate.
 */
import { randomUUID } from "node:crypto";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import * as fc from "fast-check";
import postgres from "postgres";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "~/app";
import type { Database } from "~/db/client";
import type { CheckoutPayment, CheckoutProvider } from "~/features/bookings/mollie";
import { createOnlineCheckout } from "~/features/bookings/online-checkout";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, onlineCheckouts, tickets } from "~/features/bookings/tables";
import { findPublishedEvent } from "~/features/events/service";
import { events } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { createTestDatabase } from "../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let competitor: ReturnType<typeof database.connect>;
let deadlineConnection: ReturnType<typeof postgres>;
let deadlineDatabase: Database;
beforeAll(async () => {
  database = await createTestDatabase();
  competitor = database.connect();
  // The deadline histories use a separate clock. Both SQL availability and
  // checkout's clock see the same instant without relying on machine timing.
  await database.db.execute(sql`create schema oracle_clock`);
  await database.db.execute(sql`create table oracle_clock.advance (instant timestamptz not null)`);
  await database.db.execute(sql`
    create function oracle_clock.statement_timestamp()
    returns timestamptz language sql stable as
    'select coalesce(
      (select instant from oracle_clock.advance),
      current_setting(''bookie_oracle.now'')::timestamptz
    )'
  `);
  deadlineConnection = postgres(database.url, {
    connection: {
      search_path: "oracle_clock,pg_catalog,public",
      "bookie_oracle.now": new Date().toISOString(),
    },
  });
  deadlineDatabase = drizzle(deadlineConnection, { casing: "snake_case" });
}, 30_000);
afterAll(async () => {
  try {
    await Promise.all([competitor?.close(), deadlineConnection?.end()]);
  } finally {
    await database?.close();
  }
});

const seed = 20261204;
type Channel = "checkout" | "bookings";
type Reservation = { channel: Channel; quantity: number };

async function fixture(capacity: number, unitPriceMinor = 13500, db = database.db) {
  const quote = { unitPriceMinor, currency: "SEK" };
  const slug = `oracle-${randomUUID()}`;
  const [event] = await db
    .insert(events)
    .values({
      slug,
      title: "Oracle concert",
      description: "Checkout oracle fixture",
      venue: "Concert Hall",
      startsAt: new Date(Date.now() + 3_600_000),
      capacity,
      status: "published",
      firstPublishedAt: new Date(),
      timeZone: "Europe/Stockholm",
      doorPriceMinor: quote.unitPriceMinor,
      currency: quote.currency,
    })
    .returning({ id: events.id });
  if (!event) throw new Error("Missing Event fixture");

  const payments = new Map<
    string,
    { payment: CheckoutPayment; webhookPath?: string; amountMatches: boolean }
  >();
  let expectedPaymentQuantity = 0;
  let beforeVerification: () => Promise<void> = async () => {};
  let beforeProviderResponse: (id: string) => Promise<void> = async () => {};
  const paymentId = (checkoutId: string) => "tr_" + checkoutId.replaceAll("-", "");
  const provider: CheckoutProvider = {
    async create({ checkoutId, amount, webhookUrl }) {
      const totalMinor = unitPriceMinor * expectedPaymentQuantity;
      const kronor = Math.floor(totalMinor / 100);
      const ore = String(totalMinor % 100).padStart(2, "0");
      const payment = {
        id: paymentId(checkoutId),
        metadata: checkoutId,
        mode: "test",
        status: "paid",
        amount: {
          currency: quote.currency,
          value: `${kronor}.${ore}`,
        },
      };
      // Mollie exposes checkout for the amount the guest was actually quoted.
      payments.set(payment.id, {
        payment,
        webhookPath: URL.parse(webhookUrl ?? "")?.pathname,
        amountMatches:
          amount?.currency === payment.amount.currency && amount.value === payment.amount.value,
      });
      await beforeProviderResponse(checkoutId);
      return { ...payment, checkoutUrl: `https://checkout.mollie.example/${payment.id}` };
    },
    async get(id) {
      await beforeVerification();
      const checkout = payments.get(id);
      if (!checkout) throw new Error("Missing Mollie payment fixture");
      return checkout.payment;
    },
  };
  function appFor(connection: Database) {
    return createApp({
      getPublishedEvent: (eventSlug) => findPublishedEvent(connection, eventSlug),
      reserveBooking: createPublicBooking(connection),
      onlineCheckout: createOnlineCheckout(connection, {
        eventSlug: slug,
        returnOrigin: "https://bookie.example",
        webhookOrigin: "https://bookie.example",
        provider,
      }),
    });
  }
  const app = appFor(db);
  const competingApp = appFor(competitor.db);
  async function callback(id: string, competing = false) {
    const webhookPath = payments.get(paymentId(id))?.webhookPath;
    if (!webhookPath) return null;
    const response = await (competing ? competingApp : app).request(webhookPath, {
      method: "POST",
      body: new URLSearchParams({ id: paymentId(id) }),
    });
    return response.status;
  }
  return {
    async reserve({ channel, quantity }: Reservation) {
      if (channel === "checkout") expectedPaymentQuantity = quantity;
      const response = await app.request(`/api/events/${slug}/${channel}`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        body: JSON.stringify({ name: "Ada Lind", email: "ada@example.com", quantity, quote }),
      });
      const body: {
        checkoutId?: string;
        checkoutUrl?: string | null;
        code?: string;
        ticketCount?: number;
      } = await response.json();
      return { http: response.status, ...body };
    },
    async status(id: string) {
      const response = await app.request(`/api/events/${slug}/checkout/${id}`);
      const body: { status?: string; bookingReference?: string | null } = await response.json();
      return { http: response.status, ...body };
    },
    callback,
    async callbackWaitingForEventLock(id: string) {
      let response: Promise<number | null> | undefined;
      let settled = false;
      try {
        const blocked = await competitor.db.transaction(async (tx) => {
          await tx
            .select({ id: events.id })
            .from(events)
            .where(eq(events.id, event.id))
            .for("update");
          const [hold] = await tx
            .select({ deadline: onlineCheckouts.expiresAt })
            .from(onlineCheckouts)
            .where(eq(onlineCheckouts.id, id));
          if (!hold) return false;

          response = callback(id).finally(() => {
            settled = true;
          });
          // Advance the clock only once PostgreSQL sees the callback waiting
          // on this transaction. The unlock exposes the new time atomically.
          const stopAt = performance.now() + 3_000;
          while (!settled && performance.now() < stopAt) {
            const [lock] = await tx.execute<{ blocked: boolean }>(sql`
              select exists (
                select 1 from pg_locks
                where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
              ) as blocked
            `);
            if (lock?.blocked) {
              await tx.execute(sql`
                insert into oracle_clock.advance values (${hold.deadline.toISOString()}::timestamptz)
              `);
              return true;
            }
          }
          return false;
        });
        return { http: await response, blocked };
      } finally {
        await response;
      }
    },
    checkoutLinkMatches(id: string | undefined, url: string | null | undefined) {
      return Boolean(
        id &&
        payments.get(paymentId(id))?.amountMatches &&
        url === `https://checkout.mollie.example/${paymentId(id)}`,
      );
    },
    async paidBookingMatches(id: string) {
      const [booking] = await db
        .select({
          paidAt: bookings.paidAt,
          unitPriceMinor: bookings.unitPriceMinor,
          currency: bookings.currency,
        })
        .from(bookings)
        .where(and(eq(bookings.eventId, event.id), eq(bookings.molliePaymentId, paymentId(id))));
      return Boolean(
        booking?.paidAt &&
        booking.unitPriceMinor === unitPriceMinor &&
        booking.currency === quote.currency,
      );
    },
    async checkoutPaymentMatches(id: string) {
      const [checkout] = await db
        .select({ paymentId: onlineCheckouts.molliePaymentId })
        .from(onlineCheckouts)
        .where(eq(onlineCheckouts.id, id));
      return checkout?.paymentId === paymentId(id);
    },
    async expire(id: string, exact = false) {
      await db
        .update(onlineCheckouts)
        .set({
          expiresAt: exact
            ? sql`statement_timestamp()`
            : sql`statement_timestamp() - interval '1 second'`,
        })
        .where(eq(onlineCheckouts.id, id));
    },
    async pauseBookings() {
      await db.update(events).set({ bookingsPaused: true }).where(eq(events.id, event.id));
    },
    beforeProviderResponse(task: (checkoutId: string) => Promise<void>) {
      beforeProviderResponse = task;
    },
    duringVerification(task: () => Promise<void>) {
      beforeVerification = task;
    },
    async issuance() {
      const rows = await db
        .select({ id: bookings.id, reference: bookings.reference })
        .from(bookings)
        .where(eq(bookings.eventId, event.id));
      const ids = rows.map(({ id }) => id);
      return {
        count: rows.length,
        tickets: await db.$count(tickets, inArray(tickets.bookingId, ids)),
        deliveries: await db.$count(ticketDeliveries, inArray(ticketDeliveries.bookingId, ids)),
        reference: rows[0]?.reference,
      };
    },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function hold(f: Fixture, quantity: number) {
  const response = await f.reserve({ channel: "checkout", quantity });
  return {
    http: response.http,
    id: response.checkoutId ?? "",
    canPay: f.checkoutLinkMatches(response.checkoutId, response.checkoutUrl),
  };
}

function compare(
  trace: readonly Observation[],
  law: string,
  checkpoint: string,
  expected: unknown,
) {
  return (
    differs(
      checkpoint,
      law,
      trace.find((entry) => entry.checkpoint === checkpoint)?.value,
      expected,
    ) ?? pass
  );
}

const capacityLaw = "shared Event capacity";
const quantity = fc.integer({ min: 1, max: 10 });
// Zero-capacity Events are valid, but zero or fractional Ticket requests are
// outside the public booking input. Changing channels preserves the seat cost.
const capacityHistory = fc.record({
  capacity: fc.integer({ min: 0, max: 30 }),
  reservations: fc.array(
    fc.record({ channel: fc.constantFrom<Channel>("checkout", "bookings"), quantity }),
    { minLength: 1, maxLength: 6 },
  ),
});
oracleProperty({
  id: "mollie-shared-event-capacity",
  owns: [
    "apps/api/src/features/bookings/online-checkout.ts#createOnlineCheckout",
    "apps/api/src/features/bookings/public-service.ts#checkBookingAvailability",
    "apps/api/src/features/events/reservations.ts#eventCommittedAndHeldTicketCount",
  ],
  law: {
    statement:
      "For every valid new reservation during an open booking window at the current price, the request succeeds exactly when its quantity fits after subtracting issued Tickets and active holds.",
    authority: "docs/booking-design.md, Booking and admission and Mollie test checkout",
    limits:
      "Generated sequences contain at most six serial requests to an Event with up to 30 places. Capacity released by expiry is exercised by the reconciliation property.",
  },
  histories: {
    arbitrary: capacityHistory,
    runs: 25,
    fixedSeeds: [seed],
    bases: 1,
    states: ["last seat", "partly available", "empty Event"],
    constructed: [
      {
        name: "hold the last seat",
        enters: ["last seat"],
        build: () => ({
          capacity: 1,
          reservations: [
            { channel: "checkout", quantity: 1 },
            { channel: "bookings", quantity: 1 },
          ],
        }),
      },
      {
        name: "ask for more than remains",
        enters: ["partly available"],
        build: () => ({
          capacity: 3,
          reservations: [
            { channel: "bookings", quantity: 2 },
            { channel: "checkout", quantity: 2 },
          ],
        }),
      },
      {
        name: "zero capacity",
        enters: ["empty Event"],
        build: () => ({ capacity: 0, reservations: [{ channel: "checkout", quantity: 1 }] }),
      },
    ],
  },
  // Accepted requests consume their quantity regardless of channel.
  model({ capacity, reservations }) {
    let places = capacity;
    return reservations.map((request) => {
      if (request.quantity > places) {
        return { http: 409, code: places === 0 ? "SOLD_OUT" : "INSUFFICIENT_CAPACITY" };
      }
      places -= request.quantity;
      return request.channel === "checkout"
        ? { http: 200, canPay: true }
        : { http: 201, ticketCount: request.quantity };
    });
  },
  reached({ capacity, reservations }, trace) {
    if (capacity === 0) return ["empty Event"];
    const responses = trace.find((entry) => entry.checkpoint === "reservations")?.value as
      | { http: number }[]
      | undefined;
    const consumed = reservations[0]?.quantity ?? 0;
    const firstStatus = responses?.[0]?.http;
    if (reservations.length < 2 || (firstStatus !== 200 && firstStatus !== 201)) return [];
    if (consumed === capacity) return ["last seat"];
    return consumed + (reservations[1]?.quantity ?? 0) > capacity ? ["partly available"] : [];
  },
  async driver({ capacity, reservations }, observe) {
    const f = await fixture(capacity);
    const responses = [];
    for (const request of reservations) {
      const { http, code, checkoutId, checkoutUrl, ticketCount } = await f.reserve(request);
      if (http === 200)
        responses.push({ http, canPay: f.checkoutLinkMatches(checkoutId, checkoutUrl) });
      else if (http === 201) responses.push({ http, ticketCount });
      else responses.push({ http, code });
    }
    observe("reservations", responses);
  },
  check(_plan, trace, expected) {
    return compare(trace, capacityLaw, "reservations", expected);
  },
  calibrations: [
    {
      name: "accept the door Booking over the hold",
      law: capacityLaw,
      history: { constructed: "hold the last seat" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "reservations"
            ? {
                ...entry,
                value: [
                  { http: 200, canPay: true },
                  { http: 201, ticketCount: 1 },
                ],
              }
            : entry,
        ),
    },
  ],
});

const confirmationLaw = "paid confirmation and replay";
oracleProperty({
  id: "mollie-paid-confirmation-and-replay",
  owns: ["apps/api/src/features/bookings/online-checkout.ts#createOnlineCheckout"],
  law: {
    statement:
      "For every matching paid callback processed while its hold is active, checkout confirms one Booking, issues the held number of Tickets, and queues one initial delivery. Repeated callbacks preserve that outcome.",
    authority:
      "docs/booking-design.md, Mollie test checkout, and apps/api/test/integration/bookings/online-checkout.test.ts, concurrent replay",
    limits:
      "The Mollie response is a matching paid SEK payment. Unit prices range from 1 öre to SEK 1,000. Histories use up to four replay requests and may include a second active hold.",
  },
  histories: {
    arbitrary: fc.record({
      quantity,
      otherQuantity: fc.integer({ min: 0, max: 10 }),
      spareSeats: fc.integer({ min: 0, max: 2 }),
      beforeProviderResponse: fc.boolean(),
      concurrent: fc.boolean(),
      unitPriceMinor: fc.integer({ min: 1, max: 100_000 }),
      replays: fc.integer({ min: 0, max: 4 }),
    }),
    runs: 25,
    fixedSeeds: [seed],
    bases: 1,
    states: [
      "confirmed",
      "replayed concurrently",
      "replayed sequentially",
      "another hold remains active",
      "paid before provider response",
    ],
    constructed: [
      {
        name: "confirm then replay",
        enters: ["confirmed", "replayed sequentially"],
        build: () => ({
          quantity: 1,
          otherQuantity: 0,
          spareSeats: 0,
          beforeProviderResponse: false,
          concurrent: false,
          unitPriceMinor: 13500,
          replays: 1,
        }),
      },
      {
        name: "overlapping callbacks",
        enters: ["confirmed", "replayed concurrently"],
        build: () => ({
          quantity: 10,
          otherQuantity: 0,
          spareSeats: 0,
          beforeProviderResponse: false,
          concurrent: true,
          unitPriceMinor: 13505,
          replays: 0,
        }),
      },
      {
        name: "confirm the second of two holds",
        enters: ["confirmed", "another hold remains active"],
        build: () => ({
          quantity: 2,
          otherQuantity: 3,
          spareSeats: 1,
          beforeProviderResponse: false,
          concurrent: false,
          unitPriceMinor: 13505,
          replays: 0,
        }),
      },
      {
        name: "paid callback before Mollie returns the checkout URL",
        enters: ["confirmed", "paid before provider response"],
        build: () => ({
          quantity: 1,
          otherQuantity: 0,
          spareSeats: 0,
          beforeProviderResponse: true,
          concurrent: false,
          unitPriceMinor: 13500,
          replays: 0,
        }),
      },
    ],
  },
  // A paid hold becomes one Booking. Each replay sees the same issuance.
  model({ quantity, otherQuantity, spareSeats, beforeProviderResponse, concurrent, replays }) {
    const issued = {
      http: 200,
      status: "confirmed",
      count: 1,
      tickets: quantity,
      deliveries: 1,
      matchingReference: true,
      sameReference: true,
      paidBookingMatches: true,
    };
    return {
      started: 200,
      canPay: !beforeProviderResponse,
      paymentRecordedBeforeResponse: beforeProviderResponse ? true : null,
      callbacks: Array.from({ length: concurrent ? 2 : 1 }, () => 200),
      issuance: Array.from({ length: 1 + replays }, () => issued),
      otherHold:
        otherQuantity > 0 ? { status: "pending", differentCheckout: true, canPay: true } : null,
      nextDoorRequest:
        spareSeats > 0
          ? { http: 201, code: undefined, ticketCount: 1 }
          : { http: 409, code: "SOLD_OUT", ticketCount: undefined },
    };
  },
  async driver(
    {
      quantity,
      otherQuantity,
      spareSeats,
      beforeProviderResponse,
      concurrent,
      unitPriceMinor,
      replays,
    },
    observe,
  ) {
    const f = await fixture(quantity + otherQuantity + spareSeats, unitPriceMinor);
    const other = otherQuantity > 0 ? await hold(f, otherQuantity) : null;
    const confirm = async (id: string) =>
      concurrent ? Promise.all([f.callback(id), f.callback(id, true)]) : [await f.callback(id)];
    let earlyCallbacks: (number | null)[] | undefined;
    let paymentRecordedBeforeResponse: boolean | null = null;
    if (beforeProviderResponse) {
      f.beforeProviderResponse(async (id) => {
        earlyCallbacks = await confirm(id);
        paymentRecordedBeforeResponse = await f.checkoutPaymentMatches(id);
        if ((await f.status(id)).status === "confirmed")
          observe("reach", "paid before provider response");
      });
    }
    const { http, id, canPay } = await hold(f, quantity);
    const callbacks = earlyCallbacks ?? (await confirm(id));
    const issuance = [];
    let originalReference: string | null | undefined;
    for (let replay = 0; replay <= replays; replay++) {
      if (replay > 0) callbacks.push(await f.callback(id));
      const status = await f.status(id);
      const { reference, ...rows } = await f.issuance();
      originalReference ??= status.bookingReference;
      issuance.push({
        http: status.http,
        status: status.status,
        ...rows,
        matchingReference: Boolean(reference) && status.bookingReference === reference,
        sameReference: status.bookingReference === originalReference,
        paidBookingMatches: await f.paidBookingMatches(id),
      });
      if (status.status === "confirmed")
        observe("reach", replay === 0 ? "confirmed" : "replayed sequentially");
    }
    if (concurrent && issuance[0]?.status === "confirmed")
      observe("reach", "replayed concurrently");
    const otherHold = other && {
      status: (await f.status(other.id)).status,
      differentCheckout: other.id !== id,
      canPay: other.canPay,
    };
    if (otherHold?.status === "pending") observe("reach", "another hold remains active");
    const nextDoorRequest = await f.reserve({ channel: "bookings", quantity: 1 });
    observe("confirmation", {
      started: http,
      canPay,
      paymentRecordedBeforeResponse,
      callbacks: callbacks.slice(0, concurrent ? 2 : 1),
      issuance,
      otherHold,
      nextDoorRequest: {
        http: nextDoorRequest.http,
        code: nextDoorRequest.code,
        ticketCount: nextDoorRequest.ticketCount,
      },
    });
    observe("replay callbacks", callbacks.slice(concurrent ? 2 : 1));
  },
  check({ replays }, trace, expected) {
    const replayStatuses = trace.find((entry) => entry.checkpoint === "replay callbacks")?.value;
    return (
      differs(
        "replay callbacks",
        confirmationLaw,
        replayStatuses,
        Array.from({ length: replays }, () => 200),
      ) ?? compare(trace, confirmationLaw, "confirmation", expected)
    );
  },
  calibrations: [
    {
      name: "fail to acknowledge a replay",
      law: confirmationLaw,
      history: { constructed: "confirm then replay" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "replay callbacks" ? { ...entry, value: [500] } : entry,
        ),
    },
  ],
});

const expiryLaw = "expired hold reconciliation";
const expiryHistory = fc.record({
  quantity,
  timing: fc.constantFrom(
    "already expired",
    "at deadline",
    "during verification",
    "before provider response",
    "while waiting for Event lock",
  ),
  takeReleasedSeats: fc.boolean(),
});

const pauseLaw = "booking pause preserves active online holds";
oracleProperty({
  id: "mollie-active-hold-completes-during-pause",
  owns: [
    "apps/api/src/features/bookings/online-checkout.ts#createOnlineCheckout",
    "apps/api/src/features/bookings/public-service.ts#checkBookingAvailability",
  ],
  law: {
    statement:
      "For every Event paused with an active checkout hold, the pause blocks new reservations and the existing hold can still confirm when a matching paid callback is processed before expiry.",
    authority:
      "Decision by Liam Cotton (GitHub liamcco), 2026-12-04: let existing online holds complete during a booking pause. GLOSSARY.md, Booking pause, defines the stop to new bookings.",
    limits:
      "The driver sets the stored pause flag and exercises the guest and webhook routes. The Organizer command is covered separately by the pause probe and Organizer integration tests.",
  },
  histories: {
    arbitrary: fc.record({ quantity, pauseDuringVerification: fc.boolean() }),
    runs: 25,
    fixedSeeds: [seed],
    bases: 1,
    states: ["paused before callback", "paused during verification"],
    constructed: [
      {
        name: "pause before the paid callback begins",
        enters: ["paused before callback"],
        build: () => ({ quantity: 1, pauseDuringVerification: false }),
      },
      {
        name: "pause while Mollie is being checked",
        enters: ["paused during verification"],
        build: () => ({ quantity: 10, pauseDuringVerification: true }),
      },
    ],
  },
  // One seat remains available by capacity, so the pause alone blocks new reservations.
  model({ quantity }) {
    return {
      started: 200,
      pending: "pending",
      newReservations: [
        { http: 409, code: "BOOKING_CLOSED" },
        { http: 409, code: "BOOKING_CLOSED" },
      ],
      callback: 200,
      checkout: { http: 200, status: "confirmed", matchingReference: true },
      issuance: { count: 1, tickets: quantity, deliveries: 1 },
    };
  },
  async driver({ quantity, pauseDuringVerification }, observe) {
    const f = await fixture(quantity + 1);
    const { http: started, id } = await hold(f, quantity);
    const pending = (await f.status(id)).status;
    const newReservations: { http: number; code?: string }[] = [];
    const pauseAndTryReservations = async () => {
      await f.pauseBookings();
      for (const channel of ["bookings", "checkout"] as const) {
        const { http, code } = await f.reserve({ channel, quantity: 1 });
        newReservations.push({ http, code });
      }
      if (pending === "pending" && newReservations.every(({ code }) => code === "BOOKING_CLOSED")) {
        observe(
          "reach",
          pauseDuringVerification ? "paused during verification" : "paused before callback",
        );
      }
    };
    if (pauseDuringVerification) f.duringVerification(pauseAndTryReservations);
    else await pauseAndTryReservations();

    const callback = await f.callback(id);
    const status = await f.status(id);
    const { reference, ...issuance } = await f.issuance();
    observe("paused checkout", {
      started,
      pending,
      newReservations,
      callback,
      checkout: {
        http: status.http,
        status: status.status,
        matchingReference: Boolean(reference) && status.bookingReference === reference,
      },
      issuance,
    });
  },
  check(_plan, trace, expected) {
    return compare(trace, pauseLaw, "paused checkout", expected);
  },
  calibrations: [
    {
      name: "send an active hold to reconciliation because bookings are paused",
      law: pauseLaw,
      history: { constructed: "pause before the paid callback begins" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "paused checkout" && typeof entry.value === "object"
            ? {
                ...entry,
                value: {
                  ...entry.value,
                  checkout: { http: 200, status: "needs_review", matchingReference: false },
                  issuance: { count: 0, tickets: 0, deliveries: 0 },
                },
              }
            : entry,
        ),
    },
  ],
});
oracleProperty({
  id: "mollie-expiry-releases-held-places",
  owns: ["apps/api/src/features/bookings/online-checkout.ts#createOnlineCheckout"],
  law: {
    statement:
      "For every matching paid callback whose hold has expired once it acquires the Event lock, checkout goes to reconciliation without issuing online Tickets, and the expired hold releases its seats.",
    authority:
      "apps/api/README.md, Mollie test checkout. Decision by Liam Cotton (GitHub liamcco), 2026-12-04: check hold expiry after acquiring the Event lock and reconcile if the hold expired while waiting.",
    limits:
      "Expiry advances through the stored deadline. The model also checks paid callbacks received before Mollie returns the checkout URL. It does not measure the duration of the hold.",
  },
  histories: {
    arbitrary: expiryHistory,
    runs: 25,
    fixedSeeds: [seed],
    bases: 1,
    states: [
      "expired at arrival",
      "exactly at deadline",
      "expired before provider response",
      "expired during verification",
      "expired while waiting for Event lock",
      "door uses released seats",
    ],
    constructed: [
      {
        name: "late callback",
        enters: ["expired at arrival"],
        build: () => ({ quantity: 1, timing: "already expired", takeReleasedSeats: false }),
      },
      {
        name: "payment at the exact deadline",
        enters: ["exactly at deadline"],
        build: () => ({ quantity: 1, timing: "at deadline", takeReleasedSeats: false }),
      },
      {
        name: "expired payment reaches Bookie before Mollie returns the checkout URL",
        enters: ["expired before provider response"],
        build: () => ({
          quantity: 1,
          timing: "before provider response",
          takeReleasedSeats: false,
        }),
      },
      {
        name: "verification crosses expiry",
        enters: ["expired during verification", "door uses released seats"],
        build: () => ({ quantity: 1, timing: "during verification", takeReleasedSeats: true }),
      },
      {
        name: "verified payment waits on the Event lock across expiry",
        enters: ["expired while waiting for Event lock", "door uses released seats"],
        build: () => ({
          quantity: 1,
          timing: "while waiting for Event lock",
          takeReleasedSeats: false,
        }),
      },
    ],
  },
  // Only the competing door Booking owns Tickets when verification finishes late.
  model({ quantity, timing, takeReleasedSeats }) {
    const duringVerification = timing === "during verification";
    const duringLockWait = timing === "while waiting for Event lock";
    const doorAlreadyBooked = duringVerification && takeReleasedSeats;
    return {
      started: 200,
      canPay: timing !== "before provider response",
      before: duringVerification || duringLockWait ? "pending" : "expired",
      verification: duringLockWait ? { holdStatus: "pending", blockedOnEventLock: true } : null,
      afterExpiry: duringLockWait ? null : "expired",
      callback: 200,
      replay: 200,
      reconciliationPaymentMatches: true,
      reconciliationBeforeProviderResponse:
        timing === "before provider response"
          ? { status: "needs_review", paymentMatches: true }
          : null,
      status: { http: 200, status: "needs_review", bookingReference: null },
      count: doorAlreadyBooked ? 1 : 0,
      tickets: doorAlreadyBooked ? quantity : 0,
      deliveries: doorAlreadyBooked ? 1 : 0,
      door: 201,
    };
  },
  async driver({ quantity, timing, takeReleasedSeats }, observe) {
    const duringVerification = timing === "during verification";
    const duringLockWait = timing === "while waiting for Event lock";
    const atDeadline = timing === "at deadline";
    const f = await fixture(
      quantity,
      13500,
      atDeadline || duringLockWait ? deadlineDatabase : database.db,
    );
    try {
      const beforeProviderResponse = timing === "before provider response";
      let earlyResult:
        | {
            before: string | undefined;
            callback: number | null;
            status: string | undefined;
            paymentMatches: boolean;
          }
        | undefined;
      if (beforeProviderResponse) {
        f.beforeProviderResponse(async (id) => {
          await f.expire(id);
          const before = (await f.status(id)).status;
          const callback = await f.callback(id);
          earlyResult = {
            before,
            callback,
            status: (await f.status(id)).status,
            paymentMatches: await f.checkoutPaymentMatches(id),
          };
        });
      }
      const holdResponse = await hold(f, quantity);
      const { id } = holdResponse;
      if (!duringVerification && !beforeProviderResponse && !duringLockWait)
        await f.expire(id, atDeadline);
      const before = earlyResult?.before ?? (await f.status(id)).status;
      let afterExpiry = duringLockWait ? null : before;
      let verifiedWhile: string | undefined;
      let door: number | undefined;
      const bookReleasedSeats = async () =>
        (await f.reserve({ channel: "bookings", quantity })).http;
      if (duringVerification) {
        f.duringVerification(async () => {
          await f.expire(id);
          afterExpiry = (await f.status(id)).status;
          if (takeReleasedSeats) door = await bookReleasedSeats();
        });
      }
      if (duringLockWait) {
        f.duringVerification(async () => {
          verifiedWhile = (await f.status(id)).status;
        });
      }
      const waitingCallback = duringLockWait ? await f.callbackWaitingForEventLock(id) : null;
      const callback = waitingCallback
        ? waitingCallback.http
        : earlyResult
          ? earlyResult.callback
          : await f.callback(id);
      f.duringVerification(async () => {});
      const replay = await f.callback(id);
      const status = await f.status(id);
      const reconciliationPaymentMatches = await f.checkoutPaymentMatches(id);
      const { count, tickets, deliveries } = await f.issuance();
      door ??= await bookReleasedSeats();
      if (before === "expired") {
        const state = atDeadline
          ? "exactly at deadline"
          : beforeProviderResponse
            ? "expired before provider response"
            : "expired at arrival";
        observe("reach", state);
      }
      if (before === "pending" && afterExpiry === "expired")
        observe("reach", "expired during verification");
      if (verifiedWhile === "pending" && waitingCallback?.blocked)
        observe("reach", "expired while waiting for Event lock");
      if (door === 201) observe("reach", "door uses released seats");
      observe("reconciliation", {
        started: holdResponse.http,
        canPay: holdResponse.canPay,
        before,
        verification: waitingCallback
          ? { holdStatus: verifiedWhile, blockedOnEventLock: waitingCallback.blocked }
          : null,
        afterExpiry,
        callback,
        replay,
        reconciliationPaymentMatches,
        reconciliationBeforeProviderResponse: earlyResult
          ? { status: earlyResult.status, paymentMatches: earlyResult.paymentMatches }
          : null,
        status,
        count,
        tickets,
        deliveries,
        door,
      });
    } finally {
      if (duringLockWait) await deadlineDatabase.execute(sql`delete from oracle_clock.advance`);
    }
  },
  check(_plan, trace, expected) {
    return compare(trace, expiryLaw, "reconciliation", expected);
  },
  calibrations: [
    {
      name: "keep the released seats unavailable",
      law: expiryLaw,
      history: { constructed: "verification crosses expiry" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "reconciliation" && typeof entry.value === "object"
            ? { ...entry, value: { ...entry.value, door: 409 } }
            : entry,
        ),
    },
  ],
});
