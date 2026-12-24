import { Link } from "@tanstack/react-router";
import { translateCode, useLocale, useTranslations } from "~/shared/i18n/translations";
import { intlLocale } from "~/shared/locale";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CreditCardIcon, RefreshCwIcon } from "lucide-react";
import { client } from "~/api/client";
import {
  listPayments,
  refreshPayment,
  resolveCheckoutReview,
  startDemoPayment,
} from "~/api/generated/sdk.gen";
import { staffDataKey } from "~/auth/staff-session";
import { formatMoney } from "~/shared/guest-locale";
import { Button } from "~/shared/ui/button";
import { Input } from "~/shared/ui/input";
import { Textarea } from "~/shared/ui/textarea";
import { Badge } from "~/shared/ui/badge";
import { parsePrice } from "~/features/events/event-draft";

export function StaffPayments() {
  const t = useTranslations();
  const locale = useLocale();
  const sek = (minor: number) => formatMoney(locale, minor, "SEK");
  const date = (iso: string) =>
    new Date(iso).toLocaleString(intlLocale[locale], {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Stockholm",
    });
  const [open, setOpen] = useState(window.location.hash === "#payments");
  const [review, setReview] = useState(false);
  const [offset, setOffset] = useState(0);
  const [price, setPrice] = useState("135");
  const [count, setCount] = useState("2");
  const unitMinor = parsePrice(price, "SEK") ?? 0;
  const quantity = Number(count);
  const valid =
    unitMinor > 0 &&
    unitMinor <= 1000000 &&
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= 10;
  const history = useQuery({
    queryKey: [...staffDataKey, "payments", review, offset],
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await listPayments({
        client,
        signal,
        query: { offset, review: review ? "yes" : "no" },
      });
      if (!result.data) throw new Error("Payments unavailable");
      return result.data;
    },
    refetchInterval: (query) =>
      query.state.data?.demos.some(
        (d) => !d.webhookAt && Date.now() - Date.parse(d.createdAt) < 120000,
      )
        ? 4000
        : false,
  });
  const data = history.data;
  const demo = useMutation({
    retry: false,
    mutationFn: async () => {
      const result = await startDemoPayment({ client, body: { unitMinor, quantity } });
      if (!result.data) throw new Error("Test unavailable");
      window.location.assign(result.data.checkoutUrl);
    },
  });
  const check = useMutation({
    retry: false,
    mutationFn: async (path: { kind: "demo" | "live"; id: string }) => {
      const result = await refreshPayment({ client, path });
      if (!result.data) throw new Error("Check failed");
      await history.refetch();
    },
  });
  const resolve = useMutation({
    retry: false,
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const result = await resolveCheckoutReview({ client, path: { id }, body: { note } });
      if (!result.data) throw new Error("Resolve failed");
      await history.refetch();
    },
  });
  function verify(kind: "demo" | "live", id: string) {
    return (
      <Button
        size="sm"
        variant="outline"
        disabled={check.isPending}
        onClick={() => check.mutate({ kind, id })}
      >
        {t("Payments.check")}
      </Button>
    );
  }
  return (
    <section id="payments" className="mb-5 rounded-2xl border bg-card">
      <button
        className="flex w-full cursor-pointer items-center gap-3 p-4 text-left font-semibold"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <CreditCardIcon aria-hidden="true" className="size-5 text-primary" />
        {t("Payments.title")}
        <span className="ml-auto text-sm text-primary">
          {open ? t("Payments.hide") : t("Payments.show")}
        </span>
      </button>
      {open && (
        <div className="grid gap-5 border-t p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            {data && (
              <Badge variant="outline">
                {data.liveEnabled ? t("Payments.liveOn") : t("Payments.liveOff")}
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={history.isFetching}
              onClick={() => void history.refetch()}
            >
              <RefreshCwIcon />
              {t("Payments.refresh")}
            </Button>
          </div>
          {history.isLoading && <p role="status">{t("Payments.loading")}</p>}
          {(history.isError || check.isError || resolve.isError || demo.isError) && (
            <p role="alert" className="text-destructive">
              {t("Payments.failed")}
            </p>
          )}
          {data &&
            (data.exceptions.bookings.length > 0 ||
              data.exceptions.checkoutsNeedingReview > 0 ||
              data.exceptions.deliveriesNeedingAttention > 0) && (
              <div role="alert" className="grid gap-2 rounded-xl border border-destructive/40 p-3">
                <h2 className="font-semibold">{t("Payments.needsOrganizer")}</h2>
                {data.exceptions.checkoutsNeedingReview > 0 && (
                  <p>
                    {t("Payments.checkoutsWithoutBooking", {
                      count: data.exceptions.checkoutsNeedingReview,
                    })}
                  </p>
                )}
                {data.exceptions.deliveriesNeedingAttention > 0 && (
                  <p>
                    {t("Payments.failedEmails", {
                      count: data.exceptions.deliveriesNeedingAttention,
                    })}
                  </p>
                )}
                {data.exceptions.bookings.length > 0 && (
                  <ul className="grid gap-1">
                    {data.exceptions.bookings.map((row) => (
                      <li key={row.bookingId}>
                        <Link
                          className="font-medium text-primary underline"
                          to="/staff/performances/$performanceId/bookings/$bookingId"
                          params={{ performanceId: row.performanceId, bookingId: row.bookingId }}
                        >
                          {row.reference}
                        </Link>{" "}
                        · {row.title} · {translateCode(t, "HistoryReason", row.reason)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          {data && (
            <>
              <div>
                <h2 className="display-title text-xl">{t("Payments.guestPayments")}</h2>
                <p className="mb-3 text-muted-foreground">{t("Payments.guestPaymentsHint")}</p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={review}
                    onChange={(e) => {
                      setReview(e.target.checked);
                      setOffset(0);
                    }}
                  />
                  {t("Payments.reviewOnly")}
                </label>
                {!data.payments.length && (
                  <p className="mt-3 text-muted-foreground">
                    {review ? t("Payments.noneToReview") : t("Payments.none")}
                  </p>
                )}
                <ul className="divide-y">
                  {data.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1 basis-48">
                        <strong>{p.title}</strong> · {date(p.startsAt)}
                        <p className="break-all text-xs text-muted-foreground">
                          {date(p.createdAt)} · {p.paymentId ?? t("Payments.awaitingId")}{" "}
                          {p.reference && "· " + p.reference}
                        </p>
                      </div>
                      <strong className="tabular-nums">{sek(p.totalMinor)}</strong>
                      <Badge variant="outline">{translateCode(t, "PaymentStatus", p.status)}</Badge>
                      {p.paymentId &&
                        ["pending", "expired"].includes(p.status) &&
                        verify("live", p.id)}
                      {p.status === "needs_review" && (
                        <form
                          className="grid w-full gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const note = new FormData(event.currentTarget).get("note");
                            if (typeof note === "string") resolve.mutate({ id: p.id, note });
                          }}
                        >
                          <p className="text-destructive">{t("Payments.paidWithoutTickets")}</p>
                          {p.contact && (
                            <p className="[overflow-wrap:anywhere]">
                              {t("Payments.paidBy", { name: p.contact.name })} ·{" "}
                              <a
                                className="text-primary underline"
                                href={`mailto:${encodeURIComponent(p.contact.email)}`}
                              >
                                {p.contact.email}
                              </a>
                            </p>
                          )}
                          <Textarea
                            name="note"
                            required
                            maxLength={500}
                            aria-label={t("Payments.whatWasDone")}
                            placeholder={t("Payments.whatWasDoneHint")}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            variant="outline"
                            className="w-fit"
                            disabled={resolve.isPending}
                          >
                            {t("Payments.resolve")}
                          </Button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
                {(offset > 0 || data.hasMore) && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      disabled={!offset}
                      onClick={() => setOffset(offset - 25)}
                    >
                      {t("Payments.newer")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!data.hasMore}
                      onClick={() => setOffset(offset + 25)}
                    >
                      {t("Payments.older")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="grid gap-3 rounded-xl bg-muted/60 p-4">
                <h2 className="display-title text-xl">{t("Payments.testTitle")}</h2>
                <p>{t("Payments.testHint")}</p>
                {data.demoEnabled ? (
                  <form
                    className="flex flex-wrap items-end gap-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (valid && !demo.isPending) demo.mutate();
                    }}
                  >
                    <label className="grid gap-1">
                      {t("Payments.pricePerTicket")}
                      <Input
                        required
                        inputMode="decimal"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                      />
                    </label>
                    <label className="grid gap-1">
                      {t("Common.tickets")}
                      <Input
                        required
                        className="w-24"
                        type="number"
                        min="1"
                        max="10"
                        value={count}
                        onChange={(e) => setCount(e.target.value)}
                      />
                    </label>
                    <Button type="submit" disabled={!valid || demo.isPending}>
                      {demo.isPending
                        ? t("Payments.opening")
                        : valid
                          ? t("Payments.testAmount", { amount: sek(unitMinor * quantity) })
                          : t("Payments.priceInvalid")}
                    </Button>
                  </form>
                ) : (
                  <p>{t("Payments.testUnavailable")}</p>
                )}
                <ul className="divide-y" aria-live="polite">
                  {data.demos.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
                      <div className="flex-1 basis-48">
                        <strong>
                          {d.quantity} × {sek(d.unitMinor)} ·{" "}
                          {translateCode(t, "PaymentStatus", d.status)}
                        </strong>
                        <p className="text-xs">
                          {date(d.createdAt)} ·{" "}
                          {d.webhookAt ? t("Payments.webhook") : t("Payments.noWebhook")}
                        </p>
                        <p className="break-all text-xs text-muted-foreground">{d.paymentId}</p>
                      </div>
                      {data.demoEnabled && d.paymentId && verify("demo", d.id)}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
