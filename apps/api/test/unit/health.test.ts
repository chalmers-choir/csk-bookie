import { expect, test } from "bun:test";
import { createApp } from "~/app";

const reserveBooking = async () => {
  throw new Error("not used");
};

function appWith(checkDatabase: () => Promise<unknown>) {
  return createApp({ checkDatabase, reserveBooking } as Parameters<typeof createApp>[0]);
}

test("health reports ok with the image's version once the database answers", async () => {
  process.env.APP_VERSION = "1.2.3";

  const response = await appWith(async () => {}).request("/api/health");

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ status: "ok", version: "1.2.3" });
});

test("health answers 503 when the database doesn't", async () => {
  process.env.APP_VERSION = "1.2.3";

  const response = await appWith(async () => {
    throw new Error("connection refused");
  }).request("/api/health");

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable", version: "1.2.3" });
});
