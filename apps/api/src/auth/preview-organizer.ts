import { randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { credentialDigest, issueStaffSession, organizerSessionLifetimeMs } from "./sessions";
import { previewOrganizerCodes, previewOrganizerIssuer, staffActors } from "./tables";

const codeLifetimeMs = 15 * 60 * 1000;
const codePattern = /^ORG-[A-F0-9]{48}$/;

export async function issuePreviewOrganizerCode(tx: Transaction) {
  const code = `ORG-${randomBytes(24).toString("hex").toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + codeLifetimeMs);
  await tx.delete(previewOrganizerCodes).where(lte(previewOrganizerCodes.expiresAt, now));
  await tx.insert(previewOrganizerCodes).values({ digest: credentialDigest(code), expiresAt });
  return { code, expiresAt };
}

export function createPreviewOrganizerSignIn(db: Database) {
  return async (input: string) => {
    const code = input.trim().toUpperCase();
    if (!codePattern.test(code)) return null;

    return db.transaction(async (tx) => {
      const now = new Date();
      const [redeemed] = await tx
        .delete(previewOrganizerCodes)
        .where(
          and(
            eq(previewOrganizerCodes.digest, credentialDigest(code)),
            gt(previewOrganizerCodes.expiresAt, now),
          ),
        )
        .returning({ digest: previewOrganizerCodes.digest });
      if (!redeemed) return null;

      const [actor] = await tx
        .insert(staffActors)
        .values({
          providerIssuer: previewOrganizerIssuer,
          providerSubject: "organizer",
          role: "organizer",
          displayName: "Preview Organizer",
        })
        .onConflictDoUpdate({
          target: [staffActors.providerIssuer, staffActors.providerSubject],
          set: { role: "organizer" },
        })
        .returning({ id: staffActors.id });
      if (!actor) throw new Error("Could not save Preview Organizer identity");

      const expiresAt = new Date(now.getTime() + organizerSessionLifetimeMs);
      const token = await issueStaffSession(tx, { actorId: actor.id, grantId: null, expiresAt });
      return { token, expiresAt };
    });
  };
}
