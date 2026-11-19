import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { DoorBooking, DoorTicket } from "~/api/generated/types.gen";
import { recheckStaffSession, staffSessionQuery } from "~/auth/staff-session";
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
    return (
      <section className="notice">
        <p role="status">Loading Booking…</p>
      </section>
    );
  }
  if (booking.isError || event.isError) {
    return (
      <section className="notice">
        <h1>Booking</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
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
    <p>
      <Link to="/staff/events/$eventId/bookings" params={{ eventId }}>
        Find Booking
      </Link>
    </p>
  );
  if (booking.data === null) {
    return (
      <section className="notice door">
        <DoorEventSummary event={event.data} />
        <h1>Booking not found</h1>
        <p>This Booking isn’t part of the selected Event.</p>
        {findBooking}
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
    <section className="notice door">
      <DoorEventSummary event={event.data} />
      {findBooking}
      <h1>Booking {current.reference}</h1>
      <p>
        {current.contactName} · {current.ticketCount}{" "}
        {current.ticketCount === 1 ? "Ticket" : "Tickets"} · {checkedIn} of {current.ticketCount}{" "}
        checked in
      </p>

      {blocking && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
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
                to="/staff/events/$eventId/bookings/$bookingId"
                params={{ eventId, bookingId: blocking.bookingId }}
              >
                Open that Booking
              </Link>
            )}
          </AlertDescription>
        </Alert>
      )}
      <p className="door-result" role="status">
        {message}
      </p>

      <h2>Payment</h2>
      {current.payment.state === "not_required" && <p>Free admission. No payment due.</p>}
      {current.payment.state === "paid" && (
        <p>Paid{current.payment.paidAt ? ` ${at(current.payment.paidAt)}` : ""}</p>
      )}
      {paymentDue && (
        <>
          <p className="door-due">{formatDue(current.payment)} due for the whole Booking.</p>
          <p className="text-muted-foreground">
            Collect the payment outside Bookie, then record it.
          </p>
          <Button
            className="mt-2"
            disabled={busy}
            onClick={() =>
              write.mutate({ action: { kind: "payment", bookingId }, retrying: false })
            }
          >
            Record payment
          </Button>
        </>
      )}

      <h2>Tickets</h2>
      <p className="text-muted-foreground">
        Verify the guest in person before checking in a Ticket.
        {paymentDue && " Record the payment first."}
      </p>
      <ul className="door-tickets">
        {current.tickets.map((ticket) => (
          <li key={ticket.id}>
            <span className="font-medium">
              Ticket {ticket.number} of {current.ticketCount}
            </span>
            <span>
              {ticket.checkIn ? `Checked in ${at(ticket.checkIn.checkedInAt)}` : "Not checked in"}
            </span>
            {ticket.checkIn ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Undo check-in for Ticket ${ticket.number}`}
                onClick={() => setUndoTarget(ticket as CheckedInTicket)}
              >
                Undo check-in
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={busy || paymentDue}
                onClick={() => write.mutate({ action: newCheckIn(ticket), retrying: false })}
              >
                Check in Ticket {ticket.number}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {session.data?.role === "organizer" && (
        <TicketDeliveryPanel bookingId={bookingId} timeZone={timeZone} />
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
