/**
 * Who may speak. The socket belongs to this account, and the only one that hands anything to it is `tailscale serve`,
 * which strips a login header that came from outside and puts its own in. So the header is believed, but only
 * here and only once: nothing behind this file looks at it.
 */
const LOGIN = "tailscale-user-login", FUNNEL = "tailscale-funnel-request";
export interface GateSettings { origin: string; logins: Readonly<Record<string, string>> }

/** The key of the teacher this request comes from, or null: then the answer is 403 and says nothing else. */
export function teacherOf(req: Request, s: GateSettings): string | null {
  const login = req.headers.get(LOGIN)?.toLowerCase();
  if (login === undefined || req.headers.has(FUNNEL) || !Object.hasOwn(s.logins, login)) return null;
  // Writes need the page's own origin. A read cannot be seen by another page, but no other page may even ask.
  if (req.method !== "GET" && req.headers.get("origin") !== s.origin) return null;
  const site = req.headers.get("sec-fetch-site");
  if (new URL(req.url).pathname.startsWith("/api/") && site !== null && site !== "same-origin" && site !== "none") return null;
  return s.logins[login]!;
}

/** The page may load, ask and draw only what comes from this address. */
const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob: data:", "font-src 'self'", "media-src 'self' blob:", "connect-src 'self'",
  "worker-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");
export const HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": POLICY, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(self), microphone=(self), screen-wake-lock=(self), payment=(), usb=()", "cache-control": "no-store",
};

export class TooLarge extends Error {}
/** Reads no more than it may: a length that is not given, or a lie, does not help. */
export async function bodyOf(req: Request, most: number): Promise<Buffer> {
  if (Number(req.headers.get("content-length") ?? 0) > most) throw new TooLarge();
  const parts: Uint8Array[] = [];
  let n = 0;
  if (req.body) for await (const part of req.body as unknown as AsyncIterable<Uint8Array>) {
    if ((n += part.byteLength) > most) throw new TooLarge();
    parts.push(part);
  }
  return Buffer.concat(parts);
}
