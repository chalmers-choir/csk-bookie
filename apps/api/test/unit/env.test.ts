import { expect, test } from "bun:test";
import { readEnv } from "~/env";

test("settings under their former names still work", () => {
  const env = readEnv({
    BOOKIE_ORIGIN: "https://bookie.example",
    BOOKIE_HUB_CLIENT_ID: "bookie",
    API_PORT: "3001",
    TICKET_MAIL_FROM: "bookie@example.com",
  });
  expect(env).toMatchObject({
    APP_ORIGIN: "https://bookie.example",
    OIDC_CLIENT_ID: "bookie",
    PORT: "3001",
    SMTP_FROM: "bookie@example.com",
  });
});

test("the current name wins, unless Compose passes it empty", () => {
  expect(readEnv({ PORT: "3000", API_PORT: "3001" }).PORT).toBe("3000");
  expect(readEnv({ PORT: "", API_PORT: "3001" }).PORT).toBe("3001");
});

test("a stack from before EMAIL_MODE keeps sending email", () => {
  expect(readEnv({ SMTP_SERVER: "smtp.example" }).EMAIL_MODE).toBe("smtp");
  expect(readEnv({ SMTP_SERVER: "smtp.example", EMAIL_MODE: "log" }).EMAIL_MODE).toBe("log");
  expect(readEnv({ SMTP_HOST: "smtp.example" }).EMAIL_MODE).toBeUndefined();
});
