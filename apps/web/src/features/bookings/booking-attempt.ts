import { client } from "~/api/client";
import { createPublicBooking, startTestCheckout } from "~/api/generated/sdk.gen";
import type {
  BookingPriceChanged,
  PublicBookingConfirmation,
  PublicBookingInput,
} from "~/api/generated/types.gen";

/**
 * One Booking attempt: the idempotency key and the exact body sent with it.
 * An uncertain outcome must be retried with this same value, never a rebuilt one.
 */
export interface BookingAttempt {
  key: string;
  slug: string;
  body: PublicBookingInput;
  online?: boolean;
}

export type BookingOutcome =
  | { kind: "confirmed"; confirmation: PublicBookingConfirmation }
  | { kind: "checkout"; id: string; url: string }
  /** The request may or may not have committed. Retry the same attempt. */
  | { kind: "uncertain" }
  | { kind: "price_changed"; catalog: BookingPriceChanged }
  | { kind: "discount_unavailable"; remaining: number }
  | { kind: "payment_unavailable" }
  | { kind: "insufficient_capacity" }
  /** The Event can no longer be booked, or is gone. Refresh the Event read. */
  | { kind: "unavailable" }
  | { kind: "invalid" };

export function newBookingAttempt(
  slug: string,
  body: PublicBookingInput,
  online = false,
): BookingAttempt {
  return { key: crypto.randomUUID(), slug, body, online };
}

/** Sends one attempt and maps the documented statuses to what the guest must do next. */
export async function sendBookingAttempt(attempt: BookingAttempt): Promise<BookingOutcome> {
  const request = {
    client,
    path: { slug: attempt.slug },
    headers: { "idempotency-key": attempt.key },
    body: attempt.body,
  };
  const result = attempt.online
    ? await startTestCheckout(request)
    : await createPublicBooking(request);
  if (result.data) {
    if ("checkoutId" in result.data) {
      const search = attempt.body.deliveryLocale === "en" ? "?lang=en" : "";
      return {
        kind: "checkout",
        id: result.data.checkoutId,
        url:
          result.data.checkoutUrl ??
          `/events/${attempt.slug}/checkout/${result.data.checkoutId}${search}`,
      };
    }
    return { kind: "confirmed", confirmation: result.data };
  }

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
          return { kind: "price_changed", catalog: error };
        case "DISCOUNT_UNAVAILABLE":
          return { kind: "discount_unavailable", remaining: error.remaining };
        case "PAYMENT_UNAVAILABLE":
          return { kind: "payment_unavailable" };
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
