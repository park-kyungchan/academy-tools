/**
 * The page opened anew while its server is away, in a real browser on the real service and runner with the invented class:
 *
 *   GANG_A_PLAYWRIGHT=<directory with playwright-core> node screen/proof/kept.mjs [pictures directory]
 *
 * At 1440x900 and 412x915: today's last board comes with its time, by a service that is down (502) and by an address that nobody answers; what lies on
 * the device is read back; a press that waited goes out once when the service is there again and the live board takes the place; the next day nothing of
 * it is shown and nothing lies there. Everything that was started ends with this command.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const pictures = process.argv[2], from = process.env.GANG_A_PLAYWRIGHT, root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (!from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/kept.mjs [pictures]"); process.exit(2); }
if (pictures) mkdirSync(pictures, { recursive: true });
const DAY = "2027-01-11", EVENING = Date.parse("2027-01-11T11:05:00Z"), LOGIN = "teacher@tailnet.invalid", ORIGIN = "https://gang-a.invalid", wrong = [], say = (...x) => console.log(...x), bad = (w) => { wrong.push(w); say(`WRONG ${w}`); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(join(tmpdir(), "gang-a-kept-")), page = join(work, "page");
execFileSync("bun", ["screen/build.ts", page], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });

// What stands between browser and service in use: it puts the login in and answers 502 while the service is down. A browser trusts this computer's own address without a certificate.
let socket = "", gone = false;
const proxy = createServer((req, res) => {
  if (gone) { req.socket.destroy(); return; }
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("tailscale-")));
  const on = request({ socketPath: socket, method: req.method, path: req.url, headers: { ...headers, host: "gang-a", ...(headers.origin ? { origin: ORIGIN } : {}), "tailscale-user-login": LOGIN } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); r.on("error", () => res.destroy()); r.on("aborted", () => res.destroy()); });
  on.on("error", () => { if (res.headersSent) res.destroy(); else { res.writeHead(502); res.end(); } });
  res.on("close", () => on.destroy()); req.pipe(on);
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const origin = `http://localhost:${proxy.address().port}`;
const host = spawn("bun", [join(root, "screen/proof/life/host.ts"), ORIGIN, page], { cwd: root, stdio: ["pipe", "pipe", "inherit"] }), heard = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
const hear = async () => { const l = await heard.next(); if (l.done) throw new Error("service and runner did not start, or ended"); return JSON.parse(l.value); };
const tell = async (...a) => { host.stdin.write(`${JSON.stringify(a)}\n`); const r = await hear(); if ("no" in r) throw new Error(`${a[0]}: ${r.no}`); return r.ok; };

const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core"), home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {});
/** The device's clock: the invented evening, or so many days later. */
const clock = (c, days = 0) => c.addInitScript((by) => { const Real = globalThis.RealDate ?? Date, now = Real.now.bind(Real); globalThis.RealDate = Real; globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now() + by); } static now() { return now() + by; } }; }, EVENING - Date.now() + days * 864e5);
/** Read by the browser's own inspector, as he could read it there himself. */
const lies = async (p) => {
  const s = await p.context().newCDPSession(p);
  try {
    const { objectStoreDataEntries: [e] } = await s.send("IndexedDB.requestData", { securityOrigin: origin, databaseName: "gang-a-board", objectStoreName: "board", skipCount: 0, pageSize: 5 });
    return e ? JSON.parse((await s.send("Runtime.callFunctionOn", { objectId: e.value.objectId, functionDeclaration: "function () { return JSON.stringify(this); }", returnByValue: true })).result.value) : null;
  } finally { await s.detach(); }
};
const shot = async (p, name) => { if (pictures) await p.screenshot({ path: join(pictures, `${name}.jpg`), type: "jpeg", quality: 82 }); };
const names = (p) => p.evaluate(() => [...document.querySelectorAll(".r-label, .plate h2")].map((e) => e.innerText).join("|"));
const press = (p, id) => p.evaluate((x) => { const e = document.querySelector(`[data-press="${x}"]`); if (!e) throw new Error(`no ${x}`); e.click(); }, id);

