// Browser binaries are provided by the verification host.
export const chromePath = process.env["TONGUE_CHROME"] ?? (process.platform === "darwin"
  ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");

// Ask the OS for an available ephemeral port. Random low ports include
// browser-blocked services such as SIP on 5060 and 5061.
export async function studioPort() {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const port = probe.port;
  await probe.stop(true);
  if (!port) throw new Error("No loopback port available for Studio");
  return port;
}
