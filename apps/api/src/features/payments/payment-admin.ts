import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { ResolveStaffActor } from "~/auth/staff";
import type { Database } from "~/db/client";
import { events, performances } from "~/features/events/tables";
import { recordAudit } from "~/features/audit/record";
import { organizerOnly, resolutionInput } from "./finance-routes";
import type { CheckoutProvider } from "./mollie";
import { molliePaymentIdPattern, type createOnlineCheckout } from "./online-checkout";
import { bookingTotalDue } from "~/features/bookings/price";
import { bookingResponse } from "~/features/bookings/public-contracts";
import { bookingReviewReasons, bookings } from "~/features/bookings/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { demoPayments, onlineCheckouts } from "~/features/payments/tables";

const demoInput = z.strictObject({
  unitMinor: z.number().int().min(1).max(1000000),
  quantity: z.number().int().min(1).max(10),
});
type DemoOptions = { provider: CheckoutProvider; returnOrigin: string; webhookOrigin: string };
type Live = ReturnType<typeof createOnlineCheckout>;
function amount({ unitMinor, quantity }: z.infer<typeof demoInput>) {
  return { value: ((unitMinor * quantity) / 100).toFixed(2), currency: "SEK" };
}

export function createPaymentAdmin(db: Database, live?: Live, demo?: DemoOptions) {
  async function start(input: z.infer<typeof demoInput>) {
    if (!demo) return null;
    const id = crypto.randomUUID();
    await db.insert(demoPayments).values({ id, ...input });
    const expected = amount(input);
    const payment = await demo.provider.create({
      checkoutId: id,
      amount: expected,
      locale: "en_US",
      redirectUrl: new URL("/staff#payments", demo.returnOrigin).href,
      webhookUrl: new URL("/api/mollie/demo/" + id, demo.webhookOrigin).href,
    });
    if (
      payment.mode !== "test" ||
      payment.metadata !== id ||
      !molliePaymentIdPattern.test(payment.id) ||
      payment.amount.currency !== expected.currency ||
      payment.amount.value !== expected.value ||
      !payment.checkoutUrl ||
      URL.parse(payment.checkoutUrl)?.protocol !== "https:"
    )
      throw new Error("Invalid demo checkout");
    const [saved] = await db
      .update(demoPayments)
      .set({ paymentId: payment.id })
      .where(
        and(
          eq(demoPayments.id, id),
          or(isNull(demoPayments.paymentId), eq(demoPayments.paymentId, payment.id)),
        ),
      )
      .returning();
    if (!saved) throw new Error("Demo payment changed");
    return { checkoutUrl: payment.checkoutUrl };
  }

  async function verifyDemo(id: string, paymentId: string, webhook: boolean) {
    if (!demo) return false;
    const [row] = await db.select().from(demoPayments).where(eq(demoPayments.id, id));
    if (!row || (row.paymentId && row.paymentId !== paymentId)) return false;
    const payment = await demo.provider.get(paymentId);
    if (payment.mode !== "test" || payment.metadata !== id || payment.id !== paymentId)
      return false;
    const expected = amount(row);
    const status =
      payment.amount.value === expected.value && payment.amount.currency === expected.currency
        ? payment.status
        : "needs_review";
    await db
      .update(demoPayments)
      .set({
        paymentId,
        status: sql`case when ${demoPayments.status} in ('paid','failed','expired','canceled','needs_review') then ${demoPayments.status} else ${status} end`,
        ...(webhook && { webhookAt: new Date() }),
      })
      .where(
        and(
          eq(demoPayments.id, id),
          or(isNull(demoPayments.paymentId), eq(demoPayments.paymentId, paymentId)),
        ),
      );
    return true;
  }
  async function refresh(id: string, kind: "demo" | "live") {
    if (kind === "demo") {
      const [row] = await db.select().from(demoPayments).where(eq(demoPayments.id, id));
      return !!row?.paymentId && verifyDemo(id, row.paymentId, false);
    }
    const [row] = await db
      .select()
      .from(onlineCheckouts)
      .where(and(eq(onlineCheckouts.id, id), eq(onlineCheckouts.live, true)));
    if (!live || !row?.molliePaymentId) return false;
    await live.receive(id, row.molliePaymentId);
    return true;
  }

  /** Close a paid checkout that got no Booking, after an Organizer settled it with the guest. */
  async function resolveCheckout(id: string, actorId: string, note: string) {
    return db.transaction(async (tx) => {
      const [resolved] = await tx
        .update(onlineCheckouts)
        .set({ reviewResolvedAt: sql`statement_timestamp()` })
        .where(
          and(
            eq(onlineCheckouts.id, id),
            eq(onlineCheckouts.live, true),
            eq(onlineCheckouts.status, "needs_review"),
            isNull(onlineCheckouts.reviewResolvedAt),
          ),
        )
        .returning({ performanceId: onlineCheckouts.performanceId });
      if (!resolved) return false;
      await recordAudit(tx, {
        kind: "review_resolved",
        actorId,
        performanceId: resolved.performanceId,
        details: { checkoutId: id, reason: "paid_without_booking", note },
      });
      return true;
    });
  }

  async function list(offset: number, review: boolean) {
    const c = onlineCheckouts;
    const rows = await db
      .select({
        id: c.id,
        createdAt: c.createdAt,
        title: events.title,
        startsAt: performances.startsAt,
        reference: bookings.reference,
        paymentId: c.molliePaymentId,
        lines: c.lines,
        bookerName: c.bookerName,
        bookerEmail: c.bookerEmail,
        status: sql<string>`case when ${c.status} = 'pending' and ${c.expiresAt} <= statement_timestamp() then 'expired'
          when ${c.reviewResolvedAt} is not null then 'resolved' else ${c.status} end`,
      })
      .from(c)
      .innerJoin(performances, eq(performances.id, c.performanceId))
      .innerJoin(events, eq(events.id, performances.eventId))
      .leftJoin(bookings, eq(bookings.id, c.bookingId))
      .where(
        and(
          eq(c.live, true),
          review ? and(eq(c.status, "needs_review"), isNull(c.reviewResolvedAt)) : undefined,
        ),
      )
      .orderBy(desc(c.createdAt), desc(c.id))
      .limit(26)
      .offset(offset);
    const reviews = await db
      .select({
        bookingId: bookings.id,
        performanceId: bookings.performanceId,
        reference: bookings.reference,
        reason: bookings.reviewReason,
        openedAt: bookings.reviewOpenedAt,
        title: events.title,
        startsAt: performances.startsAt,
      })
      .from(bookings)
      .innerJoin(performances, eq(performances.id, bookings.performanceId))
      .innerJoin(events, eq(events.id, performances.eventId))
      .where(isNotNull(bookings.reviewReason))
      .orderBy(bookings.reviewOpenedAt)
      .limit(100);
    const [counts] = await db.execute<{
      checkoutsNeedingReview: number;
      deliveriesNeedingAttention: number;
    }>(sql`select
      (select count(*)::int from ${onlineCheckouts}
        where ${onlineCheckouts.status} = 'needs_review' and ${onlineCheckouts.live}
          and ${onlineCheckouts.reviewResolvedAt} is null) as "checkoutsNeedingReview",
      (select count(*)::int from ${ticketDeliveries}
        where ${ticketDeliveries.status} = 'needs_attention') as "deliveriesNeedingAttention"`);
    const tests = await db
      .select()
      .from(demoPayments)
      .orderBy(desc(demoPayments.createdAt))
      .limit(5);
    return {
      liveEnabled: !!live,
      demoEnabled: !!demo,
      hasMore: rows.length > 25,
      payments: rows
        .slice(0, 25)
        .map(({ createdAt, startsAt, lines, bookerName, bookerEmail, ...row }) => ({
          ...row,
          // Elsewhere the Booking shows its contact, so the payment list stays free of guest details.
          ...(row.status === "needs_review" && {
            contact: { name: bookerName, email: bookerEmail },
          }),
          createdAt: createdAt.toISOString(),
          startsAt: startsAt.toISOString(),
          totalMinor: bookingTotalDue(lines),
        })),
      exceptions: {
        checkoutsNeedingReview: counts?.checkoutsNeedingReview ?? 0,
        deliveriesNeedingAttention: counts?.deliveriesNeedingAttention ?? 0,
        bookings: reviews.map(({ openedAt, startsAt, reason, ...row }) => ({
          ...row,
          reason: reason!,
          openedAt: openedAt!.toISOString(),
          startsAt: startsAt.toISOString(),
        })),
      },
      demos: tests.map(({ createdAt, webhookAt, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
        webhookAt: webhookAt?.toISOString() ?? null,
      })),
    };
  }
  return { start, list, refresh, resolveCheckout, verifyDemo };
}

