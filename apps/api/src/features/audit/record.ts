import type { Database, Transaction } from "~/db/client";
import { log } from "~/log";
import { type AuditKind, auditEvents } from "./tables";

export interface AuditEntry {
  kind: AuditKind;
  actorId?: string | null;
  bookingId?: string | null;
  performanceId?: string | null;
  details?: Record<string, unknown>;
}

/** Write an audit event in the caller's transaction and mirror it to the log. */
export async function recordAudit(db: Database | Transaction, entry: AuditEntry) {
  await db.insert(auditEvents).values({ ...entry, details: entry.details ?? {} });
  log.audit("audit", {
    kind: entry.kind,
    actor: entry.actorId ? "staff" : "bookie",
    bookingId: entry.bookingId ?? undefined,
    performanceId: entry.performanceId ?? undefined,
    ...entry.details,
  });
}
