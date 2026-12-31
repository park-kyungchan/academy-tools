import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TODAY } from "../../contract/invented/class.ts";
import { House, LOGIN, ORIGIN } from "../../service/tests/house.ts";
import { startFront, type Front, type FrontOptions } from "../front.ts";

const INVENTED_TEXT = "연습 화면 · 지어낸 학생들입니다";
const COPY_TEXT = "연습 화면 · 실제 기록의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다";
const TO_COPY = "실제 기록 사본으로";
const TO_INVENTED = "지어낸 학생으로";
const FORGET_TEXT = "이 기기에 남은 연습 기록을 지웠습니다";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-front-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const screenHtml = (): string =>
  readFileSync(join(import.meta.dir, "../../screen/index.html"), "utf8")
    .replace("<!--head-->", '<link rel="stylesheet" href="look.css">')
    .replace("<!--scripts-->", '<script type="module" src="page.js"></script>');

async function houseWithPage(html: string): Promise<House> {
  const h = new House();
  const pageDir = join(h.dir, "page");
  mkdirSync(pageDir, { recursive: true });
  writeFileSync(join(pageDir, "index.html"), html);
  writeFileSync(join(pageDir, "app.js"), "console.log('ok');");
  h.settings.page = pageDir;
  await h.open();
  cleanups.push(() => h.close());
  return h;
}

async function openFront(o: FrontOptions): Promise<Front> {
  const f = await startFront(o);
  cleanups.push(() => f.stop());
  return f;
}

const ask = (socket: string, path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> =>
  fetch(`http://gang-a${path}`, {
    unix: socket,
    method: o.method ?? (o.body === undefined ? "GET" : "POST"),
    headers: { "tailscale-user-login": LOGIN, origin: ORIGIN, ...o.headers },
    ...(o.body === undefined ? {} : { body: o.body }),
  } as RequestInit);

const readRaw = (socket: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> =>
  new Promise((resolve, reject) => {
    const req = request({ socketPath: socket, path, headers: { host: "gang-a", ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });

const styleHash = (html: string): string => {
  const match = /<style>([\s\S]*?)<\/style>/i.exec(html);
  expect(match).not.toBeNull();
  return `'sha256-${createHash("sha256").update(match![1]!).digest("base64")}'`;
};

test("page, API, static file, and SSE stream all answer with Cache-Control: no-store and 0600 socket", async () => {
  const h = await houseWithPage(screenHtml());
  const dir = tempDir();
  const socket = join(dir, "front.sock");
  await openFront({ socket, service: h.settings.socket, kind: "invented" });

  expect(statSync(socket).mode & 0o777).toBe(0o600);

  const page = await ask(socket, "/");
  expect(page.status).toBe(200);
  expect(page.headers.get("cache-control")).toBe("no-store");
  await page.text();

  // A cached page file (service answers `no-cache` + etag) must also be `no-store`.
  const asset = await ask(socket, "/app.js");
  expect(asset.status).toBe(200);
  expect(asset.headers.get("cache-control")).toBe("no-store");
  expect(await asset.text()).toBe("console.log('ok');");

  // API GET and PUT body/method pass through unchanged with `no-store`.
  const api = await ask(socket, `/api/board?day=${TODAY}&part=1`);
  expect(api.status).toBe(200);
  expect(api.headers.get("cache-control")).toBe("no-store");
  await api.json();

  const updated = await ask(socket, "/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ language: "ko", scene: "flat" }),
  });
  expect(updated.status).toBe(200);
  expect(updated.headers.get("cache-control")).toBe("no-store");
  expect(await updated.json()).toMatchObject({ language: "ko", scene: "flat" });

  // Stream response has `no-store`.
  const stream = await ask(socket, `/api/events?day=${TODAY}&part=1`);
  expect(stream.status).toBe(200);
  expect(stream.headers.get("cache-control")).toBe("no-store");
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  await stream.body?.cancel();
});

test("replaces upstream immutable cache-control with no-store", async () => {
  const dir = tempDir();
  const svc = join(dir, "svc.sock");
  const frontSock = join(dir, "front.sock");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "private, max-age=31536000, immutable" });
    res.end("img");
  });
  await new Promise<void>((r) => server.listen(svc, r));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));

  await openFront({ socket: frontSock, service: svc, kind: "copy" });
  const r = await readRaw(frontSock, "/api/photo/fake");
  expect(r.status).toBe(200);
  expect(r.headers["cache-control"]).toBe("no-store");
  expect(r.body).toBe("img");
});