const base = {
  id: z.uuid(),
  paymentId: z.string().nullable(),
  status: z.string(),
  createdAt: z.iso.datetime(),
};
const overview = z
  .object({
    liveEnabled: z.boolean(),
    demoEnabled: z.boolean(),
    hasMore: z.boolean(),
    payments: z.array(
      z.object({
        ...base,
        title: z.string(),
        startsAt: z.iso.datetime(),
        reference: z.string().nullable(),
        totalMinor: z.number().int(),
        contact: z
          .object({ name: z.string(), email: z.string() })
          .optional()
          .describe("Who paid, only while a paid checkout without a Booking needs review"),
      }),
    ),
    exceptions: z.object({
      checkoutsNeedingReview: z.number().int().nonnegative(),
      deliveriesNeedingAttention: z.number().int().nonnegative(),
      bookings: z.array(
        z.object({
          bookingId: z.uuid(),
          performanceId: z.uuid(),
          reference: z.string(),
          reason: z.enum(bookingReviewReasons),
          openedAt: z.iso.datetime(),
          title: z.string(),
          startsAt: z.iso.datetime(),
        }),
      ),
    }),
    demos: z.array(demoInput.extend({ ...base, webhookAt: z.iso.datetime().nullable() })),
  })
  .openapi("PaymentOverview");
