import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import {
  checkInTicket,
  getDoorBooking,
  recordDoorPayment,
  searchDoorBookings,
  undoCheckIn,
} from "~/api/generated/sdk.gen";
import type {
  CheckInResult,
  DoorBookingPage,
  DoorPayment,
  DoorTicket,
} from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

/** The Staff Actor can no longer work this Event's door, or the Event is no longer available. */
export class DoorAccessLost extends Error {
  constructor() {
    super("No access to this Event");
  }
}

/** Every door read for one Event, so losing access can drop the guest details they hold. */
export function doorEventKey(eventId: string) {
  return [...staffDataKey, "door", eventId] as const;
}

function lostAccess(status: number | undefined, code: string | undefined) {
  return status === 403 || code === "PERFORMANCE_NOT_FOUND";
}

const searchPageSize = 20;

export function doorBookingSearchQuery(eventId: string, search: string) {
  return infiniteQueryOptions({
    queryKey: [...doorEventKey(eventId), "search", search],
    retry: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: DoorBookingPage) => page.nextCursor,
    queryFn: async ({ signal, pageParam }): Promise<DoorBookingPage> => {
      const result = await searchDoorBookings({
        client,
        signal,
        path: { performanceId: eventId },
        query: { query: search || undefined, limit: searchPageSize, after: pageParam },
      });
      if (result.data) return result.data;
      if (lostAccess(result.response?.status, result.error?.code)) throw new DoorAccessLost();
      throw new Error("Could not load Bookings");
    },
  });
}

/** The Booking with its Tickets, or `null` when it is not a Booking for this Event. */
export function doorBookingQuery(eventId: string, bookingId: string) {
  return queryOptions({
    queryKey: [...doorEventKey(eventId), "bookings", bookingId],
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await getDoorBooking({
        client,
        signal,
        path: { performanceId: eventId, bookingId },
      });
      if (result.data) return result.data;
      if (result.error?.code === "BOOKING_NOT_FOUND") return null;
      if (lostAccess(result.response?.status, result.error?.code)) throw new DoorAccessLost();
      throw new Error("Could not load the Booking");
    },
  });
}

/**
 * One staff write at the door. Check-in and undo carry the request key they were first sent
 * with: an uncertain outcome is retried with this same value, never a rebuilt one. Payment is
 * safe to repeat against the same Booking.
 */
export type DoorWrite =
  | { kind: "payment"; bookingId: string }
  | { kind: "check_in"; key: string; ticketId: string; ticketNumber: number }
  | { kind: "undo"; key: string; checkInId: string; ticketNumber: number };

export function newCheckIn(ticket: DoorTicket): DoorWrite {
  return {
    kind: "check_in",
    key: crypto.randomUUID(),
    ticketId: ticket.id,
    ticketNumber: ticket.number,
  };
}

export function newUndo(ticket: DoorTicket & { checkIn: NonNullable<DoorTicket["checkIn"]> }) {
  return {
    kind: "undo",
    key: crypto.randomUUID(),
    checkInId: ticket.checkIn.id,
    ticketNumber: ticket.number,
  } satisfies DoorWrite;
}

export type DoorOutcome =
  | { kind: "payment_recorded" | "already_paid" | "payment_not_required"; payment: DoorPayment }
  | { kind: "checked_in" | "already_checked_in"; ticket: DoorTicket }
  /** A replay of an earlier success whose check-in has since been undone. */
  | { kind: "no_longer_checked_in"; ticket: DoorTicket }
  | { kind: "payment_required"; payment: DoorPayment }
  | { kind: "undone" | "already_undone"; ticket: DoorTicket }
  /** A newer check-in is active, so the targeted one was left alone. */
  | { kind: "stale_check_in"; ticket: DoorTicket }
  | { kind: "not_found" }
  /** The Ticket was cancelled, refunded or charged back. */
  | { kind: "ticket_voided"; ticket: DoorTicket }
  /** The API refused the request as sent. Refresh and choose again. */
  | { kind: "rejected" }
  | { kind: "access_lost" }
  /** The API rejected the session. The app-wide 401 handler returns staff to sign-in. */
  | { kind: "session_ended" }
  /** The request may or may not have committed. Retry the same write. */
  | { kind: "uncertain" };

