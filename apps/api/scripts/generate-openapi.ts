import { createApp, openApiConfig } from "~/app";
import { localStaffSignInRoute } from "~/auth/contracts";

const app = createApp({
  getPublishedEvent: async () => {
    throw new Error("The OpenAPI exporter only reads route metadata");
  },
});
app.openAPIRegistry.registerPath(localStaffSignInRoute);
const document = app.getOpenAPIDocument(openApiConfig);
await Bun.write(
  new URL("../../../contracts/openapi.json", import.meta.url),
  JSON.stringify(document, null, 2) + "\n",
);
