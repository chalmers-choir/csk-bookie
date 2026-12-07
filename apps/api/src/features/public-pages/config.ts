import type { PublicWeb } from "./routes";

export function publicWebConfig(env: NodeJS.ProcessEnv, template: string): PublicWeb {
  const preview = env.VERCEL_ENV === "preview";
  const vercelHost = preview ? env.VERCEL_URL : env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
  const configuredOrigin = env.BOOKIE_ORIGIN || (vercelHost && `https://${vercelHost}`);
  if (!configuredOrigin) throw new Error("BOOKIE_ORIGIN is required when serving web pages");

  const origin = new URL(configuredOrigin);
  if (!["http:", "https:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error("BOOKIE_ORIGIN must be an HTTP(S) origin without a path");
  }
  return { template, origin: origin.origin, noindex: preview };
}
