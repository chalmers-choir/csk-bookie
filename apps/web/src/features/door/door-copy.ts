import type { DoorPayment } from "~/api/generated/types.gen";
import { type Translator } from "~/shared/i18n/translations";
import { formatInEventTime } from "~/shared/event-time";
import { formatMoney } from "~/shared/guest-locale";
import type { Locale } from "~/shared/locale";
import type { DoorOutcome, DoorWrite } from "./door-api";

export function formatDue(locale: Locale, payment: DoorPayment) {
  return formatMoney(locale, payment.amountDueMinor, payment.currency);
}

/** Short payment state for a search result. */
export function paymentSummary(t: Translator, locale: Locale, payment: DoorPayment) {
  switch (payment.state) {
    case "not_required":
      return t("Door.payment.free");
    case "paid":
      return t("Door.payment.paid");
    case "due":
      return t("Door.payment.due", { amount: formatDue(locale, payment) });
  }
}

export function uncertainMessage(t: Translator, write: DoorWrite) {
  switch (write.kind) {
    case "payment":
      return t("Door.uncertain.payment");
    case "check_in":
      return t("Door.uncertain.checkIn", { number: write.ticketNumber });
    case "undo":
      return t("Door.uncertain.undo", { number: write.ticketNumber });
  }
}

/**
 * What staff read after a write settles. Outcomes that replace the screen, such as a lost
 * session or Event access, have no message here.
 */
export function outcomeMessage(
  t: Translator,
  locale: Locale,
  write: DoorWrite,
  outcome: DoorOutcome,
  timeZone: string,
): string | null {
  const number = "ticketNumber" in write ? write.ticketNumber : "";
  switch (outcome.kind) {
    case "payment_recorded":
    case "already_paid":
    case "payment_not_required":
    case "not_found":
    case "rejected":
      return t(`Door.outcome.${outcome.kind}`);
    case "checked_in":
    case "no_longer_checked_in":
    case "undone":
    case "already_undone":
    case "stale_check_in":
    case "ticket_voided":
      return t(`Door.outcome.${outcome.kind}`, { number });
    case "already_checked_in":
      return outcome.ticket.checkIn
        ? t("Door.outcome.already_checked_in_at", {
            number,
            time: formatInEventTime(locale, outcome.ticket.checkIn.checkedInAt, timeZone),
          })
        : t("Door.outcome.already_checked_in", { number });
    case "payment_required":
      return t("Door.outcome.payment_required", { amount: formatDue(locale, outcome.payment) });
    case "access_lost":
    case "session_ended":
    case "uncertain":
      return null;
  }
}
