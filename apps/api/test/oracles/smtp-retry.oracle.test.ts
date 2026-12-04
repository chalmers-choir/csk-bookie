/**
 * This oracle owns the retry decision returned by `classifySmtpError` for
 * numeric SMTP failure replies and the Organizer-facing category for 530.
 *
 * ```ts
 * classifySmtpError({ code: "EAUTH", responseCode: 454 }).transient // → true
 * classifySmtpError({ code: "EAUTH", responseCode: 535 }).transient // → false
 * classifySmtpError({ code: "EENVELOPE", responseCode: 530 }).category // → authentication
 * ```
 *
 * For every integer SMTP failure reply from 400 through 599, a 4xx reply
 * allows a retry and a 5xx reply stops retries, including failures tagged
 * `EAUTH`. RFC 5321 §4.2.1 defines the reply classes and RFC 4954 §6
 * distinguishes temporary authentication failure from invalid credentials.
 * Decision by Liam Cotton (GitHub liamcco), 2026-12-04.
 * For every SMTP 530 reply, the failure category is `authentication`.
 * RFC 4954 §6 identifies 530 as authentication required. Decision by Liam
 * Cotton (GitHub liamcco), 2026-12-04.
 *
 * The model reads the first digit. The driver calls the actual classifier.
 * The histories include both authentication examples and the reply class
 * boundaries. The 530 histories vary client metadata so a mail or recipient
 * command cannot override the server reply. Other failure categories, errors
 * without a failure reply and the worker's retry budget are separate contracts.
 */
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { classifySmtpError } from "~/features/ticket-delivery/mail-transport";

const retryLaw = "SMTP reply class decides retry eligibility";

oracleProperty({
  id: "smtp-failure-replies-determine-retry",
  owns: ["apps/api/src/features/ticket-delivery/mail-transport.ts#classifySmtpError"],
  law: {
    statement:
      "For every integer SMTP failure reply from 400 through 599, a 4xx reply allows a retry and a 5xx reply stops retries, including failures tagged EAUTH.",
    authority:
      "Decision by Liam Cotton (GitHub liamcco), 2026-12-04. RFC 5321 §4.2.1 and RFC 4954 §6.",
    limits:
      "One failure reply per history, paired with representative Nodemailer error codes. The delivery worker's retry budget is a separate contract.",
  },
  histories: {
    // Integer failure replies exclude successes, fractional codes and missing replies.
    arbitrary: fc.record({
      responseCode: fc.integer({ min: 400, max: 599 }),
      code: fc.constantFrom("EAUTH", "EENVELOPE", "EMESSAGE", "ETIMEDOUT", undefined),
    }),
    runs: 100,
    fixedSeeds: [454535],
    bases: 1,
    states: ["temporary auth failure", "permanent auth failure", "end of 4xx", "start of 5xx"],
    constructed: [
      {
        name: "454 temporary authentication failure",
        enters: ["temporary auth failure"],
        build: () => ({ code: "EAUTH", responseCode: 454 }),
      },
      {
        name: "535 invalid credentials",
        enters: ["permanent auth failure"],
        build: () => ({ code: "EAUTH", responseCode: 535 }),
      },
      {
        name: "first temporary reply",
        enters: ["temporary auth failure"],
        build: () => ({ code: "EAUTH", responseCode: 400 }),
      },
      {
        name: "last temporary reply",
        enters: ["end of 4xx"],
        build: () => ({ code: "EENVELOPE", responseCode: 499 }),
      },
      {
        name: "first permanent reply",
        enters: ["start of 5xx"],
        build: () => ({ code: "ETIMEDOUT", responseCode: 500 }),
      },
    ],
  },
  model: ({ responseCode }) => String(responseCode).startsWith("4"),
  driver(input, observe) {
    observe("retry eligibility", classifySmtpError(input)?.transient);
    const { code, responseCode } = input;
    if (code === "EAUTH") {
      observe("reach", responseCode < 500 ? "temporary auth failure" : "permanent auth failure");
    }
    if (responseCode === 499) observe("reach", "end of 4xx");
    if (responseCode === 500) observe("reach", "start of 5xx");
  },
  check(_input, observations, expected) {
    const actual = observations.find(({ checkpoint }) => checkpoint === "retry eligibility")?.value;
    return differs("retry eligibility", retryLaw, actual, expected) ?? pass;
  },
  calibrations: [
    {
      name: "an authentication tag makes a temporary reply permanent",
      law: retryLaw,
      history: { constructed: "454 temporary authentication failure" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "retry eligibility" ? { ...entry, value: false } : entry,
        ),
    },
  ],
});

const authenticationLaw = "SMTP 530 signals an authentication failure";

oracleProperty({
  id: "smtp-530-authentication-required",
  owns: ["apps/api/src/features/ticket-delivery/mail-transport.ts#classifySmtpError"],
  law: {
    statement: "For every SMTP 530 reply, the failure category is authentication.",
    authority: "Decision by Liam Cotton (GitHub liamcco), 2026-12-04. RFC 4954 §6.",
    limits: "The reply code is 530. The client error code and command may vary or be absent.",
  },
  histories: {
    arbitrary: fc.record({
      responseCode: fc.constant(530),
      code: fc.constantFrom("EENVELOPE", "EMESSAGE", undefined),
      command: fc.constantFrom("MAIL FROM", "RCPT TO", "DATA", undefined),
    }),
    runs: 25,
    fixedSeeds: [454535],
    bases: 1,
    states: ["mail command rejected", "recipient command rejected"],
    constructed: [
      {
        name: "530 on MAIL FROM with an envelope error tag",
        enters: ["mail command rejected"],
        build: () => ({ responseCode: 530, code: "EENVELOPE", command: "MAIL FROM" }),
      },
      {
        name: "530 on RCPT TO with no error tag",
        enters: ["recipient command rejected"],
        build: () => ({ responseCode: 530, code: undefined, command: "RCPT TO" }),
      },
    ],
  },
  model: () => "authentication",
  driver(input, observe) {
    observe("failure category", classifySmtpError(input)?.category);
    if (input.command === "MAIL FROM") observe("reach", "mail command rejected");
    if (input.command === "RCPT TO") observe("reach", "recipient command rejected");
  },
  check(_input, observations, expected) {
    const actual = observations.find(({ checkpoint }) => checkpoint === "failure category")?.value;
    return differs("failure category", authenticationLaw, actual, expected) ?? pass;
  },
  calibrations: [
    {
      name: "a mail command error hides the authentication requirement",
      law: authenticationLaw,
      history: { constructed: "530 on MAIL FROM with an envelope error tag" },
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === "failure category"
            ? { ...entry, value: "recipient_rejected" }
            : entry,
        ),
    },
  ],
});
