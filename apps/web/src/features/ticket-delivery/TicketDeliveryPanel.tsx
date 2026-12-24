import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { useId, useState } from "react";
import type { TicketRecipientInput } from "~/api/generated/types.gen";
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

const correctionReasons: TicketRecipientInput["reason"][] = [
  "mistyped",
  "not_receiving",
  "new_recipient",
];

/** Organizer view of where a Booking's Tickets were sent, with a resend to the saved address. */
export function TicketDeliveryPanel({
  bookingId,
  timeZone,
}: {
  bookingId: string;
  timeZone: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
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
      if (!reason) throw new Error(t("TicketDelivery.chooseReason"));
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
      setNotice(t("TicketDelivery.corrected"));
    },
    onError: () => setNotice(t("TicketDelivery.correctFailed")),
  });
  const resend = useMutation({
    mutationFn: () => resendOriginalTickets(bookingId),
    retry: false,
    gcTime: 0,
    onMutate: () => setNotice(null),
    onSuccess: ({ queued, summary }) => {
      queryClient.setQueryData(query.queryKey, summary);
      setNotice(queued ? t("TicketDelivery.resent") : t("TicketDelivery.alreadyQueued"));
    },
    onError: () => {
      setNotice(t("TicketDelivery.resendFailed"));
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
              {t("TicketDelivery.resend")}
            </Button>
          )
        }
      >
        {t("TicketDelivery.title")}
      </SectionHeading>
      {delivery.isPending && (
        <div className="grid gap-2">
          <p className="sr-only">{t("TicketDelivery.loading")}</p>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-6 w-2/3" />
        </div>
      )}
      {delivery.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("TicketDelivery.loadFailed")}{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void delivery.refetch()}>
              {t("Common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {delivery.data && (
        <>
          <dl className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("TicketDelivery.recipient")}
              </dt>
              <dd className="flex items-center gap-1.5 text-sm font-medium [overflow-wrap:anywhere]">
                <MailIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                {delivery.data.recipientEmail}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{t("Common.language")}</dt>
              <dd className="text-sm font-medium">
                {t(`TicketDelivery.locale.${delivery.data.deliveryLocale}`)}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("TicketDelivery.statusTitle")}
              </dt>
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
                  {t(`TicketDelivery.status.${delivery.data.status}`)}
                </Badge>
              </dd>
            </div>
          </dl>
          {delivery.data.status === "accepted" && (
            <p className="text-sm text-muted-foreground">{t("TicketDelivery.acceptedHint")}</p>
          )}
          <ol
            className="grid gap-0 border-l pl-4 text-sm"
            aria-label={t("TicketDelivery.newestFirst")}
          >
            {delivery.data.deliveries.map((entry) => (
              <li
                key={entry.id}
                className="relative py-1.5 before:absolute before:top-3 before:-left-[1.3rem] before:size-2 before:rounded-full before:bg-border first:before:bg-primary"
              >
                <span className="font-medium">{t(`TicketDelivery.kind.${entry.kind}`)}</span>
                <span className="text-muted-foreground">
                  {" "}
                  ·{" "}
                  {t("TicketDelivery.requested", {
                    time: formatInEventTime(locale, entry.requestedAt, timeZone),
                  })}{" "}
                  · {t(`TicketDelivery.status.${entry.status}`)}
                  {entry.acceptedAt && ` ${formatInEventTime(locale, entry.acceptedAt, timeZone)}`}
                  {entry.errorCategory &&
                    ` · ${t("TicketDelivery.lastError", { error: t(`TicketDelivery.errors.${entry.errorCategory}`) })}`}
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
                {t("TicketDelivery.correctAddress")}
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                {t("TicketDelivery.reason")}
                <NativeSelect
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value as typeof reason)}
                >
                  <option value="">{t("TicketDelivery.chooseReason")}</option>
                  {correctionReasons.map((value) => (
                    <option key={value} value={value}>
                      {t(`TicketDelivery.reasons.${value}`)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <Button size="sm" variant="outline" type="submit" disabled={correct.isPending}>
                {t("TicketDelivery.saveAndSend")}
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setCorrecting(false)}>
                {t("Common.cancel")}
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
              {t("TicketDelivery.correct")}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t("TicketDelivery.hint")}</p>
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
