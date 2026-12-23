import type { OpenAPIHono } from "@hono/zod-openapi";
import { rateLimiter } from "hono-rate-limiter";
import { clientAddress } from "./client-address";

export interface PublicLimits {
  /** Booking and checkout attempts per client address. */
  bookings: number;
  /** Failed Discount code lookups per client address. */
  discountGuesses: number;
  windowMs: number;
}

/**
 * Generous enough for a family or a student corridor booking from one address, tight enough that
 * a script cannot hold every seat or walk the Discount code space. Limits are per API process.
 */
export const defaultPublicLimits: PublicLimits = {
  bookings: 30,
  discountGuesses: 20,
  windowMs: 10 * 60_000,
};

export function registerPublicLimits(app: OpenAPIHono, limits: PublicLimits, webProxy?: string) {
  const keyGenerator = (c: Parameters<typeof clientAddress>[0]) => clientAddress(c, webProxy);
  const bookingLimit = rateLimiter({
    windowMs: limits.windowMs,
    limit: limits.bookings,
    keyGenerator,
    standardHeaders: "draft-7",
    message: { code: "TOO_MANY_ATTEMPTS" },
  });
  const discountLimit = rateLimiter({
    windowMs: limits.windowMs,
    limit: limits.discountGuesses,
    keyGenerator,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    message: { code: "TOO_MANY_ATTEMPTS" },
  });
  app.use("/api/performances/:performanceId/*", async (c, next) => {
    if (c.req.method !== "POST") return next();
    const action = c.req.path.split("/").pop();
    if (action === "bookings" || action === "checkout") return bookingLimit(c, next);
    if (action === "discount") return discountLimit(c, next);
    return next();
  });
}
