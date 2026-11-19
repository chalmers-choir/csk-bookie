export const staffRoles = ["organizer", "door"] as const;
export type StaffRole = (typeof staffRoles)[number];

export interface StaffActor {
  id: string;
  role: StaffRole;
}

/** Resolve a current local staff assignment from a trusted server-side session. */
export type ResolveStaffActor = (headers: Headers) => Promise<StaffActor | null>;