const path = "/api/staff/payments";
const errors = {
  400: bookingResponse("Invalid request", z.object({ code: z.string() })),
  401: bookingResponse("Sign in required", z.object({ code: z.string() })),
  403: bookingResponse("Organizer required", z.object({ code: z.string() })),
  404: bookingResponse("Unavailable", z.object({ code: z.string() })),
  500: bookingResponse("Payment service unavailable", z.object({ code: z.string() })),
};
const security: Record<string, string[]>[] = [{ staffBearer: [] }, { staffCookie: [] }];
const list = createRoute({
  method: "get",
  path,
  security,
  operationId: "listPayments",
  request: {
    query: z.object({
      offset: z.coerce.number().int().min(0).max(1000000).optional(),
      review: z.enum(["yes", "no"]).optional(),
    }),
  },
  responses: { ...errors, 200: bookingResponse("Organizer payment history", overview) },
});
const start = createRoute({
  method: "post",
  path: path + "/demo",
  security,
  operationId: "startDemoPayment",
  request: { body: { required: true, content: { "application/json": { schema: demoInput } } } },
  responses: {
    ...errors,
    200: bookingResponse("Hosted simulation", z.object({ checkoutUrl: z.url() })),
  },
});
const refresh = createRoute({
  method: "post",
  path: path + "/{kind}/{id}/refresh",
  security,
  operationId: "refreshPayment",
  request: { params: z.object({ id: z.uuid(), kind: z.enum(["demo", "live"]) }) },
  responses: {
    ...errors,
    200: bookingResponse("Checked with Mollie", z.object({ checked: z.boolean() })),
  },
});
const resolveCheckout = createRoute({
  method: "post",
  path: path + "/live/{id}/resolve",
  security,
  operationId: "resolveCheckoutReview",
  description:
    "Close the review of a paid checkout that got no Booking, once the guest has been refunded or booked by hand.",
  request: {
    params: z.object({ id: z.uuid() }),
    body: { required: true, content: { "application/json": { schema: resolutionInput } } },
  },
  responses: {
    ...errors,
    409: bookingResponse("Nothing to resolve", z.object({ code: z.string() })),
    200: bookingResponse("Resolved", z.object({ resolved: z.boolean() })),
  },
});

export function registerPaymentAdmin(
  app: OpenAPIHono,
  service?: ReturnType<typeof createPaymentAdmin>,
  resolve?: ResolveStaffActor,
) {
  const middleware = organizerOnly(resolve);
  app.openapi({ ...list, middleware }, async (c) => {
    const { offset, review } = c.req.valid("query");
    return service
      ? c.json(await service.list(offset ?? 0, review === "yes"), 200)
      : c.json({ code: "UNAVAILABLE" }, 404);
  });
  app.openapi({ ...start, middleware }, async (c) => {
    const result = await service?.start(c.req.valid("json"));
    return result ? c.json(result, 200) : c.json({ code: "UNAVAILABLE" }, 404);
  });
  app.openapi({ ...refresh, middleware }, async (c) => {
    const { id, kind } = c.req.valid("param");
    return (await service?.refresh(id, kind))
      ? c.json({ checked: true }, 200)
      : c.json({ code: "UNAVAILABLE" }, 404);
  });
  app.openapi({ ...resolveCheckout, middleware }, async (c) => {
    if (!service) return c.json({ code: "UNAVAILABLE" }, 404);
    const { id } = c.req.valid("param");
    return (await service.resolveCheckout(id, c.get("actorId"), c.req.valid("json").note))
      ? c.json({ resolved: true }, 200)
      : c.json({ code: "NOTHING_TO_RESOLVE" }, 409);
  });
  app.post("/api/mollie/demo/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const { id: paymentId } = await c.req.parseBody();
    if (!id.success || typeof paymentId !== "string" || !molliePaymentIdPattern.test(paymentId))
      return c.body(null, 400);
    await service?.verifyDemo(id.data, paymentId, true);
    return c.body(null, 200);
  });
}
