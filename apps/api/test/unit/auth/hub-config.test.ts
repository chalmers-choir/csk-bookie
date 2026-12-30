import { expect, test } from "bun:test";
import { readBookieAuth } from "~/auth/hub-sign-in";

const deployed = {
  NODE_ENV: "production",
  APP_VERSION: "fixture",
  ENVIRONMENT: "staging",
  APP_ORIGIN: "https://staging-bookie.chalmerssangkor.se",
  OIDC_CLIENT_ID: "bookie",
  OIDC_CLIENT_SECRET: "unit-test-client-secret",
  COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
};

test("Bookie runs public-only without Hub but fails startup for partial sign-in settings", () => {
  expect(readBookieAuth({ NODE_ENV: "development" }).config).toBeUndefined();
  expect(
    readBookieAuth({
      NODE_ENV: "production",
      APP_VERSION: "fixture",
      ENVIRONMENT: "staging",
      APP_ORIGIN: deployed.APP_ORIGIN,
    }).config,
  ).toBeUndefined();
  expect(() => readBookieAuth({ ...deployed, OIDC_CLIENT_SECRET: "" })).toThrow(
    "OIDC_CLIENT_SECRET",
  );
  expect(() =>
    readBookieAuth({ ...deployed, OIDC_ISSUER: "https://portal.chalmerssangkor.se/api/auth" }),
  ).toThrow("OIDC_ISSUER");
});

test("Bookie's organizer policy is four hours, including shared cookies", () => {
  const auth = readBookieAuth(deployed);
  expect(auth.config?.clientId).toBe("bookie");
  expect(auth.config?.expectedIssuer).toBe("https://staging-portal.chalmerssangkor.se/api/auth");
  expect(auth.cookies?.sessionLifetimeMs).toBe(4 * 60 * 60 * 1000);
  expect(auth.sessionLifetimeMs).toBe(4 * 60 * 60 * 1000);
});
