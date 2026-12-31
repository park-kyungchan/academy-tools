/**
 * Reverse proxy for the rehearsal houses (`invented` and `copy`).
 * Passes HTTP traffic and SSE streams unchanged over Unix sockets, forces `Cache-Control: no-store`,
 * handles `/trial/forget`, and injects a fixed top banner into HTML pages (failing closed with 503).
 */
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";
import { dayDelta } from "./house-shift.ts";

export interface FrontOptions {
  /** Unix socket this front listens on (mode 0600). */
  socket: string;
  /** Unix socket of the gang-a service behind this front. */
  service: string;
  /** Which rehearsal house this is. */
  kind: "invented" | "copy";
  /** Optional URL of the other rehearsal house for the right-hand link. */
  other?: string | undefined;
  /** Optional past lesson day (`YYYY-MM-DD`, only with `kind: "copy"`). */
  asIf?: string | undefined;
  /** Optional fixed clock shift in ms (whole number of days); computed from `asIf` vs Seoul today when omitted. */
  shiftMs?: number | undefined;
}

export interface Front {
  stop(): Promise<void>;
}

const DAY_MS = 86_400_000;
const MAX_HTML_BYTES = 1024 * 1024;
const FORGET_PATH = "/trial/forget";
const FORGET_BODY = "이 기기에 남은 연습 기록을 지웠습니다\n";
const NO_BAR_PLACE_BODY = "Practice banner cannot be placed on this page.\n";
const BAD_GATEWAY_BODY = "Bad Gateway\n";

const COPY: Record<FrontOptions["kind"], { text: string; link: string; bg: string; fg: string; phoneCss: string; fontPx: number }> = {
  invented: {
    text: "연습 화면 · 지어낸 학생들입니다",
    link: "실제 기록 사본으로",
    bg: "#3d4a63",
    fg: "#ffffff",
    fontPx: 13,
    phoneCss: "@media (max-width:699px){#trial-bar{font-size:11px;padding:0 8px;gap:8px}}",
  },
  copy: {
    text: "연습 화면 · 실제 기록의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다",
    link: "지어낸 학생으로",
    bg: "#f2b705",
    fg: "#1b1b1b",
    fontPx: 12,
    phoneCss: "@media (max-width:699px){html{--bar:48px}#trial-bar{min-height:48px;font-size:11px;line-height:1.2;padding:4px 8px;gap:8px}}",
  },
};

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
]);

const HEAD_END = /<\/head>/gi;
const BODY_OPEN = /<body(?:\s[^>]*)?>/gi;
const FIRST_SCRIPT = /<script(?:\s|>)/i;

const seoulDay = (ms: number): string => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(ms);

function resolveAsIfShift(o: FrontOptions): number | undefined {
  if (o.asIf === undefined) return undefined;
  if (o.kind !== "copy") throw new Error("as_if_only_copy");
  let shiftDays: number;
  try {
    shiftDays = dayDelta(o.asIf, seoulDay(Date.now()));
  } catch {
    throw new Error("invalid_as_if");
  }
  const shiftMs = o.shiftMs !== undefined ? o.shiftMs : shiftDays * DAY_MS;
  if (!Number.isSafeInteger(shiftMs) || shiftMs % DAY_MS !== 0) {
    throw new Error("invalid_clock_shift");
  }
  if (shiftMs > 0 || (o.shiftMs === undefined && shiftDays > 0)) {
    throw new Error("as_if_in_the_future");
  }
  return shiftMs === 0 ? 0 : shiftMs;
}

function asIfBarText(asIf: string): string {
  const [, m, d] = asIf.split("-").map(Number);
  return `연습 화면 · ${m}월 ${d}일 수업의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다`;
}

/**
 * Builds an inline script anchored to the SERVER's shifted timestamp at response time (`targetMs`),
 * so device clock skew does not affect the trial page's clock.
 */
function buildClockScript(targetMs: number): { script: string; scriptHash: string } {
  const script =
    `(()=>{const R=Date,o=${targetMs}-R.now(),n=()=>R.now()+o;` +
    `const D=new Proxy(R,{construct:(t,a,u)=>Reflect.construct(t,a.length?a:[n()],u),apply:()=>new R(n()).toString(),get:(t,p,r)=>p==="now"?n:Reflect.get(t,p,r)});` +
    `Object.defineProperty(globalThis,"Date",{value:D,writable:true,enumerable:false,configurable:true});` +
    `const P=Intl.DateTimeFormat.prototype,fd=Object.getOwnPropertyDescriptor(P,"format");` +
    `if(fd&&fd.get){const og=fd.get,c=new WeakMap();Object.defineProperty(P,"format",{configurable:true,enumerable:!!fd.enumerable,get(){let f=c.get(this);if(!f){const g=og.call(this);f=d=>d===undefined?g(n()):g(d);c.set(this,f);}return f;}});}` +
    `const op=P.formatToParts;if(typeof op==="function"){Object.defineProperty(P,"formatToParts",{configurable:true,writable:true,value(d){return d===undefined?op.call(this,n()):op.call(this,d);}});}})();`;
  const scriptHash = `'sha256-${createHash("sha256").update(script).digest("base64")}'`;
  return { script, scriptHash };
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function checkOtherUrl(other: string): string {
  if (other.startsWith("/") && !other.startsWith("//")) return other;
  const parsed = new URL(other);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`unsupported other URL protocol: ${parsed.protocol}`);
  }
  return other;
}

