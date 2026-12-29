import { expect, test } from "bun:test";
import { createHubMachineToken } from "~/auth/hub-machine-token";
import { readBookieAuth } from "~/auth/hub-sign-in";

const issuer = "https://hub.example/api/auth";
const tokenEndpoint = `${issuer}/oauth2/token`;

/** A stubbed CSK Hub that issues numbered tokens with the given `expires_in`. */
function hubToken(expiresIn: number | undefined) {
  let clock = 1_000_000;
  let issued = 0;
  const hub = readBookieAuth({
    NODE_ENV: "test",
    ENVIRONMENT: "test",
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: "bookie",
    OIDC_CLIENT_SECRET: "test-client-secret",
    COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
    APP_ORIGIN: "http://127.0.0.1:5174",
  }).config!;
  const token = createHubMachineToken(
    hub,
    { scope: "api:website.revalidate", resource: "https://website.example" },
    {
      now: () => clock,
      async fetch(href) {
        if (href === `${issuer}/.well-known/openid-configuration`) {
          return Response.json({ issuer, token_endpoint: tokenEndpoint });
        }
        return Response.json({
          access_token: `token-${++issued}`,
          token_type: "Bearer",
          ...(expiresIn === undefined ? {} : { expires_in: expiresIn }),
        });
      },
    },
  );
  return {
    get: () => token.get(),
    advance(seconds: number) {
      clock += seconds * 1000;
    },
  };
}

test("a token is reused until a minute before it expires", async () => {
  const hub = hubToken(300);
  expect(await hub.get()).toBe("token-1");
  hub.advance(239);
  expect(await hub.get()).toBe("token-1");
  hub.advance(1);
  expect(await hub.get()).toBe("token-2");
});

test("a short-lived token is still reused for half its lifetime", async () => {
  const hub = hubToken(60);
  expect(await hub.get()).toBe("token-1");
  hub.advance(29);
  expect(await hub.get()).toBe("token-1");
  hub.advance(1);
  expect(await hub.get()).toBe("token-2");
});

test("a token without expires_in is reused for a minute", async () => {
  const hub = hubToken(undefined);
  expect(await hub.get()).toBe("token-1");
  hub.advance(59);
  expect(await hub.get()).toBe("token-1");
  hub.advance(1);
  expect(await hub.get()).toBe("token-2");
});