test("an event arrives before the SSE stream ends", async () => {
  const h = await houseWithPage(screenHtml());
  const dir = tempDir();
  const socket = join(dir, "front.sock");
  await openFront({ socket, service: h.settings.socket, kind: "invented" });

  const got = await new Promise<string>((resolve, reject) => {
    let text = "";
    let ended = false;
    const req = request(
      { socketPath: socket, path: `/api/events?day=${TODAY}&part=1`, headers: { host: "gang-a", "tailscale-user-login": LOGIN } },
      (res) => {
        res.on("end", () => { ended = true; });
        res.on("data", (chunk: Buffer) => {
          text += chunk.toString("utf8");
          if (text.includes('"is":"board"')) {
            const beforeEnd = !ended;
            req.destroy();
            if (beforeEnd) resolve(text);
            else reject(new Error("stream ended before event arrived"));
          }
        });
        res.on("error", () => {});
      },
    );
    req.on("error", (e) => { if (!text.includes('"is":"board"')) reject(e); });
    req.setTimeout(5000, () => { req.destroy(); reject(new Error("timed out waiting for SSE event")); });
    req.end();
  });

  expect(got).toContain("data:");
  expect(got).toContain('"is":"board"');
});

test("invented and copy bars render exact texts, colours, --bar, link, and minimal CSP", async () => {
  const h = await houseWithPage(screenHtml());
  const dir = tempDir();

  // Invented with link to copy.
  const s1 = join(dir, "invented.sock");
  await openFront({ socket: s1, service: h.settings.socket, kind: "invented", other: "https://copy.example.invalid/" });
  const r1 = await ask(s1, "/");
  expect(r1.status).toBe(200);
  const html1 = await r1.text();
  expect(html1).toContain(INVENTED_TEXT);
  expect(html1).not.toContain(COPY_TEXT);
  expect(html1).toContain(`href="https://copy.example.invalid/"`);
  expect(html1).toContain(TO_COPY);
  expect(html1).toContain("#3d4a63");
  expect(html1).toContain("--bar:32px");
  expect(html1).not.toMatch(/<script[^>]*>(?!<\/script>)/i);
  const csp1 = r1.headers.get("content-security-policy") ?? "";
  expect(csp1).toContain(`style-src 'self' ${styleHash(html1)}`);
  expect(csp1).toContain("script-src 'self'");
  expect(csp1).not.toContain("unsafe-inline");
  expect(csp1).not.toContain("unsafe-hashes");

  // Copy with link to invented.
  const s2 = join(dir, "copy.sock");
  await openFront({ socket: s2, service: h.settings.socket, kind: "copy", other: "https://invented.example.invalid/" });
  const r2 = await ask(s2, "/index.html");
  expect(r2.status).toBe(200);
  const html2 = await r2.text();
  expect(html2).toContain(COPY_TEXT);
  expect(html2).not.toContain(INVENTED_TEXT);
  expect(html2).toContain(`href="https://invented.example.invalid/"`);
  expect(html2).toContain(TO_INVENTED);
  expect(html2).toContain("#f2b705");
  expect(html2).toContain("#1b1b1b");
  expect(html2).toContain("--bar:32px");
  expect(r2.headers.get("content-security-policy") ?? "").toContain(`style-src 'self' ${styleHash(html2)}`);

  // Without `other`, no link is rendered.
  const s3 = join(dir, "solo.sock");
  await openFront({ socket: s3, service: h.settings.socket, kind: "invented" });
  const html3 = await (await ask(s3, "/")).text();
  expect(html3).toContain(INVENTED_TEXT);
  expect(html3).not.toContain("<a ");
  expect(html3).not.toContain(TO_COPY);

  // Even with a stale If-None-Match header, HTML is served with the bar rather than 304.
  const etag = (await readRaw(h.settings.socket, "/", { "tailscale-user-login": LOGIN })).headers["etag"];
  expect(typeof etag).toBe("string");
  const r4 = await ask(s1, "/", { headers: { "if-none-match": etag as string } });
  expect(r4.status).toBe(200);
  expect(await r4.text()).toContain(INVENTED_TEXT);
});

