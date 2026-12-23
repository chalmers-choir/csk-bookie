import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { BookingFinance } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { SectionHeading } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { NativeSelect } from "~/shared/ui/native-select";
import { Skeleton } from "~/shared/ui/skeleton";
import { Textarea } from "~/shared/ui/textarea";
import { bookingFinanceQuery, cancelTickets, checkPayment, resolveReview } from "./booking-finance";

const stateLabels: Record<BookingFinance["paymentState"], string> = {
  not_required: "Free",
  due: "Due at the door",
  paid: "Paid",
  partially_refunded: "Partly refunded",
  refunded: "Refunded",
  charged_back: "Charged back",
};

const reviewLabels: Record<NonNullable<BookingFinance["review"]>["reason"], string> = {
  external_refund:
    "Someone refunded this payment in Mollie. Decide which Tickets to cancel, then resolve.",
  chargeback:
    "The guest’s bank reversed the payment. Unused Tickets are cancelled. Contact the treasurer.",
  refund_failed: "Mollie couldn’t pay a refund. Return the money another way or try again.",
  amount_mismatch:
    "Mollie reports a different amount than the Booking. Check it with the treasurer.",
};

function money(minor: number, currency: string) {
  return new Intl.NumberFormat("sv-SE", { style: "currency", currency }).format(minor / 100);
}

/** Organizer view of a Booking's money: payment, refunds, cancellation and their history. */
export function BookingFinancePanel({
  bookingId,
  timeZone,
}: {
  bookingId: string;
  timeZone: string;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const query = bookingFinanceQuery(bookingId);
  const finance = useQuery(query);
  const [selected, setSelected] = useState<number[]>([]);
  const [refund, setRefund] = useState<"mollie" | "manual" | "none">("none");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  // Kept until a cancellation succeeds, so a retry after a lost response reuses it.
  const [key, setKey] = useState(() => crypto.randomUUID());

  const done = (summary: BookingFinance, message: string) => {
    queryClient.setQueryData(query.queryKey, summary);
    // The door view and delivery panel show the same Tickets.
    void queryClient.invalidateQueries();
    setNotice(message);
  };
  const cancel = useMutation({
    mutationFn: () => cancelTickets(bookingId, key, { ticketNumbers: selected, refund }),
    onMutate: () => setNotice(null),
    onSuccess: (summary) => {
      setKey(crypto.randomUUID());
      setSelected([]);
      done(summary, "Tickets cancelled. Their seats are back on sale.");
    },
    onError: (error) => setNotice(error.message),
  });
  const check = useMutation({
    mutationFn: () => checkPayment(bookingId),
    onSuccess: (summary) => done(summary, "Checked with Mollie."),
    onError: (error) => setNotice(error.message),
  });
  const resolve = useMutation({
    mutationFn: () => resolveReview(bookingId, note),
    onSuccess: (summary) => {
      setNote("");
      done(summary, "Review resolved.");
    },
    onError: (error) => setNotice(error.message),
  });

  const data = finance.data;
  const cancellable = data?.tickets.filter((t) => !t.voidedAt && !t.admitted) ?? [];
  const selectedTotal =
    data?.tickets
      .filter((t) => selected.includes(t.number))
      .reduce((sum, t) => sum + t.priceMinor, 0) ?? 0;
  const paid = data && ["paid", "partially_refunded"].includes(data.paymentState);

  return (
    <section className="grid gap-4 rounded-2xl border bg-card p-4" aria-labelledby={headingId}>
      <SectionHeading
        id={headingId}
        actions={
          data?.paymentMethod === "online" && (
            <Button
              size="sm"
              variant="outline"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              Check with Mollie
            </Button>
          )
        }
      >
        Payment and cancellation
      </SectionHeading>
      {finance.isPending && <Skeleton className="h-16 w-full" />}
      {finance.isError && (
        <p className="text-sm text-muted-foreground">Couldn’t load the payment.</p>
      )}
      {data && (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={data.paymentState === "charged_back" ? "destructive" : "secondary"}>
              {stateLabels[data.paymentState]}
            </Badge>
            {money(data.totalMinor, data.currency)}
            {data.paymentMethod &&
              ` · paid ${data.paymentMethod === "online" ? "online" : "at the door"}`}
            {paid && ` · ${money(data.refundableMinor, data.currency)} can still be refunded`}
          </p>
          {data.review && (
            <Alert variant="destructive">
              <AlertDescription className="grid gap-2">
                <span>{reviewLabels[data.review.reason]}</span>
                <Textarea
                  aria-label="What was done"
                  placeholder="What was done, without guest details"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
                <Button
                  size="sm"
                  className="w-fit"
                  disabled={!note.trim() || resolve.isPending}
                  onClick={() => resolve.mutate()}
                >
                  Mark as resolved
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {cancellable.length > 0 && (
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Cancel Tickets</legend>
              {cancellable.map((ticket) => (
                <label key={ticket.number} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={selected.includes(ticket.number)}
                    onCheckedChange={(checked) =>
                      setSelected((now) =>
                        checked ? [...now, ticket.number] : now.filter((n) => n !== ticket.number),
                      )
                    }
                  />
                  Ticket {ticket.number} · {ticket.priceClassName} ·{" "}
                  {money(ticket.priceMinor, data.currency)}
                </label>
              ))}
              <label className="grid gap-1 text-sm">
                Refund
                <NativeSelect
                  value={refund}
                  onChange={(event) => setRefund(event.target.value as typeof refund)}
                >
                  <option value="none">No refund</option>
                  {data.onlineRefunds && (
                    <option value="mollie">Refund online through Mollie</option>
                  )}
                  {paid && <option value="manual">Returned outside Bookie (cash, Swish)</option>}
                </NativeSelect>
              </label>
              <Button
                variant="destructive"
                className="w-fit"
                disabled={selected.length === 0 || cancel.isPending}
                onClick={() => cancel.mutate()}
              >
                Cancel {selected.length || ""} {selected.length === 1 ? "Ticket" : "Tickets"}
                {refund !== "none" &&
                  selectedTotal > 0 &&
                  ` and refund ${money(selectedTotal, data.currency)}`}
              </Button>
              <p className="text-xs text-muted-foreground">
                Used Tickets can’t be cancelled. To refund an amount without cancelling Tickets,
                refund it in Mollie: Bookie picks it up and asks you to review.
              </p>
            </fieldset>
          )}
          {data.refunds.length > 0 && (
            <ul className="grid gap-1 text-sm" aria-label="Refunds">
              {data.refunds.map((row) => (
                <li key={row.id}>
                  {money(row.amountMinor, data.currency)} ·{" "}
                  {row.method === "manual" ? "outside Bookie" : "Mollie"} · {row.status} ·{" "}
                  {formatInEventTime(row.createdAt, timeZone)}
                  {!row.requestedByStaffId && row.method === "mollie" && " · made in Mollie"}
                </li>
              ))}
            </ul>
          )}
          {data.history.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">History</summary>
              <ol className="mt-2 grid gap-1 text-muted-foreground">
                {data.history.map((entry, index) => (
                  <li key={index}>
                    {formatInEventTime(entry.occurredAt, timeZone)} · {entry.actor} ·{" "}
                    {entry.kind.replaceAll("_", " ")}
                    {typeof entry.details.reason === "string" &&
                      ` (${entry.details.reason.replaceAll("_", " ")})`}
                  </li>
                ))}
              </ol>
            </details>
          )}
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