function buildBanner(kind: FrontOptions["kind"], other?: string, asIf?: string): { style: string; styleHash: string; markup: string } {
  const spec = COPY[kind];
  const text = kind === "copy" && asIf !== undefined ? asIfBarText(asIf) : spec.text;
  const style =
    `html{--bar:32px}` +
    `#trial-bar{position:fixed;top:0;left:0;right:0;z-index:2147483647;box-sizing:border-box;min-height:32px;margin:0;padding:0 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:${spec.bg};color:${spec.fg};font:600 ${spec.fontPx}px/1.25 "IBM Plex Sans KR","Malgun Gothic",system-ui,sans-serif}` +
    `#trial-bar span{min-width:0}` +
    `#trial-bar a{color:inherit;text-decoration:underline;white-space:nowrap;flex:none}` +
    `#trial-bar a:focus-visible{outline:2px solid currentColor;outline-offset:2px}` +
    spec.phoneCss;
  const styleHash = `'sha256-${createHash("sha256").update(style).digest("base64")}'`;
  const link = other === undefined ? "" : `<a href="${escapeHtml(checkOtherUrl(other))}">${spec.link}</a>`;
  const markup = `<div id="trial-bar" role="note" aria-label="${text}"><span>${text}</span>${link}</div>`;
  return { style, styleHash, markup };
}

function injectBanner(html: string, style: string, markup: string, script?: string): string | null {
  const headMatches = [...html.matchAll(HEAD_END)];
  const bodyMatches = [...html.matchAll(BODY_OPEN)];
  if (headMatches.length !== 1 || bodyMatches.length !== 1) return null;
  const headAt = headMatches[0]!.index;
  const bodyMatch = bodyMatches[0]!;
  const bodyEnd = bodyMatch.index + bodyMatch[0].length;
  if (headAt === undefined || bodyMatch.index < headAt) return null;
  const scriptTag = script === undefined ? "" : `<script>${script}</script>`;
  const firstScriptAt = script === undefined ? -1 : html.slice(0, headAt).search(FIRST_SCRIPT);
  // Build from the end backward so earlier indices stay valid.
  if (firstScriptAt >= 0) {
    return (
      html.slice(0, firstScriptAt) +
      scriptTag +
      html.slice(firstScriptAt, headAt) +
      `<style>${style}</style>` +
      html.slice(headAt, bodyEnd) +
      markup +
      html.slice(bodyEnd)
    );
  }
  return (
    html.slice(0, headAt) +
    scriptTag +
    `<style>${style}</style>` +
    html.slice(headAt, bodyEnd) +
    markup +
    html.slice(bodyEnd)
  );
}

function copyHeaders(source: IncomingHttpHeaders, strip?: ReadonlySet<string>): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  const conn = typeof source.connection === "string"
    ? source.connection.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : [];
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower) || conn.includes(lower) || strip?.has(lower)) continue;
    out[lower] = value;
  }
  return out;
}

function addCspHash(csp: string, directive: "style-src" | "script-src", hash: string): string {
  const re = new RegExp(`^${directive}(?:\\s|$)`, "i");
  return csp
    .split(";")
    .map((part) => {
      const trimmed = part.trim();
      if (!re.test(trimmed)) return trimmed;
      return trimmed.split(/\s+/).includes(hash) ? trimmed : `${trimmed} ${hash}`;
    })
    .filter(Boolean)
    .join("; ");
}

function patchCspHeader(
  headers: OutgoingHttpHeaders,
  raw: string | string[] | undefined,
  styleHash: string,
  scriptHash?: string,
): void {
  const patch = (csp: string): string => {
    const withStyle = addCspHash(csp, "style-src", styleHash);
    return scriptHash === undefined ? withStyle : addCspHash(withStyle, "script-src", scriptHash);
  };
  if (typeof raw === "string") {
    headers["content-security-policy"] = patch(raw);
  } else if (Array.isArray(raw)) {
    headers["content-security-policy"] = raw.map(patch).join(", ");
  }
}

function isHtmlType(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return false;
  const media = raw.split(";", 1)[0]?.trim().toLowerCase();
  return media === "text/html" || media === "application/xhtml+xml";
}

function pathnameOf(rawUrl: string): string {
  try {
    return new URL(rawUrl, "http://front").pathname;
  } catch {
    return rawUrl.split("?", 1)[0] ?? "/";
  }
}

function isHtmlCandidate(method: string, pathname: string): boolean {
  return (method === "GET" || method === "HEAD") && (pathname === "/" || pathname.endsWith(".html"));
}

const HTML_REQ_STRIP = new Set(["if-none-match", "if-modified-since", "accept-encoding"]);

