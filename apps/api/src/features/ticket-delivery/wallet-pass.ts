import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { PKPass } from "passkit-generator";
import { formatEventStart, type TicketDeliveryContent, ticketCopy } from "./copy";
import icon from "./wallet/icon.png" with { type: "file" };
import icon2x from "./wallet/icon@2x.png" with { type: "file" };
import icon3x from "./wallet/icon@3x.png" with { type: "file" };

export function createWalletPassSigner(
  identity: { passTypeIdentifier: string; teamIdentifier: string },
  certificates: {
    signerCert: string;
    signerKey: string;
    wwdr: string;
    signerKeyPassphrase?: string;
  },
) {
  const signer = new X509Certificate(certificates.signerCert);
  const intermediate = new X509Certificate(certificates.wwdr);
  const privateKey = createPrivateKey({
    key: certificates.signerKey,
    passphrase: certificates.signerKeyPassphrase,
  });
  const subject = signer.subject.split("\n");
  if (
    !subject.includes(`UID=${identity.passTypeIdentifier}`) ||
    !subject.includes(`OU=${identity.teamIdentifier}`)
  ) {
    throw new Error("Wallet pass type and team IDs must match the signing certificate");
  }
  if (privateKey.asymmetricKeyType !== "rsa" || !signer.checkPrivateKey(privateKey)) {
    throw new Error("Wallet signing key must be an RSA key matching the signing certificate");
  }
  if (!signer.checkIssued(intermediate) || !signer.verify(intermediate.publicKey)) {
    throw new Error("Wallet WWDR certificate must match the signing certificate issuer");
  }

  const icons = {
    "icon.png": readFileSync(new URL(icon, import.meta.url)),
    "icon@2x.png": readFileSync(new URL(icon2x, import.meta.url)),
    "icon@3x.png": readFileSync(new URL(icon3x, import.meta.url)),
  };

  return (content: TicketDeliveryContent, ticket: TicketDeliveryContent["tickets"][number]) => {
    const copy = ticketCopy(content.locale);
    const label = copy.ticketLabel(ticket.number, content.tickets.length);
    const pass = new PKPass(icons, certificates, {
      ...identity,
      formatVersion: 1,
      organizationName: "Chalmers Sångkör",
      logoText: "CSK Bookie",
      description: `${label} · ${content.event.title}`,
      serialNumber: ticket.id,
    });
    pass.type = "eventTicket";
    pass.headerFields.push({ key: "ticket", value: label });
    pass.primaryFields.push({ key: "event", value: content.event.title });
    pass.secondaryFields.push({ key: "venue", label: copy.where, value: content.event.venue });
    pass.auxiliaryFields.push({ key: "start", label: copy.when, value: formatEventStart(content) });
    pass.setBarcodes({
      format: "PKBarcodeFormatQR",
      message: ticket.scanCode,
      messageEncoding: "utf-8",
    });
    const bytes = pass.getAsBuffer();
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  };
}
