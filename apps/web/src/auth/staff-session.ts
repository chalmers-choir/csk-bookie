import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getStaffSession } from "~/api/generated/sdk.gen";
import type { GetStaffSessionResponse } from "~/api/generated/types.gen";

export type StaffSession = GetStaffSessionResponse;

/** Prefix for every query that holds staff-only data, so ending a session can drop it all. */
export const staffDataKey = ["staff"] as const;

/**
 * The cached session changes only through sign-in, sign-out and the route rechecks in
 * {@link recheckStaffSession}, so screens never refetch it on their own.
 */
export const staffSessionQuery = queryOptions({
  queryKey: ["staff-session"],
  retry: false,
  staleTime: Infinity,
  queryFn: async ({ signal }): Promise<StaffSession | null> => {
    const result = await getStaffSession({ client, signal });
    if (result.response?.status === 401 && result.error?.code === "STAFF_SESSION_REQUIRED") {
      return null;
    }
    if (!result.data) throw new Error("Could not load the staff session");
    return result.data;
  },
});

/** Replace the cached session and drop staff data that belonged to the previous one. */
export function replaceStaffSession(queryClient: QueryClient, session: StaffSession | null) {
  queryClient.setQueryData(staffSessionQuery.queryKey, session);
  queryClient.removeQueries({ queryKey: staffDataKey });
}

/** Clear a session the API rejected. Returns whether one was active. */
export function endStaffSession(queryClient: QueryClient) {
  const hadSession = Boolean(queryClient.getQueryData(staffSessionQuery.queryKey));
  replaceStaffSession(queryClient, null);
  return hadSession;
}

/**
 * Fetch the session again on a staff route change. Returns `"ended"` when a session this
 * browser held has expired, been revoked or been replaced by a sign-in on another client.
 */
export async function recheckStaffSession(queryClient: QueryClient) {
  const previous = queryClient.getQueryData(staffSessionQuery.queryKey);
  const session = await queryClient.fetchQuery({ ...staffSessionQuery, staleTime: 0 });
  if (previous && !session) {
    endStaffSession(queryClient);
    return "ended" as const;
  }
  // Another tab signed in as a different role: the shared cookie now belongs to it.
  if (previous && session && previous.role !== session.role)
    replaceStaffSession(queryClient, session);
  return session;
}

const ownSessionChecks = new Set([
  "/api/staff/session",
  "/api/staff/sign-in",
  "/api/staff/dev/sign-in",
]);

/** Report a 401 from any staff operation other than the session and sign-in endpoints. */
export function watchStaffSessionRejections(onRejected: () => void) {
  client.interceptors.response.use((response, request) => {
    const path = new URL(request.url).pathname;
    if (response.status === 401 && path.startsWith("/api/staff/") && !ownSessionChecks.has(path)) {
      onRejected();
    }
    return response;
  });
}

export class StaffAccessDenied extends Error {
  constructor(readonly scope: "event" | "organizer") {
    super(scope === "event" ? "No access to this performance" : "Organizer access required");
  }
}
