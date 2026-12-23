import { queryOptions, useQuery } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getHealth } from "~/api/generated/sdk.gen";
import { type Locale, selectReleases } from "./releases";

// Embedded by vite.config.ts.
declare const BOOKIE_VERSION: string;
declare const BOOKIE_RELEASES: unknown[];
declare const BOOKIE_ORGANIZER_RELEASES: unknown[];

const environmentQuery = queryOptions({
  queryKey: ["environment"],
  queryFn: async ({ signal }) => {
    const { data } = await getHealth({ client, signal });
    if (!data) throw new Error("Could not read the environment");
    return data.environment ?? "production";
  },
  staleTime: Infinity,
});

export function useReleases({ locale, organizer }: { locale: Locale; organizer: boolean }) {
  // Prereleases stay hidden until the API says this deployment may show them.
  const { data: environment = "production" } = useQuery(environmentQuery);
  return selectReleases({
    releases: BOOKIE_RELEASES,
    organizerReleases: BOOKIE_ORGANIZER_RELEASES,
    organizer,
    version: BOOKIE_VERSION,
    environment,
    locale,
  });
}
