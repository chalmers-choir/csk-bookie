import { client } from "./generated/client.gen";

client.setConfig({ baseUrl: window.location.origin, credentials: "same-origin" });

export { client };

/** A failed API read is presented by the route, not an unexpected browser exception. */
export class ApiRequestFailed extends Error {}
