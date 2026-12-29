import { expect, test } from "bun:test";
import { readTicketMailConfig } from "~/features/ticket-delivery/config";
import { retryDelayMs } from "~/features/ticket-delivery/worker";

test("backs off exponentially and caps the wait", () => {
  expect([1, 2, 3, 4, 5, 6, 7].map((attempt) => retryDelayMs(attempt) / 1000)).toEqual([
    30, 60, 120, 240, 480, 900, 900,
  ]);
});

test("email is sent only when EMAIL_MODE is smtp", () => {
  const complete = {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "1025",
    SMTP_TLS: "plaintext",
    SMTP_FROM: "Bookie <bookie@example.test>",
    TICKET_SUPPORT_EMAIL: "help@example.test",
  };
  expect(
    readTicketMailConfig({ ...complete, EMAIL_MODE: "smtp", TICKET_SUPPORT_EMAIL: "" }),
  ).toBeNull();
  expect(() => readTicketMailConfig({ ...complete, EMAIL_MODE: "smtp", SMTP_PORT: "" })).toThrow(
    "SMTP_PORT",
  );
  expect(readTicketMailConfig(complete)).toBeNull();
  expect(readTicketMailConfig({ ...complete, EMAIL_MODE: "log" })).toBeNull();
  expect(readTicketMailConfig({ ...complete, EMAIL_MODE: "smtp" })).not.toBeNull();
  expect(() => readTicketMailConfig({ ...complete, EMAIL_MODE: "on" })).toThrow("EMAIL_MODE");
});
