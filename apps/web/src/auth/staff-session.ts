import { queryOptions } from "@tanstack/react-query";
import { client } from "../api/client";
import { getStaffSession } from "../api/generated/sdk.gen";

export const staffSessionQuery = queryOptions({
  queryKey: ["staff-session"],
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await getStaffSession({ client, signal });
    if (result.response?.status === 401 && result.error?.code === "STAFF_SESSION_REQUIRED") {
      return null;
    }
    if (!result.data) throw new Error("Could not load the staff session");
    return result.data;
  },
});
