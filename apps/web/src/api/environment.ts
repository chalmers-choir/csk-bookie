import { queryOptions, useQuery } from "@tanstack/react-query";
import { client } from "./client";
import { getHealth } from "./generated/sdk.gen";
import type { GetHealthResponse } from "./generated/types.gen";

export type Environment = GetHealthResponse["environment"];

const environmentQuery = queryOptions({
  queryKey: ["environment"],
  queryFn: async ({ signal }) => {
    const { data } = await getHealth({ client, signal });
    if (!data) throw new Error("Could not read the environment");
    return data.environment ?? "production";
  },
  staleTime: Infinity,
});

/** Where the API runs, or undefined until it has answered. */
export function useEnvironment(): Environment {
  return useQuery(environmentQuery).data;
}
