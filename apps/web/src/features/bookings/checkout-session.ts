import type { PublicBookingConfirmation } from "~/api/generated/types.gen";
import type { BookingAttempt, BookingQuote } from "./booking-attempt";

export interface CheckoutDraft {
  title: string;
  startsAt: string;
  timeZone: string;
  venue: string;
  quantity: number;
  name: string;
  email: string;
  quote: BookingQuote;
  mollieTestCheckout: boolean;
  payOnline: boolean;
  priceChange?: BookingQuote;
  attempt?: BookingAttempt;
  paymentId?: string;
}

export type CheckoutSession =
  | { draft: CheckoutDraft }
  | { receipt: PublicBookingConfirmation; title: string };

const memory = new Map<string, CheckoutSession | null>();

function storageKey(slug: string) {
  return `bookie:checkout:v1:${slug}`;
}

export function readCheckout(slug: string): CheckoutSession | null {
  if (memory.has(slug)) return memory.get(slug) ?? null;
  try {
    const value = sessionStorage.getItem(storageKey(slug));
    return value ? (JSON.parse(value) as CheckoutSession) : null;
  } catch {
    return null;
  }
}

export function saveCheckout(slug: string, session: CheckoutSession | null) {
  try {
    if (session) sessionStorage.setItem(storageKey(slug), JSON.stringify(session));
    else sessionStorage.removeItem(storageKey(slug));
    memory.delete(slug);
  } catch {
    memory.set(slug, session);
  }
}

export function parseQuantity(value: string) {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 10 ? quantity : null;
}
