import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { selectReleases } from "./releases";

function readFolder(folder: string) {
  const directory = new URL(`../../../../../${folder}/`, import.meta.url);
  return readdirSync(directory).map((name) => {
    const file = JSON.parse(readFileSync(new URL(name, directory), "utf8"));
    expect(name).toBe(`v${file.version}.json`);
    return file;
  });
}

const releases = readFolder("releases");
const organizerReleases = readFolder("releases-organizers");
const base = {
  releases,
  organizerReleases,
  organizer: false,
  version: "0.1.0",
  environment: "production",
  locale: "en",
} as const;
const versions = (list: { version: string }[]) => list.map((release) => release.version);

test("staff see the running version and the history up to it", () => {
  const { current, history } = selectReleases({ ...base, version: "0.0.6" });
  expect(current?.version).toBe("0.0.6");
  expect(versions(history)).toEqual(["0.0.6", "0.0.1"]);
});

test("a version without an announcement never shows an older one as new", () => {
  const { current, history } = selectReleases({ ...base, version: "0.0.5" });
  expect(current).toBeUndefined();
  expect(versions(history)).toEqual(["0.0.1"]);
});

test("only Organizers get the Organizer notes, in both languages", () => {
  for (const locale of ["en", "sv"] as const) {
    const door = selectReleases({ ...base, locale }).current!;
    const organizer = selectReleases({ ...base, locale, organizer: true }).current!;
    expect(door.changes.some((change) => change.organizer)).toBe(false);
    expect(organizer.changes.length).toBeGreaterThan(door.changes.length);
    expect(organizer.locale).toBe(locale);
  }
});

test("a prerelease is announced only outside production", () => {
  const beta = { ...releases[0], version: "0.1.0-beta.1" };
  const running = { ...base, releases: [...releases, beta], version: beta.version };
  expect(selectReleases({ ...running, environment: "staging" }).current?.version).toBe(
    beta.version,
  );
  const production = selectReleases(running);
  expect(production.current).toBeUndefined();
  expect(versions(production.history)).not.toContain(beta.version);
});

test("every Organizer file belongs to an announcement and has both languages", () => {
  for (const file of organizerReleases) {
    expect(versions(releases)).toContain(file.version);
    expect(Object.keys(file.locales).sort()).toEqual(["en", "sv"]);
  }
});
