import { Link, Navigate } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { buttonVariants } from "~/shared/ui/button";
import { BookingReceipt } from "./GuestBooking";
import { GuestBookingForm } from "./GuestBookingForm";
import { type CheckoutSession, readCheckout, saveCheckout } from "./checkout-session";

export function GuestCheckoutScreen({ slug, locale }: { slug: string; locale: GuestLocale }) {
  const [session, setSession] = useState(() => readCheckout(slug));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const t = guestMessages[locale];
  const params = { slug };
  const search = { lang: locale === "en" ? ("en" as const) : undefined };

  if (!session) return <Navigate to="/events/$slug" params={params} search={search} replace />;
  if ("draft" in session && session.draft.paymentId) {
    return (
      <Navigate
        to="/events/$slug/checkout/$id"
        params={{ ...params, id: session.draft.paymentId }}
        search={search}
        replace
      />
    );
  }

  function save(next: CheckoutSession | null) {
    saveCheckout(slug, next);
    setSession(next);
  }

  return (
    <div className="mx-auto max-w-5xl pt-5 sm:pt-8">
      <div className="mb-6 sm:mb-10">
        <Link
          className={buttonVariants({ variant: "ghost", size: "sm" })}
          to="/events/$slug"
          params={params}
          search={search}
        >
          <ArrowLeftIcon aria-hidden="true" />
          {t.backToEvent}
        </Link>
      </div>
      {"receipt" in session ? (
        <div className="mx-auto max-w-md">
          <BookingReceipt
            confirmation={session.receipt}
            title={session.title}
            locale={locale}
            t={t}
          />
        </div>
      ) : (
        <>
          <h1
            ref={heading}
            tabIndex={-1}
            className="display-title mb-7 text-[clamp(2.75rem,7vw,4.75rem)] focus:outline-none"
          >
            {t.checkout}
          </h1>
          <GuestBookingForm slug={slug} draft={session.draft} locale={locale} t={t} onSave={save} />
        </>
      )}
    </div>
  );
}
