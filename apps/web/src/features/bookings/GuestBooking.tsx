import { CalendarClockIcon, CheckIcon, LockIcon, TicketXIcon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import type { GetPublicEventResponse, PublicBookingConfirmation } from "~/api/generated/types.gen";
import {
  formatEventDateTime,
  formatMoney,
  type GuestLocale,
  type GuestMessages,
} from "~/shared/guest-locale";
import { easeOut } from "~/shared/motion";
import { Ticket, TicketTear } from "~/shared/ticket";
import { cn } from "~/shared/utils";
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

const stateIcons = {
  not_yet_open: CalendarClockIcon,
  sold_out: TicketXIcon,
  closed: LockIcon,
} as const;

/** The stub at the top of every guest ticket. Its height is where the ticket tears. */
const STUB_HEIGHT = "4.5rem";

function TicketStub({
  headingId,
  heading,
  aside,
  headingRef,
  className,
}: {
  headingId: string;
  heading: string;
  aside?: React.ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
  className?: string;
}) {
  return (
    <div className={cn("flex h-18 items-center justify-between gap-3 px-6", className)}>
      <h2
        id={headingId}
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="display-title text-[1.6rem] leading-tight focus:outline-none focus-visible:outline-2"
      >
        {heading}
      </h2>
      {aside}
    </div>
  );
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
  const price =
    event.doorPriceMinor === 0
      ? t.freeAdmission
      : formatMoney(locale, event.doorPriceMinor, event.currency);

  return (
    <section aria-labelledby={headingId}>
      <BookingStateTicket
        headingId={headingId}
        heading={heading}
        aside={
          showForm && (
            <p className="text-right text-sm leading-tight">
              <span className="block font-semibold text-foreground tabular">{price}</span>
              {event.doorPriceMinor > 0 && (
                <span className="text-xs text-muted-foreground">{t.perTicket}</span>
              )}
            </p>
          )
        }
      >
        {showForm ? (
          <GuestBookingForm
            slug={event.slug}
            mollieTestCheckout={event.mollieTestCheckout}
            quote={{ unitPriceMinor: event.doorPriceMinor, currency: event.currency }}
            locale={locale}
            t={t}
            onConfirmed={setConfirmation}
            onUnavailable={onUnavailable}
            onRetryPendingChange={setRetryPending}
          />
        ) : (
          <ClosedState event={event} locale={locale} t={t} />
        )}
      </BookingStateTicket>
    </section>
  );
}

function BookingStateTicket({
  headingId,
  heading,
  aside,
  children,
}: {
  headingId: string;
  heading: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Ticket notch={STUB_HEIGHT}>
      <TicketStub headingId={headingId} heading={heading} aside={aside} />
      <TicketTear />
      <div className="px-6 pt-5 pb-6">{children}</div>
    </Ticket>
  );
}

function ClosedState({
  event,
  locale,
  t,
}: {
  event: GetPublicEventResponse;
  locale: GuestLocale;
  t: GuestMessages;
}) {
  if (event.bookingState === "open") return null;
  const Icon = stateIcons[event.bookingState];
  const body =
    event.bookingState === "not_yet_open"
      ? event.bookingOpensAt &&
        t.bookingOpensAt(formatEventDateTime(locale, event.bookingOpensAt, event.timeZone))
      : event.bookingState === "sold_out"
        ? t.soldOutBody
        : t.bookingClosedBody;
  if (!body) return null;
  return (
    <div className="flex gap-3 text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p>{body}</p>
    </div>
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
    <section aria-labelledby={headingId}>
      {/* The ticket prints downward from the stub, answering the booking. */}
      <motion.div
        initial={{ clipPath: "inset(0% 0% 100% 0%)", y: -8 }}
        animate={{ clipPath: "inset(-10% -10% -20% -10%)", y: 0 }}
        transition={{ duration: 0.9, ease: easeOut }}
      >
        <Ticket notch={STUB_HEIGHT}>
          <div>
            <TicketStub
              className="bg-brass text-white"
              headingId={headingId}
              heading={t.booked}
              headingRef={heading}
              aside={
                <motion.span
                  className="grid size-8 place-items-center rounded-full bg-white/20"
                  initial={{ scale: 0, rotate: -40 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 380, damping: 18, delay: 0.55 }}
                >
                  <CheckIcon aria-hidden="true" className="size-4" strokeWidth={3} />
                </motion.span>
              }
            />
          </div>
          <div className="grid gap-5 px-6 pt-5 pb-6">
            <dl className="grid gap-4">
              <div className="grid gap-1">
                <dt className="text-xs font-medium text-muted-foreground">{t.bookingReference}</dt>
                <dd className="text-[1.65rem] leading-none font-semibold tracking-[0.12em] text-brass-foreground tabular [overflow-wrap:anywhere]">
                  {confirmation.bookingReference}
                </dd>
              </div>
              <div className="grid gap-1">
                <dt className="text-xs font-medium text-muted-foreground">{t.event}</dt>
                <dd className="text-sm">
                  <span className="font-medium">{title}</span>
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
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">{t.tickets}</dt>
                  <dd className="text-sm font-medium tabular">{confirmation.ticketCount}</dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">{t.total}</dt>
                  <dd className="text-sm font-medium tabular">{total}</dd>
                </div>
              </div>
              <div className="grid gap-1">
                <dt className="text-xs font-medium text-muted-foreground">{t.recipient}</dt>
                <dd className="text-sm [overflow-wrap:anywhere]">{confirmation.email}</dd>
              </div>
            </dl>
            <p className="rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
              {t.mailQueued(confirmation.email)}
            </p>
          </div>
        </Ticket>
      </motion.div>
    </section>
  );
}
