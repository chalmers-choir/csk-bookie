import type { DoorPayment } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { formatMoney } from "~/shared/guest-locale";
import type { DoorOutcome, DoorWrite } from "./door-api";

export function formatDue(payment: DoorPayment) {
  return formatMoney("en", payment.amountDueMinor, payment.currency);
}

/** Short payment state for a search result. */
export function paymentSummary(payment: DoorPayment) {
  switch (payment.state) {
    case "not_required":
      return "Free";
    case "paid":
      return "Paid";
    case "due":
      return `Due ${formatDue(payment)}`;
  }
}

export function uncertainMessage(write: DoorWrite) {
  switch (write.kind) {
    case "payment":
      return "Bookie couldn’t confirm the payment. It may have been recorded.";
    case "check_in":
      return `Bookie couldn’t confirm the check-in for Ticket ${write.ticketNumber}. It may have been recorded.`;
    case "undo":
      return `Bookie couldn’t confirm the undo for Ticket ${write.ticketNumber}. It may have been recorded.`;
  }
}

/**
 * What staff read after a write settles. Outcomes that replace the screen, such as a lost
 * session or Event access, have no message here.
 */
export function outcomeMessage(
  write: DoorWrite,
  outcome: DoorOutcome,
  timeZone: string,
): string | null {
  const number = "ticketNumber" in write ? write.ticketNumber : null;
  const at = (iso: string) => formatInEventTime(iso, timeZone);
  switch (outcome.kind) {
    case "payment_recorded":
      return "Payment recorded for the whole Booking.";
    case "already_paid":
      return "Payment was already recorded for this Booking.";
    case "payment_not_required":
      return "This Booking is free. No payment needed.";
    case "checked_in":
      return `Ticket ${number} checked in.`;
    case "already_checked_in":
      return outcome.ticket.checkIn
        ? `Ticket ${number} was already checked in at ${at(outcome.ticket.checkIn.checkedInAt)}.`
        : `Ticket ${number} was already checked in.`;
    case "no_longer_checked_in":
      return `Ticket ${number} was checked in, but that check-in has since been undone.`;
    case "payment_required":
      return `Payment required: ${formatDue(outcome.payment)} is due for the whole Booking.`;
    case "undone":
      return `Check-in for Ticket ${number} undone.`;
    case "already_undone":
      return `Check-in for Ticket ${number} was already undone.`;
    case "stale_check_in":
      return `Ticket ${number} has a newer check-in, so nothing was undone.`;
    case "ticket_voided":
      return `Ticket ${number} was cancelled or refunded. Don’t admit it.`;
    case "not_found":
      return "That Booking, Ticket or check-in is no longer available. The Booking has been refreshed.";
    case "rejected":
      return "Bookie couldn’t apply that action. The Booking has been refreshed. Try again.";
    case "access_lost":
    case "session_ended":
    case "uncertain":
      return null;
  }
}
