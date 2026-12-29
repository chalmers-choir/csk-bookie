import { postgresSessions } from "@chalmers-choir/auth/db";
import { z } from "zod";
import type { Database, Transaction } from "~/db/client";
import { log } from "~/log";

const sessionData = z.strictObject({ actorId: z.uuid(), grantId: z.uuid().nullable() });
type StaffSessionData = z.infer<typeof sessionData>;

export function staffSessionStore(db: Database | Transaction, now = Date.now) {
  return postgresSessions(
    db,
    (value): value is StaffSessionData => sessionData.safeParse(value).success,
    now,
  );
}

/** Expiry is enforced on reads; clearing expired rows is a best-effort startup task. */
export async function cleanupSessionsAtStartup(
  store: Pick<ReturnType<typeof staffSessionStore>, "cleanup">,
) {
  try {
    log.info("auth.cleanup_completed", await store.cleanup());
  } catch {
    log.error("auth.cleanup_failed");
  }
}
