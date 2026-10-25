// SHA-256 with Web Crypto: the same in Bun, browsers and Workers.

/** The SHA-256 of `text` (as UTF-8), in hex. */
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
