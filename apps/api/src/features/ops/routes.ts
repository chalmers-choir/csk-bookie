import { TokenVerificationError } from "@chalmers-choir/api";
import {
  describeDiagnostics,
  type ReadDiagnosticDescriptor,
} from "@chalmers-choir/maintenance/diagnostics";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import {
  readRemoteCommandRequest,
  RemoteCommandRejection,
} from "@chalmers-choir/maintenance/commands";
import { storageCleanupId, storageCleanupScope, type OpsReceiver } from "./receiver";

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
const commandCatalogSchema = z.object({
  runtime,
  commands: z.array(
    z.object({
      id: z.literal(storageCleanupId),
      group: z.string(),
      label: z.string(),
      effect: z.literal("write"),
      change: z.string(),
      destructive: z.literal(true),
      environments: z.array(z.enum(environments)),
      parameters: z.array(z.string()).max(0),
      metricKeys: z.array(z.enum(["deleted", "failed"])),
    }),
  ),
});
const commandRequestSchema = z.strictObject({
  requestId: z.uuid(),
  expectedVersion: z.string(),
  actorId: z.string().regex(/^github:[1-9][0-9]{0,19}$/),
});
const executionBase = z.object({
  runtime,
  commandId: z.literal(storageCleanupId),
  requestId: z.uuid(),
  startedAt: z.string(),
  reportedAt: z.string(),
});
const executionSchema = z.union([
  executionBase.extend({
    outcome: z.enum(["succeeded", "partial", "failed"]),
    values: z.object({
      deleted: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
  }),
  executionBase.extend({ outcome: z.literal("unknown") }),
]);
const commandRejectionSchema = z.object({
  code: z.enum([
    "invalid-request",
    "not-found",
    "version-mismatch",
    "request-conflict",
    "busy",
    "capacity",
    "audit-unavailable",
  ]),
});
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

const maintenance = createRoute({
  method: "get",
  path: "/maintenance",
  operationId: "getOpsMaintenance",
  summary: "Machine bearer only: list explicitly registered remote maintenance commands",
  security,
  responses: {
    200: response("Remote command catalogue", commandCatalogSchema),
    ...failures,
  },
});
const cleanupPath = "/maintenance/storage-cleanup";
const storageCleanup = createRoute({
  method: "post",
  path: cleanupPath,
  operationId: "runOpsStorageCleanup",
  summary:
    "Machine bearer required with the exact storage-cleanup scope; execute one bounded managed-file cleanup",
  security: [{ opsStorageCleanupBearer: [] }],
  request: {
    body: { required: true, content: { "application/json": { schema: commandRequestSchema } } },
  },
  responses: {
    200: response("Command outcome; unknown is not safe to retry automatically", executionSchema),
    ...failures,
    400: response("Invalid command request", commandRejectionSchema),
    404: response("Command unavailable", commandRejectionSchema),
    409: response("Version mismatch, conflict or command busy", commandRejectionSchema),
    503: response(
      "Hub verification, diagnostics or execution unavailable",
      z.union([errorSchema, commandRejectionSchema]),
    ),
  },
});

export function opsRoutes(receiver?: OpsReceiver) {
  const routes = new OpenAPIHono<{ Variables: { receiver: OpsReceiver; serviceId: string } }>();
  routes.openAPIRegistry.registerComponent("securitySchemes", "opsServiceBearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description:
      "Hub machine access token with api:csk-bookie.diagnostics.read for this Bookie origin.",
  });
  routes.openAPIRegistry.registerComponent("securitySchemes", "opsStorageCleanupBearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description: `Hub machine access token with ${storageCleanupScope} for this Bookie origin.`,
  });
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!receiver) return c.json({ code: "diagnostics_disabled" }, 503);
    const cleanup = c.req.path === "/api/ops" + cleanupPath;
    if (c.req.method !== "GET" && !(cleanup && c.req.method === "POST")) {
      c.header("Allow", cleanup ? "POST" : "GET");
      return c.json({ code: "method_not_allowed" }, 405);
    }
    try {
      const verify =
        cleanup && c.req.method === "POST" ? receiver.verifyStorageCleanup : receiver.verify;
      const { clientId } = await verify(c.req.header("Authorization") ?? null);
      c.set("serviceId", clientId);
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
  routes.openapi(maintenance, (c) => {
    return c.json(commandCatalogSchema.parse(c.get("receiver").maintenance.catalog()), 200);
  });
  // Register the contract separately: the shared streaming reader enforces its size/time limits
  // before body parsing; an OpenAPI JSON validator would buffer the body before those limits.
  routes.openAPIRegistry.registerPath(storageCleanup);
  routes.post(cleanupPath, async (c) => {
    try {
      const input = await readRemoteCommandRequest(c.req.raw);
      const result = await c
        .get("receiver")
        .maintenance.execute(storageCleanupId, input, c.get("serviceId"));
      return c.json(result, 200);
    } catch (error) {
      if (error instanceof RemoteCommandRejection)
        return c.json({ code: error.reason }, error.status);
      throw error;
    }
  });
  routes.all("*", (c) => c.json({ code: "not_found" }, 404));
  return routes;
}
