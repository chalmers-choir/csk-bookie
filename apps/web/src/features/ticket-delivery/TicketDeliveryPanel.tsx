import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { TicketDelivery } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { resendOriginalTickets, ticketDeliveryQuery } from "./ticket-delivery";

const statusLabels: Record<TicketDelivery["status"], string> = {
  queued: "Queued",
  accepted: "Accepted by mail service",
  needs_attention: "Needs attention",
};

const kindLabels: Record<TicketDelivery["kind"], string> = {
  initial: "First delivery",
  resend: "Resend",
};

const localeLabels = { sv: "Swedish", en: "English" } as const;

/** Organizer view of where a Booking's Tickets were sent, with a resend to the saved address. */
export function TicketDeliveryPanel({
  bookingId,
  timeZone,
}: {
  bookingId: string;
  timeZone: string;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const query = ticketDeliveryQuery(bookingId);
  const delivery = useQuery(query);
  const [notice, setNotice] = useState<string | null>(null);

  const resend = useMutation({
    mutationFn: () => resendOriginalTickets(bookingId),
    retry: false,
    gcTime: 0,
    onMutate: () => setNotice(null),
    onSuccess: ({ queued, summary }) => {
      queryClient.setQueryData(query.queryKey, summary);
      setNotice(
        queued
          ? "Resend queued. The guest gets the same Tickets again."
          : "A delivery is already queued, so nothing new was sent.",
      );
    },
    onError: () => {
      setNotice("Couldn’t resend. Check the delivery status before trying again.");
      void queryClient.invalidateQueries({ queryKey: query.queryKey });
    },
  });

  return (
    <section className="door-delivery" aria-labelledby={headingId}>
      <h2 id={headingId}>Ticket delivery</h2>
      {delivery.isPending && <p>Loading Ticket delivery…</p>}
      {delivery.isError && (
        <Alert className="mt-2 max-w-lg" variant="destructive">
          <AlertDescription>
            Couldn’t load Ticket delivery.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void delivery.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {delivery.data && (
        <>
          <dl className="door-delivery-facts">
            <div>
              <dt>Recipient</dt>
              <dd>{delivery.data.recipientEmail}</dd>
            </div>
            <div>
              <dt>Language</dt>
              <dd>{localeLabels[delivery.data.deliveryLocale]}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{statusLabels[delivery.data.status]}</dd>
            </div>
          </dl>
          {delivery.data.status === "accepted" && (
            <p className="text-muted-foreground">
              Acceptance doesn’t prove the email arrived. Suggest the guest checks spam.
            </p>
          )}
          <ol className="door-delivery-history" aria-label="Deliveries, newest first">
            {delivery.data.deliveries.map((entry) => (
              <li key={entry.id}>
                <span className="font-medium">{kindLabels[entry.kind]}</span> · requested{" "}
                {formatInEventTime(entry.requestedAt, timeZone)} · {statusLabels[entry.status]}
                {entry.acceptedAt && ` ${formatInEventTime(entry.acceptedAt, timeZone)}`}
                {entry.errorCategory &&
                  ` · last error: ${entry.errorCategory.replaceAll("_", " ")}`}
              </li>
            ))}
          </ol>
          <p className="mt-4 text-muted-foreground">
            Resend sends the original Tickets to the saved address. The address can’t be changed.
          </p>
          <Button
            className="mt-2"
            variant="outline"
            disabled={resend.isPending || delivery.data.status === "queued"}
            onClick={() => resend.mutate()}
          >
            Resend Tickets
          </Button>
        </>
      )}
      {notice && (
        <p className="mt-2" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
