import { expect, spyOn, test } from "bun:test";
import { applicationApi } from "@chalmers-choir/api";
import { fetchWithRequestId, withLogContext } from "@chalmers-choir/logging";
import { applicationRuntime } from "@chalmers-choir/runtime";
import { createWebsiteRevalidation, websiteRevalidateScope } from "~/features/website/revalidation";
import { log } from "~/log";

const issuer = "https://hub.example/api/auth";
const websiteOrigin = "https://website.example";
const receiver = websiteOrigin + "/api/revalidate/concerts/";
const tokenEndpoint = issuer + "/oauth2/token";
const env = {
  NODE_ENV: "test",
  ENVIRONMENT: "test",
  APP_ORIGIN: "http://127.0.0.1:5174",
  HUB_ISSUER: issuer,
  OIDC_CLIENT_ID: "login-client",
  OIDC_CLIENT_SECRET: "fixture-login-secret",
  API_CLIENT_ID: "service-client",
  API_CLIENT_SECRET: "fixture-service-secret",
};

function fixtureClient(fetch: typeof fetchWithRequestId = fetchWithRequestId) {
  return applicationApi(applicationRuntime("csk-bookie", env), { env, local: {} }).client(
    { target: "chalmers-sangkor", scope: websiteRevalidateScope, resource: websiteOrigin },
    { fetch },
  )!;
}

test("website calls use only the dedicated credentials, canonical path and original request ID", async () => {
  const sent: Array<{
    url: string;
    requestId: string | null;
    redirect: RequestRedirect | undefined;
  }> = [];
  const requests: Array<{ authorization: string | null; body: string }> = [];
  const network = spyOn(globalThis, "fetch").mockImplementation((async (
    url: string,
    init?: RequestInit,
  ) => {
    const headers = new Headers(init?.headers);
    sent.push({ url, requestId: headers.get("x-request-id"), redirect: init?.redirect });
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json({ issuer, token_endpoint: tokenEndpoint });
    if (url === tokenEndpoint) {
      requests.push({ authorization: headers.get("authorization"), body: String(init?.body) });
      return Response.json({ access_token: "token", token_type: "Bearer", expires_in: 300 });
    }
    expect(url).toBe(receiver);
    expect(headers.get("authorization")).toBe("Bearer token");
    return new Response(null, { status: sent.length === 3 ? 503 : 204 });
  }) as typeof fetch);
  const scheduled: Promise<unknown>[] = [];
  const revalidation = createWebsiteRevalidation(fixtureClient(), {
    schedule: (task) => scheduled.push(task),
    retryDelaysMs: [0],
  });

  try {
    withLogContext({ requestId: "r1" }, () => revalidation.notify());
    await Promise.all(scheduled);
  } finally {
    network.mockRestore();
  }

  expect(sent).toEqual([
    { url: issuer + "/.well-known/openid-configuration", requestId: "r1", redirect: "error" },
    { url: tokenEndpoint, requestId: "r1", redirect: "error" },
    { url: receiver, requestId: "r1", redirect: "error" },
    { url: receiver, requestId: "r1", redirect: "error" },
  ]);
  const [request] = requests;
  const credentials = Buffer.from(request!.authorization!.replace(/^Basic /, ""), "base64");
  expect(String(credentials).split(":").map(decodeURIComponent)).toEqual([
    env.API_CLIENT_ID,
    env.API_CLIENT_SECRET,
  ]);
  expect(Object.fromEntries(new URLSearchParams(request!.body))).toEqual({
    grant_type: "client_credentials",
    scope: "api:website.revalidate",
    resource: websiteOrigin,
  });
});

test("failed provider requests log no secret or error body; only HTTP 204 counts as success", async () => {
  const errors = spyOn(log, "error").mockImplementation(() => {});
  const scheduled: Promise<unknown>[] = [];
  try {
    const client = createWebsiteRevalidation(
      fixtureClient(async (url) => {
        if (url === issuer + "/.well-known/openid-configuration")
          return Response.json({ issuer, token_endpoint: tokenEndpoint });
        if (url === tokenEndpoint)
          return Response.json({ access_token: "token", token_type: "Bearer", expires_in: 300 });
        return new Response("private-provider-body", { status: 200 });
      }),
      {
        schedule: (task) => scheduled.push(task),
        retryDelaysMs: [],
      },
    );
    client.notify();
    await Promise.all(scheduled);
    expect(errors).toHaveBeenCalledWith("website.revalidation_failed", {
      reason: "unexpected_status",
      status: 200,
    });
  } finally {
    errors.mockRestore();
  }
});
