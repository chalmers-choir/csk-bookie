import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { staffActors } from "~/auth/tables";
import type { Database } from "~/db/client";
import { bookings, tickets } from "~/features/bookings/tables";
import type {
  CheckInInput,
  DoorCheckIn,
  DoorCheckInRecord,
  DoorPayment,
  DoorTicket,
} from "./contracts";
import { readDoorTicket, toDoorCheckIn, toDoorPayment } from "./lookup";
import { type DoorCommandKind, doorCommandReceipts, ticketCheckIns } from "./tables";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

interface CommandScope {
  performanceId: string;
  actorId: string;
  idempotencyKey: string;
}

/**
 * A command outcome as stored in its receipt. `ticketId` is set only for a Ticket in the selected
 * Performance, and the response then carries that Ticket's current state.
 */
interface StoredOutcome<
  Status extends number = number,
  Body = Record<string, unknown>,
  TicketId extends string | null = string | null,
> {
  status: Status;
  body: Body;
  ticketId: TicketId;
}

type Response<Status extends number, Body, TicketId> = {
  status: Status;
  body: Body & { replayed: boolean } & (TicketId extends string ? { ticket: DoorTicket } : {});
};

type CheckInOutcome =
  | StoredOutcome<
      200,
      { result: "CHECKED_IN" | "ALREADY_CHECKED_IN"; bookingId: string; checkIn: DoorCheckIn },
      string
    >
  | StoredOutcome<404, { code: "TICKET_NOT_FOUND" }, null>
  | StoredOutcome<409, { code: "WRONG_PERFORMANCE" }, null>
  | StoredOutcome<409, { code: "TICKET_VOIDED"; bookingId: string }, string>
  | StoredOutcome<
      409,
      { code: "PAYMENT_REQUIRED"; bookingId: string; payment: DoorPayment },
      string
    >;

type UndoOutcome =
  | StoredOutcome<
      200,
      { result: "UNDONE" | "ALREADY_UNDONE"; bookingId: string; checkIn: DoorCheckInRecord },
      string
    >
  | StoredOutcome<404, { code: "CHECK_IN_NOT_FOUND" }, null>
  | StoredOutcome<409, { code: "STALE_CHECK_IN" }, string>;

type Replayable<Outcome extends StoredOutcome> =
  Outcome extends StoredOutcome<infer S, infer B, infer T> ? Response<S, B, T> : never;

const idempotencyConflict = {
  status: 409,
  body: { code: "IDEMPOTENCY_CONFLICT" },
} as const;

function fingerprint(kind: DoorCommandKind, input: unknown) {
  return createHash("sha256")
    .update(JSON.stringify([kind, input]))
    .digest("hex");
}

function toCheckInRecord(row: typeof ticketCheckIns.$inferSelect): DoorCheckInRecord {
  return {
    ...toDoorCheckIn(row),
    undoneAt: row.undoneAt?.toISOString() ?? null,
    undoneByStaffId: row.undoneByUserId,
  };
}

/** Serialize payment and admission on the Booking row. */
async function lockBooking(tx: Transaction, bookingId: string) {
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .for("update");
  if (!booking) throw new Error("Missing Booking");
  return booking;
}

async function lockTicket(tx: Transaction, ticketId: string) {
  await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.id, ticketId)).for("update");
}

async function findActiveCheckIn(tx: Transaction, ticketId: string) {
  const [active] = await tx
    .select()
    .from(ticketCheckIns)
    .where(and(eq(ticketCheckIns.ticketId, ticketId), isNull(ticketCheckIns.undoneAt)));
  return active;
}

function receiptKey({ performanceId, actorId, idempotencyKey }: CommandScope) {
  return and(
    eq(doorCommandReceipts.performanceId, performanceId),
    eq(doorCommandReceipts.actorId, actorId),
    eq(doorCommandReceipts.idempotencyKey, idempotencyKey),
  );
}

