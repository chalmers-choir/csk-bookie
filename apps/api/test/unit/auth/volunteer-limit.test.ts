import { expect, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerVolunteerRoutes } from "~/auth/volunteer-routes";

function limiter(webProxy?: string) {
  const app = new OpenAPIHono();
  function unused(): never {
    throw new Error("Unexpected operation");
  }
  registerVolunteerRoutes(app, {
    volunteerAccess: {
      signIn: async () => null,
      signOut: unused,
      list: unused,
      issue: unused,
      rotate: unused,
      revoke: unused,
      updateAssignments: unused,
    },
    signInLimit: { limit: 1, windowMs: 60_000 },
    webProxy,
  });
  return async (address: string, forwarded: string) => {
    const response = await app.request(
      "/api/staff/sign-in",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": forwarded },
        body: JSON.stringify({ code: "AAAA-AAAA-AAAA-AAAA", transport: "bearer" }),
      },
      { requestIP: () => ({ address }) },
    );
    return response.status;
  };
}

test("volunteers behind the same web peer have independent failed attempt limits", async () => {
  const attempt = limiter("127.0.0.1");
  expect(await attempt("::ffff:127.0.0.1", "192.0.2.1")).toBe(401);
  expect(await attempt("127.0.0.1", "192.0.2.1")).toBe(429);
  expect(await attempt("127.0.0.1", "192.0.2.2")).toBe(401);
});

test("direct callers cannot change buckets with forwarded headers", async () => {
  for (const proxy of [undefined, "127.0.0.1"]) {
    const attempt = limiter(proxy);
    expect(await attempt("192.0.2.3", "192.0.2.1")).toBe(401);
    expect(await attempt("192.0.2.3", "192.0.2.2")).toBe(429);
  }
});

test("a chain or malformed address falls back to the peer", async () => {
  const attempt = limiter("127.0.0.1");
  expect(await attempt("127.0.0.1", "192.0.2.1, 192.0.2.2")).toBe(401);
  expect(await attempt("127.0.0.1", "invalid")).toBe(429);
});
