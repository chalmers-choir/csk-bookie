import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { client } from "~/api/client";
import { getTestCheckout } from "~/api/generated/sdk.gen";
import { formatMoney, guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";
import { Button, buttonVariants } from "~/shared/ui/button";
import { readCheckout, saveCheckout } from "./checkout-session";

export function CheckoutReturnScreen({
  slug,
  id,
  performance,
  locale,
}: {
  slug: string;
  id: string;
  /** The Performance the payment is for. Older return links leave it to the saved checkout. */
  performance?: string;
  locale: GuestLocale;
}) {
  const t = guestMessages[locale];
  const saved = readCheckout(slug);
  const performanceId =
    performance ?? (saved && "draft" in saved ? saved.draft.performanceId : undefined);
  const checkout = useQuery({
    queryKey: ["test-checkout", performanceId, id],
    queryFn: async ({ signal }) => {
      if (!performanceId) return null;
      const result = await getTestCheckout({ client, path: { performanceId, id }, signal });
      if (result.response?.status === 404 || result.response?.status === 400) return null;
      if (!result.data) throw new Error("Could not load checkout");
      return result.data;
    },
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 2_000 : false),
  });
  const data = checkout.data;
  const payment = data?.payment;
  const status = data?.status;
  useEffect(() => {
    if (status !== "confirmed" && status !== "failed" && status !== "expired") return;
    const session = readCheckout(slug);
    if (!session || !("draft" in session) || session.draft.paymentId !== id) return;
    saveCheckout(
      slug,
      status === "confirmed" ? null : { draft: { ...session.draft, paymentId: undefined } },
    );
  }, [status, slug, id]);

  const session = readCheckout(slug);
  const draft = session && "draft" in session ? session.draft : null;
  const canRetryPayment =
    (status === "failed" || status === "expired") &&
    draft &&
    (!draft.paymentId || draft.paymentId === id);
  const search = { lang: locale === "en" ? ("en" as const) : undefined };
  const message = {
    pending: t.molliePending,
    confirmed: t.mollieConfirmed,
    failed: t.mollieFailed,
    expired: t.mollieExpired,
    needs_review: t.mollieNeedsReview,
  };

  return (
    <ScreenMessage
      title={t.mollieStatus}
      actions={
        checkout.isError ? (
          <Button variant="outline" onClick={() => void checkout.refetch()}>
            {t.retry}
          </Button>
        ) : canRetryPayment ? (
          <Link
            className={buttonVariants({ variant: "outline" })}
            to="/events/$slug/checkout"
            params={{ slug }}
            search={search}
          >
            {t.returnToCheckout}
          </Link>
        ) : checkout.isPending || status === "pending" || status === "needs_review" ? null : (
          <Link
            className={buttonVariants({ variant: "outline" })}
            to="/events/$slug"
            params={{ slug }}
            search={search}
          >
            {t.backToEvent}
          </Link>
        )
      }
    >
      <span role="status">
        {checkout.isError
          ? t.mollieStatusError
          : data
            ? message[data.status]
            : data === null
              ? t.mollieUnavailable
              : t.molliePending}
        {data?.bookingReference && (
          <span className="mt-2 block font-semibold tabular">
            {t.bookingReference} {data.bookingReference}
          </span>
        )}
      </span>
      {payment && (
        <span className="mt-3 block">
          {payment.lines.map(({ classId, name, quantity, unitPriceMinor }) => (
            <span className="block" key={classId}>
              {quantity} × {name} · {formatMoney(locale, unitPriceMinor, payment.currency)}
            </span>
          ))}
          <span className="mt-1 block font-medium">
            {t.total} {formatMoney(locale, payment.totalDueMinor, payment.currency)}
          </span>
        </span>
      )}
    </ScreenMessage>
  );
}
