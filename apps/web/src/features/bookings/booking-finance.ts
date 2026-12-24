import { queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import {
  cancelBookingTickets,
  checkBookingPayment,
  correctTicketRecipient,
  getBookingFinance,
  resolveBookingReview,
} from "~/api/generated/sdk.gen";
import type {
  BookingFinance,
  CancellationInput,
  TicketRecipientInput,
} from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

export function bookingFinanceQuery(bookingId: string) {
  return queryOptions({
    queryKey: [...staffDataKey, "booking-finance", bookingId],
    retry: false,
    queryFn: async ({ signal }): Promise<BookingFinance> => {
      const result = await getBookingFinance({ client, signal, path: { bookingId } });
      if (!result.data) throw new Error("Could not load the Booking's payment");
      return result.data;
    },
  });
}

const cancelProblems = [
  "TICKET_ADMITTED",
  "TICKET_ALREADY_VOID",
  "NOTHING_TO_REFUND",
  "REFUND_UNAVAILABLE",
  "REFUND_EXCEEDS_PAYMENT",
] as const;

export type FinanceProblemCode =
  | (typeof cancelProblems)[number]
  | "cancel_failed"
  | "check_failed"
  | "resolve_failed";

/** A failure the panel explains to the Organizer. */
export class FinanceProblem extends Error {
  constructor(readonly code: FinanceProblemCode) {
    super(code);
  }
}

/** One key per confirmed cancellation, so a retry after a lost response cannot cancel twice. */
export async function cancelTickets(bookingId: string, key: string, body: CancellationInput) {
  const result = await cancelBookingTickets({
    client,
    path: { bookingId },
    headers: { "idempotency-key": key },
    body,
  });
  if (result.data) return result.data;
  const code = (result.error as { code?: string } | undefined)?.code;
  throw new FinanceProblem(cancelProblems.find((known) => known === code) ?? "cancel_failed");
}

export async function checkPayment(bookingId: string) {
  const result = await checkBookingPayment({ client, path: { bookingId } });
  if (!result.data) throw new FinanceProblem("check_failed");
  return result.data;
}

export async function resolveReview(bookingId: string, note: string) {
  const result = await resolveBookingReview({ client, path: { bookingId }, body: { note } });
  if (!result.data) throw new FinanceProblem("resolve_failed");
  return result.data;
}

export async function correctRecipient(bookingId: string, body: TicketRecipientInput) {
  const result = await correctTicketRecipient({ client, path: { bookingId }, body });
  if (!result.data) throw new Error("Could not save the address");
  return result.data;
}
