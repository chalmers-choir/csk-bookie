import { client } from "~/api/client";
import { createPublicBooking } from "~/api/generated/sdk.gen";
import type { PublicBookingConfirmation, PublicBookingInput } from "~/api/generated/types.gen";

/**
 * One Booking attempt: the idempotency key and the exact body sent with it.
 * An uncertain outcome must be retried with this same value, never a rebuilt one.
 */
export interface BookingAttempt {
  key: string;
  slug: string;
  body: PublicBookingInput;
}

export type BookingQuote = PublicBookingInput["quote"];

export type BookingOutcome =
  | { kind: "confirmed"; confirmation: PublicBookingConfirmation }
  /** The request may or may not have committed. Retry the same attempt. */
  | { kind: "uncertain" }
  | { kind: "price_changed"; quote: BookingQuote; totalDueMinor: number }
  | { kind: "insufficient_capacity" }
  /** The Event can no longer be booked, or is gone. Refresh the Event read. */
  | { kind: "unavailable" }
  | { kind: "invalid" };

export function newBookingAttempt(slug: string, body: PublicBookingInput): BookingAttempt {
  return { key: crypto.randomUUID(), slug, body };
}

/** Sends one attempt and maps the documented statuses to what the guest must do next. */
export async function sendBookingAttempt(attempt: BookingAttempt): Promise<BookingOutcome> {
  const result = await createPublicBooking({
    client,
    path: { slug: attempt.slug },
    headers: { "idempotency-key": attempt.key },
    body: attempt.body,
  });
  if (result.data) return { kind: "confirmed", confirmation: result.data };

  const error = result.error;
  switch (result.response?.status) {
    case 400:
      return { kind: "invalid" };
    case 404:
      return { kind: "unavailable" };
    case 409:
      if (!error || !("code" in error)) return { kind: "uncertain" };
      switch (error.code) {
        case "PRICE_CHANGED":
          return {
            kind: "price_changed",
            quote: { unitPriceMinor: error.unitPriceMinor, currency: error.currency },
            totalDueMinor: error.totalDueMinor,
          };
        case "INSUFFICIENT_CAPACITY":
          return { kind: "insufficient_capacity" };
        case "BOOKING_NOT_YET_OPEN":
        case "BOOKING_CLOSED":
        case "SOLD_OUT":
          return { kind: "unavailable" };
        case "IDEMPOTENCY_CONFLICT":
          return { kind: "invalid" };
      }
      return { kind: "uncertain" };
    default:
      // Network failures, lost responses and 500s leave the outcome unknown.
      return { kind: "uncertain" };
  }
}
