import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { translateCode, useLocale, useTranslations } from "~/shared/i18n/translations";
import { formatMoney } from "~/shared/guest-locale";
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
import {
  bookingFinanceQuery,
  cancelTickets,
  checkPayment,
  FinanceProblem,
  resolveReview,
} from "./booking-finance";

/** Organizer view of a Booking's money: payment, refunds, cancellation and their history. */
export function BookingFinancePanel({
  bookingId,
  timeZone,
}: {
  bookingId: string;
  timeZone: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const money = (minor: number, currency: string) => formatMoney(locale, minor, currency);
  const explain = (error: Error) =>
    setNotice(
      error instanceof FinanceProblem
        ? t(`Finance.problems.${error.code}`)
        : t("Common.requestFailed"),
    );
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
      done(summary, t("Finance.cancelled"));
    },
    onError: explain,
  });
  const check = useMutation({
    mutationFn: () => checkPayment(bookingId),
    onSuccess: (summary) => done(summary, t("Finance.checked")),
    onError: explain,
  });
  const resolve = useMutation({
    mutationFn: () => resolveReview(bookingId, note),
    onSuccess: (summary) => {
      setNote("");
      done(summary, t("Finance.resolved"));
    },
    onError: explain,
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
              {t("Finance.check")}
            </Button>
          )
        }
      >
        {t("Finance.title")}
      </SectionHeading>
      {finance.isPending && <Skeleton className="h-16 w-full" />}
      {finance.isError && (
        <p className="text-sm text-muted-foreground">{t("Finance.loadFailed")}</p>
      )}
      {data && (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={data.paymentState === "charged_back" ? "destructive" : "secondary"}>
              {t(`Finance.state.${data.paymentState}`)}
            </Badge>
            {money(data.totalMinor, data.currency)}
            {data.paymentMethod &&
              ` · ${data.paymentMethod === "online" ? t("Finance.paidOnline") : t("Finance.paidAtDoor")}`}
            {paid &&
              ` · ${t("Finance.refundable", { amount: money(data.refundableMinor, data.currency) })}`}
          </p>
          {data.review && (
            <Alert variant="destructive">
              <AlertDescription className="grid gap-2">
                <span>{t(`Finance.review.${data.review.reason}`)}</span>
                <Textarea
                  aria-label={t("Payments.whatWasDone")}
                  placeholder={t("Payments.whatWasDoneHint")}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
                <Button
                  size="sm"
                  className="w-fit"
                  disabled={!note.trim() || resolve.isPending}
                  onClick={() => resolve.mutate()}
                >
                  {t("Payments.resolve")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {cancellable.length > 0 && (
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">{t("Finance.cancelTickets")}</legend>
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
                  {t("Finance.ticket", { number: ticket.number })} · {ticket.priceClassName} ·{" "}
                  {money(ticket.priceMinor, data.currency)}
                </label>
              ))}
              <label className="grid gap-1 text-sm">
                {t("Finance.refund")}
                <NativeSelect
                  value={refund}
                  onChange={(event) => setRefund(event.target.value as typeof refund)}
                >
                  <option value="none">{t("Finance.noRefund")}</option>
                  {data.onlineRefunds && (
                    <option value="mollie">{t("Finance.refundOnline")}</option>
                  )}
                  {paid && <option value="manual">{t("Finance.refundManual")}</option>}
                </NativeSelect>
              </label>
              <Button
                variant="destructive"
                className="w-fit"
                disabled={selected.length === 0 || cancel.isPending}
                onClick={() => cancel.mutate()}
              >
                {refund !== "none" && selectedTotal > 0
                  ? t("Finance.cancelAndRefund", {
                      count: selected.length,
                      amount: money(selectedTotal, data.currency),
                    })
                  : t("Finance.cancelCount", { count: selected.length })}
              </Button>
              <p className="text-xs text-muted-foreground">{t("Finance.cancelHint")}</p>
            </fieldset>
          )}
          {data.refunds.length > 0 && (
            <ul className="grid gap-1 text-sm" aria-label={t("Finance.refunds")}>
              {data.refunds.map((row) => (
                <li key={row.id}>
                  {money(row.amountMinor, data.currency)} ·{" "}
                  {row.method === "manual" ? t("Finance.outsideBookie") : "Mollie"} ·{" "}
                  {t(`Finance.refundStatus.${row.status}`)} ·{" "}
                  {formatInEventTime(locale, row.createdAt, timeZone)}
                  {!row.requestedByStaffId &&
                    row.method === "mollie" &&
                    ` · ${t("Finance.madeInMollie")}`}
                </li>
              ))}
            </ul>
          )}
          {data.history.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">{t("Finance.history")}</summary>
              <ol className="mt-2 grid gap-1 text-muted-foreground">
                {data.history.map((entry, index) => (
                  <li key={index}>
                    {formatInEventTime(locale, entry.occurredAt, timeZone)} · {entry.actor} ·{" "}
                    {t(`Finance.event.${entry.kind}`)}
                    {typeof entry.details.reason === "string" &&
                      ` (${translateCode(t, "HistoryReason", entry.details.reason)})`}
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
