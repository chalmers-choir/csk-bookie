import { useEffect, useId, useRef, useState } from "react";
import type { GetPublicEventResponse, PublicBookingConfirmation } from "~/api/generated/types.gen";
import {
  formatEventDateTime,
  formatMoney,
  type GuestLocale,
  type GuestMessages,
} from "~/shared/guest-locale";
import { GuestBookingForm } from "./GuestBookingForm";

/** The guest-facing heading for an Event's booking state. */
export function bookingStateHeading(
  state: GetPublicEventResponse["bookingState"],
  t: GuestMessages,
) {
  switch (state) {
    case "open":
      return t.bookTickets;
    case "not_yet_open":
      return t.bookingOpensSoon;
    case "sold_out":
      return t.soldOut;
    case "closed":
      return t.bookingClosed;
  }
}

interface GuestBookingProps {
  event: GetPublicEventResponse;
  locale: GuestLocale;
  t: GuestMessages;
  /** Refreshes the Event read after the API reports it can no longer be booked. */
  onUnavailable: () => void;
}

/**
 * The booking area of a shared Event page. A confirmed Booking stays on screen as the receipt
 * even if the Event later sells out or closes, so the receipt is held here above the state switch.
 */
export function GuestBooking({ event, locale, t, onUnavailable }: GuestBookingProps) {
  const headingId = useId();
  const [confirmation, setConfirmation] = useState<PublicBookingConfirmation | null>(null);
  // An unresolved attempt keeps the form even if a refetch reports sold out or closed,
  // because a replay may still return this guest's Booking.
  const [retryPending, setRetryPending] = useState(false);
  const showForm = event.bookingState === "open" || retryPending;

  if (confirmation) {
    return <BookingReceipt confirmation={confirmation} title={event.title} locale={locale} t={t} />;
  }

  const heading = showForm ? t.bookTickets : bookingStateHeading(event.bookingState, t);

  return (
    <section className="guest-booking" aria-labelledby={headingId}>
      <h2 id={headingId}>{heading}</h2>
      {showForm && (
        <GuestBookingForm
          slug={event.slug}
          quote={{ unitPriceMinor: event.doorPriceMinor, currency: event.currency }}
          locale={locale}
          t={t}
          onConfirmed={setConfirmation}
          onUnavailable={onUnavailable}
          onRetryPendingChange={setRetryPending}
        />
      )}
      {!showForm && event.bookingState === "not_yet_open" && event.bookingOpensAt && (
        <p>{t.bookingOpensAt(formatEventDateTime(locale, event.bookingOpensAt, event.timeZone))}</p>
      )}
      {!showForm && event.bookingState === "sold_out" && <p>{t.soldOutBody}</p>}
      {!showForm && event.bookingState === "closed" && <p>{t.bookingClosedBody}</p>}
    </section>
  );
}

function BookingReceipt({
  confirmation,
  title,
  locale,
  t,
}: {
  confirmation: PublicBookingConfirmation;
  title: string;
  locale: GuestLocale;
  t: GuestMessages;
}) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const total =
    confirmation.totalDueMinor === 0
      ? t.freeAdmission
      : formatMoney(locale, confirmation.totalDueMinor, confirmation.currency);

  return (
    <section className="guest-booking booking-receipt" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {t.booked}
      </h2>
      <dl>
        <div>
          <dt>{t.bookingReference}</dt>
          <dd className="booking-reference">{confirmation.bookingReference}</dd>
        </div>
        <div>
          <dt>{t.event}</dt>
          <dd>
            {title}
            <br />
            <time dateTime={confirmation.event.startsAt}>
              {formatEventDateTime(
                locale,
                confirmation.event.startsAt,
                confirmation.event.timeZone,
              )}
            </time>
            <br />
            {confirmation.event.venue}
          </dd>
        </div>
        <div>
          <dt>{t.tickets}</dt>
          <dd>{confirmation.ticketCount}</dd>
        </div>
        <div>
          <dt>{t.total}</dt>
          <dd>{total}</dd>
        </div>
        <div>
          <dt>{t.recipient}</dt>
          <dd>{confirmation.email}</dd>
        </div>
      </dl>
      <p>{t.mailQueued(confirmation.email)}</p>
    </section>
  );
}
