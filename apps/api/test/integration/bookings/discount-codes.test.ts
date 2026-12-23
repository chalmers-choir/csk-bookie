import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createApp } from "~/app";
import type { CheckoutPayment } from "~/features/payments/mollie";
import { createOnlineCheckout } from "~/features/payments/online-checkout";
import { createPublicBooking } from "~/features/bookings/public-service";
import { onlineCheckouts } from "~/features/payments/tables";
import { createDiscounts } from "~/features/discounts/service";
import { insertEventWithPerformance } from "~/features/events/performance";
import { findPublicEvent } from "~/features/events/service";
import { performances } from "~/features/events/tables";
import { ordinaryLine, ordinaryPrice } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase();
}, 30_000);
afterAll(async () => await database?.close());

async function fixture(slug: string, priceMinor = 7500) {
  const { db } = database;
  const first = await insertEventWithPerformance(db, {
    slug,
    title: "Spring concert",
    summary: "Songs of spring",
    body: "An evening of spring songs.",
    venue: "Concert Hall",
    address: "Götaplatsen 8, Göteborg",
    startsAt: new Date(Date.now() + 60 * 60_000),
    capacity: 10,
    status: "published",
    firstPublishedAt: new Date(),
    timeZone: "Europe/Stockholm",
    priceClasses: [ordinaryPrice()],
    allowOnline: true,
    allowReservations: true,
    currency: "SEK",
  });
  if (!first) throw new Error("Could not create first Performance");
  const [second] = await db
    .insert(performances)
    .values({
      eventId: first.eventId,
      venue: "Vasaaulan",
      address: "Hörsalsvägen 1, Göteborg",
      capacity: 10,
      startsAt: new Date(Date.now() + 25 * 60 * 60_000),
      status: "published",
      firstPublishedAt: new Date(),
      timeZone: first.timeZone,
    })
    .returning();
  if (!second) throw new Error("Could not create second Performance");

  const payments = new Map<string, CheckoutPayment>();
  const checkout = createOnlineCheckout(db, {
    returnOrigin: "http://127.0.0.1:5173",
    webhookOrigin: "https://example.test",
    provider: {
      async create({ checkoutId, amount }) {
        const id = `tr_${checkoutId.replaceAll("-", "")}`;
        const payment = { id, mode: "live", status: "open", amount, metadata: checkoutId };
        payments.set(id, payment);
        return { ...payment, checkoutUrl: "https://example.test/pay" };
      },
      async get(id) {
        const payment = payments.get(id);
        if (!payment) throw new Error("Could not find payment fixture");
        return payment;
      },
      refund: async () => {
        throw new Error("Refunds are not used here");
      },
      listRefunds: async () => [],
    },
  });
  const app = createApp({
    reserveBooking: createPublicBooking(db),
    onlineCheckout: checkout,
    discounts: createDiscounts(db),
    async resolveStaffActor(headers) {
      const role = headers.get("fixture-role");
      if (role === "organizer") return { id: randomUUID(), role };
      if (role === "door") return { id: randomUUID(), role, performanceIds: [first.id] };
      return null;
    },
  });
  const root = `/api/staff/events/${first.eventId}/discounts`;
  function request(path: string, method: string, body?: unknown, headers?: Record<string, string>) {
    return app.request(path, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  function staff(path: string, method = "GET", body?: unknown, role = "organizer") {
    return request(root + path, method, body, { "fixture-role": role });
  }
  const priceResponse = await staff("/price-classes", "POST", { name: "Friends", priceMinor });
  expect(priceResponse.status).toBe(201);
  const price = await priceResponse.json();
  function createCode(
    ticketLimit: number | null,
    code = "FRIENDS",
    expiresAtLocal: string | null = null,
  ) {
    return staff("/codes", "POST", {
      code,
      priceClassId: price.id,
      ticketLimit,
      expiresAtLocal,
      note: "Choir alumni",
    });
  }
  const line = (quantity: number) => ({
    classId: price.id,
    name: "Friends",
    unitPriceMinor: priceMinor,
    quantity,
  });
  function book(
    show: string,
    {
      key = randomUUID(),
      payment = "door",
      endpoint = "bookings",
      lines = [line(1)],
      code = "friends",
    } = {},
  ) {
    return request(
      `/api/performances/${show}/${endpoint}`,
      "POST",
      {
        name: "Ada Lind",
        email: "ada@example.test",
        payment,
        quote: { currency: "SEK", lines },
        discountCode: code || undefined,
      },
      { "idempotency-key": key },
    );
  }
  function lookUp(show: string, code = "  friends  ") {
    return request(`/api/performances/${show}/discount`, "POST", { code });
  }
  async function pay(checkoutId: string) {
    const payment = [...payments.values()].find((item) => item.metadata === checkoutId);
    if (!payment) throw new Error("Could not find started payment");
    payment.status = "paid";
    await checkout.receive(checkoutId, payment.id);
  }
  return { first, second, staff, lookUp, book, line, createCode, pay };
}

test("code-only classes are hidden and codes are scoped, customizable, and Organizer-only", async () => {
  const show = await fixture("discount-scope");
  const other = await fixture("discount-other");
  expect((await show.staff("", "GET", undefined, "door")).status).toBe(403);
  expect((await show.staff("", "GET", undefined, "guest")).status).toBe(401);
  const priceClassPath = `/price-classes/${show.line(1).classId}`;
  expect(
    (await show.staff(priceClassPath, "PATCH", { name: "Friends", priceMinor: 7500 })).status,
  ).toBe(200);
  expect((await show.createCode(null, "friends")).status).toBe(201);
  const locked = await show.staff(priceClassPath, "PATCH", {
    name: "Different offer",
    priceMinor: 5000,
  });
  expect(locked.status).toBe(409);
  expect(await locked.json()).toEqual({ code: "DISCOUNT_PRICE_CLASS_IN_USE" });
  expect((await show.createCode(2, "  FRIENDS  ")).status).toBe(409);
  expect((await other.lookUp(other.first.id)).status).toBe(409);
  expect((await other.createCode(1)).status).toBe(201);
  expect((await show.createCode(3, "CHOIR-NIGHT_2")).status).toBe(201);
  expect((await show.createCode(10, "DEADLINE", "2025-10-26T02:30")).status).toBe(400);
  const deadline = await show.createCode(10, "DEADLINE", "2025-01-02T17:00");
  expect(deadline.status).toBe(201);
  const { id: deadlineId } = await deadline.json();
  expect((await show.staff(`/codes/${deadlineId}`, "PATCH", { disabled: true })).status).toBe(200);
  expect((await show.staff(`/codes/${deadlineId}`, "PATCH", { disabled: false })).status).toBe(200);
  expect((await show.lookUp(show.second.id, "deadline")).status).toBe(409);
  expect(
    (
      await findPublicEvent(
        database.db,
        { slug: show.first.event.slug },
        { origin: "http://localhost" },
      )
    )?.priceClasses.map(({ name }) => name),
  ).toEqual(["Ordinary"]);
  const denied = await show.book(show.first.id, { code: "" });
  expect(denied.status).toBe(409);
  expect(await denied.json()).toMatchObject({
    code: "PRICE_CHANGED",
    priceClasses: [ordinaryPrice()],
  });
  const unlocked = await show.lookUp(show.second.id);
  expect(unlocked.status).toBe(200);
  expect(unlocked.headers.get("cache-control")).toBe("no-store");
  expect(await unlocked.json()).toEqual({
    priceClass: {
      id: show.line(1).classId,
      name: "Friends",
      onlinePriceMinor: 7500,
      doorPriceMinor: null,
    },
    remaining: null,
  });
});

test("two Performances compete for the same quota, while mixing prices and replaying safely", async () => {
  const show = await fixture("discount-race");
  const { id } = await (await show.createCode(2)).json();
  const key = randomUUID();
  const lines = [show.line(2), ordinaryLine(1)];
  const slugs = [show.first.id, show.second.id];
  const results = await Promise.all(slugs.map((slug) => show.book(slug, { key, lines })));
  expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
  const winner = results.findIndex(({ status }) => status === 201);
  const confirmation = await results[winner]!.json();
  expect(confirmation).toMatchObject({ ticketCount: 3, totalDueMinor: 27500, paymentState: "due" });
  expect(await results[1 - winner]!.json()).toEqual({ code: "DISCOUNT_UNAVAILABLE", remaining: 0 });
  const replay = await show.book(slugs[winner]!, { key, lines, code: "FRIENDS" });
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual(confirmation);
  expect((await show.staff(`/codes/${id}`, "PATCH", { ticketLimit: 1 })).status).toBe(409);
  expect(
    (await show.staff(`/codes/${id}`, "PATCH", { ticketLimit: 3, note: "Alumni" })).status,
  ).toBe(200);
  const { codes } = await (await show.staff("")).json();
  expect(codes).toMatchObject([
    {
      note: "Alumni",
      confirmed: 2,
      held: 0,
      remaining: 1,
      performances: [
        {
          venue: "Concert Hall",
          address: "Götaplatsen 8, Göteborg",
          confirmed: winner === 0 ? 2 : 0,
        },
        {
          venue: "Vasaaulan",
          address: "Hörsalsvägen 1, Göteborg",
          confirmed: winner === 1 ? 2 : 0,
        },
      ],
    },
  ]);
  expect(codes[0].performances[winner].bookings).toMatchObject([
    { reference: confirmation.bookingReference, quantity: 2 },
  ]);
  expect((await show.staff(`/codes/${id}`, "PATCH", { disabled: true })).status).toBe(200);
  expect((await show.lookUp(slugs[winner]!)).status).toBe(409);
  expect((await show.staff(`/codes/${id}`, "PATCH", { disabled: false })).status).toBe(200);
  const enabled = await show.lookUp(slugs[winner]!);
  expect(enabled.status).toBe(200);
  expect(await enabled.json()).toMatchObject({ remaining: 1 });
});

test("expired Seat holds release quota, and a paid hold keeps its offer after disablement", async () => {
  const show = await fixture("discount-holds");
  const { id } = await (await show.createCode(1)).json();
  const input = { payment: "online", endpoint: "checkout" };
  const held = await show.book(show.first.id, input);
  expect(held.status).toBe(200);
  const firstCheckout = await held.json();
  expect(await (await show.book(show.second.id)).json()).toEqual({
    code: "DISCOUNT_UNAVAILABLE",
    remaining: 0,
  });
  const { codes } = await (await show.staff("")).json();
  expect(codes[0]).toMatchObject({ confirmed: 0, held: 1, remaining: 0 });
  await database.db
    .update(onlineCheckouts)
    .set({ expiresAt: sql`statement_timestamp() - interval '1 second'` })
    .where(eq(onlineCheckouts.id, firstCheckout.checkoutId));
  expect(await (await show.lookUp(show.second.id)).json()).toMatchObject({ remaining: 1 });

  const secondHold = await show.book(show.second.id, input);
  expect(secondHold.status).toBe(200);
  const { checkoutId } = await secondHold.json();
  expect((await show.staff(`/codes/${id}`, "PATCH", { disabled: true })).status).toBe(200);
  await show.pay(firstCheckout.checkoutId);
  const [late] = await database.db
    .select()
    .from(onlineCheckouts)
    .where(eq(onlineCheckouts.id, firstCheckout.checkoutId));
  expect(late?.status).toBe("needs_review");
  await show.pay(checkoutId);
  const final = await (await show.staff("")).json();
  expect(final.codes[0]).toMatchObject({
    state: "disabled",
    confirmed: 1,
    held: 0,
    remaining: 0,
    performances: [{ confirmed: 0 }, { confirmed: 1 }],
  });
});

test("free discounted tickets confirm without checkout and an unlimited code can be capped later", async () => {
  const show = await fixture("discount-free", 0);
  const { id } = await (await show.createCode(null)).json();
  const result = await show.book(show.first.id, { payment: "online", lines: [show.line(3)] });
  expect(result.status).toBe(201);
  expect(await result.json()).toMatchObject({
    ticketCount: 3,
    totalDueMinor: 0,
    paymentState: "not_required",
  });
  expect((await show.staff(`/codes/${id}`, "PATCH", { ticketLimit: 2 })).status).toBe(409);
  expect((await show.staff(`/codes/${id}`, "PATCH", { ticketLimit: 4 })).status).toBe(200);
  expect(await (await show.lookUp(show.second.id)).json()).toMatchObject({ remaining: 1 });
});
