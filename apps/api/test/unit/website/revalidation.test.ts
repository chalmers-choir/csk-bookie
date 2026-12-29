import { expect, spyOn, test } from "bun:test";
import { withLogContext } from "@chalmers-choir/logging";
import { createWebsiteRevalidation, readWebsiteConfig } from "~/features/website/revalidation";
import { readBookieAuth } from "~/auth/hub-sign-in";

test("the website gets the ID of the request that changed the Event", async () => {
  const env = {
    NODE_ENV: "test",
    ENVIRONMENT: "test",
    APP_ORIGIN: "http://127.0.0.1:5174",
    OIDC_ISSUER: "https://hub.example/api/auth",
    OIDC_CLIENT_ID: "bookie",
    OIDC_CLIENT_SECRET: "test-client-secret",
    COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
    CHOIR_WEBSITE_URL: "https://website.example",
  };
  const sent: Array<string | null> = [];
  const website = spyOn(globalThis, "fetch").mockImplementation((async (
    _url: string,
    init?: RequestInit,
  ) => {
    sent.push(new Headers(init?.headers).get("x-request-id"));
    return new Response(null, { status: sent.length === 1 ? 503 : 204 });
  }) as typeof fetch);
  const scheduled: Promise<unknown>[] = [];
  const revalidation = createWebsiteRevalidation(
    readWebsiteConfig(env, readBookieAuth(env).config)!,
    {
      token: { get: async () => "token" },
      schedule: (task) => scheduled.push(task),
      retryDelaysMs: [0],
    },
  );

  try {
    withLogContext({ requestId: "r1" }, () => revalidation.notify());
    await Promise.all(scheduled);
  } finally {
    website.mockRestore();
  }

  expect(sent).toEqual(["r1", "r1"]);
});
