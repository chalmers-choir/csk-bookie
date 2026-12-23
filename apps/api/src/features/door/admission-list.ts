import { createRoute, z } from "@hono/zod-openapi";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "~/db/client";
import { recordAudit } from "~/features/audit/record";
import { bookings, tickets } from "~/features/bookings/tables";
import { performances } from "~/features/events/tables";
import { toDoorPayment } from "./lookup";
import { ticketCheckIns } from "./tables";

function csvCell(value: string | number) {
  const text = String(value);
  // Quote everything and neutralise spreadsheet formulas in guest-entered names.
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
}

/**
 * The fallback list for a door outage: one row per valid Ticket, with the Booking reference and
 * contact name to identify the guest, and what is still due. No email addresses or scan codes.
 * Every export is recorded, because the file leaves Bookie's access control.
 */
export function createAdmissionList(db: Database, clock: () => Date = () => new Date()) {
  return async (performanceId: string, actorId: string) => {
    const [show] = await db
      .select({ id: performances.id })
      .from(performances)
      .where(eq(performances.id, performanceId));
    if (!show) return null;
    const rows = await db
      .select({
        booking: bookings,
        number: tickets.number,
        priceClassName: tickets.priceClassName,
        checkedIn: ticketCheckIns.id,
      })
      .from(tickets)
      .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
      .leftJoin(
        ticketCheckIns,
        and(eq(ticketCheckIns.ticketId, tickets.id), isNull(ticketCheckIns.undoneAt)),
      )
      .where(and(eq(bookings.performanceId, performanceId), isNull(tickets.voidedAt)))
      .orderBy(asc(bookings.bookerName), asc(bookings.reference), asc(tickets.number));
    const generatedAt = clock().toISOString();
    await recordAudit(db, {
      kind: "admission_list_exported",
      actorId,
      performanceId,
      details: { tickets: rows.length, generatedAt },
    });
    const header = [
      "Reference",
      "Name",
      "Ticket",
      "Price class",
      "Due at door",
      "Checked in",
      "Admitted manually",
    ];
    const lines = rows.map((row) => {
      const payment = toDoorPayment(row.booking);
      const due =
        payment.state === "due"
          ? `${(payment.amountDueMinor / 100).toFixed(2)} ${payment.currency}`
          : "";
      return [
        row.booking.reference,
        row.booking.bookerName,
        row.number,
        row.priceClassName,
        due,
        row.checkedIn ? "yes" : "",
        "",
      ];
    });
    return [
      [
        `Bookie admission list generated ${generatedAt}. Bookings made or cancelled later are missing. Delete after the concert.`,
      ],
      header,
      ...lines,
    ]
      .map((line) => line.map(csvCell).join(","))
      .join("\r\n");
  };
}

export type AdmissionList = ReturnType<typeof createAdmissionList>;

export const admissionListRoute = createRoute({
  method: "get",
  path: "/api/staff/performances/{performanceId}/admission-list",
  security: [{ staffBearer: [] }, { staffCookie: [] }],
  operationId: "exportAdmissionList",
  description:
    "Organizer-only CSV of valid Tickets for admitting guests while Bookie is unreachable. Each export is audited.",
  request: { params: z.object({ performanceId: z.uuid() }) },
  responses: {
    200: { description: "CSV file", content: { "text/csv": { schema: z.string() } } },
    401: { description: "Sign in required" },
    403: { description: "Organizer required" },
    404: { description: "Unknown Performance" },
  },
});
