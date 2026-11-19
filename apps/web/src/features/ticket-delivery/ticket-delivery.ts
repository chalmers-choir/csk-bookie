import { type Query, queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getTicketDelivery, resendTickets } from "~/api/generated/sdk.gen";
import type { TicketDeliverySummary } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

/** Organizer only. Holds the saved recipient address, so it lives under staff data. */
export function ticketDeliveryQuery(bookingId: string) {
  return queryOptions({
    queryKey: [...staffDataKey, "ticket-delivery", bookingId],
    retry: false,
    // Follow a queued delivery until the mail service accepts it or it needs attention.
    refetchInterval: (query: Query<TicketDeliverySummary>) =>
      query.state.data?.status === "queued" ? 2000 : false,
    queryFn: async ({ signal }): Promise<TicketDeliverySummary> => {
      const result = await getTicketDelivery({ client, signal, path: { bookingId } });
      if (!result.data) throw new Error("Could not load Ticket delivery");
      return result.data;
    },
  });
}

export type ResendOutcome = { queued: boolean; summary: TicketDeliverySummary };

/** Queue the original Tickets to the saved address. Nothing new is queued while one is pending. */
export async function resendOriginalTickets(bookingId: string): Promise<ResendOutcome> {
  const result = await resendTickets({ client, path: { bookingId } });
  if (!result.data) throw new Error("Could not resend Tickets");
  return { queued: result.response?.status === 202, summary: result.data };
}
