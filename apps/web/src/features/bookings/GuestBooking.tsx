import { CalendarClockIcon, CheckIcon, DoorOpenIcon, LockIcon, TicketXIcon } from "lucide-react";
import { motion } from "motion/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { MinusIcon, PlusIcon } from "lucide-react";
import { Button, buttonVariants } from "~/shared/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "~/shared/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/shared/ui/input-group";
import { useEffect, useId, useRef, useState } from "react";
import type { PublicBookingConfirmation } from "~/api/generated/types.gen";
import type { GuestPerformance } from "~/features/events/guest-performance";
import {
  formatEventDateTime,
  formatMoney,
  type GuestLocale,
  type GuestMessages,
} from "~/shared/guest-locale";
import { easeOut } from "~/shared/motion";
import { Ticket, TicketTear } from "~/shared/ticket";
import { cn } from "~/shared/utils";
import { readCheckout, saveCheckout } from "./checkout-session";
import { DiscountCodeField } from "./DiscountCodeField";
import { type AppliedDiscount, ticketSelection } from "./ticket-selection";

/** The guest-facing heading for an Event's booking state. */
export function bookingStateHeading(state: GuestPerformance["bookingState"], t: GuestMessages) {
  switch (state) {
    case null:
      return t.freeAdmission;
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

/** A Performance guests book, of a ticketed Event. */
type BookablePerformance = GuestPerformance & {
  currency: string;
  bookingState: NonNullable<GuestPerformance["bookingState"]>;
};

interface GuestBookingProps {
  event: BookablePerformance;
  freshSelection?: boolean;
  locale: GuestLocale;
  t: GuestMessages;
}

export function GuestBooking({
  event,
  ...props
}: Omit<GuestBookingProps, "event"> & { event: GuestPerformance }) {
  const { currency, bookingState } = event;
  if (currency === null || bookingState === null) {
    return <FreeEntry t={props.t} />;
  }
  return <TicketedBooking event={{ ...event, currency, bookingState }} {...props} />;
}

/** Guests come to a Free-entry Event without booking, so the ticket only says so. */
function FreeEntry({ t }: { t: GuestMessages }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <BookingStateTicket headingId={headingId} heading={t.freeAdmission}>
        <div className="flex gap-3 text-sm text-muted-foreground">
          <DoorOpenIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>{t.freeEntryBody}</p>
        </div>
      </BookingStateTicket>
    </section>
  );
}

function TicketedBooking({ event, locale, t, freshSelection }: GuestBookingProps) {
  const headingId = useId();
  const session = readCheckout(event.slug);
  const draft = session && "draft" in session ? session.draft : null;
  const inProgress = Boolean(draft?.attempt || draft?.paymentId);
  const showForm = event.bookingState === "open" && !inProgress;
  return (
    <section aria-labelledby={headingId}>
      <BookingStateTicket
        headingId={headingId}
        heading={
          showForm || inProgress ? t.bookTickets : bookingStateHeading(event.bookingState, t)
        }
      >
        {inProgress ? (
          <Link
            className={buttonVariants({ className: "w-full" })}
            to="/events/$slug/checkout"
            params={{ slug: event.slug }}
            search={{ lang: locale === "en" ? "en" : undefined }}
          >
            {t.returnToCheckout}
          </Link>
        ) : showForm ? (
          <TicketQuantity event={event} locale={locale} t={t} freshSelection={freshSelection} />
        ) : (
          <ClosedState event={event} locale={locale} t={t} />
        )}
      </BookingStateTicket>
    </section>
  );
}

function TicketQuantity({ event, locale, t, freshSelection }: GuestBookingProps) {
  const navigate = useNavigate();
  const id = useId();
  const [quantities, setQuantities] = useState(() => {
    const session = readCheckout(event.slug);
    if (freshSelection) return {};
    if (session && "draft" in session) return session.draft.quantities;
    const [only] = event.priceClasses;
    return only && event.priceClasses.length === 1 ? { [only.id]: "1" } : {};
  });
  const [discount, setDiscount] = useState(() => {
    const session = readCheckout(event.slug);
    return !freshSelection && session && "draft" in session ? session.draft.discount : undefined;
  });
  const [showError, setShowError] = useState(false);
  const selection = ticketSelection(event, quantities, discount);
  const unavailable =
    selection.valid &&
    selection.onlineTotal > 0 &&
    !event.mollieCheckout &&
    !event.allowReservations;
  const savings = selection.doorTotal - selection.onlineTotal;
  const money = (amount: number) => formatMoney(locale, amount, event.currency);

  function saveSelection(
    next: typeof quantities,
    offer: AppliedDiscount | undefined,
    continuing: boolean,
  ) {
    const session = readCheckout(event.slug);
    const previous = session && "draft" in session ? session.draft : null;
    if (previous?.attempt || previous?.paymentId) return;
    if (session && "receipt" in session && !continuing) return;
    saveCheckout(event.slug, {
      draft: {
        name: "",
        email: "",
        ...previous,
        performanceId: event.id,
        title: event.title,
        startsAt: event.startsAt,
        timeZone: event.timeZone,
        venue: event.venue,
        address: event.address,
        catalog: {
          currency: event.currency,
          priceClasses: event.priceClasses,
          allowReservations: event.allowReservations,
        },
        quantities: next,
        discount: offer,
        mollieCheckout: Boolean(event.mollieCheckout),
        needsPriceReview: undefined,
      },
    });
  }

  function changeQuantity(classId: string, value: string) {
    const next = { ...quantities, [classId]: value };
    setQuantities(next);
    if (discount || ticketSelection(event, next).valid) saveSelection(next, discount, false);
  }

  function changeDiscount(offer: AppliedDiscount | undefined) {
    const next = { ...quantities };
    if (discount) delete next[discount.priceClass.id];
    setDiscount(offer);
    setQuantities(next);
    saveSelection(next, offer, false);
  }

  return (
    <div className="grid gap-4">
      <DiscountCodeField
        performanceId={event.id}
        discount={discount}
        t={t}
        onChange={changeDiscount}
      />
      <form
        className="grid gap-5"
        noValidate
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          if (!selection.valid) {
            setShowError(true);
            submitEvent.currentTarget.querySelector("input")?.focus();
            return;
          }
          if (unavailable) return;
          saveSelection(quantities, discount, true);
          void navigate({
            to: "/events/$slug/checkout",
            params: { slug: event.slug },
            search: { lang: locale === "en" ? "en" : undefined },
          });
        }}
      >
        <FieldSet className="gap-3">
          <FieldLegend>{t.quantity}</FieldLegend>
          <FieldDescription>{t.quantityHint}</FieldDescription>
          {selection.priceClasses.map((priceClass) => {
            const { id: classId, name, onlinePriceMinor, doorPriceMinor } = priceClass;
            const count = Number(quantities[classId] ?? 0);
            const label = `${id}-${classId}`;
            const discounted = discount?.priceClass.id === classId;
            const max = Math.min(10, discounted ? (discount.remaining ?? 10) : 10);
            return (
              <Field key={classId} className="rounded-lg border p-3">
                <FieldLabel htmlFor={label}>{name}</FieldLabel>
                <FieldDescription>
                  {!event.mollieCheckout && onlinePriceMinor > 0 && event.allowReservations ? (
                    <>
                      {t.doorPrice} {money(doorPriceMinor ?? onlinePriceMinor)}
                    </>
                  ) : (
                    <>
                      {discounted || !event.mollieCheckout ? t.ticketPrice : t.onlinePrice}{" "}
                      {money(onlinePriceMinor)}
                    </>
                  )}
                  {doorPriceMinor !== null &&
                    event.allowReservations &&
                    (event.mollieCheckout || onlinePriceMinor === 0) && (
                      <>
                        {" · "}
                        {t.doorPrice} {money(doorPriceMinor)}
                        {event.mollieCheckout || onlinePriceMinor === 0 ? (
                          <span className="block text-foreground">
                            {t.savePerTicket(money(doorPriceMinor - onlinePriceMinor))}
                          </span>
                        ) : null}
                      </>
                    )}
                </FieldDescription>
                {discounted && discount.remaining !== null && (
                  <FieldDescription role="status">
                    {discount.remaining === 0
                      ? t.discountUnavailable
                      : t.discountRemaining(discount.remaining)}
                  </FieldDescription>
                )}
                <InputGroup className="w-32">
                  <InputGroupAddon>
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={`${t.fewerTickets} · ${name}`}
                      disabled={count <= 0}
                      onClick={() => changeQuantity(classId, String(Math.max(0, count - 1)))}
                    >
                      <MinusIcon aria-hidden="true" />
                    </InputGroupButton>
                  </InputGroupAddon>
                  <InputGroupInput
                    id={label}
                    type="number"
                    min={0}
                    max={max}
                    step={1}
                    inputMode="numeric"
                    value={quantities[classId] ?? "0"}
                    onChange={(change) => changeQuantity(classId, change.target.value)}
                    className="text-center font-medium tabular [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={`${t.moreTickets} · ${name}`}
                      disabled={selection.quantity >= 10 || count >= max}
                      onClick={() => changeQuantity(classId, String(Math.min(10, count + 1)))}
                    >
                      <PlusIcon aria-hidden="true" />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            );
          })}
        </FieldSet>
        {showError && !selection.valid && !selection.discountExceeded && (
          <FieldError>{t.quantityRange}</FieldError>
        )}
        {selection.valid &&
          (event.mollieCheckout || selection.onlineTotal === 0) &&
          savings > 0 && <p className="text-sm font-medium">{t.saveOnSelection(money(savings))}</p>}
        {unavailable && <p role="status">{t.paidUnavailable}</p>}
        <Button type="submit" size="lg" disabled={unavailable}>
          {t.continueToCheckout}
        </Button>
      </form>
    </div>
  );
}

function BookingStateTicket({
  headingId,
  heading,
  children,
}: {
  headingId: string;
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <Ticket notch={STUB_HEIGHT}>
      <TicketStub headingId={headingId} heading={heading} />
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
  event: BookablePerformance;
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

export function BookingReceipt({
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
                  <time dateTime={confirmation.performance.startsAt}>
                    {formatEventDateTime(
                      locale,
                      confirmation.performance.startsAt,
                      confirmation.performance.timeZone,
                    )}
                  </time>
                  <br />
                  {confirmation.performance.venue}
                  <br />
                  {confirmation.performance.address}
                </dd>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">{t.tickets}</dt>
                  <dd>
                    <ul className="text-sm font-medium tabular">
                      {confirmation.lines.map((line) => (
                        <li key={line.classId}>
                          {line.quantity} × {line.name} ·{" "}
                          {formatMoney(locale, line.unitPriceMinor, confirmation.currency)}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">{t.total}</dt>
                  <dd className="text-sm font-medium tabular">{total}</dd>
                  {confirmation.paymentState === "due" && (
                    <dd className="text-xs">{t.paymentDueAtDoor}</dd>
                  )}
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
