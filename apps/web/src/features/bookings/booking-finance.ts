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

const cancelMessages: Record<string, string> = {
  TICKET_ADMITTED:
    "A selected Ticket was already used. Undo its check-in first if that was a mistake.",
  TICKET_ALREADY_VOID: "A selected Ticket is already cancelled.",
  NOTHING_TO_REFUND: "There is nothing to refund: the Booking is unpaid or the Tickets are free.",
  REFUND_UNAVAILABLE:
    "Bookie can’t refund this payment online. Choose “Returned outside Bookie” instead.",
  REFUND_EXCEEDS_PAYMENT: "That is more than what is left of the payment. Check the refunds below.",
};

/** One key per confirmed cancellation, so a retry after a lost response cannot cancel twice. */
export async function cancelTickets(bookingId: string, key: string, body: CancellationInput) {
  const result = await cancelBookingTickets({
    client,
    path: { bookingId },
    headers: { "idempotency-key": key },
    body,
  });
  if (result.data) return result.data;
  const code = (result.error as { code?: string } | undefined)?.code ?? "";
  throw new Error(
    cancelMessages[code] ?? "Couldn’t cancel. Reload the Booking before trying again.",
  );
}

export async function checkPayment(bookingId: string) {
  const result = await checkBookingPayment({ client, path: { bookingId } });
  if (!result.data) throw new Error("Mollie didn’t answer. Try again in a minute.");
  return result.data;
}

export async function resolveReview(bookingId: string, note: string) {
  const result = await resolveBookingReview({ client, path: { bookingId }, body: { note } });
  if (!result.data) throw new Error("Couldn’t resolve the review.");
  return result.data;
}

export async function correctRecipient(bookingId: string, body: TicketRecipientInput) {
  const result = await correctTicketRecipient({ client, path: { bookingId }, body });
  if (!result.data) throw new Error("Couldn’t save the address.");
  return result.data;
}
