import type { Environment } from "~/api/environment";

const STAGING = { text: "STG", name: "Staging", className: "bg-amber-200 text-amber-950" };
const DEVELOPMENT = { text: "DEV", name: "Development", className: "bg-blue-200 text-blue-950" };
const LOCAL = { text: "LOCAL", name: "Local", className: "bg-neutral-300 text-neutral-900" };

/** The shared dev deployment and a developer's own machine both report `development`; only the latter runs Vite's dev server. */
export function badgeFor(environment: Environment, devServer: boolean) {
  if (environment === "staging") return STAGING;
  if (environment === "development") return devServer ? LOCAL : DEVELOPMENT;
  return null;
}

/** Whether strangers could reach this site and take it for the real one. */
export function isTestSite(environment: Environment, devServer: boolean) {
  const badge = badgeFor(environment, devServer);
  return badge !== null && badge !== LOCAL;
}
