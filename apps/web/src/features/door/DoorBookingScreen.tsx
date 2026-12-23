import { formatMoney } from "~/shared/guest-locale";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { DoorBooking, DoorTicket } from "~/api/generated/types.gen";
import { recheckStaffSession, staffSessionQuery } from "~/auth/staff-session";
import { BookingFinancePanel } from "~/features/bookings/BookingFinancePanel";
import { TicketDeliveryPanel } from "~/features/ticket-delivery/TicketDeliveryPanel";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/shared/ui/alert-dialog";
import { Button } from "~/shared/ui/button";
import { cn } from "~/shared/utils";
import { BackLink, LoadingRows, SectionHeading } from "~/shared/page";
import { Reveal, easeOut } from "~/shared/motion";
import { CheckIcon, CircleCheckIcon, Undo2Icon, WalletIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DoorAccessEnded, DoorEventSummary, useDoorEvent } from "./DoorEvent";
import {
  DoorAccessLost,
  doorBookingQuery,
  type DoorOutcome,
  type DoorWrite,
  newCheckIn,
  newUndo,
  sendDoorWrite,
} from "./door-api";
import { formatDue, outcomeMessage, uncertainMessage } from "./door-copy";
import { setUncertainDoorWrite, useUncertainDoorWrite } from "./uncertain-write";

type CheckedInTicket = DoorTicket & { checkIn: NonNullable<DoorTicket["checkIn"]> };

/** A retry first confirms the session belongs to the Staff Actor who sent the write. */
type RetryOutcome = DoorOutcome | { kind: "other_staff" };

