import { expect, test } from "bun:test";
import { readHubConfig } from "~/auth/hub-sign-in";

const complete = {
  BOOKIE_HUB_ISSUER: "https://hub.example/api/auth",
  BOOKIE_HUB_CLIENT_ID: "bookie",
  BOOKIE_HUB_CLIENT_SECRET: "secret",
  BOOKIE_ORIGIN: "https://bookie.example",
};

test("missing Hub settings turn Hub sign-in off instead of stopping the API", () => {
  expect(readHubConfig({})).toBeUndefined();
  expect(readHubConfig({ ...complete, BOOKIE_HUB_CLIENT_SECRET: "" })).toBeUndefined();
  expect(readHubConfig({ BOOKIE_HUB_ISSUER: complete.BOOKIE_HUB_ISSUER })).toBeUndefined();
  expect(readHubConfig(complete)?.clientId).toBe("bookie");
});

test("an invalid Hub setting still stops the API", () => {
  expect(() => readHubConfig({ ...complete, BOOKIE_HUB_ISSUER: "http://hub.example" })).toThrow();
});
