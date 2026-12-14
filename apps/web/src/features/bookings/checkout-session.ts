import type { PublicBookingConfirmation, PublicBookingInput } from "~/api/generated/types.gen";
import type { BookingAttempt } from "./booking-attempt";
import type { AppliedDiscount, TicketCatalog, TicketQuantities } from "./ticket-selection";

export interface CheckoutDraft {
  performanceId: string;
  title: string;
  startsAt: string;
  timeZone: string;
  venue: string;
  address: string;
  quantities: TicketQuantities;
  discount?: AppliedDiscount;
  name: string;
  email: string;
  catalog: TicketCatalog;
  mollieTestCheckout: boolean;
  paymentChoice?: PublicBookingInput["payment"];
  needsPriceReview?: boolean;
  attempt?: BookingAttempt;
  paymentId?: string;
}

export type CheckoutSession =
  | { draft: CheckoutDraft }
  | { receipt: PublicBookingConfirmation; title: string };

const memory = new Map<string, CheckoutSession | null>();

function storageKey(slug: string) {
  return `bookie:checkout:v4:${slug}`;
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