/** Booking detail at the door: record payment, admit one verified Ticket and undo a check-in. */
export function DoorBookingScreen({ eventId, bookingId }: { eventId: string; bookingId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery(staffSessionQuery);
  const event = useDoorEvent(eventId);
  const bookingQuery = doorBookingQuery(eventId, bookingId);
  const booking = useQuery(bookingQuery);
  const uncertain = useUncertainDoorWrite();
  const signedInStaffId = session.data?.staffId;
  // A write another Staff Actor left uncertain never blocks or resumes for this one.
  const otherStaff =
    uncertain !== null && signedInStaffId !== undefined && uncertain.staffId !== signedInStaffId;
  const blocking = uncertain?.eventId === eventId && !otherStaff ? uncertain : null;

  const [message, setMessage] = useState<string | null>(null);
  const [retryFailed, setRetryFailed] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const [undoTarget, setUndoTarget] = useState<CheckedInTicket | null>(null);

  // Staff routes require a session, so a missing ID only means no one can resume the write.
  function markUncertain(write: DoorWrite) {
    const staffId = session.data?.staffId ?? "";
    setUncertainDoorWrite({ write, staffId, eventId, bookingId });
  }

  // Another Staff Actor signed in: drop the earlier write and reload before they act.
  useEffect(() => {
    if (!otherStaff) return;
    setUncertainDoorWrite(null);
    void queryClient.invalidateQueries({ queryKey: bookingQuery.queryKey });
  }, [otherStaff, queryClient, bookingQuery.queryKey]);

  /** Show what the server now holds for this Booking. */
  function applyOutcome(outcome: DoorOutcome) {
    queryClient.setQueryData(bookingQuery.queryKey, (current: DoorBooking | null | undefined) => {
      if (!current) return current;
      if ("ticket" in outcome) {
        const ticket = outcome.ticket;
        return {
          ...current,
          tickets: current.tickets.map((each) => (each.id === ticket.id ? ticket : each)),
        };
      }
      if ("payment" in outcome) return { ...current, payment: outcome.payment };
      return current;
    });
    void queryClient.invalidateQueries({ queryKey: bookingQuery.queryKey });
  }

  const write = useMutation({
    mutationFn: async ({ action, retrying }: { action: DoorWrite; retrying: boolean }) => {
      if (retrying) {
        // Resume only after an authenticated read succeeds, and only for the same Staff Actor.
        const current = await recheckStaffSession(queryClient);
        if (current === "ended" || current === null) return { kind: "session_ended" } as const;
        if (current.staffId !== blocking?.staffId) return { kind: "other_staff" } as const;
      }
      return sendDoorWrite(eventId, action);
    },
    retry: false,
    gcTime: 0,
    onMutate: () => {
      setMessage(null);
      setRetryFailed(false);
    },
    onError: (_error, { action, retrying }) => {
      if (retrying) setRetryFailed(true);
      else markUncertain(action);
    },
    onSuccess: (outcome: RetryOutcome, { action, retrying }) => {
      switch (outcome.kind) {
        case "uncertain":
          if (retrying) setRetryFailed(true);
          else markUncertain(action);
          return;
        case "session_ended":
          // An uncertain write stays pending so the same Staff Actor can resume it.
          void navigate({ to: "/staff", search: { session: "ended" }, replace: true });
          return;
        case "access_lost":
          setUncertainDoorWrite(null);
          setAccessLost(true);
          return;
        case "other_staff":
          setUncertainDoorWrite(null);
          setMessage("You signed in as someone else. Check the Booking before acting again.");
          void queryClient.invalidateQueries({ queryKey: bookingQuery.queryKey });
          return;
      }
      setUncertainDoorWrite(null);
      setMessage(outcomeMessage(action, outcome, event.data?.timeZone ?? "UTC"));
      applyOutcome(outcome);
    },
  });

  if (accessLost || event.data === null || booking.error instanceof DoorAccessLost) {
    return <DoorAccessEnded eventId={eventId} />;
  }
  if (booking.isPending || event.isPending) {
    return <LoadingRows label="Loading Booking…" rows={3} />;
  }
  if (booking.isError || event.isError) {
    return (
      <section className="mx-auto max-w-2xl pt-8">
        <h1 className="display-title text-3xl">Booking</h1>
        <Alert className="mt-4" variant="destructive">
          <AlertDescription>
            Couldn’t load the Booking.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void booking.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const findBooking = (
    <BackLink
      label="Find Booking"
      to="/staff/performances/$performanceId/bookings"
      params={{ performanceId: eventId }}
    />
  );
  if (booking.data === null) {
    return (
      <section className="mx-auto grid max-w-2xl gap-4 pt-4 sm:pt-6">
        {findBooking}
        <h1 className="display-title text-3xl">Booking not found</h1>
        <DoorEventSummary event={event.data} />
        <p className="text-muted-foreground">This Booking isn’t part of the selected Event.</p>
      </section>
    );
  }

  const { timeZone } = event.data;
  const at = (iso: string) => formatInEventTime(iso, timeZone);
  const current = booking.data;
  const busy = write.isPending || blocking !== null;
  const paymentDue = current.payment.state === "due";
  const checkedIn = current.tickets.filter((ticket) => ticket.checkIn).length;

  return (
    <section className="mx-auto grid max-w-2xl gap-5">
      <header className="grid gap-2 pt-4 sm:pt-6">
        {findBooking}
        <DoorEventSummary event={event.data} />
        <h1 className="display-title text-3xl sm:text-4xl">
          Booking{" "}
          <span className="font-sans text-[0.8em] font-semibold tracking-[0.08em] text-brass-foreground tabular">
            {current.reference}
          </span>
        </h1>
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{current.contactName}</span> ·{" "}
          {current.ticketCount} {current.ticketCount === 1 ? "Ticket" : "Tickets"} · {checkedIn} of{" "}
          {current.ticketCount} checked in
        </p>
      </header>

      <Reveal show={blocking !== null}>
        {blocking && (
          <Alert variant="destructive">
            <AlertDescription>
              <p>{uncertainMessage(blocking.write)}</p>
              <p>
                {retryFailed
                  ? "Still can’t reach Bookie. Check the connection, then try again."
                  : "Try again to confirm it before doing anything else."}
              </p>
              {blocking.bookingId === bookingId ? (
                <Button
                  className="mt-2"
                  size="sm"
                  disabled={write.isPending}
                  onClick={() => write.mutate({ action: blocking.write, retrying: true })}
                >
                  Try again
                </Button>
              ) : (
                <Link
                  to="/staff/performances/$performanceId/bookings/$bookingId"
                  params={{ performanceId: eventId, bookingId: blocking.bookingId }}
                >
                  Open that Booking
                </Link>
              )}
            </AlertDescription>
          </Alert>
        )}
      </Reveal>
      <p
        className="flex items-center gap-2 rounded-xl bg-success/10 px-3.5 py-2.5 text-sm font-medium text-success empty:hidden"
        role="status"
      >
        {message && (
          <motion.span
            key={message}
            className="flex items-center gap-2"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2 }}
          >
            <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
            {message}
          </motion.span>
        )}
      </p>

      <section
        aria-labelledby="door-payment"
        className={
          paymentDue
            ? "grid gap-3 rounded-2xl border border-brass/40 bg-card p-4 shadow-[inset_4px_0_0_var(--brass)]"
            : "grid gap-3 rounded-2xl border bg-card p-4"
        }
      >
        <SectionHeading id="door-payment">Payment</SectionHeading>
        <ul className="text-sm">
          {current.lines.map(({ classId, name, quantity, unitPriceMinor }) => (
            <li key={classId}>
              {quantity} × {name} · {formatMoney("en", unitPriceMinor, current.payment.currency)}
            </li>
          ))}
        </ul>
        <p className="text-sm font-medium">
          Total {formatMoney("en", current.payment.totalDueMinor, current.payment.currency)}
        </p>
        {current.payment.state === "not_required" && (
          <p className="text-sm">Free admission. No payment due.</p>
        )}
        {current.payment.state === "paid" && (
          <p className="flex items-center gap-1.5 text-sm font-medium text-success">
            Paid{current.payment.paidAt ? ` ${at(current.payment.paidAt)}` : ""}
          </p>
        )}
        {paymentDue && (
          <>
            <div className="grid gap-0.5">
              <p className="text-lg font-semibold tabular">
                {formatDue(current.payment)} due for the whole Booking.
              </p>
              <p className="text-sm text-muted-foreground">
                Collect the payment outside Bookie, then record it.
              </p>
            </div>
            <Button
              size="lg"
              className="h-11 sm:justify-self-start"
              disabled={busy}
              onClick={() =>
                write.mutate({ action: { kind: "payment", bookingId }, retrying: false })
              }
            >
              <WalletIcon aria-hidden="true" />
              Record payment
            </Button>
          </>
        )}
      </section>

      <section aria-labelledby="door-tickets" className="grid gap-3">
        <SectionHeading
          id="door-tickets"
          description={
            <>
              Verify the guest in person before checking in a Ticket.
              {paymentDue && " Record the payment first."}
            </>
          }
        >
          Tickets
        </SectionHeading>
        <ul className="grid gap-2">
          {current.tickets.map((ticket) => {
            const admitted = ticket.checkIn !== null && ticket.checkIn !== undefined;
            return (
              <motion.li
                key={ticket.id}
                layout
                className={cn(
                  "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3.5 py-3 transition-colors duration-300",
                  admitted ? "border-success/35 bg-success/8" : "bg-card",
                )}
                transition={{ duration: 0.35, ease: easeOut }}
              >
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-semibold tabular"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {admitted ? (
                      <motion.span
                        key="in"
                        className="grid size-full place-items-center bg-success text-white"
                        initial={{ scale: 0.3, rotate: -60 }}
                        animate={{ scale: 1, rotate: 0 }}
                        exit={{ scale: 0.3, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 420, damping: 20 }}
                      >
                        <CheckIcon className="size-4" strokeWidth={3} />
                      </motion.span>
                    ) : (
                      <motion.span
                        key="out"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                      >
                        {ticket.number}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
                <div className="grid min-w-0 flex-1 leading-tight">
                  <span className="text-sm font-medium">
                    Ticket {ticket.number} of {current.ticketCount} · {ticket.priceClassName}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {ticket.checkIn
                      ? `Checked in ${at(ticket.checkIn.checkedInAt)}`
                      : ticket.voidedAt
                        ? `Cancelled ${at(ticket.voidedAt)}. Don’t admit.`
                        : "Not checked in"}
                  </span>
                </div>
                {ticket.checkIn ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Undo check-in for Ticket ${ticket.number}`}
                    onClick={() => setUndoTarget(ticket as CheckedInTicket)}
                  >
                    <Undo2Icon aria-hidden="true" />
                    Undo check-in
                  </Button>
                ) : ticket.voidedAt ? null : (
                  <Button
                    className="h-10 px-4"
                    disabled={busy || paymentDue}
                    onClick={() => write.mutate({ action: newCheckIn(ticket), retrying: false })}
                  >
                    Check in Ticket {ticket.number}
                  </Button>
                )}
              </motion.li>
            );
          })}
        </ul>
      </section>

      {session.data?.role === "organizer" && (
        <>
          <BookingFinancePanel bookingId={bookingId} timeZone={timeZone} />
          <TicketDeliveryPanel bookingId={bookingId} timeZone={timeZone} />
        </>
      )}

      <AlertDialog
        open={undoTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUndoTarget(null);
        }}
      >
        <AlertDialogContent>
          {undoTarget && (
            <AlertDialogHeader>
              <AlertDialogTitle>Undo check-in for Ticket {undoTarget.number}?</AlertDialogTitle>
              <AlertDialogDescription>
                Ticket {undoTarget.number} of {current.ticketCount} was checked in{" "}
                {at(undoTarget.checkIn.checkedInAt)}. Undoing keeps that admission in the history.
                The Ticket can be checked in again later.
              </AlertDialogDescription>
            </AlertDialogHeader>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                if (undoTarget) write.mutate({ action: newUndo(undoTarget), retrying: false });
                setUndoTarget(null);
              }}
            >
              Undo check-in
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
