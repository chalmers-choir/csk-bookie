import { client } from "./generated/client.gen";

client.setConfig({ baseUrl: window.location.origin, credentials: "same-origin" });

export { client };