function sendText(res: import("node:http").ServerResponse, status: number, body: string, headOnly = false, extra?: OutgoingHttpHeaders): void {
  const bytes = Buffer.from(body, "utf8");
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": String(bytes.byteLength),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extra,
  });
  res.end(headOnly ? undefined : bytes);
}

async function freeSocket(path: string): Promise<void> {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return;
  }
  if (!st.isSocket()) throw new Error(`${path} is no socket`);
  const alive = await new Promise<boolean>((resolve) => {
    const c = connect(path, () => { c.destroy(); resolve(true); });
    c.on("error", () => resolve(false));
  });
  if (alive) throw new Error(`another process answers on ${path}`);
  unlinkSync(path);
}

export async function startFront(o: FrontOptions): Promise<Front> {
  const shiftMs = resolveAsIfShift(o);
  const banner = buildBanner(o.kind, o.other, o.asIf);
  await freeSocket(o.socket);

  const sockets = new Set<Socket>();
  const server = createServer((req, res) => {
    const method = req.method ?? "GET";
    const rawUrl = req.url ?? "/";
    const pathname = pathnameOf(rawUrl);

    if (pathname === FORGET_PATH) {
      if (method === "GET" || method === "HEAD" || method === "POST") {
        req.resume();
        sendText(res, 200, FORGET_BODY, method === "HEAD", { "clear-site-data": '"cache", "storage"' });
        return;
      }
      req.resume();
      sendText(res, 405, "Method Not Allowed\n", false, { allow: "GET, HEAD, POST" });
      return;
    }

    const htmlCandidate = isHtmlCandidate(method, pathname);
    const reqHeaders = copyHeaders(req.headers, htmlCandidate ? HTML_REQ_STRIP : undefined);
    // Fetch GET upstream for HEAD on HTML pages so missing banner slots still fail closed with 503.
    const upstreamMethod = htmlCandidate && method === "HEAD" ? "GET" : method;

    const upstream = request(
      { socketPath: o.service, method: upstreamMethod, path: rawUrl, headers: reqHeaders },
      (upRes) => {
        const resHeaders = copyHeaders(upRes.headers);
        resHeaders["cache-control"] = "no-store";

        if (htmlCandidate && isHtmlType(upRes.headers["content-type"])) {
          if (upRes.headers["content-encoding"] !== undefined) {
            upRes.resume();
            sendText(res, 503, NO_BAR_PLACE_BODY, method === "HEAD");
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          let aborted = false;
          upRes.on("data", (chunk: Buffer) => {
            if (aborted) return;
            total += chunk.byteLength;
            if (total > MAX_HTML_BYTES) {
              aborted = true;
              upRes.destroy();
              if (!res.headersSent) sendText(res, 503, NO_BAR_PLACE_BODY, method === "HEAD");
              return;
            }
            chunks.push(chunk);
          });
          upRes.on("error", () => {
            if (aborted) return;
            aborted = true;
            if (!res.headersSent) sendText(res, 502, BAD_GATEWAY_BODY, method === "HEAD");
            else res.destroy();
          });
          upRes.on("end", () => {
            if (aborted) return;
            const html = Buffer.concat(chunks).toString("utf8");
            const clock = shiftMs === undefined ? undefined : buildClockScript(Date.now() + shiftMs);
            const injected = injectBanner(html, banner.style, banner.markup, clock?.script);
            if (injected === null) {
              sendText(res, 503, NO_BAR_PLACE_BODY, method === "HEAD");
              return;
            }
            const body = Buffer.from(injected, "utf8");
            delete resHeaders["etag"];
            delete resHeaders["content-md5"];
            resHeaders["content-length"] = String(body.byteLength);
            patchCspHeader(resHeaders, upRes.headers["content-security-policy"], banner.styleHash, clock?.scriptHash);
            res.writeHead(upRes.statusCode ?? 502, resHeaders);
            res.end(method === "HEAD" ? undefined : body);
          });
          return;
        }

        // Stream non-HTML responses (including SSE) immediately without buffering.
        res.writeHead(upRes.statusCode ?? 502, resHeaders);
        res.flushHeaders();
        upRes.pipe(res);
        const drop = (): void => { if (!res.destroyed) res.destroy(); };
        upRes.on("error", drop);
        upRes.on("aborted", drop);
      },
    );

    upstream.on("error", () => {
      if (!res.headersSent) sendText(res, 502, BAD_GATEWAY_BODY, method === "HEAD");
      else if (!res.destroyed) res.destroy();
    });
    req.on("error", () => { upstream.destroy(); });
    res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });

    req.pipe(upstream);
  });

  // SSE streams stay open for long periods.
  server.requestTimeout = 0;
  server.timeout = 0;
  server.on("connection", (sock) => {
    sockets.add(sock);
    sock.on("close", () => { sockets.delete(sock); });
  });

  const mask = process.umask(0o177);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(o.socket, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } finally {
    process.umask(mask);
  }
  chmodSync(o.socket, 0o600);

  let stopped = false;
  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const sock of sockets) sock.destroy();
      });
      try {
        unlinkSync(o.socket);
      } catch {
        // Already removed.
      }
    },
  };
}