async function walk(name, w, h) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, timezoneId: "Asia/Seoul", hasTouch: w < 700, isMobile: w < 700, deviceScaleFactor: w < 700 ? 2 : 1 }); await clock(c);
  const open = async () => { const p = await c.newPage(); p.setDefaultTimeout(20_000); p.on("pageerror", (e) => bad(`${name}: ${String(e.stack).slice(0, 300)}`)); await p.goto(`${origin}/?day=${DAY}#/1`); return p; };
  let p = await open(); await p.waitForSelector(".k-marble"); for (let i = 0; i < 100 && c.serviceWorkers().length === 0; i++) await wait(100); if (c.serviceWorkers().length === 0) bad(`${name}: nothing keeps the files of the page`); await p.waitForTimeout(2500);
  const live = await names(p), kept = await lies(p), text = JSON.stringify(kept);
  if (!kept) throw new Error("nothing was kept");
  const revisions = kept.parts.flatMap((x) => x.board.rows).filter((r) => r.revision !== "").length; if (revisions) bad(`${name}: ${revisions} revisions lie on the device`);
  say(`${name}: ${text.length} letters lie on the device: ${Object.entries(Object.groupBy(kept.parts.flatMap((x) => x.board.rows), (r) => r.part)).map(([k, l]) => `${l.length} ${k}`).join(", ")}; files: ${await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat().join(" "))}`);
  // The service goes, he judges one item, and the page is closed with it.
  await tell("kill", "service"); await p.waitForTimeout(500);
  const was = await tell("decisions"); await p.locator(".r-shaft .k-marble").first().evaluate((e) => (e.closest("[data-press]") ?? e).click()); await p.waitForTimeout(700); await p.locator(".r-keys .k-key:not(.off)").first().evaluate((e) => (e.closest("[data-press]") ?? e).click()); await p.waitForTimeout(1500); const pressed = await names(p); await p.close();
  for (const [how, away] of [["the service is down", false], ["nobody answers", true]]) {
    gone = away; const t = Date.now(); p = await open(); await p.waitForSelector(".kept-band"); const ms = Date.now() - t; await p.waitForTimeout(900);
    const lost = await p.evaluate(() => ({ letters: [...document.fonts].filter((f) => f.status === "error").length, cut: [...document.querySelectorAll(".kept-band, .kept-band p, .kept-band strong")].some((e) => e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 1) })); if (lost.letters) bad(`${name}, ${how}: ${lost.letters} slices of letters did not come`); if (lost.cut) bad(`${name}, ${how}: the band is cut`);
    const band = await p.locator(".kept-band").innerText(), there = await names(p); if (there !== pressed) bad(`${name}, ${how}: another board than he left:\n  ${pressed}\n  ${there}`);
    say(`${name}, ${how}: after ${ms} ms "${band.replace(/\s+/g, " ")}"`); await shot(p, `served-${name}-${away ? "nobody" : "down"}`); if (!away) await p.close();
  }
  // It comes back under the open page.
  gone = false; await tell("serve"); await p.waitForFunction(() => !document.querySelector(".kept-band"), null, { timeout: 60_000 }); await p.waitForTimeout(2500);
  const made = (await tell("decisions")) - was; if (made !== 1) bad(`${name}: ${made} decisions for the one press that waited`);
  if (await p.locator(".kept-off").count()) bad(`${name}: a key is still off for the kept board`); say(`${name}: the live board is back, the press went out once; at first the board was ${live === (await names(p)) ? "the same" : "one item more"}`); await shot(p, `served-${name}-back`); await p.close();
  // The next day, and no server.
  gone = true; await clock(c, 1); p = await c.newPage(); p.setDefaultTimeout(20_000); await p.goto(`${origin}/#/1`); await p.waitForTimeout(4500);
  if (await p.locator(".kept-band, .k-marble").count()) bad(`${name}: yesterday's board is shown`); if (await lies(p)) bad(`${name}: yesterday's board still lies there`); else say(`${name}: the next day nothing is shown and nothing lies there`);
  await shot(p, `served-${name}-next-day`); gone = false; await c.close();
}
let code = 1;
try { socket = (await hear()).socket; for (const x of [["pc", 1440, 900], ["phone", 412, 915]]) await walk(...x); code = wrong.length ? 1 : 0; } catch (e) { say(`BROKEN ${String(e.stack ?? e).slice(0, 900)}`); } finally {
  await browser.close().catch(() => {}); host.stdin.end(); await Promise.race([new Promise((r) => (host.exitCode === null ? host.once("exit", r) : r())), wait(8000)]); host.kill("SIGKILL"); proxy.close(); proxy.closeAllConnections(); rmSync(work, { recursive: true, force: true });
}
say(wrong.length ? `${wrong.length} wrong` : code ? "broken" : "all right"); process.exit(code);
