import type { PublicWeb } from "./routes";

export function publicWebConfig(origin: string | undefined, template: string): PublicWeb {
  if (!origin) throw new Error("APP_ORIGIN is required when serving web pages");
  return { template, origin };
}
