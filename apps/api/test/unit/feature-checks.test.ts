import { expect, test } from "bun:test";
import { runChecks } from "@chalmers-choir/maintenance/checks";
import { createFeatureChecks } from "~/feature-checks";

test("features without settings are turned off", async () => {
  expect(await runChecks(createFeatureChecks({ database: async () => {} }))).toEqual([
    { feature: "database", state: "ok", durationMs: expect.any(Number) },
    ...["public-address", "hub-sign-in", "email", "payments", "website"].map((feature) => ({
      feature,
      state: "off" as const,
    })),
  ]);
});

test("the email check signs in without sending anything", async () => {
  const commands: string[] = [];
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open: (socket) => void socket.write("220 test\r\n"),
      data(socket, data) {
        const command = data.toString().split(/\s/)[0]!;
        commands.push(command);
        if (command === "EHLO") socket.write("250-test\r\n250 AUTH PLAIN\r\n");
        else if (command === "AUTH") socket.write("535 private refused\r\n");
        else socket.write("221 bye\r\n");
      },
    },
  });
  try {
    const checks = createFeatureChecks({
      database: async () => {},
      mail: {
        smtpHost: "127.0.0.1",
        smtpPort: server.port,
        smtpUser: "user",
        smtpPassword: "private",
      },
    });
    const results = await runChecks(checks.filter((check) => check.feature === "email"));
    expect(results).toEqual([
      { feature: "email", state: "failed", durationMs: expect.any(Number), reason: "EAUTH" },
    ]);
    expect(commands).toContain("AUTH");
    expect(commands).not.toContain("MAIL");
  } finally {
    server.stop(true);
  }
});
