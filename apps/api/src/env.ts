type Env = Record<string, string | undefined>;

/** Names used before the shared application contract, by the name that replaced them. */
const formerNames = {
  APP_ORIGIN: "BOOKIE_ORIGIN",
  PORT: "API_PORT",
  OIDC_ISSUER: "BOOKIE_HUB_ISSUER",
  OIDC_CLIENT_ID: "BOOKIE_HUB_CLIENT_ID",
  OIDC_CLIENT_SECRET: "BOOKIE_HUB_CLIENT_SECRET",
  SMTP_HOST: "SMTP_SERVER",
  SMTP_FROM: "TICKET_MAIL_FROM",
};

/**
 * The environment with settings under their current names. A former name counts only while the
 * current one is empty. Remove this once every deployed stack uses the current names.
 */
export function readEnv(source: Env): Env {
  const env = { ...source };
  // Stacks from before EMAIL_MODE sent email as soon as SMTP was configured.
  if (!env.EMAIL_MODE && !env.SMTP_HOST && env.SMTP_SERVER) env.EMAIL_MODE = "smtp";
  for (const [name, former] of Object.entries(formerNames)) env[name] ||= env[former];
  return env;
}
