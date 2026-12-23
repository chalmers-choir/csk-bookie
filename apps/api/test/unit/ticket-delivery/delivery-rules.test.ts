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
  expect(JSON.stringify(failure.details)).not.toContain("ada@example.com");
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
      EMAIL_MODE: "smtp",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "1025",
      SMTP_FROM: "Bookie <bookie@example.test>",
      TICKET_SUPPORT_EMAIL: "help@example.test",
    }),
  ).toEqual({
    smtpHost: "127.0.0.1",
    smtpPort: 1025,
    smtpUser: undefined,
    smtpPassword: undefined,
    from: "Bookie <bookie@example.test>",
    supportEmail: "help@example.test",
  });
  expect(
    readTicketMailConfig({
      EMAIL_MODE: "smtp",
      SMTP_HOST: "smtp.gmail.com",
      SMTP_USERNAME: "bookie@example.com",
      SMTP_PASSWORD: "app-password",
      SMTP_PORT: "587",
      SMTP_FROM: "Bookie <bookie@example.com>",
      TICKET_SUPPORT_EMAIL: "help@example.com",
    }),
  ).toEqual({
    smtpHost: "smtp.gmail.com",
    smtpPort: 587,
    smtpUser: "bookie@example.com",
    smtpPassword: "app-password",
    from: "Bookie <bookie@example.com>",
    supportEmail: "help@example.com",
  });
  expect(() =>
    readTicketMailConfig({
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "abc",
      SMTP_FROM: "Bookie <bookie@example.test>",
      TICKET_SUPPORT_EMAIL: "help@example.test",
    }),
  ).toThrow("SMTP_PORT must be an integer");
});

test("missing mail settings turn ticket mail off instead of stopping the API", () => {
  const sender = {
    EMAIL_MODE: "smtp",
    SMTP_FROM: "Bookie <bookie@example.com>",
    TICKET_SUPPORT_EMAIL: "help@example.com",
  };
  for (const env of [
    { SMTP_PORT: "587", ...sender },
    { SMTP_HOST: "smtp.gmail.com", ...sender },
    {
      SMTP_HOST: "smtp.gmail.com",
      SMTP_PORT: "587",
      SMTP_USERNAME: "bookie@example.com",
      ...sender,
    },
    { EMAIL_MODE: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "1025" },
  ]) {
    expect(readTicketMailConfig(env)).toBeNull();
  }
});

test("email is sent only when EMAIL_MODE is smtp", () => {
  const complete = {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "1025",
    SMTP_FROM: "Bookie <bookie@example.test>",
    TICKET_SUPPORT_EMAIL: "help@example.test",
  };
  expect(readTicketMailConfig(complete)).toBeNull();
  expect(readTicketMailConfig({ ...complete, EMAIL_MODE: "log" })).toBeNull();
  expect(readTicketMailConfig({ ...complete, EMAIL_MODE: "smtp" })).not.toBeNull();
  expect(() => readTicketMailConfig({ ...complete, EMAIL_MODE: "on" })).toThrow("EMAIL_MODE");
});
