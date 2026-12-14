import type { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import {
  createDiscountCodeRoute,
  createDiscountPriceClassRoute,
  listDiscountsRoute,
  lookUpDiscountRoute,
  updateDiscountCodeRoute,
  updateDiscountPriceClassRoute,
} from "./contracts";
import type { createDiscounts } from "./service";

export function registerDiscountRoutes(
  app: OpenAPIHono,
  discounts?: ReturnType<typeof createDiscounts>,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!discounts) {
    for (const route of [
      createDiscountCodeRoute,
      createDiscountPriceClassRoute,
      listDiscountsRoute,
      lookUpDiscountRoute,
      updateDiscountCodeRoute,
      updateDiscountPriceClassRoute,
    ])
      app.openAPIRegistry.registerPath(route);
    return;
  }

  const noStore = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  const organizer = createMiddleware(async (c, next) => {
    const actor = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(actor, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    await next();
  });
  const json = createMiddleware(async (c, next) => {
    if (c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return c.json({ code: "INVALID_REQUEST" }, 400);
    await next();
  });
  const staffRead = [noStore, organizer];
  const staffWrite = [noStore, organizer, json];

  app.openapi({ ...lookUpDiscountRoute, middleware: [noStore, json] }, async (c) => {
    const result = await discounts.lookUp(
      c.req.valid("param").performanceId,
      c.req.valid("json").code,
    );
    if (result.status === 200) return c.json(result.offer, 200);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    if (result.code === "FREE_ENTRY_EVENT") return c.json({ code: result.code }, 409);
    return c.json({ code: result.code, remaining: result.remaining }, 409);
  });
  app.openapi({ ...listDiscountsRoute, middleware: staffRead }, async (c) => {
    const result = await discounts.list(c.req.valid("param").eventId);
    if (result.status === 200) {
      const { status: _, ...settings } = result;
      return c.json(settings, 200);
    }
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });
  app.openapi({ ...createDiscountPriceClassRoute, middleware: staffWrite }, async (c) => {
    const result = await discounts.createPriceClass(
      c.req.valid("param").eventId,
      c.req.valid("json"),
    );
    if (result.status === 201) return c.json(result.price, 201);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });
  app.openapi({ ...updateDiscountPriceClassRoute, middleware: staffWrite }, async (c) => {
    const { eventId, priceClassId } = c.req.valid("param");
    const result = await discounts.updatePriceClass(eventId, priceClassId, c.req.valid("json"));
    if (result.status === 200) return c.json(result.price, 200);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });
  app.openapi({ ...createDiscountCodeRoute, middleware: staffWrite }, async (c) => {
    const result = await discounts.createCode(c.req.valid("param").eventId, c.req.valid("json"));
    if (result.status === 201) return c.json({ id: result.id }, 201);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });
  app.openapi({ ...updateDiscountCodeRoute, middleware: staffWrite }, async (c) => {
    const { eventId, codeId } = c.req.valid("param");
    const result = await discounts.updateCode(eventId, codeId, c.req.valid("json"));
    if (result.status === 200) return c.json({ id: result.id }, 200);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });
}
