import { applicationRuntime } from "@chalmers-choir/runtime";

export const resource = "https://staging-bookie.chalmerssangkor.se";
export const issuer = "https://staging-portal.chalmerssangkor.se/api/auth";
export const clientId = "fixture-ops-service";
const scope = "api:csk-bookie.diagnostics.read";
export const runtime = applicationRuntime("csk-bookie", {
  NODE_ENV: "production",
  ENVIRONMENT: "staging",
  APP_ORIGIN: resource,
  APP_VERSION: "1.2.3",
});
const providerKeys = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  true,
  ["sign", "verify"],
);
export const jwk = {
  ...(await crypto.subtle.exportKey("jwk", providerKeys.publicKey)),
  kid: "fixture",
  alg: "RS256",
  use: "sig",
};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export async function bearer(changes: Record<string, unknown> = {}) {
  const iat = Math.floor(Date.now() / 1000);
  const message =
    encode({ alg: "RS256", typ: "at+jwt", kid: "fixture" }) +
    "." +
    encode({
      iss: issuer,
      aud: resource,
      sub: clientId,
      client_id: clientId,
      scope,
      iat,
      exp: iat + 300,
      jti: crypto.randomUUID(),
      ...changes,
    });
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    providerKeys.privateKey,
    new TextEncoder().encode(message),
  );
  return "Bearer " + message + "." + Buffer.from(signature).toString("base64url");
}

export async function provider(url: string) {
  if (url === issuer + "/.well-known/openid-configuration")
    return Response.json({ issuer, jwks_uri: issuer + "/keys" });
  if (url === issuer + "/keys") return Response.json({ keys: [jwk] });
  throw Error("Unexpected fixture URL");
}
