import { test, expect } from "bun:test";
import { createTestDatabase } from "../../support/test-db";
import { createPaymentAdmin } from "~/features/payments/payment-admin";
import { createApp } from "~/app";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";
import type { CheckoutPayment } from "~/features/payments/mollie";

test("only Organizers can simulate checkout, and a verified test webhook has no inventory effects", async () => {
  const { db, close } = await createTestDatabase();
  try {
    let payment: CheckoutPayment | undefined;
    let webhook = "";
    const service = createPaymentAdmin(db, undefined, {
      returnOrigin: "https://staff.example",
      webhookOrigin: "https://api.example",
      provider: {
        async create(input) {
          expect(input.amount).toEqual({ currency: "SEK", value: "245.50" });
          expect(input.redirectUrl).toBe("https://staff.example/staff#payments");
          webhook = input.webhookUrl;
          payment = {
            mode: "test",
            status: "open",
            id: "tr_test",
            metadata: input.checkoutId,
            amount: input.amount,
          };
          return { ...payment, checkoutUrl: "https://checkout.example/demo" };
        },
        async get() {
          if (!payment) throw Error();
          return payment;
        },
        refund: async () => {
          throw new Error("Refunds are not used here");
        },
        listRefunds: async () => [],
      },
    });
    const app = createApp({
      paymentAdmin: service,
      reserveBooking: createPublicBooking(db),
      resolveStaffActor: async (h) => {
        const role = h.get("role");
        return role === "organizer"
          ? { id: "1", role }
          : role === "door"
            ? { id: "2", role, performanceIds: [] }
            : null;
      },
    });
    const path = "/api/staff/payments";
    const start = (role: string, quantity = 2) =>
      app.request(path + "/demo", {
        method: "POST",
        headers: { role, "content-type": "application/json" },
        body: JSON.stringify({ quantity, unitMinor: 12275 }),
      });
    expect((await start("")).status).toBe(401);
    expect((await start("door")).status).toBe(403);
    expect((await start("organizer", 11)).status).toBe(400);
    expect((await start("organizer")).status).toBe(200);
    const callback = () =>
      app.request(webhook, {
        method: "POST",
        body: new URLSearchParams({ id: "tr_test", status: "paid" }),
      });
    await callback();
    expect((await service.list(0, false)).demos[0]?.status).toBe("open");
    Object.assign(payment!, { mode: "live", status: "paid" });
    await callback();
    expect((await service.list(0, false)).demos[0]?.status).toBe("open");
    Object.assign(payment!, { mode: "test" });
    await callback();
    const response = await app.request(path, { headers: { role: "organizer" } });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      liveEnabled: false,
      demoEnabled: true,
      payments: [],
      demos: [{ status: "paid", webhookAt: expect.any(String) }],
    });
    expect(await db.select().from(onlineCheckouts)).toHaveLength(0);
    expect(await db.select().from(bookings)).toHaveLength(0);
    expect(await db.select().from(tickets)).toHaveLength(0);
  } finally {
    await close();
  }
}, 30000);