/** Sends one write and maps the documented statuses to what staff see next. */
export async function sendDoorWrite(eventId: string, write: DoorWrite): Promise<DoorOutcome> {
  switch (write.kind) {
    case "payment":
      return sendPayment(eventId, write.bookingId);
    case "check_in":
      return sendCheckIn(eventId, write);
    case "undo":
      return sendUndo(eventId, write);
  }
}

/** Statuses every door write shares. Returns `null` for the operation to map itself. */
function commonOutcome(status: number | undefined, code: string | undefined): DoorOutcome | null {
  if (status === undefined || status >= 500) return { kind: "uncertain" };
  if (status === 401) return { kind: "session_ended" };
  if (lostAccess(status, code)) return { kind: "access_lost" };
  if (status === 400 || code === "IDEMPOTENCY_CONFLICT") return { kind: "rejected" };
  return null;
}

async function sendPayment(eventId: string, bookingId: string): Promise<DoorOutcome> {
  const result = await recordDoorPayment({ client, path: { performanceId: eventId, bookingId } });
  if (result.data) {
    const kind = result.data.result === "PAYMENT_RECORDED" ? "payment_recorded" : "already_paid";
    return { kind, payment: result.data.payment };
  }
  const error = result.error;
  if (error?.code === "PAYMENT_NOT_REQUIRED") {
    return { kind: "payment_not_required", payment: error.payment };
  }
  if (error?.code === "BOOKING_NOT_FOUND") return { kind: "not_found" };
  return commonOutcome(result.response?.status, error?.code) ?? { kind: "uncertain" };
}

async function sendCheckIn(
  eventId: string,
  write: Extract<DoorWrite, { kind: "check_in" }>,
): Promise<DoorOutcome> {
  const result = await checkInTicket({
    client,
    path: { performanceId: eventId },
    headers: { "idempotency-key": write.key },
    body: { ticketId: write.ticketId },
  });
  if (result.data) return admission(result.data);
  const error = result.error;
  switch (error?.code) {
    case "PAYMENT_REQUIRED":
      return { kind: "payment_required", payment: error.payment };
    case "TICKET_VOIDED":
      return { kind: "ticket_voided", ticket: error.ticket };
    case "TICKET_NOT_FOUND":
    case "WRONG_PERFORMANCE":
      return { kind: "not_found" };
  }
  return commonOutcome(result.response?.status, error?.code) ?? { kind: "uncertain" };
}

/** Distinguishes a replay of an old success from a check-in that is active now. */
function admission(result: CheckInResult): DoorOutcome {
  const active = result.ticket.checkIn;
  if (!active) return { kind: "no_longer_checked_in", ticket: result.ticket };
  if (active.id !== result.checkIn.id || result.result === "ALREADY_CHECKED_IN") {
    return { kind: "already_checked_in", ticket: result.ticket };
  }
  return { kind: "checked_in", ticket: result.ticket };
}

async function sendUndo(
  eventId: string,
  write: Extract<DoorWrite, { kind: "undo" }>,
): Promise<DoorOutcome> {
  const result = await undoCheckIn({
    client,
    path: { performanceId: eventId, checkInId: write.checkInId },
    headers: { "idempotency-key": write.key },
  });
  if (result.data) {
    const kind = result.data.result === "UNDONE" ? "undone" : "already_undone";
    return { kind, ticket: result.data.ticket };
  }
  const error = result.error;
  if (error?.code === "STALE_CHECK_IN") return { kind: "stale_check_in", ticket: error.ticket };
  if (error?.code === "CHECK_IN_NOT_FOUND") return { kind: "not_found" };
  return commonOutcome(result.response?.status, error?.code) ?? { kind: "uncertain" };
}
