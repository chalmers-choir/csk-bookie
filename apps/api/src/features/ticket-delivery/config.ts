import { readFileSync } from "node:fs";
import type { TicketMailSettings } from "./email";
import { createWalletPassSigner } from "./wallet-pass";

/**
 * Read the Ticket mail settings. Without `SMTP_URL` the API queues deliveries but sends nothing,
 * so a later start with mail configured sends the backlog.
 */
export function readTicketMailConfig(
  env: Record<string, string | undefined>,
): (TicketMailSettings & { smtpUrl: string }) | null {
  const smtpUrl = env.SMTP_URL?.trim();
  if (!smtpUrl) return null;
  const from = env.TICKET_MAIL_FROM?.trim();
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();
  if (!from || !supportEmail) {
    throw new Error("TICKET_MAIL_FROM and TICKET_SUPPORT_EMAIL are required with SMTP_URL");
  }
  const passTypeIdentifier = env.TICKET_WALLET_PASS_TYPE_ID?.trim();
  const teamIdentifier = env.TICKET_WALLET_TEAM_ID?.trim();
  const signerCertFile = env.TICKET_WALLET_SIGNER_CERT_FILE?.trim();
  const signerKeyFile = env.TICKET_WALLET_SIGNER_KEY_FILE?.trim();
  const wwdrFile = env.TICKET_WALLET_WWDR_CERT_FILE?.trim();
  const signerKeyPassphrase = env.TICKET_WALLET_SIGNER_KEY_PASSPHRASE;
  if (
    !(
      passTypeIdentifier ||
      teamIdentifier ||
      signerCertFile ||
      signerKeyFile ||
      wwdrFile ||
      signerKeyPassphrase
    )
  ) {
    return { smtpUrl, from, supportEmail };
  }
  if (!passTypeIdentifier || !teamIdentifier || !signerCertFile || !signerKeyFile || !wwdrFile) {
    throw new Error("Configure all five required TICKET_WALLET settings to enable Wallet passes");
  }
  const signWalletPass = createWalletPassSigner(
    { passTypeIdentifier, teamIdentifier },
    {
      signerCert: readFileSync(signerCertFile, "utf8"),
      signerKey: readFileSync(signerKeyFile, "utf8"),
      wwdr: readFileSync(wwdrFile, "utf8"),
      signerKeyPassphrase,
    },
  );
  return { smtpUrl, from, supportEmail, signWalletPass };
}
