import {
  createStandalonePerformance,
  type StandalonePerformanceInput,
} from "~/features/events/performance";
import { ordinaryPrice, ordinaryQuote } from "../../support/pricing-fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { HTTPClient } from "mollie-api-typescript";
import { createApp } from "~/app";
import { createMollieProvider, type CheckoutPayment } from "~/features/bookings/mollie";
import { createOnlineCheckout } from "~/features/bookings/online-checkout";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, onlineCheckouts, tickets } from "~/features/bookings/tables";
import { createDoorLookup } from "~/features/door/lookup";
import { findPublishedEvent } from "~/features/events/service";
import { concertEvents } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import {
  createTicketDeliveryWorker,
  loadTicketDeliveryContent,
} from "~/features/ticket-delivery/worker";
import { paymentSummary } from "~/features/ticket-delivery/copy";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
const input = {
  name: "Ada Lind",
  email: "ada@example.com",
  payment: "online",
  quote: ordinaryQuote(2, 13500),
  deliveryLocale: "en",
};

beforeAll(async () => {
  database = await createTestDatabase();
}, 30_000);
afterAll(async () => await database?.close());

async function fixture(
  slug: string,
  priceClasses: StandalonePerformanceInput["priceClasses"] = [ordinaryPrice(13500)],
) {
  const { db } = database;
  const event = await createStandalonePerformance(db, {
    slug,
    title: "Spring concert",
    description: "Songs of spring",
    venue: "Concert Hall",
    startsAt: new Date(Date.now() + 60 * 60_000),
    capacity: 2,
    status: "published",
    firstPublishedAt: new Date(),
    timeZone: "Europe/Stockholm",
    priceClasses,
    allowReservations: true,
    currency: input.quote.currency,
  });
  if (!event) throw new Error("Missing Event fixture");
  const eventId = event.id;
  let payment: CheckoutPayment | undefined;
  let creates = 0;
  let lookups = 0;
  let loseCreateResponse = false;
  let confirmations = 0;
  const apiKey = "test_bookie_fixture";
  const checkoutUrl = "https://checkout.mollie.example/test";
  const provider = createMollieProvider(
    apiKey,
    new HTTPClient({
      async fetcher(request) {
        if (!(request instanceof Request)) throw new Error("Expected a Mollie SDK request");
        const url = new URL(request.url);
        expect(url.origin).toBe("https://api.mollie.com");
        expect(url.searchParams.has("testmode")).toBe(false);
        expect(request.headers.get("authorization")).toBe(`Bearer ${apiKey}`);

        if (request.method === "POST") {
          creates++;
          expect(url.pathname).toBe("/v2/payments");
          const {
            amount,
            metadata: checkoutId,
            locale,
            redirectUrl,
            webhookUrl,
          } = await request.json();
          expect(request.headers.get("idempotency-key")).toBe(checkoutId);
          expect(amount).toEqual({ currency: "SEK", value: "270.00" });
          expect(locale).toBe("en_US");
          expect(redirectUrl).toBe(
            `http://127.0.0.1:5173/events/${slug}/checkout/${checkoutId}?lang=en`,
          );
          expect(webhookUrl).toBe(`https://test-api.example/api/mollie/webhook/${checkoutId}`);
          payment ??= {
            id: `tr_${randomUUID().replaceAll("-", "")}`,
            mode: "test",
            status: "open",
            amount,
            metadata: checkoutId,
          };
          expect(payment.metadata).toBe(checkoutId);
          if (loseCreateResponse) {
            loseCreateResponse = false;
            throw new Error("Simulated lost create response");
          }
        } else {
          lookups++;
          expect(request.method).toBe("GET");
          expect(url.pathname).toBe(`/v2/payments/${payment?.id}`);
        }

        if (!payment) throw new Error("Missing payment fixture");
        return Response.json(
          {
            ...payment,
            resource: "payment",
            description: "CSK Bookie test checkout",
            profileId: "pfl_testfixture",
            sequenceType: "oneoff",
            createdAt: new Date().toISOString(),
            _links: {
              self: {
                href: `https://api.mollie.com/v2/payments/${payment.id}`,
                type: "application/hal+json",
              },
              dashboard: { href: "https://my.mollie.com/dashboard", type: "text/html" },
              checkout: { href: checkoutUrl, type: "text/html" },
            },
          },
          {
            status: request.method === "POST" ? 201 : 200,
            headers: { "content-type": "application/hal+json" },
          },
        );
      },
    }),
  );

  const onConfirmed = () => {
    confirmations++;
  };
  function appFor(connection = db) {
    return createApp({
      getPublishedEvent: (eventSlug) => findPublishedEvent(connection, eventSlug),
      reserveBooking: createPublicBooking(connection),
      onlineCheckout: createOnlineCheckout(connection, {
        returnOrigin: "http://127.0.0.1:5173",
        webhookOrigin: "https://test-api.example",
        provider,
        onConfirmed,
      }),
    });
  }
  const app = appFor();
  async function start(key = randomUUID(), body = input, endpoint = "checkout") {
    return app.request(`/api/events/${slug}/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
  }
  async function callback(id: string, target = app) {
    if (!payment) throw new Error("Missing payment fixture");
    return target.request(`/api/mollie/webhook/${id}`, {
      method: "POST",
      body: new URLSearchParams({ id: payment.id, status: "paid" }),
    });
  }
  async function status(id: string) {
    const response = await app.request(`/api/events/${slug}/checkout/${id}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return response.json();
  }
  async function issued() {
    return db.select().from(bookings).where(eq(bookings.eventId, eventId));
  }

  return {
    appFor,
    eventId,
    concertId: event.concertId,
    start,
    callback,
    status,
    issued,
    updatePayment(values: Partial<CheckoutPayment>) {
      Object.assign(payment!, values);
    },
    loseCreateResponse() {
      loseCreateResponse = true;
    },
    get creates() {
      return creates;
    },
    get lookups() {
      return lookups;
    },
    get confirmations() {
      return confirmations;
    },
  };
}

test("a verified payment issues one Booking, one set of Tickets and one initial email", async () => {
  const ordinary = { ...ordinaryPrice(18000), doorPriceMinor: 20000 };
  const student = {
    ...ordinaryPrice(9000),
    id: randomUUID(),
    name: "Student",
    doorPriceMinor: 12000,
  };
  const selection = {
    ...input,
    quote: {
      currency: "SEK",
      lines: [ordinary, student].map((priceClass) => ({
        classId: priceClass.id,
        name: priceClass.name,
        quantity: 1,
        unitPriceMinor: priceClass.onlinePriceMinor,
      })),
    },
  };
  const checkout = await fixture("mollie-paid", [ordinary, student]);
  const key = randomUUID();
  const started = await checkout.start(key, selection);
  expect(started.status).toBe(200);
  const { checkoutId, checkoutUrl } = await started.json();
  expect(checkoutUrl).toBe("https://checkout.mollie.example/test");
  expect(await (await checkout.start(key, selection)).json()).toEqual({ checkoutId, checkoutUrl });
  expect(checkout.creates).toBe(1);
  expect((await checkout.start(key, { ...selection, name: "Another guest" })).status).toBe(409);

  expect((await checkout.start(randomUUID(), selection, "bookings")).status).toBe(409);
  expect(await checkout.issued()).toEqual([]);
  expect((await checkout.callback(checkoutId)).status).toBe(200);
  expect(await checkout.status(checkoutId)).toEqual({ status: "pending", bookingReference: null });
  expect(await checkout.issued()).toEqual([]);

  checkout.updatePayment({ mode: "live", status: "paid" });
  expect((await checkout.callback(checkoutId)).status).toBe(200);
  expect(await checkout.issued()).toEqual([]);

  await database.db
    .update(concertEvents)
    .set({ priceClasses: [{ ...ordinary, name: "General", onlinePriceMinor: 19000 }] })
    .where(eq(concertEvents.id, checkout.concertId));

  checkout.updatePayment({ mode: "test" });
  const other = database.connect();
  try {
    const responses = await Promise.all([
      checkout.callback(checkoutId),
      checkout.callback(checkoutId, checkout.appFor(other.db)),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
  } finally {
    await other.close();
  }
  const lookupsAfterConfirmation = checkout.lookups;
  expect((await checkout.callback(checkoutId)).status).toBe(200);
  expect(checkout.lookups).toBe(lookupsAfterConfirmation);
  expect(checkout.confirmations).toBe(1);
  const [booking] = await checkout.issued();
  expect(await checkout.issued()).toHaveLength(1);
  expect(booking).toBeDefined();
  if (!booking) throw new Error("Missing confirmed Booking");
  const { db } = database;
  expect(await db.$count(tickets, eq(tickets.bookingId, booking.id))).toBe(2);
  expect(await db.$count(ticketDeliveries, eq(ticketDeliveries.bookingId, booking.id))).toBe(1);
  expect(await checkout.status(checkoutId)).toEqual({
    status: "confirmed",
    bookingReference: booking.reference,
    payment: { ...selection.quote, totalDueMinor: 27000 },
  });
  expect(await (await checkout.start(key, selection)).json()).toEqual({
    checkoutId,
    checkoutUrl: null,
  });
  expect(booking.paidAt).toBeInstanceOf(Date);
  expect(booking.paidByUserId).toBeNull();
  expect((await createDoorLookup(db).getBooking(booking.eventId, booking.id))?.payment.state).toBe(
    "paid",
  );
  const content = await loadTicketDeliveryContent(db, booking.id);
  expect(content.tickets.map((ticket) => ticket.priceClassName)).toEqual(["Ordinary", "Student"]);
  expect(paymentSummary(content)).toContain("paid online (test)");

  const sent: string[] = [];
  const worker = createTicketDeliveryWorker(db, {
    mail: { from: "tickets@example.com", supportEmail: "support@example.com" },
    async send(email) {
      sent.push(email.to);
    },
  });
  await worker.runDue();
  await worker.runDue();
  expect(sent).toEqual([input.email]);
});

test("retry after a lost Mollie response reuses the same checkout", async () => {
  const checkout = await fixture("mollie-retry");
  const key = randomUUID();
  checkout.loseCreateResponse();
  expect((await checkout.start(key)).status).toBe(500);
  expect((await checkout.start(key)).status).toBe(200);
  expect(checkout.creates).toBe(2);
  expect(await checkout.issued()).toEqual([]);
});

test.each([
  ["canceled", { status: "canceled" }, "failed"],
  ["expired", { status: "paid" }, "needs_review"],
  ["wrong amount", { status: "paid", amount: { currency: "SEK", value: "1.00" } }, "needs_review"],
] as const)("%s checkout outcomes cannot issue Tickets", async (scenario, payment, expected) => {
  const checkout = await fixture(`mollie-${scenario.replaceAll(" ", "-")}`);
  const started = await checkout.start();
  expect(started.status).toBe(200);
  const { checkoutId } = await started.json();
  if (scenario === "expired") {
    await database.db
      .update(onlineCheckouts)
      .set({ expiresAt: new Date(0) })
      .where(eq(onlineCheckouts.id, checkoutId));
    expect(await checkout.status(checkoutId)).toEqual({
      status: "expired",
      bookingReference: null,
    });
  }
  checkout.updatePayment(payment);
  expect((await checkout.callback(checkoutId)).status).toBe(200);
  expect(await checkout.status(checkoutId)).toEqual({ status: expected, bookingReference: null });
  expect(await checkout.issued()).toEqual([]);
  expect(checkout.confirmations).toBe(0);
  expect(
    (await checkout.start(randomUUID(), { ...input, payment: "door" }, "bookings")).status,
  ).toBe(201);
});
