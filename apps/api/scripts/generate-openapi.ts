import { createApp, openApiConfig } from "~/app";
import { localStaffSignInRoute } from "~/auth/contracts";

async function metadataOnly(): Promise<never> {
  throw new Error("The OpenAPI exporter only reads route metadata");
}

const app = createApp({
  events: { list: metadataOnly, get: metadataOnly },
  reserveBooking: metadataOnly,
});
app.openAPIRegistry.registerPath(localStaffSignInRoute);
const document = app.getOpenAPIDocument(openApiConfig);
await Bun.write(
  new URL("../../../contracts/openapi.json", import.meta.url),
  JSON.stringify(document, null, 2) + "\n",
);
