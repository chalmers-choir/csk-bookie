/** Choose an OS-assigned loopback port for a disposable child server. */
export async function freePort() {
  const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = listener.port;
  await listener.stop();
  return String(port);
}
