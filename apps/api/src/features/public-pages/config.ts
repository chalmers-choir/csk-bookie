import type { PublicWeb } from "./routes";

/**
 * Bookie's public origin: `BOOKIE_ORIGIN`, or the hostname Vercel supplies. Undefined when
 * neither is set, such as in local runs.
 */
export function readBookieOrigin(env: NodeJS.ProcessEnv) {
  const preview = env.VERCEL_ENV === "preview";
  const vercelHost = preview ? env.VERCEL_URL : env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
  const configuredOrigin = env.BOOKIE_ORIGIN || (vercelHost && `https://${vercelHost}`);
  if (!configuredOrigin) return undefined;

  const origin = new URL(configuredOrigin);
  if (!["http:", "https:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error("BOOKIE_ORIGIN must be an HTTP(S) origin without a path");
  }
  return origin.origin;
}

export function publicWebConfig(env: NodeJS.ProcessEnv, template: string): PublicWeb {
  const origin = readBookieOrigin(env);
  if (!origin) throw new Error("BOOKIE_ORIGIN is required when serving web pages");
  return { template, origin, noindex: env.VERCEL_ENV === "preview" };
}
