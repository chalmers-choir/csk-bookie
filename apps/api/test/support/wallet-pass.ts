import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "bun:test";

interface VerifiedWalletPass {
  serialNumber: string;
  barcodes: { format: string; message: string }[];
}

const passTypeIdentifier = "pass.example.test.bookie";
const teamIdentifier = "ABC1234567";

/** Use a temporary test certificate chain so package verification is independent of Apple credentials. */
export function createTestWalletSigner() {
  const directory = mkdtempSync(join(tmpdir(), "bookie-wallet-"));
  const run = (command: string, ...args: string[]) => {
    const result = Bun.spawnSync([command, ...args], { cwd: directory });
    if (!result.success) throw new Error(result.stderr.toString());
    const { buffer, byteOffset, byteLength } = result.stdout;
    return new Uint8Array(buffer, byteOffset, byteLength);
  };
  const close = () => rmSync(directory, { recursive: true, force: true });

  try {
    run(
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=Test WWDR",
      "-keyout",
      "wwdr-key.pem",
      "-out",
      "wwdr.pem",
    );
    run(
      "openssl",
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      `/CN=Test Wallet signer/UID=${passTypeIdentifier}/OU=${teamIdentifier}`,
      "-keyout",
      "signer-key.pem",
      "-out",
      "signer.csr",
    );
    run(
      "openssl",
      "x509",
      "-req",
      "-in",
      "signer.csr",
      "-CA",
      "wwdr.pem",
      "-CAkey",
      "wwdr-key.pem",
      "-set_serial",
      "1",
      "-days",
      "1",
      "-out",
      "signer.pem",
    );
  } catch (error) {
    close();
    throw error;
  }

  function verify(filename: string, content: Uint8Array): VerifiedWalletPass {
    writeFileSync(join(directory, filename), content);
    const manifest = run("unzip", "-p", filename, "manifest.json");
    writeFileSync(join(directory, "manifest.json"), manifest);
    writeFileSync(join(directory, "signature"), run("unzip", "-p", filename, "signature"));
    run(
      "openssl",
      "smime",
      "-verify",
      "-binary",
      "-inform",
      "DER",
      "-in",
      "signature",
      "-content",
      "manifest.json",
      "-CAfile",
      "wwdr.pem",
    );
    const hashes = JSON.parse(new TextDecoder().decode(manifest)) as Record<string, string>;
    expect(Object.keys(hashes)).toEqual(
      expect.arrayContaining(["icon.png", "icon@2x.png", "icon@3x.png", "pass.json"]),
    );
    for (const [file, hash] of Object.entries(hashes)) {
      expect(
        createHash("sha1")
          .update(run("unzip", "-p", filename, file))
          .digest("hex"),
      ).toBe(hash);
    }
    return JSON.parse(
      new TextDecoder().decode(run("unzip", "-p", filename, "pass.json")),
    ) as VerifiedWalletPass;
  }

  return {
    env: {
      TICKET_WALLET_PASS_TYPE_ID: passTypeIdentifier,
      TICKET_WALLET_TEAM_ID: teamIdentifier,
      TICKET_WALLET_SIGNER_CERT_FILE: join(directory, "signer.pem"),
      TICKET_WALLET_SIGNER_KEY_FILE: join(directory, "signer-key.pem"),
      TICKET_WALLET_WWDR_CERT_FILE: join(directory, "wwdr.pem"),
    },
    verify,
    close,
  };
}
