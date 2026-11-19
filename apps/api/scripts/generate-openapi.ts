import { createApp } from "../src/app";

const app = createApp({
  getPublishedEvent: async () => {
    throw new Error("The OpenAPI exporter only reads route metadata");
  },
});
const document = app.getOpenAPIDocument({
  openapi: "3.0.3",
  info: { title: "CSK Booking API", version: "0.1.0" },
});
await Bun.write(
  new URL("../../../contracts/openapi.json", import.meta.url),
  JSON.stringify(document, null, 2) + "\n",
);
