import { expect, test } from "bun:test";
import { createApp } from "../../../src/app";

test("staff access is closed without a trusted session resolver", async () => {
  const app = createApp({ getPublishedEvent: async () => null });
  const response = await app.request("/api/staff/session", {
    headers: { "x-staff-role": "organizer", cookie: "staff=organizer" },
  });
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ code: "STAFF_SESSION_REQUIRED" });
});

test("only exposes the role from a trusted staff session", async () => {
  const app = createApp({
    getPublishedEvent: async () => null,
    resolveStaffActor: async () => ({ id: "test-door-actor", role: "door" }),
  });
  const response = await app.request("/api/staff/session");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ role: "door" });
});
