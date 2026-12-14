import { waitUntil } from "@vercel/functions";
import webTemplate from "../dist/web-index.txt";
import { publicWebConfig } from "./features/public-pages/config";
import { createRuntime } from "./runtime";

const { app } = createRuntime(process.env, {
  enableTicketDelivery: true,
  web: publicWebConfig(process.env, webTemplate),
  scheduleTicketDelivery: waitUntil,
  scheduleBackgroundTask: waitUntil,
});
export const fetch = app.fetch;