test("login header passes through unchanged and front adds none", async () => {
  const dir = tempDir();
  const svc = join(dir, "echo.sock");
  const frontSock = join(dir, "front.sock");
  const server = createServer((req, res) => {
    const tailscale = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith("tailscale-")));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(tailscale));
  });
  await new Promise<void>((r) => server.listen(svc, r));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));

  await openFront({ socket: frontSock, service: svc, kind: "invented" });

  const withLogin = await readRaw(frontSock, "/api/health", { "tailscale-user-login": "Teacher@Example.INVALID", "tailscale-user-name": "Test" });
  expect(withLogin.status).toBe(200);
  expect(JSON.parse(withLogin.body)).toEqual({
    "tailscale-user-login": "Teacher@Example.INVALID",
    "tailscale-user-name": "Test",
  });

  const withoutLogin = await readRaw(frontSock, "/api/health");
  expect(withoutLogin.status).toBe(200);
  expect(JSON.parse(withoutLogin.body)).toEqual({});

  // Real service rejects missing login with 403, proving the front adds none.
  const h = await houseWithPage(screenHtml());
  const frontReal = join(dir, "front-real.sock");
  await openFront({ socket: frontReal, service: h.settings.socket, kind: "invented" });
  const denied = await readRaw(frontReal, "/api/health");
  expect(denied.status).toBe(403);
  expect(denied.headers["cache-control"]).toBe("no-store");
});

test("answers 502 with no-store while the service is away", async () => {
  const dir = tempDir();
  const socket = join(dir, "front.sock");
  await openFront({ socket, service: join(dir, "missing.sock"), kind: "copy" });

  const r = await ask(socket, "/");
  expect(r.status).toBe(502);
  expect(r.headers.get("cache-control")).toBe("no-store");
  await r.text();
});

test("/trial/forget clears cache and storage with the exact Korean sentence", async () => {
  const h = await houseWithPage(screenHtml());
  const dir = tempDir();
  const socket = join(dir, "front.sock");
  await openFront({ socket, service: h.settings.socket, kind: "copy" });

  // Works even without a login header and never hits the service.
  const r = await readRaw(socket, "/trial/forget");
  expect(r.status).toBe(200);
  expect(r.headers["clear-site-data"]).toBe('"cache", "storage"');
  expect(r.headers["cache-control"]).toBe("no-store");
  expect(r.body.trim()).toBe(FORGET_TEXT);
});

test("answers 503 with one line when the page has no place for the bar", async () => {
  const h = await houseWithPage("<!doctype html><title>Gang-A</title>");
  const dir = tempDir();
  const socket = join(dir, "front.sock");
  await openFront({ socket, service: h.settings.socket, kind: "copy" });

  const r = await ask(socket, "/");
  expect(r.status).toBe(503);
  expect(r.headers.get("cache-control")).toBe("no-store");
  const text = (await r.text()).trim();
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toContain("\n");
  expect(text).not.toContain("Gang-A");
});

test("asIf rejects invented kind and future day", async () => {
  const h = await houseWithPage(screenHtml());
  const dir = tempDir();
  await expect(openFront({ socket: join(dir, "inv.sock"), service: h.settings.socket, kind: "invented", asIf: "2026-12-23" })).rejects.toThrow("as_if_only_copy");
  const tomorrow = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(Date.now() + 86_400_000);
  await expect(openFront({ socket: join(dir, "fut.sock"), service: h.settings.socket, kind: "copy", asIf: tomorrow })).rejects.toThrow("as_if_in_the_future");
});

