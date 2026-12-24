import {
  getCurrentRelease,
  getReleaseHistory,
  validate,
  type Options,
} from "@chalmers-choir/release-notes";
import type { Locale } from "~/shared/locale";

type Announcement = ReturnType<typeof getReleaseHistory>[number];
export type Release = Omit<Announcement, "changes"> & {
  changes: { title: string; description: string; organizer?: boolean }[];
};

type Selection = {
  releases: unknown[];
  /** Notes only Organizers see, one file per version beside the announcement. */
  organizerReleases: unknown[];
  organizer: boolean;
  version: string;
  environment: Options["environment"];
  locale: Locale;
};

/** What to announce for the running version, and every release up to it, newest first. */
export function selectReleases({ releases, organizerReleases, organizer, ...running }: Selection): {
  current?: Release;
  history: Release[];
} {
  const options = { ...running, defaultLocale: "en" };
  const announcements = releases.map((file) => validate(file, ["en"]));
  const organizerNotes = organizer
    ? getReleaseHistory(
        organizerReleases.map((file) => validate(file, ["en"])),
        options,
      )
    : [];

  function withOrganizerNotes(release: Announcement): Release {
    const extra = organizerNotes.find((notes) => notes.version === release.version);
    if (!extra) return release;
    const changes = extra.changes.map((change) => ({ ...change, organizer: true }));
    return { ...release, changes: [...release.changes, ...changes] };
  }

  const current = getCurrentRelease(announcements, options);
  return {
    current: current && withOrganizerNotes(current),
    history: getReleaseHistory(announcements, options).map(withOrganizerNotes),
  };
}
