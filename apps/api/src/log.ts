import { createLogger } from "@chalmers-choir/logging";

/** Pass IDs and counts as fields, never credentials, guest names or email addresses. */
export const log = createLogger({ service: "csk-bookie" });
