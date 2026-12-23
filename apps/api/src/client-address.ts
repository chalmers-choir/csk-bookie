import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Context } from "hono";

/** Caddy replaces X-Forwarded-For with one address. The API also shares a
 * database network, so only accept that header from the configured web peer.
 * Resolve on sign-in because Docker can replace web without restarting api. */
export async function clientAddress(c: Context, webProxy?: string) {
  const server = c.env as { requestIP?: (request: Request) => { address: string } | null };
  const peer = server?.requestIP?.(c.req.raw)?.address?.replace(/^::ffff:/i, "");
  if (!peer) return "unknown";
  const forwarded = c.req.header("x-forwarded-for");
  if (!webProxy || !forwarded || !isIP(forwarded)) return peer;

  try {
    const addresses = await lookup(webProxy, { all: true });
    if (addresses.some(({ address }) => address === peer)) return forwarded;
  } catch {
    // Keep limiting by socket address while service discovery is unavailable.
  }
  return peer;
}
