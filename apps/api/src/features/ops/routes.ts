import { TokenVerificationError } from "@chalmers-choir/api";
import {
  describeDiagnostics,
  type ReadDiagnosticDescriptor,
} from "@chalmers-choir/maintenance/diagnostics";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { OpsReceiver } from "./receiver";

const environments = ["development", "staging", "production"] as const;
const descriptors = [
  {
    id: "storage",
    label: "Managed files",
    description: "Live and non-live managed rows, cleanup eligibility and deferred retries.",
    effect: "read",
    environments,
  },
  {
    id: "storage-inventory",
    label: "Bucket inventory",
    description:
      "Bounded, approximate bucket counts and bytes; partial scans report observed totals.",
    effect: "read",
    environments,
  },
] satisfies readonly ReadDiagnosticDescriptor[];

const runtime = z.object({
  appId: z.literal("csk-bookie"),
  environment: z.enum(environments),
  version: z.string(),
});
const observation = z.object({
  feature: z.string(),
  checkedAt: z.string(),
  reuseMs: z.number().int().nonnegative().optional(),
});
const checkSchema = z.union([
  observation.extend({ state: z.literal("off") }),
  observation.extend({ state: z.literal("ok"), durationMs: z.number() }),
  observation.extend({
    state: z.literal("failed"),
    durationMs: z.number(),
    reason: z.enum(["timeout", "error"]),
  }),
  observation.extend({
    feature: z.literal("website"),
    state: z.literal("failed"),
    durationMs: z.number(),
    reason: z.literal("http_4xx"),
  }),
]);
const diagnosticsSchema = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    effect: z.literal("read"),
    environments: z.array(z.enum(environments)),
    parameters: z.array(z.string()).max(0),
  }),
);
const resultSchema = z.union([
  z.object({
    state: z.enum(["ok", "partial"]),
    checkedAt: z.string(),
    values: z.record(z.string(), z.union([z.number().nullable(), z.boolean()])),
  }),
  z.object({ state: z.literal("unavailable"), checkedAt: z.string() }),
]);
const errorSchema = z.object({
  code: z.enum([
    "invalid_token",
    "insufficient_scope",
    "hub_unavailable",
    "diagnostics_disabled",
    "not_found",
    "method_not_allowed",
  ]),
});
const response = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const failures = {
  401: response("Missing or invalid service bearer token", errorSchema),
  403: response("Missing diagnostics scope", errorSchema),
  503: response("Hub verification or diagnostics unavailable", errorSchema),
};
const security = [{ opsServiceBearer: [] }];

const featureHealth = createRoute({
  method: "get",
  path: "/feature-health",
  operationId: "getOpsFeatureHealth",
  summary: "Machine bearer only: observe application feature health",
  security,
  responses: {
    200: response("Feature observations", z.object({ runtime, checks: z.array(checkSchema) })),
    ...failures,
  },
});
const diagnostics = createRoute({
  method: "get",
  path: "/diagnostics",
  operationId: "getOpsDiagnostics",
  summary: "Machine bearer only: list supported read-only diagnostics",
  security,
  responses: {
    200: response("Read-only diagnostics", z.object({ runtime, diagnostics: diagnosticsSchema })),
    ...failures,
  },
});
const diagnostic = createRoute({
  method: "get",
  path: "/diagnostics/{id}",
  operationId: "getOpsDiagnostic",
  summary: "Machine bearer only: run one read-only diagnostic",
  security,
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: response("Diagnostic observation", z.object({ runtime, result: resultSchema })),
    ...failures,
    404: response("Unknown diagnostic", errorSchema),
  },
});

export function opsRoutes(receiver?: OpsReceiver) {
  const routes = new OpenAPIHono<{ Variables: { receiver: OpsReceiver } }>();
  routes.openAPIRegistry.registerComponent("securitySchemes", "opsServiceBearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description:
      "Hub machine access token with api:csk-bookie.diagnostics.read for this Bookie origin.",
  });
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!receiver) return c.json({ code: "diagnostics_disabled" }, 503);
    if (c.req.method !== "GET") {
      c.header("Allow", "GET");
      return c.json({ code: "method_not_allowed" }, 405);
    }
    try {
      await receiver.verify(c.req.header("Authorization") ?? null);
    } catch (error) {
      const code = error instanceof TokenVerificationError ? error.code : "hub_unavailable";
      if (code === "invalid_token") {
        c.header("WWW-Authenticate", 'Bearer error="invalid_token"');
        return c.json({ code }, 401);
      }
      if (code === "insufficient_scope") return c.json({ code }, 403);
      return c.json({ code }, 503);
    }
    c.set("receiver", receiver);
    return next();
  });

  routes.openapi(featureHealth, async (c) => {
    const { runtime, checks } = c.get("receiver");
    return c.json({ runtime, checks: await checks() }, 200);
  });
  routes.openapi(diagnostics, (c) => {
    const { runtime } = c.get("receiver");
    return c.json(
      {
        runtime,
        diagnostics: diagnosticsSchema.parse(describeDiagnostics(descriptors, runtime.environment)),
      },
      200,
    );
  });
  routes.openapi(diagnostic, async (c) => {
    const { runtime, diagnostics } = c.get("receiver");
    switch (c.req.valid("param").id) {
      case "storage":
        return c.json({ runtime, result: await diagnostics.storage() }, 200);
      case "storage-inventory":
        return c.json({ runtime, result: await diagnostics.inventory() }, 200);
      default:
        return c.json({ code: "not_found" as const }, 404);
    }
  });
  routes.all("*", (c) => c.json({ code: "not_found" }, 404));
  return routes;
}
