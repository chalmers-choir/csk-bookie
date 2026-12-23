import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { TicketDelivery, TicketRecipientInput } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Badge } from "~/shared/ui/badge";
import { SectionHeading } from "~/shared/page";
import { Skeleton } from "~/shared/ui/skeleton";
import { MailIcon, SendIcon } from "lucide-react";
import { bookingFinanceQuery, correctRecipient } from "~/features/bookings/booking-finance";
import { Input } from "~/shared/ui/input";
import { NativeSelect } from "~/shared/ui/native-select";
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

const correctionReasons: Record<TicketRecipientInput["reason"], string> = {
  mistyped: "The guest mistyped it",
  not_receiving: "The guest can’t get email there",
  new_recipient: "Someone else should get the Tickets",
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

  const [email, setEmail] = useState("");
  const [reason, setReason] = useState<TicketRecipientInput["reason"] | "">("");
  const [correcting, setCorrecting] = useState(false);
  const correct = useMutation({
    mutationFn: async () => {
      if (!reason) throw new Error("Choose a reason");
      return correctRecipient(bookingId, { email, reason });
    },
    retry: false,
    onMutate: () => setNotice(null),
    onSuccess: (summary) => {
      queryClient.setQueryData(query.queryKey, summary);
      setEmail("");
      setReason("");
      void queryClient.invalidateQueries({ queryKey: bookingFinanceQuery(bookingId).queryKey });
      setCorrecting(false);
      setNotice(
        "Address saved. New Tickets are on their way to it, and the earlier QR codes no longer work.",
      );
    },
    onError: () => setNotice("Couldn’t save the address. Check it and try again."),
  });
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
    <section className="grid gap-4 rounded-2xl border bg-card p-4" aria-labelledby={headingId}>
      <SectionHeading
        id={headingId}
        actions={
          delivery.data && (
            <Button
              size="sm"
              variant="outline"
              disabled={resend.isPending || delivery.data.status === "queued"}
              onClick={() => resend.mutate()}
            >
              <SendIcon aria-hidden="true" />
              Resend Tickets
            </Button>
          )
        }
      >
        Ticket delivery
      </SectionHeading>
      {delivery.isPending && (
        <div className="grid gap-2">
          <p className="sr-only">Loading Ticket delivery…</p>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-6 w-2/3" />
        </div>
      )}
      {delivery.isError && (
        <Alert variant="destructive">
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
          <dl className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">Recipient</dt>
              <dd className="flex items-center gap-1.5 text-sm font-medium [overflow-wrap:anywhere]">
                <MailIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                {delivery.data.recipientEmail}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">Language</dt>
              <dd className="text-sm font-medium">{localeLabels[delivery.data.deliveryLocale]}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">Status</dt>
              <dd>
                <Badge
                  variant={
                    delivery.data.status === "needs_attention"
                      ? "destructive"
                      : delivery.data.status === "accepted"
                        ? "secondary"
                        : "outline"
                  }
                >
                  {statusLabels[delivery.data.status]}
                </Badge>
              </dd>
            </div>
          </dl>
          {delivery.data.status === "accepted" && (
            <p className="text-sm text-muted-foreground">
              Acceptance doesn’t prove the email arrived. Suggest the guest checks spam.
            </p>
          )}
          <ol className="grid gap-0 border-l pl-4 text-sm" aria-label="Deliveries, newest first">
            {delivery.data.deliveries.map((entry) => (
              <li
                key={entry.id}
                className="relative py-1.5 before:absolute before:top-3 before:-left-[1.3rem] before:size-2 before:rounded-full before:bg-border first:before:bg-primary"
              >
                <span className="font-medium">{kindLabels[entry.kind]}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · requested {formatInEventTime(entry.requestedAt, timeZone)} ·{" "}
                  {statusLabels[entry.status]}
                  {entry.acceptedAt && ` ${formatInEventTime(entry.acceptedAt, timeZone)}`}
                  {entry.errorCategory &&
                    ` · last error: ${entry.errorCategory.replaceAll("_", " ")}`}
                </span>
              </li>
            ))}
          </ol>
          {correcting ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                correct.mutate();
              }}
            >
              <label className="grid gap-1 text-sm">
                Correct address
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Reason
                <NativeSelect
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value as typeof reason)}
                >
                  <option value="">Choose a reason</option>
                  {Object.entries(correctionReasons).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <Button size="sm" variant="outline" type="submit" disabled={correct.isPending}>
                Save and send
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setCorrecting(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <Button
              size="sm"
              variant="outline"
              type="button"
              className="justify-self-start"
              onClick={() => setCorrecting(true)}
            >
              Correct the address
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            Resend sends the original Tickets to the saved address. Before correcting it, check the
            caller knows the Booking reference and name. A correction replaces the QR codes, so
            Tickets already sent stop working.
          </p>
        </>
      )}
      {notice && (
        <p className="text-sm font-medium" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
