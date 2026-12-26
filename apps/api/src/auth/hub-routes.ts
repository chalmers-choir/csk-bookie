import { log } from "~/log";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { isLoginTransaction, type LoginTransaction } from "@chalmers-choir/auth";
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

type LoginCookie = LoginTransaction & { challenge?: string; prompt?: "none" };
function isLoginCookie(value: unknown): value is LoginCookie {
  if (!isLoginTransaction(value)) return false;
  const data = value as LoginCookie;
  return (
    (data.challenge === undefined || hubCredential.safeParse(data.challenge).success) &&
    (data.prompt === undefined || data.prompt === "none") &&
    !(data.challenge && data.prompt)
  );
}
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
  const cookies = hub.cookies;

  app.get(hubSignInPath, async (c) => {
    preventCaching(c);
    const challenge = c.req.query("challenge");
    const native = challenge !== undefined;
    if (native && !hubCredential.safeParse(challenge).success) return failure(c, true);
    const prompt = !native && c.req.query("prompt") === "none" ? "none" : undefined;

    try {
      const { authorization, transaction } = await hub.begin(prompt);
      const value = cookies.seal("login", { ...transaction, challenge, prompt });
      c.header("Set-Cookie", cookies.set("login", value), { append: true });
      return c.redirect(authorization.href, 303);
    } catch {
      log.error("auth.sign_in_failed", { method: "hub", reason: "start_failed" });
      return failure(c, native);
    }
  });

  app.get(hubCallbackPath, async (c) => {
    preventCaching(c);
    const value = cookies.read("login", c.req.header("cookie"));
    const transaction = cookies.open("login", value, isLoginCookie)?.data;
    c.header("Set-Cookie", cookies.clear("login"), { append: true });
    const challenge = transaction?.challenge;
    const native = Boolean(challenge);
    if (!transaction) {
      log.warn("auth.sign_in_failed", { method: "hub", reason: "expired" });
      return failure(c, native);
    }

    const { search, searchParams } = new URL(c.req.url);
    if (
      searchParams.getAll("state").length !== 1 ||
      searchParams.get("state") !== transaction.state
    ) {
      log.warn("auth.sign_in_failed", { method: "hub", reason: "state_mismatch" });
      return failure(c, native);
    }
    const error = searchParams.get("error");
    if (error !== null) {
      if (transaction.prompt === "none" && interactionErrors.has(error)) {
        return c.redirect("/staff?hub=manual", 303);
      }
      log.warn("auth.sign_in_failed", {
        method: "hub",
        reason: "refused_by_hub",
      });
      return failure(c, native);
    }

    try {
      const organizer = await hub.finish(search, transaction);
      if (!organizer) {
        log.audit("auth.sign_in_denied", { method: "hub" });
        return failure(c, native, "denied");
      }
      if (challenge) {
        const code = await hub.createHandoff(organizer, challenge);
        return c.redirect(`${nativeCallback}?code=${code}`, 303);
      }
      const session = await hub.issueWebSession(organizer);
      setStaffSessionCookie(c, session.token, session.expiresAt, hub.secure);
      return c.redirect("/staff", 303);
    } catch {
      log.error("auth.sign_in_failed", { method: "hub", reason: "exchange_failed" });
      return failure(c, native);
    }
  });
}
