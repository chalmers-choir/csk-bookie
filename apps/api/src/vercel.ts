import { waitUntil } from "@vercel/functions";
import { createRuntime } from "./runtime";

const { app } = createRuntime(process.env, {
  enableTicketDelivery: true,
  scheduleTicketDelivery: waitUntil,
});
export const fetch = app.fetch;
