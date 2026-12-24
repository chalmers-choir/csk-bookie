import { useEnvironment } from "~/api/environment";
import type { Locale } from "~/shared/locale";
import { selectReleases } from "./releases";

// Embedded by vite.config.ts.
declare const BOOKIE_VERSION: string;
declare const BOOKIE_RELEASES: unknown[];
declare const BOOKIE_ORGANIZER_RELEASES: unknown[];

export function useReleases({ locale, organizer }: { locale: Locale; organizer: boolean }) {
  // Prereleases stay hidden until the API says this deployment may show them.
  const environment = useEnvironment() ?? "production";
  return selectReleases({
    releases: BOOKIE_RELEASES,
    organizerReleases: BOOKIE_ORGANIZER_RELEASES,
    organizer,
    version: BOOKIE_VERSION,
    environment,
    locale,
  });
}
