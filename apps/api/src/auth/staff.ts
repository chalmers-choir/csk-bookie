export const staffRoles = ["organizer", "door"] as const;
export type StaffRole = (typeof staffRoles)[number];

export type StaffActor =
  | { id: string; role: "organizer" }
  | { id: string; role: "door"; performanceIds: string[] };

declare module "hono" {
  interface ContextVariableMap {
    /** The signed-in Organizer, set by the Organizer routes for the log. */
    actorId: string;
  }
}

type StaffScope = "staff" | "organizer" | { performanceId: string };

type StaffAccess =
  | { actor: StaffActor }
  | { status: 401; code: "STAFF_SESSION_REQUIRED" }
  | { status: 403; code: "STAFF_ACCESS_DENIED" };

export function authorizeStaff(actor: StaffActor | null, scope: StaffScope): StaffAccess {
  if (!actor) return { status: 401, code: "STAFF_SESSION_REQUIRED" };
  if (
    actor.role === "door" &&
    (scope === "organizer" ||
      (typeof scope === "object" && !actor.performanceIds.includes(scope.performanceId)))
  ) {
    return { status: 403, code: "STAFF_ACCESS_DENIED" };
  }
  return { actor };
}

/** Resolve the current staff assignment from a trusted server-side session. */
export type ResolveStaffActor = (headers: Headers) => Promise<StaffActor | null>;
