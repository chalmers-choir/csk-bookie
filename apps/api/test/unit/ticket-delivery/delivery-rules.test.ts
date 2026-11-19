import { expect, test } from "bun:test";
import { readTicketMailConfig } from "~/features/ticket-delivery/config";
import { classifySmtpError } from "~/features/ticket-delivery/mail-transport";
import { retryDelayMs } from "~/features/ticket-delivery/worker";

test.each([
  [{ code: "ECONNECTION" }, "connection", true],
  [{ code: "ESOCKET" }, "connection", true],
  [{ code: "ETIMEDOUT" }, "timeout", true],
  [{ code: "EAUTH", responseCode: 535 }, "authentication", false],
  [{ code: "EENVELOPE", responseCode: 550, command: "RCPT TO" }, "recipient_rejected", false],
  [{ code: "EMESSAGE", responseCode: 552, command: "DATA" }, "message_rejected", false],
  [{ code: "EENVELOPE", responseCode: 451, command: "RCPT TO" }, "temporarily_rejected", true],
  [new Error("secret SMTP detail for ada@example.com"), "unknown", true],
] as const)("classifies %o as %s", (error, category, transient) => {
  const failure = classifySmtpError(error);

  expect({ category: failure.category, transient: failure.transient }).toEqual({
    category,
    transient,
  });
  expect(failure.message).not.toContain("ada@example.com");
});

test("backs off exponentially and caps the wait", () => {
  expect([1, 2, 3, 4, 5, 6, 7].map((attempt) => retryDelayMs(attempt) / 1000)).toEqual([
    30, 60, 120, 240, 480, 900, 900,
  ]);
});

test("reads mail settings only when SMTP is configured", () => {
  expect(readTicketMailConfig({})).toBeNull();
  expect(
    readTicketMailConfig({
      SMTP_URL: "smtp://127.0.0.1:1025",
      TICKET_MAIL_FROM: "Bookie <bookie@example.test>",
      TICKET_SUPPORT_EMAIL: "help@example.test",
    }),
  ).toEqual({
    smtpUrl: "smtp://127.0.0.1:1025",
    from: "Bookie <bookie@example.test>",
    supportEmail: "help@example.test",
  });
  expect(() => readTicketMailConfig({ SMTP_URL: "smtp://127.0.0.1:1025" })).toThrow(
    "TICKET_MAIL_FROM and TICKET_SUPPORT_EMAIL are required",
  );
});
