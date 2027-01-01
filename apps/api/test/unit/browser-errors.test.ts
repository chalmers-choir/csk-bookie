import { expect, spyOn, test } from "bun:test";
import { createApp } from "~/app";
import { log } from "~/log";

const origin = "https://bookie.example.test";
const reserveBooking = async () => {
  throw new Error("not used");
};

test("public browser exception reports use only trusted origin and sanitized fields without a session", async () => {
  const app = createApp({ reserveBooking, publicOrigin: origin });
  const disabled = createApp({ reserveBooking });
  const write = spyOn(log, "error").mockImplementation(() => {});
  const report = { kind: "TypeError", asset: 42, line: 5, column: 8 };
  const send = (value: unknown, headers = {}) =>
    app.request("/api/browser-errors", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(value),
    });
  try {
    expect((await send(report)).status).toBe(204);
    expect((await send(report, { Origin: "https://elsewhere.example.test" })).status).toBe(403);
    expect((await send(report, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await send({ kind: "TypeError", message: "private guest information" })).status).toBe(
      400,
    );
    expect((await send(report, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await send({ kind: "Error", message: "x".repeat(1024) })).status).toBe(413);
    expect(
      (
        await disabled.request("/api/browser-errors", {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify(report),
        })
      ).status,
    ).toBe(403);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("browser.error", report);
    expect((await app.request("/api/staff/session")).status).toBe(401);
  } finally {
    write.mockRestore();
  }
});
