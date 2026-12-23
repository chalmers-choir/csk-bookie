import { log } from "~/log";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import {
  hubAvailabilityRoute,
  hubCallbackPath,
  hubCredential,
  hubRedeemRoute,
  hubSignInPath,
} from "./hub-contracts";
import type { createHubSignIn } from "./hub-sign-in";
import { setStaffSessionCookie } from "./sessions";

type HubSignIn = ReturnType<typeof createHubSignIn>;
type HubProblem = "denied" | "failed";

const transactionAge = 600;
const interactionErrors = new Set([
  "login_required",
  "consent_required",
  "interaction_required",
  "account_selection_required",
]);
const nativeCallback = "se.csk.bookie.auth://sign-in";

function preventCaching(c: Context) {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
}

function failure(c: Context, native: boolean, problem: HubProblem = "failed") {
  return c.redirect(native ? `${nativeCallback}?error=${problem}` : `/staff?hub=${problem}`, 303);
}

export function registerHubRoutes(app: OpenAPIHono, hub?: HubSignIn) {
  app.openapi(hubAvailabilityRoute, (c) => {
    preventCaching(c);
    return c.json({ enabled: Boolean(hub) }, 200);
  });

  app.use(hubRedeemRoute.path, async (c, next) => {
    preventCaching(c);
    await next();
  });
  app.openapi(hubRedeemRoute, async (c) => {
    if (!hub) return c.body(null, 404);
    if (c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return c.json({ code: "INVALID_REQUEST" as const }, 400);
    }
    const { code, verifier } = c.req.valid("json");
    const session = await hub.redeem(code, verifier);
    if (!session) {
      log.warn("auth.sign_in_failed", { method: "hub", reason: "handoff_invalid" });
      return c.json({ code: "HUB_CODE_INVALID" as const }, 401);
    }
    return c.json({ token: session.token }, 200);
  });

  if (!hub) return;
  const cookieName = hub.secure ? "__Host-bookie_hub" : "bookie_hub";
  const cookie = { path: "/", httpOnly: true, sameSite: "Lax", secure: hub.secure } as const;

  app.get(hubSignInPath, async (c) => {
    preventCaching(c);
    const challenge = c.req.query("challenge");
    const native = challenge !== undefined;
    if (native && !hubCredential.safeParse(challenge).success) return failure(c, true);
    const prompt = !native && c.req.query("prompt") === "none" ? "none" : undefined;

    try {
      const { authorization, verifier, state, nonce } = await hub.begin(prompt);
      const expires = Date.now() + transactionAge * 1000;
      await setSignedCookie(
        c,
        cookieName,
        [verifier, state, nonce, expires, challenge ?? "", prompt ?? ""].join("."),
        hub.cookieSecret,
        { ...cookie, maxAge: transactionAge },
      );
      return c.redirect(authorization.href, 303);
    } catch (error) {
      log.error("auth.sign_in_failed", { method: "hub", reason: "start_failed", err: error });
      return failure(c, native);
    }
  });

  app.get(hubCallbackPath, async (c) => {
    preventCaching(c);
    const signed = await getSignedCookie(c, hub.cookieSecret, cookieName);
    deleteCookie(c, cookieName, cookie);
    const [verifier, state, nonce, expires, challenge, prompt] = signed ? signed.split(".") : [];
    const native = Boolean(challenge);
    if (!verifier || !state || !nonce || !(Number(expires) > Date.now())) {
      log.warn("auth.sign_in_failed", { method: "hub", reason: "expired" });
      return failure(c, native);
    }

    const { search, searchParams } = new URL(c.req.url);
    if (searchParams.get("state") !== state) {
      log.warn("auth.sign_in_failed", { method: "hub", reason: "state_mismatch" });
      return failure(c, native);
    }
    const error = searchParams.get("error");
    if (error !== null) {
      if (prompt === "none" && interactionErrors.has(error)) {
        return c.redirect("/staff?hub=manual", 303);
      }
      log.warn("auth.sign_in_failed", {
        method: "hub",
        reason: "refused_by_hub",
        hubError: error.slice(0, 50),
      });
      return failure(c, native);
    }

    try {
      const actorId = await hub.finish(search, { verifier, state, nonce });
      if (!actorId) {
        log.audit("auth.sign_in_denied", { method: "hub" });
        return failure(c, native, "denied");
      }
      if (challenge) {
        const code = await hub.createHandoff(actorId, challenge);
        return c.redirect(`${nativeCallback}?code=${code}`, 303);
      }
      const session = await hub.issueWebSession(actorId);
      setStaffSessionCookie(c, session.token, session.expiresAt, hub.secure);
      return c.redirect("/staff", 303);
    } catch (error) {
      log.error("auth.sign_in_failed", { method: "hub", reason: "exchange_failed", err: error });
      return failure(c, native);
    }
  });
}