export function createDoorCommands(db: Database, clock: () => Date = () => new Date()) {
  /**
   * Run a command once per Performance, Staff Actor and key. The receipt row is claimed before any
   * other lock, so a concurrent retry waits for the first attempt and then replays its outcome.
   * The state change, history and outcome commit together.
   */
  async function runOnce<Outcome extends StoredOutcome>(
    scope: CommandScope,
    kind: DoorCommandKind,
    input: unknown,
    execute: (tx: Transaction, now: Date) => Promise<Outcome>,
  ): Promise<Replayable<Outcome> | typeof idempotencyConflict> {
    const requestFingerprint = fingerprint(kind, input);
    return db.transaction(async (tx) => {
      const [claimed] = await tx
        .insert(doorCommandReceipts)
        .values({ ...scope, kind, requestFingerprint })
        .onConflictDoNothing()
        .returning({ kind: doorCommandReceipts.kind });

      let outcome: StoredOutcome;
      let replayed = !claimed;
      if (claimed) {
        outcome = await execute(tx, clock());
        await tx
          .update(doorCommandReceipts)
          .set({
            responseStatus: outcome.status,
            responseBody: outcome.body,
            ticketId: outcome.ticketId,
          })
          .where(receiptKey(scope));
      } else {
        const [receipt] = await tx.select().from(doorCommandReceipts).where(receiptKey(scope));
        if (!receipt?.responseStatus) throw new Error("Missing completed command receipt");
        if (receipt.kind !== kind || receipt.requestFingerprint !== requestFingerprint) {
          return idempotencyConflict;
        }
        outcome = {
          status: receipt.responseStatus,
          body: receipt.responseBody as Record<string, unknown>,
          ticketId: receipt.ticketId,
        };
        replayed = true;
      }

      const ticket = outcome.ticketId ? await readDoorTicket(tx, outcome.ticketId) : undefined;
      // Resolve the name on read so receipts written before names were exposed still replay.
      const checkIn = outcome.body.checkIn as DoorCheckIn | undefined;
      let staffName: string | null | undefined;
      if (checkIn) {
        if (ticket?.checkIn?.id === checkIn.id) {
          staffName = ticket.checkIn.checkedInByStaffName;
        } else {
          const [actor] = await tx
            .select({ displayName: staffActors.displayName })
            .from(staffActors)
            .where(eq(staffActors.id, checkIn.checkedInByStaffId));
          staffName = actor?.displayName;
        }
      }
      return {
        status: outcome.status,
        body: {
          ...outcome.body,
          ...(checkIn && staffName && { checkIn: { ...checkIn, checkedInByStaffName: staffName } }),
          replayed,
          ...(ticket && { ticket }),
        },
      } as Replayable<Outcome>;
    });
  }

  return {
    /** Record the Door payment once for the whole Booking. */
    recordPayment(performanceId: string, bookingId: string, actorId: string) {
      return db.transaction(async (tx) => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(and(eq(bookings.id, bookingId), eq(bookings.performanceId, performanceId)))
          .for("update");
        if (!booking) return { status: 404 } as const;

        const payment = toDoorPayment(booking);
        if (payment.state === "not_required") {
          return { status: 409, code: "PAYMENT_NOT_REQUIRED", bookingId, payment } as const;
        }
        if (payment.state === "paid") {
          return { status: 200, result: "ALREADY_PAID", bookingId, payment } as const;
        }

        const [paid] = await tx
          .update(bookings)
          .set({ paidAt: clock(), paidByUserId: actorId })
          .where(and(eq(bookings.id, booking.id), isNull(bookings.paidAt)))
          .returning();
        if (!paid) throw new Error("Payment changed under the Booking lock");
        return {
          status: 200,
          result: "PAYMENT_RECORDED",
          bookingId,
          payment: toDoorPayment(paid),
        } as const;
      });
    },

    /** Admit one Ticket of the selected Performance. Other Tickets on the Booking are unaffected. */
    checkIn(scope: CommandScope, input: CheckInInput) {
      const target: { scanCode: string } | { ticketId: string } =
        input.scanCode !== undefined ? { scanCode: input.scanCode } : { ticketId: input.ticketId! };
      return runOnce(scope, "check_in", target, async (tx, now): Promise<CheckInOutcome> => {
        const [found] = await tx
          .select({
            id: tickets.id,
            bookingId: tickets.bookingId,
            performanceId: bookings.performanceId,
            voidedAt: tickets.voidedAt,
          })
          .from(tickets)
          .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
          .where(
            "scanCode" in target
              ? eq(tickets.scanCode, target.scanCode)
              : eq(tickets.id, target.ticketId),
          );
        if (!found) return { status: 404, body: { code: "TICKET_NOT_FOUND" }, ticketId: null };
        if (found.performanceId !== scope.performanceId) {
          // A Ticket ID must belong to the selected Performance. Only a scanned code reports WRONG_PERFORMANCE.
          return "scanCode" in target
            ? { status: 409, body: { code: "WRONG_PERFORMANCE" }, ticketId: null }
            : { status: 404, body: { code: "TICKET_NOT_FOUND" }, ticketId: null };
        }

        const booking = await lockBooking(tx, found.bookingId);
        await lockTicket(tx, found.id);
        // Cancellations and address corrections lock the Booking too, so this read is current.
        const [current] = await tx
          .select({ voidedAt: tickets.voidedAt, scanCode: tickets.scanCode })
          .from(tickets)
          .where(eq(tickets.id, found.id));
        if (!current) throw new Error("Missing Ticket");
        // A correction can replace the scanned code while this check-in waits for the lock.
        if ("scanCode" in target && current.scanCode !== target.scanCode) {
          return { status: 404, body: { code: "TICKET_NOT_FOUND" }, ticketId: null };
        }
        const { voidedAt } = current;
        if (voidedAt) {
          return {
            status: 409,
            body: { code: "TICKET_VOIDED", bookingId: booking.id },
            ticketId: found.id,
          };
        }
        const payment = toDoorPayment(booking);
        if (payment.state === "due") {
          return {
            status: 409,
            body: { code: "PAYMENT_REQUIRED", bookingId: booking.id, payment },
            ticketId: found.id,
          };
        }

        const active = await findActiveCheckIn(tx, found.id);
        if (active) {
          return {
            status: 200,
            body: {
              result: "ALREADY_CHECKED_IN",
              bookingId: booking.id,
              checkIn: toDoorCheckIn(active),
            },
            ticketId: found.id,
          };
        }

        const [created] = await tx
          .insert(ticketCheckIns)
          .values({
            performanceId: scope.performanceId,
            bookingId: booking.id,
            ticketId: found.id,
            checkedInAt: now,
            checkedInByUserId: scope.actorId,
          })
          .returning();
        if (!created) throw new Error("Check-in was not recorded");
        return {
          status: 200,
          body: { result: "CHECKED_IN", bookingId: booking.id, checkIn: toDoorCheckIn(created) },
          ticketId: found.id,
        };
      });
    },

    /** Undo one recorded check-in, keeping the original admission in its history. */
    undo(scope: CommandScope, checkInId: string) {
      return runOnce(
        scope,
        "undo_check_in",
        { checkInId },
        async (tx, now): Promise<UndoOutcome> => {
          const [target] = await tx
            .select({ bookingId: ticketCheckIns.bookingId, ticketId: ticketCheckIns.ticketId })
            .from(ticketCheckIns)
            .where(
              and(
                eq(ticketCheckIns.id, checkInId),
                eq(ticketCheckIns.performanceId, scope.performanceId),
              ),
            );
          if (!target) return { status: 404, body: { code: "CHECK_IN_NOT_FOUND" }, ticketId: null };

          await lockBooking(tx, target.bookingId);
          await lockTicket(tx, target.ticketId);
          const [undone] = await tx
            .update(ticketCheckIns)
            .set({ undoneAt: now, undoneByUserId: scope.actorId })
            .where(and(eq(ticketCheckIns.id, checkInId), isNull(ticketCheckIns.undoneAt)))
            .returning();
          if (undone) {
            return {
              status: 200,
              body: {
                result: "UNDONE",
                bookingId: target.bookingId,
                checkIn: toCheckInRecord(undone),
              },
              ticketId: target.ticketId,
            };
          }

          if (await findActiveCheckIn(tx, target.ticketId)) {
            return { status: 409, body: { code: "STALE_CHECK_IN" }, ticketId: target.ticketId };
          }
          const [previous] = await tx
            .select()
            .from(ticketCheckIns)
            .where(eq(ticketCheckIns.id, checkInId));
          if (!previous) throw new Error("Missing check-in");
          return {
            status: 200,
            body: {
              result: "ALREADY_UNDONE",
              bookingId: target.bookingId,
              checkIn: toCheckInRecord(previous),
            },
            ticketId: target.ticketId,
          };
        },
      );
    },
  };
}

export type DoorCommands = ReturnType<typeof createDoorCommands>;
