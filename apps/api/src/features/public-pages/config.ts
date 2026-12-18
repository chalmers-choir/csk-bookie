import type { PublicWeb } from "./routes";

/** Bookie's public origin from `BOOKIE_ORIGIN`. Undefined when unset, such as in local runs. */
export function readBookieOrigin(env: NodeJS.ProcessEnv) {
  if (!env.BOOKIE_ORIGIN) return undefined;

  const origin = new URL(env.BOOKIE_ORIGIN);
  if (!["http:", "https:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error("BOOKIE_ORIGIN must be an HTTP(S) origin without a path");
  }
  return origin.origin;
}

export function publicWebConfig(env: NodeJS.ProcessEnv, template: string): PublicWeb {
  const origin = readBookieOrigin(env);
  if (!origin) throw new Error("BOOKIE_ORIGIN is required when serving web pages");
  return { template, origin };
}
