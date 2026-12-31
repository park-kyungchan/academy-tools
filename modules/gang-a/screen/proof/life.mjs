/**
 * The invented job through its whole life, and how fast a press is, in a real browser on the real service and runner, two processes over
 * the real engine with the invented class and the false edu-ops:
 *
 *   GANG_A_PLAYWRIGHT=<directory with playwright-core> node screen/proof/life.mjs [pictures directory] [life|line|closed|refused|speed ...]
 *
 * Parts: `life` (prepared, approved, waiting, done), `line` (no line before a press; the service killed in the middle of one), `closed`
 * (the page goes in the middle of a press), `refused` (somebody else wrote there meanwhile, and the way out), `speed`. None named: all.
 * A copy of the module gets the job as a part of the building would bring it: one file of the contract, one of the screen
 * (`proof/life/kind.ts`, `face.ts`). The worktree stays as it is, and all that was started ends with this command.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createSecureServer } from "node:http2";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const [pictures, ...named] = process.argv.slice(2), from = process.env.GANG_A_PLAYWRIGHT, here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../..");
if (!from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/life.mjs [pictures] [part ...]"); process.exit(2); }
if (pictures) mkdirSync(pictures, { recursive: true });
const DAY = "2027-01-11", LOGIN = "teacher@tailnet.invalid", VEGA = "p-invented-1", RIGEL = "p-invented-2", MIRA = "p-invented-3", KIND = "next_time", SEND = "star_map.send";
const wrong = new Set(), say = (...x) => console.log(...x), bad = (what) => { if (!wrong.has(what)) { wrong.add(what); say(`WRONG ${what}`); } }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(join(tmpdir(), "gang-a-life-"));

// ---- A copy of the module with one job more, and its page ----
const copy = join(work, "repository/modules/gang-a"), page = join(work, "page");
cpSync(root, copy, { recursive: true, filter: (f) => !/\/node_modules(\/|$)/.test(f.slice(root.length)) });
writeFileSync(join(copy, "contract/job/kinds/next-time.ts"), 'export { default } from "../../../screen/proof/life/kind.ts";\n');
mkdirSync(join(copy, "screen/jobs"), { recursive: true }); writeFileSync(join(copy, "screen/jobs/next-time.ts"), 'export { default } from "../proof/life/face.ts";\n');
const bun = (...a) => execFileSync("bun", a, { cwd: copy, stdio: ["ignore", "ignore", "pipe"] });
bun("install", "--frozen-lockfile", "--ignore-scripts"); bun("screen/build.ts", page);

// ---- What stands between browser and service in use, `tailscale serve`: HTTPS, the login, 502 while the service is down ----
let socket = "";
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(work, "k.pem"), "-out", join(work, "c.pem")], { stdio: "ignore" });
const proxy = createSecureServer({ allowHTTP1: true, key: readFileSync(join(work, "k.pem")), cert: readFileSync(join(work, "c.pem")) }, (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(":") && !k.startsWith("tailscale-"))), quit = () => { try { res.stream?.close?.() ?? res.destroy(); } catch { /* gone */ } };
  const on = request({ socketPath: socket, method: req.method, path: req.url, headers: { ...headers, host: "gang-a", "tailscale-user-login": LOGIN } }, (r) => {
    try { res.writeHead(r.statusCode, Object.fromEntries(Object.entries(r.headers).filter(([k]) => !["connection", "transfer-encoding", "keep-alive"].includes(k)))); r.pipe(res); r.on("error", quit); r.on("aborted", quit); } catch { r.destroy(); }
  });
  on.on("error", () => { try { if (!res.headersSent) { res.writeHead(502); res.end(); } else quit(); } catch { /* gone */ } });
  res.on("close", () => on.destroy()); req.pipe(on);
});
const sessions = new Set(); proxy.on("session", (s) => { sessions.add(s); s.on("close", () => sessions.delete(s)); });
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const origin = `https://localhost:${proxy.address().port}`;

// ---- Service and runner ----
const host = spawn("bun", [join(copy, "screen/proof/life/host.ts"), origin, page], { cwd: copy, stdio: ["pipe", "pipe", "inherit"] }), heard = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
const hear = async () => { const l = await heard.next(); if (l.done) throw new Error("service and runner did not start, or ended"); return JSON.parse(l.value); };
let turn = Promise.resolve();
/** One command after the other: the answers come in their order. */
const tell = (...a) => (turn = turn.catch(() => {}).then(async () => { host.stdin.write(`${JSON.stringify(a.map(String))}\n`); const r = await hear(); if ("no" in r) throw new Error(`${a[0]}: ${r.no}`); return r.ok; }));

