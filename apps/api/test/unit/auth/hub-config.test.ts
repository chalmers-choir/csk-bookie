import { expect, test } from "bun:test";
import { readHubConfig } from "~/auth/hub-sign-in";

const complete = {
  OIDC_ISSUER: "https://hub.example/api/auth",
  OIDC_CLIENT_ID: "bookie",
  OIDC_CLIENT_SECRET: "secret",
  COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
  APP_ORIGIN: "https://bookie.example",
};

test("missing Hub settings turn Hub sign-in off instead of stopping the API", () => {
  expect(readHubConfig({})).toBeUndefined();
  expect(readHubConfig({ ...complete, OIDC_CLIENT_SECRET: "" })).toBeUndefined();
  expect(readHubConfig({ ...complete, COOKIE_SECRET: "" })).toBeUndefined();
  expect(readHubConfig({ OIDC_ISSUER: complete.OIDC_ISSUER })).toBeUndefined();
  expect(readHubConfig(complete)?.clientId).toBe("bookie");
});

test("an invalid Hub setting still stops the API", () => {
  expect(() => readHubConfig({ ...complete, OIDC_ISSUER: "http://hub.example" })).toThrow();
  expect(() => readHubConfig({ ...complete, COOKIE_SECRET: "short" })).toThrow();
  const cookieSecret = "x".repeat(32);
  expect(() =>
    readHubConfig({ ...complete, COOKIE_SECRET: cookieSecret, OIDC_CLIENT_SECRET: cookieSecret }),
  ).toThrow();
});
