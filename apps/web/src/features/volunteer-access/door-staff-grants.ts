import { queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import {
  issueDoorStaffGrant,
  listDoorStaffGrants,
  revokeDoorStaffGrant,
  rotateDoorStaffGrantCode,
  updateDoorStaffAssignments,
} from "~/api/generated/sdk.gen";
import type { DoorStaffGrant, IssuedDoorStaffGrant } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

export function doorStaffGrantsQuery(eventId: string) {
  return queryOptions({
    queryKey: [...staffDataKey, "door-staff-grants", eventId],
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await listDoorStaffGrants({ client, signal, query: { eventId } });
      if (!result.data) throw new Error("Could not load volunteer access");
      return result.data;
    },
  });
}

/** Problems the Organizer can act on. Anything else is reported as a failed request. */
export type GrantProblem =
  | "event_access_ended"
  | "event_missing"
  | "grant_inactive"
  | "grant_missing"
  | "invalid_assignments";

export type CodeOutcome = { issued: IssuedDoorStaffGrant } | { problem: GrantProblem };

export async function issueCode(
  eventId: string,
  displayName: string,
  performanceIds: string[],
): Promise<CodeOutcome> {
  const result = await issueDoorStaffGrant({
    client,
    body: { eventId, displayName, performanceIds },
  });
  if (result.data) return { issued: result.data };
  if (result.error?.code === "INVALID_REQUEST") return { problem: "invalid_assignments" };
  if (result.error?.code === "EVENT_ACCESS_ENDED") return { problem: "event_access_ended" };
  if (result.error?.code === "EVENT_NOT_FOUND") return { problem: "event_missing" };
  throw new Error("Could not issue a sign-in code");
}

export async function rotateCode(grantId: string): Promise<CodeOutcome> {
  const result = await rotateDoorStaffGrantCode({ client, path: { grantId } });
  if (result.data) return { issued: result.data };
  if (result.error?.code === "DOOR_STAFF_GRANT_INACTIVE") return { problem: "grant_inactive" };
  if (result.error?.code === "DOOR_STAFF_GRANT_NOT_FOUND") return { problem: "grant_missing" };
  throw new Error("Could not rotate the sign-in code");
}

export async function revokeGrant(
  grantId: string,
): Promise<{ revoked: DoorStaffGrant } | { problem: GrantProblem }> {
  const result = await revokeDoorStaffGrant({ client, path: { grantId } });
  if (result.data) return { revoked: result.data };
  if (result.error?.code === "DOOR_STAFF_GRANT_NOT_FOUND") return { problem: "grant_missing" };
  throw new Error("Could not revoke access");
}

export async function saveAssignments(grantId: string, performanceIds: string[]) {
  const result = await updateDoorStaffAssignments({
    client,
    path: { grantId },
    body: { performanceIds },
  });
  if (!result.data) throw new Error("Could not update the Performance assignments");
  return result.data;
}