test("asIf copy bar shows the day, injects server-relative clock script before page scripts, keeps strict CSP", async () => {
  const htmlWithHeadScript =
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><script src="early.js"></script><title>T</title></head>' +
    '<body><main>ok</main><script type="module" src="page.js"></script></body></html>';
  const h = await houseWithPage(htmlWithHeadScript);
  const dir = tempDir();
  const socket = join(dir, "asif.sock");
  const shiftMs = -3 * 86_400_000;
  await openFront({ socket, service: h.settings.socket, kind: "copy", asIf: "2026-12-23", shiftMs });

  const serverBefore = Date.now() + shiftMs;
  const r = await ask(socket, "/");
  const serverAfter = Date.now() + shiftMs;
  expect(r.status).toBe(200);
  const html = await r.text();

  // Exact bar sentence with day of as-if (no leading zeros).
  expect(html).toContain("연습 화면 · 12월 23일 수업의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다");
  expect(html).not.toContain(COPY_TEXT);

  // Injected inline script precedes every page script.
  const inlineMatch = /<script>([\s\S]*?)<\/script>/i.exec(html);
  expect(inlineMatch).not.toBeNull();
  const inlineScript = inlineMatch![1]!;
  expect(html.indexOf(`<script>${inlineScript}</script>`)).toBeLessThan(html.indexOf('<script src="early.js"></script>'));
  expect(html.indexOf(`<script>${inlineScript}</script>`)).toBeLessThan(html.indexOf('<script type="module" src="page.js"></script>'));

  // CSP allows only the exact SHA-256 of the bar style and the inline clock script.
  const scriptHash = `'sha256-${createHash("sha256").update(inlineScript).digest("base64")}'`;
  const csp = r.headers.get("content-security-policy") ?? "";
  expect(csp).toContain(`style-src 'self' ${styleHash(html)}`);
  expect(csp).toContain(`script-src 'self' ${scriptHash}`);
  expect(csp).toContain("default-src 'none'");
  expect(csp).not.toContain("unsafe-inline");
  expect(csp).not.toContain("unsafe-hashes");

  // Run the injected script in a fresh Bun process whose "device clock" is skewed by +2 hours
  // and verify a page script after it prints the SERVER's shifted clock (not the device's!).
  const pagePrint = `
    // Simulate a device clock skewed +2 hours from server before the injected script runs.
    const skew = 2 * 3_600_000;
    const OrigDate = globalThis.Date;
    const SkewedDate = new Proxy(OrigDate, {
      construct(t, a, nt) { return a.length === 0 ? Reflect.construct(t, [OrigDate.now() + skew], nt) : Reflect.construct(t, a, nt); },
      apply() { return new OrigDate(OrigDate.now() + skew).toString(); },
      get(t, p, rec) { return p === "now" ? () => OrigDate.now() + skew : Reflect.get(t, p, rec); },
    });
    globalThis.Date = SkewedDate;
    ${inlineScript}
    const fixed = Date.parse("2025-02-03T04:05:06.000Z");
    console.log(JSON.stringify({
      newDate: new Date().getTime(),
      dateNow: Date.now(),
      dateCall: Date.parse(Date()),
      instanceofDate: new Date() instanceof Date,
      fixed: new Date(fixed).toISOString(),
      utc: Date.UTC(2025, 1, 3, 4, 5, 6),
      intlNoArg: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(),
    }));
  `;
  const run = Bun.spawnSync([process.execPath, "--no-env-file", "-e", pagePrint]);
  expect(run.exitCode).toBe(0);
  const out = JSON.parse(run.stdout.toString().trim()) as {
    newDate: number;
    dateNow: number;
    dateCall: number;
    instanceofDate: boolean;
    fixed: string;
    utc: number;
    intlNoArg: string;
  };
  expect(out.newDate).toBeGreaterThanOrEqual(serverBefore - 100);
  expect(out.newDate).toBeLessThanOrEqual(serverAfter + 2000);
  expect(Math.abs(out.dateNow - out.newDate)).toBeLessThan(100);
  expect(Math.abs(out.dateCall - out.newDate)).toBeLessThan(2000);
  expect(out.instanceofDate).toBe(true);
  expect(out.fixed).toBe("2025-02-03T04:05:06.000Z");
  expect(out.utc).toBe(Date.parse("2025-02-03T04:05:06.000Z"));
  expect(out.intlNoArg).toBe(new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(out.newDate));
});
