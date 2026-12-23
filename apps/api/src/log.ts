type Level = "info" | "warn" | "error" | "audit";
type Context = Record<string, unknown>;

/**
 * One JSON object per line, in the same shape as CSK Hub's logs. Pass ids and
 * counts as context, never credentials, guest names or email addresses.
 */
function write(level: Level, event: string, context?: Context) {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    app: "csk-bookie",
    environment: process.env.ENVIRONMENT,
    event,
    context,
  });

  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const log = {
  info: (event: string, context?: Context) => write("info", event, context),
  warn: (event: string, context?: Context) => write("warn", event, context),
  error: (event: string, context?: Context) => write("error", event, context),
  /** Security and money events: who did what to which Booking. */
  audit: (event: string, context?: Context) => write("audit", event, context),
};

/** The loggable part of an error. Database errors carry bound values, so only their name is kept. */
export function describeError(error: unknown) {
  if (!(error instanceof Error)) return { error: "UnknownError" };
  if ("query" in error) return { error: error.name };
  return { error: error.name, message: error.message };
}