// ---- The browser ----
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core"), home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {});
/** What went wrong on the line, told when a part breaks. */
const last = [];
// 409 is a question: one on an item that he judges again after "take back" the page answers by itself, with a second call.
let failing = false; // While it is made to fail, the browser's own lines about it are no fault of the page.
const context = (w = 1280, h = 800) => browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: w, height: h }, reducedMotion: "reduce", hasTouch: w < 700, isMobile: w < 700 });
/**
 * The line as the browser sees it. The computer that runs the proof may have no network but its own loopback, and then a page is told that
 * it is offline; a line that is emulated, with one millisecond on it, says what the proof wants.
 */
const lines = new WeakMap();
const cut = async (p, offline) => {
  if (!lines.has(p)) { const s = await p.context().newCDPSession(p); await s.send("Network.enable"); lines.set(p, s); }
  await lines.get(p).send("Network.emulateNetworkConditions", { offline, latency: 1, downloadThroughput: -1, uploadThroughput: -1 });
};
async function open(c, pupil, tool = true) {
  const p = await c.newPage(); p.setDefaultTimeout(20_000); await cut(p, false);
  p.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/GPU stall|ReadPixels|WebGL|status of 409/.test(m.text()) && !(failing && /Failed to load resource|net::ERR/.test(m.text()))) bad(`console: ${m.text().slice(0, 200)}`); });
  p.on("response", (r) => { if (r.status() < 400) return; const at = last.push(`${r.status()} ${new URL(r.url()).pathname}`) - 1; void r.text().then((t) => { last[at] += ` ${t.slice(0, 200)}`; }, () => {}); }); p.on("requestfailed", (r) => last.push(`${r.failure()?.errorText} ${new URL(r.url()).pathname}`));
  p.on("pageerror", (e) => bad(`error in the page: ${String(e.stack).slice(0, 300)}`));
  await p.goto(`${origin}/?look=today&day=${DAY}#/1/${pupil}`); await p.waitForSelector("main .plate, main .line", { state: "attached" }); await p.waitForTimeout(700);
  if (tool) { await click(p, `job:${KIND}:${pupil}`); await p.waitForSelector(".tool-drawer .foot"); }
  return p;
}
const click = (p, id) => p.evaluate((x) => { const e = document.querySelector(`[data-press="${x}"]`); if (!e) throw new Error(`no ${x}`); e.click(); }, id);
const stand = (p) => p.evaluate(() => document.querySelector(".tool-drawer .foot")?.dataset.stand ?? "");
const stands = async (p, where, ...is) => { await p.waitForFunction((x) => x.includes(document.querySelector(".tool-drawer .foot")?.dataset.stand), is, { timeout: 20_000 }).catch(async () => { throw new Error(`${where}: it stands as ${await stand(p)} (${await reads(p)}), not ${is.join(" or ")}`); }); };
const reads = (p) => p.locator(".tool-drawer .state").innerText().then((t) => t.replace(/\s+/g, " ").trim());
const main = `[data-press="does:${SEND}"]`;
/** He looks at all of it; then the button is his, or it says why not. */
const ready = async (p) => { for (let i = 0; i < 200; i++) { await p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside"); if (i) i.scrollTop = i.scrollHeight; }); if (await p.evaluate((s) => { const e = document.querySelector(s); return e !== null && !e.hasAttribute("aria-disabled"); }, main)) return; await wait(50); } throw new Error(`the main button stays off: ${await p.locator(main).getAttribute("aria-label").catch(() => "it is not there")}`); };
const shot = async (p, name) => { if (pictures) await p.screenshot({ path: join(pictures, `life-${name}.png`) }); };
let out = 0;
/** Exactly one call more has gone out, and nothing of this pupil is on its way. */
const once = async (who, where) => { const s = await tell("stands", who); if (s.applied !== out + 1 || s.done !== out + 1 || s.open.length) bad(`${where}: ${s.applied - out} calls and ${s.done - out} saves for one press, open: ${s.open.join(" ") || "nothing"}`); out = s.done; };

/** Pressed until the changed page is painted, and until the service has it, by the page's own clock. `sel` is what changes. */
const timed = (p, press, sel) => p.evaluate(([press, sel]) => new Promise((done) => {
  const at = (s) => document.querySelector(s), face = () => { const e = at(sel); return e ? `${e.dataset.own ?? ""}|${e.dataset.stand ?? ""}|${e.getAttribute("aria-label")}|${e.textContent}` : "gone"; }, was = face(), t0 = performance.now(), r = { seen: 0, kept: 0, says: "" };
  const waits = () => at(sel)?.dataset.own === "waiting" || ["pressed", "asking_store"].includes(at(sel)?.dataset.stand);
  const look = () => {
    const now = performance.now() - t0;
    if (!r.seen && face() !== was) { r.seen = -1; r.says = `${at(sel)?.dataset.own ?? at(sel)?.dataset.stand ?? ""}|${at(".counter")?.getAttribute("aria-label")}`; const c = new MessageChannel(); c.port1.onmessage = () => { r.seen = performance.now() - t0; }; c.port2.postMessage(0); }
    if (r.seen > 0 && !waits() && face() !== was) { r.kept = now; done(r); return; }
    if (now > 20_000) { done(r); return; }
    requestAnimationFrame(look);
  };
  at(press).click(); requestAnimationFrame(look);
}), [press, sel]);
const spread = (l) => { const s = [...l].sort((a, b) => a - b); return `median ${Math.round(s[s.length >> 1])}, worst ${Math.round(s.at(-1))} ms (n ${s.length})`; };

const parts = {
  async life() {
    await tell("text", VEGA, "Orion over the school roof"); await tell("row", VEGA, "none");
    const c = await context(), p = await open(c, VEGA), seen = [];
    await stands(p, "opened", "idle", "reading", "making"); await ready(p); await shot(p, "1-prepared"); seen.push(await reads(p));
    await click(p, `does:${SEND}`); await stands(p, "pressed", "pressed", "asking_store", "queued", "row"); seen.push(await reads(p));
    await stands(p, "waiting", "row"); await shot(p, "2-waiting"); seen.push(await reads(p));
    // The page is closed while it waits, and the row comes when nobody looks.
    await p.close(); await tell("row", VEGA, "empty");
    const again = await open(c, VEGA); await stands(again, "done", "confirmed"); await shot(again, "3-done"); seen.push(await reads(again));
    await once(VEGA, "life"); await c.close(); say(`life: ${seen.map((x) => `"${x}"`).join(" -> ")}`);
  },
  async line() {
    await tell("text", RIGEL, "The Plough, upside down"); await tell("row", RIGEL, "empty");
    const c = await context(), p = await open(c, RIGEL); await ready(p);
    failing = true; await cut(p, true); await stands(p, "no line", "no_line"); await shot(p, "4-no-line");
    if (!(await p.locator(main).getAttribute("aria-disabled"))) bad("without a line the button sends");
    const said = await reads(p); await cut(p, false); await stands(p, "the line is back", "idle", "making", "reading"); await ready(p);
    // The service dies between the store and its answer. The page must not say more than it knows, and the same press goes again.
    await tell("slow", "batch", 3); await click(p, `does:${SEND}`); await tell("reached", "batch"); const between = await stand(p); await tell("kill", "service");
    if (!["pressed", "asking_store", "kept_here"].includes(between)) bad(`nobody has kept it, and it stands as ${between}`);
    await tell("slow", "batch", 0); await wait(1200); const down = `${await stand(p)}: ${await reads(p)}`; await shot(p, "5-service-gone"); if (/^(queued|confirmed|sending)/.test(down)) bad(`the service is gone, and it stands as ${down}`);
    await tell("serve"); await stands(p, "after the service came back", "confirmed"); failing = false; await once(RIGEL, "line"); await c.close();
    say(`line: "${said}"; killed in the middle: "${down}"; then done, once`);
  },
  async closed() {
    await tell("text", MIRA, "Two stars behind the chimney"); await tell("row", MIRA, "empty");
    const c = await context(), p = await open(c, MIRA); await ready(p);
    await tell("slow", "batch", 2); await click(p, `does:${SEND}`); await wait(60); await p.close(); await tell("slow", "batch", 0);
    const q = await open(c, MIRA); await stands(q, "opened again", "confirmed"); await once(MIRA, "closed"); await c.close();
    say("closed 60 ms after the press, with a store that needs two seconds: opened again it is done, once");
  },
  async refused() {
    await tell("text", MIRA, "Capella, very low"); await tell("row", MIRA, "none");
    const c = await context(), p = await open(c, MIRA);
    if ((await stand(p)) === "confirmed") await click(p, "stand:close");
    await ready(p); await click(p, `does:${SEND}`); await stands(p, "waiting", "row");
    await tell("row", MIRA, "written", "Clouds, nothing drawn"); await stands(p, "somebody else wrote", "drift"); await shot(p, "6-refused"); const said = await reads(p);
    const both = await p.locator(".tool-drawer .question").innerText(); if (!both.includes("Capella") || !both.includes("Clouds")) bad("he does not see both texts");
    // The way out: his own text once more, on what stands there now.
    await click(p, "stand:take_mine"); await p.waitForFunction(() => document.querySelector(".tool-drawer .b-compare .there")?.textContent.includes("Clouds")); await ready(p); await click(p, `does:${SEND}`); await stands(p, "after his word", "confirmed"); await shot(p, "7-after-his-word"); await once(MIRA, "refused"); await c.close();
    say(`refused: "${said}", both texts beside each other; "take mine", looked at, pressed: done, once`);
  },
  async speed() {
    for (const [name, w, h, rate, stores] of [["PC", 1280, 800, 1, [0, 1, 3]], ["phone with a quarter of the processor", 360, 800, 4, [0, 3]]]) for (const slow of stores) {
      const c = await context(w, h), p = await open(c, MIRA, false); if (rate > 1) await (await c.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
      if (!(await p.locator("main.flat").count())) await p.keyboard.press("l"); await wait(700);
      const item = await p.locator("main .items .line").first().getAttribute("data-object"), line = `main [data-object="${item}"]`, take = async () => { for (let i = 0; i < 60; i++) { if (await p.evaluate((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "true", line)) return; await p.evaluate((s) => document.querySelector(s)?.click(), line); await wait(40); } bad("speed: the item does not come into his hand"); };
      await tell("slow", "batch", slow); const was = await tell("decisions"), got = [];
      for (let i = 0; i < (slow ? 1 : 4); i++) { await take(); got.push(await timed(p, ".verdict.v-waived", line)); await wait(700); got.push(await timed(p, ".back", line)); await wait(700); }
      await tell("slow", "batch", 0); const made = (await tell("decisions")) - was;
      if (made !== got.length) bad(`speed: ${got.length} presses, ${made} decisions`);
      for (const r of got) { if (!(r.seen > 0 && r.seen < 150)) bad(`${name}, store ${slow} s: seen after ${Math.round(r.seen)} ms`); if (r.kept < slow * 1000) bad(`${name}: it looks kept after ${Math.round(r.kept)} ms, the store needs ${slow} s`); if (!r.says.startsWith("waiting|")) bad(`${name}: only on the page, and it says "${r.says}"`); }
      say(`${name}, the store needs ${slow} s more: seen ${spread(got.map((r) => r.seen))}; kept ${spread(got.map((r) => r.kept))}; until then "${got[0].says}"`); await shot(p, `speed-${w}-${slow}`); await c.close();
    }
  },
};
let code = 1;
try {
  socket = (await hear()).socket;
  for (const n of named.length ? named : Object.keys(parts)) { const t = Date.now(); out = (await tell("stands", VEGA)).applied; last.length = 0; await parts[n]().catch((e) => bad(`${n} broke: ${String(e.message ?? e).slice(0, 500)}; the line: ${[...new Set(last)].slice(-8).join(", ") || "no fault"}`)); failing = false; await tell("slow", "batch", 0); say(`${n}: ${((Date.now() - t) / 1000).toFixed(1)} s`); }
  code = wrong.size ? 1 : 0;
} catch (e) { say(`BROKEN ${String(e.stack ?? e).slice(0, 900)}`); } finally {
  await browser.close().catch(() => {});
  host.stdin.end(); await Promise.race([new Promise((r) => (host.exitCode === null ? host.once("exit", r) : r())), wait(8000)]); host.kill("SIGKILL");
  proxy.close(); for (const s of sessions) s.destroy();
  rmSync(work, { recursive: true, force: true });
}
say(wrong.size ? `${wrong.size} wrong` : code ? "broken" : "all right");
process.exit(code);
