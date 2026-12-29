import { expect, test } from "bun:test";
import { createApp } from "~/app";

const reserveBooking = async () => {
  throw new Error("not used");
};

function appWith(
  checkDatabase: () => Promise<unknown>,
  metadata: Parameters<typeof createApp>[0]["metadata"] = { version: "1.2.3" },
) {
  return createApp({ checkDatabase, reserveBooking, metadata });
}

test("health reports ok with the image's version and environment once the database answers", async () => {
  const response = await appWith(async () => {}, {
    version: "1.2.3",
    environment: "staging",
  }).request("/api/health");

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ status: "ok", version: "1.2.3", environment: "staging" });
});

test("health omits the environment when none is passed", async () => {
  expect(await (await appWith(async () => {}).request("/api/health")).json()).toEqual({
    status: "ok",
    version: "1.2.3",
  });
});

test("health answers 503 when the database doesn't", async () => {
  const response = await appWith(async () => {
    throw new Error("connection refused");
  }).request("/api/health");

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable", version: "1.2.3" });
});

test("reports a database that never answers within four seconds", async () => {
  const started = Date.now();
  const response = await appWith(() => new Promise(() => {})).request("/api/health");

  expect(response.status).toBe(503);
  expect(Date.now() - started).toBeLessThan(4000);
});
