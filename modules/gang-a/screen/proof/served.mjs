/**
 * The page in a real browser, served by the real service from a store. It presses for good, so give it a COPY:
 *
 *   GANG_A_PLAYWRIGHT=<directory with playwright-core> node screen/proof/served.mjs <store> <built page> <new directory> <part> [--day=] [--pictures=<directory>] [--size=1280x800] [--n=]
 *
 * Parts: board (every number against the store's own answer), taps (killed service, no line, closed page: nothing lost, nothing twice),
 * aside (one press that the engine never takes), before (the plate from before his time), time, look (one size, with pictures).
 * Between browser and service stands what `tailscale serve` is in use: it speaks HTTPS, puts the login in, and answers 502 while the
 * service is down. All of it ends with this command. It prints counts and places, never a name.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createSecureServer } from "node:http2";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { faults } from "./faults.mjs";

const words = process.argv.slice(2).filter((a) => !a.startsWith("--")), opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const [store, page, work, part] = words, from = process.env.GANG_A_PLAYWRIGHT;
if (!store || !page || !work || !part || !from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/served.mjs <store> <page> <new directory> board|taps|aside|before|time|look [--day=] [--pictures=] [--size=] [--n=]"); process.exit(2); }
if (existsSync(work) && readdirSync(work).length > 0) { console.error(`${work} is not empty`); process.exit(2); }
mkdirSync(work, { recursive: true, mode: 0o700 });
const module_ = resolve(fileURLToPath(import.meta.url), "../../.."), LOGIN = "teacher@example.invalid", socket = join(resolve(work), "s"), ONT = "/usr/local/bin/ont";
const say = (...x) => console.log(...x), wrong = new Set(), bad = (what) => { if (!wrong.has(what)) { wrong.add(what); say(`WRONG ${what}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 20_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await wait(40); } bad(`never: ${what}`); return false; };

// ---- What stands between ----
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(work, "k.pem"), "-out", join(work, "c.pem")], { stdio: "ignore" });
let down502 = 0;
const proxy = createSecureServer({ allowHTTP1: true, key: readFileSync(join(work, "k.pem")), cert: readFileSync(join(work, "c.pem")) }, (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(":") && !k.startsWith("tailscale-")));
  const quit = () => { try { res.stream?.close?.() ?? res.destroy(); } catch { /* gone */ } };
  const on = request({ socketPath: socket, method: req.method, path: req.url, headers: { ...headers, host: "gang-a", "tailscale-user-login": LOGIN } }, (r) => {
    const h = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !["connection", "transfer-encoding", "keep-alive"].includes(k)));
    try { res.writeHead(r.statusCode, h); r.pipe(res); r.on("error", quit); r.on("aborted", quit); } catch { r.destroy(); }
  });
  on.on("error", () => { down502++; try { if (!res.headersSent) { res.writeHead(502); res.end(); } else quit(); } catch { /* gone */ } });
  res.on("close", () => on.destroy());
  req.pipe(on);
});
const sessions = new Set();
proxy.on("session", (s) => { sessions.add(s); s.on("close", () => sessions.delete(s)); });
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const origin = `https://localhost:${proxy.address().port}`;

// ---- The service, as its unit starts it ----
let ont = ONT, service = null;
const settings = join(work, "settings.json");
async function start() {
  writeFileSync(settings, JSON.stringify({ socket, ont, store: resolve(store), state: join(resolve(work), "state"), page: resolve(page), origin, logins: { [LOGIN]: "t-1" } }), { mode: 0o600 });
  service = spawn("bun", [join(module_, "service/main.ts"), settings], { stdio: ["ignore", "pipe", "pipe"] });
  service.stderr.on("data", (d) => writeFileSync(join(work, "service.log"), d, { flag: "a" }));
  await Promise.race([new Promise((r) => service.stdout.once("data", r)), new Promise((_, no) => service.once("exit", () => no(new Error("the service did not start"))))]);
}
const end = (signal) => new Promise((r) => { service.once("exit", r); service.kill(signal); });
const fn = (name, args) => { const r = spawnSync(ONT, ["--sql-store", resolve(store), "fn", name], { input: JSON.stringify({ parameters: args }), maxBuffer: 2 ** 26, env: { ...process.env, ONT_ROLE: "academy" } }), a = JSON.parse(r.stdout.toString()); if (!("answer" in a)) throw new Error(`${name}: ${a.code}`); return a.answer; };
const health = () => new Promise((r) => { const q = request({ socketPath: socket, path: "/api/health", headers: { "tailscale-user-login": LOGIN } }, (a) => { let t = ""; a.on("data", (d) => (t += d)); a.on("end", () => r(JSON.parse(t))); }); q.on("error", () => r(null)); q.end(); });

// ---- The browser ----
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core");
const home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch({ ...(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {}), args: part === "look" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : ["--disable-gpu"] });
const day = opt.day ?? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
let failing = false; // While it is made to fail, the browser's own lines about it are no fault of the page.
async function context(size = opt.size ?? "1280x800", o = {}) {
  const [w, h] = size.split("x").map(Number), narrow = w < 700;
  const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: w, height: h }, reducedMotion: "reduce", hasTouch: narrow, isMobile: narrow, deviceScaleFactor: narrow ? 2 : 1, ...o });
  // The moment the first plate stands on the page, by the page's own clock.
  await c.addInitScript(() => { new MutationObserver((_, o) => { if (document.querySelector("main .plate, main .line")) { o.disconnect(); requestAnimationFrame(() => { globalThis.firstPicture = performance.now(); }); } }).observe(document, { childList: true, subtree: true }); });
  return c;
}
const plates = "main .plate, main .line";
async function open(c, place = "") {
  const p = await c.newPage(); p.setDefaultTimeout(20_000);
  p.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/GPU stall|ReadPixels|WebGL/.test(m.text()) && !(failing && /Failed to load resource|net::ERR/.test(m.text()))) bad(`console: ${m.text().slice(0, 200)}`); });
  p.on("pageerror", (e) => bad(`error in the page: ${String(e.stack).slice(0, 300)}`));
  p.on("request", (r) => { if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) bad(`goes to another address: ${new URL(r.url()).host}`); });
  await p.goto(`${origin}/?look=today&day=${day}${place && `#/${place}`}`);
  await p.waitForSelector(plates, { state: "attached" });
  await p.waitForTimeout(800);
  return p;
}
const ask = (p, n) => p.evaluate(async ([n, day]) => (await fetch(`/api/board?part=${n}&day=${day}`)).json(), [n, day]);
const flat = async (p, on) => { const is = (await p.locator("main.flat").count()) > 0; if (is !== on) { await p.keyboard.press("l"); await p.waitForTimeout(80); } };
const go = async (p, place, rest = 80) => { await p.evaluate((x) => { location.hash = `#/${x}`; }, place); await p.waitForTimeout(rest); };
const names = (p, sel) => p.locator(sel).evaluateAll((l) => l.map((e) => e.getAttribute("data-object") ?? e.getAttribute("data-press")));
const count = async (p) => Number((await p.locator(".counter").getAttribute("aria-label")).match(/\d+/)[0]);
const press = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) throw new Error(`no ${s}`); e.click(); }, sel);
/** As a hand does: what has just moved takes no press for 0.6 s, so he presses again until the thing is in his hand. */
const take = async (p, sel) => { const held = () => p.evaluate((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "true", sel); for (let i = 0; i < 40 && !(await held()); i++) { await press(p, sel); if (await held()) return; await wait(50); } if (!(await held())) throw new Error(`cannot take ${sel.slice(0, 30)}`); };
const shot = async (p, name) => { if (opt.pictures) { mkdirSync(opt.pictures, { recursive: true, mode: 0o700 }); const f = join(opt.pictures, `${name}.png`); await p.screenshot({ path: f }); chmodSync(f, 0o600); } };
const q = (o) => `[data-object="${o}"]`;
const VERDICT = ".verdict.v-waived";
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** Every open answer of the store is on the page once, and nothing else is. */
async function equal(p, where) {
  const sum = [], id = (r) => `${r.part}|${r.key}|${r.revision}`;
  for (const n of [1, 2]) {
    await go(p, n, 700);
    // What was just written is read again by the service a moment later.
    let b, direct;
    for (let i = 0; i < 50; i++) {
      b = await ask(p, n); direct = fn("sql_board", { students: [...new Set(b.rows.map((r) => r.student))], today: day, recent: new Date(Date.parse(day) - 7 * 864e5).toISOString().slice(0, 10) });
      if (same(b.rows.map(id), direct.map(id))) break;
      await wait(100);
    }
    if (!same(b.rows.map(id), direct.map(id))) bad(`${where}, part ${n}: the service's board is not the store's`);
    const pupils = b.rows.filter((r) => r.part === "pupil").map((r) => r.key), per = [];
    for (const [i, k] of pupils.entries()) {
      const mine = direct.filter((r) => r.student === k), items = (early) => mine.filter((r) => r.part === "item" && r.early === early).map((r) => `attempt_item:${r.key}`), own = items(0), old = items(1), at = `${where}, part ${n}, pupil ${i + 1}`, place = `${n}/${encodeURIComponent(k)}`;
      await go(p, place); await flat(p, true);
      const shown = await names(p, "main .items .line");
      if (!same(shown, own)) bad(`${at}: ${shown.length} answers on the page, ${own.length} in the store`);
      if (old.length) {
        const before = Number(/(\d+)$/.exec(await p.locator(`main ${q(`before:${k}`)}`).textContent())?.[1]);
        if (before !== old.length) bad(`${at}: ${before} on the plate from before his time, ${old.length} in the store`);
        await go(p, `${place}/before`);
        const behind = await names(p, "main .items .line");
        if (!same(behind, old)) bad(`${at}: ${behind.length} answers behind that plate, ${old.length} in the store`);
      }
      await flat(p, false);
      await go(p, n);
      const said = await p.locator(`[data-press="pupil:${k}"]`).first().getAttribute("aria-label").catch(() => ""), num = Number(/(\d+) open/.exec(said)?.[1] ?? 0);
      if (num !== own.length) bad(`${at}: beside the name stands ${num}, in the store ${own.length}`);
      per.push({ pupil: mine.find((r) => r.part === "pupil").label, items: own.length + old.length, before: old.length, sections: mine.filter((r) => r.part === "section" && ["open", "assumed"].includes(r.state)).length, tests: new Set(mine.filter((r) => r.part === "item").map((r) => `${r.about}|${r.kind}|${r.day}`)).size });
    }
    sum.push(per);
  }
  writeFileSync(join(work, "counts.json"), JSON.stringify(sum), { mode: 0o600 });
  return sum;
}
const decisions = () => fn("sql_week", { from_on: "2020-01-01", until_on: "2999-01-01" });
const openRows = (b) => b.rows.filter((r) => r.part === "item" && !r.early && r.state === "open");
/** The part with enough open answers, and its board. */
async function fuller(p, n) { const b = await Promise.all([1, 2].map((x) => ask(p, x))), i = openRows(b[0]).length >= n ? 0 : 1; if (openRows(b[i]).length < n) throw new Error(`fewer than ${n} open answers on ${day}`); await go(p, i + 1, 700); return { part: i + 1, rows: b[i].rows, items: openRows(b[i]).map((r) => r.key).slice(0, n) }; }
const stillOpen = (rows) => new Set(fn("sql_board", { students: [...new Set(rows.map((r) => r.student))], today: day, recent: day }).filter((r) => r.part === "item").map((r) => r.key));

const parts = {
  async board() {
    const c = await context(), p = await open(c, "1"), sum = await equal(p, day);
    say(`${day}: ${sum.map((l, i) => `part ${i + 1}: ${l.map((x) => `${x.items} answers in ${x.tests} tests (${x.before} from before his time), ${x.sections} sections`).join("; ") || "nobody"}`).join(" | ")}`);
  },

  async taps() {
    const n = Number(opt.n ?? 24), c = await context(), was = new Set(decisions().map((d) => d.key));
    let p = await open(c, "1");
    const { part: on, rows, items } = await fuller(p, n), last = new Map(), piece = Math.floor(n / 4), at = (i) => items.slice(i * piece, (i + 1) * piece);
    await flat(p, true);
    let pressed = 0;
    const judge = async (k) => { await take(p, q(`attempt_item:${k}`)); await press(p, VERDICT); last.set(k, "waived"); pressed++; await wait(30); };
    const back = async (k) => { await press(p, ".back"); last.set(k, "open"); pressed++; await wait(30); };
    for (const k of at(0)) await judge(k);
    await back(at(0).at(-1));
    say(`${pressed} presses with a line`);
    // Killed in the middle of a press, down for a while, and pressed on.
    failing = true;
    for (const [i, k] of at(1).entries()) { if (i === 1) void end("SIGKILL"); await judge(k); }
    await until("the count of presses that wait", async () => (await count(p)) > 0 && /line/.test(await p.locator(".in-hand").textContent()));
    await wait(500);
    const said = await p.locator(".in-hand").textContent(), lost = await count(p);
    if (said !== `No line. ${lost} kept here until it is back.`) bad(`while ${lost} wait he reads: ${said}`);
    say(`service killed: he reads "${said}"`);
    await wait(3000); await start();
    await until("all in after the restart", async () => (await count(p)) === 0, 40_000);
    // No line at all; the page is closed with them and opened again.
    await c.setOffline(true);
    for (const k of at(2)) await judge(k);
    await back(at(2).at(-1));
    await until("the count without a line", async () => (await count(p)) === piece + 1);
    await wait(300); await p.close();
    await c.setOffline(false);
    p = await open(c, String(on));
    await until("all in after the page was opened again", async () => (await count(p)) === 0, 40_000);
    await flat(p, true);
    // The line goes and comes back under an open page.
    await c.setOffline(true); await wait(200);
    for (const k of at(3)) await judge(k);
    await c.setOffline(false);
    await until("all in when the line is back", async () => (await count(p)) === 0, 40_000);
    failing = false;
    await until("nothing waits in the service", async () => (await health())?.waiting === 0);
    const made = decisions().filter((d) => !was.has(d.key)), still = stillOpen(rows), off = [...last].filter(([k, s]) => (s === "open") !== still.has(k));
    if (made.length !== pressed) bad(`${pressed} presses, ${made.length} decisions in the store`);
    if (off.length) bad(`${off.length} answers do not stand as he pressed last`);
    say(`${pressed} presses, ${made.length} decisions: ${Math.max(0, pressed - made.length)} lost, ${Math.max(0, made.length - pressed)} twice; ${last.size} answers, ${off.length} stand otherwise than pressed; ${down502} calls got 502`);
    await equal(p, "after it all");
  },

  async aside() {
    const c = await context(), p0 = await open(c, "1"), { part: on, rows, items } = await fuller(p0, 4);
    await p0.close();
    // An engine that breaks off whenever it is to write the first of them.
    writeFileSync(join(work, "ont"), `#!/bin/sh\nt=$(mktemp)\ncat > "$t"\ncase " $* " in *" batch "*) if grep -qF '${items[0]}' "$t"; then rm -f "$t"; exit 70; fi;; esac\n${ONT} "$@" < "$t"\nc=$?\nrm -f "$t"\nexit $c\n`, { mode: 0o700 });
    await end("SIGTERM"); ont = join(resolve(work), "ont"); await start();
    const p = await open(c, String(on)); await flat(p, true);
    failing = true; // the store is called away for a moment
    for (const k of items) { await take(p, q(`attempt_item:${k}`)); await press(p, VERDICT); await wait(30); }
    await until("the bar for what was put aside", async () => (await p.locator(".aside-bar").count()) === 1, 40_000);
    await until("the others are in", async () => (await count(p)) === 0, 40_000);
    const h = await health(), there = stillOpen(rows);
    if (h.aside !== 1 || h.waiting !== 0) bad(`the service holds ${h.aside} aside and ${h.waiting} waiting`);
    if (!there.has(items[0]) || items.slice(1).some((k) => there.has(k))) bad("not exactly the first is still open");
    await flat(p, false); await p.waitForTimeout(700); await shot(p, "aside-bar"); await press(p, ".aside-bar"); await p.waitForTimeout(150); await shot(p, "aside-drawer");
    for (const f of await faults(p, false)) bad(`put aside: ${f}`);
    // The fault is mended: he tries it again, and it goes in.
    await end("SIGTERM"); ont = ONT; await start();
    await until("the page is back", async () => (await p.locator(".counter.away").count()) === 0, 30_000);
    await p.waitForTimeout(700);
    await press(p, '[data-press^="again:"]');
    await until("it is in as well", async () => (await health())?.aside === 0 && !stillOpen(rows).has(items[0]));
    await until("the bar is gone", async () => (await p.locator(".aside-bar").count()) === 0);
    say("one press put aside in sight, three behind it in the store, and tried again it went in");
  },

  async before() {
    const c = await context(), p = await open(c, "1");
    let plate, on = 1;
    for (on of [1, 2]) { await go(p, on, 700); plate = (await p.locator("main .plate.early").evaluateAll((l) => l.map((e) => e.dataset.press)))[0]; if (plate) break; }
    if (!plate) { bad(`nobody on ${day} has work from before his time`); return; }
    const pupil = plate.slice("before:".length), board = () => fn("sql_board", { students: [pupil], today: day, recent: day }), was = board(), early = (l) => l.filter((r) => r.early).length, own = (l) => l.filter((r) => r.part === "item" && !r.early).length, made = decisions().length;
    await press(p, "main .plate.early"); await p.waitForTimeout(700);
    const items = (await names(p, "main .stage .plate.item")).length;
    await take(p, `main ${q(plate)}`);
    const t = await p.evaluate((s) => { const a = performance.now(); document.querySelector(s).click(); document.body.getBoundingClientRect(); return performance.now() - a; }, VERDICT), a = Date.now();
    await until("all of it settled", async () => (await count(p)) === 0 && early(board()) === 0, 60_000);
    const secs = ((Date.now() - a) / 1000).toFixed(1), then = board(), sent = decisions().length - made;
    say(`${early(was)} rows from before his time (${items} plates behind the one): one verdict, ${Math.round(t)} ms on the page, ${secs} s until the store has it, ${sent} decisions; his own ${own(was)} answers are ${own(then)}`);
    if (own(was) !== own(then)) bad("work of his own time was changed");
    await wait(700); await press(p, ".back");
    await until("all of it back", async () => (await count(p)) === 0 && early(board()) === early(was), 60_000);
    if (own(board()) !== own(was)) bad("taken back, his own work is another");
    await go(p, on, 700);
    if ((await names(p, "main .plate.early")).length !== 1) bad("taken back it is not one plate again");
    say("taken back with one press: one plate again");
  },

  async time() {
    const spread = (l) => { const s = [...l].sort((a, b) => a - b); return `median ${Math.round(s[s.length >> 1])} ms, worst ${Math.round(s.at(-1))} ms, n ${s.length}`; };
    for (const [name, size, slow] of [["PC", "1280x800", 1], ["phone with a quarter of the processor", "360x880", 4]]) {
      const first = [], took = [];
      for (let i = 0; i < 5; i++) {
        const c = await context(size), p = await c.newPage(); if (slow > 1) await (await c.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: slow });
        await p.goto(`${origin}/?look=today&day=${day}#/${opt.part ?? 1}`); await p.waitForFunction(() => globalThis.firstPicture !== undefined); first.push(await p.evaluate(() => firstPicture));
        if (i === 0) {
          await p.waitForTimeout(1500);
          for (const o of (await names(p, "main .plate.item")).slice(0, 12)) took.push(await p.evaluate((s) => { const a = performance.now(); document.querySelector(s).click(); document.body.getBoundingClientRect(); return performance.now() - a; }, q(o)));
        }
        await c.close();
      }
      say(`${name}: from the address to the first plates ${spread(first)}; from the press to the changed page ${took.length ? spread(took) : "not measured"}`);
    }
  },

  async look() {
    const size = opt.size ?? "1280x800", [w, h] = size.split("x").map(Number), narrow = w < 700, on = opt.part ?? 1, tag = `${day}-p${on}-${size}`;
    for (const [language, scheme] of [["en", "light"], ["ko", "dark"]]) {
      const c = await context(size, { colorScheme: scheme }), p = await open(c, String(on));
      await p.evaluate(async (language) => { const s = await (await fetch("/api/settings")).json(); await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...s, language, scene: "3d" }) }); }, language);
      const look = async (state) => { await p.waitForTimeout(700); for (const f of await faults(p, narrow)) bad(`${tag} ${language}, ${state}: ${f.replace(/[^\x20-\x7e]+/g, "*").slice(0, 160)}`); await shot(p, `${tag}-${language}-${state}`); };
      await p.reload(); await p.waitForSelector(plates, { state: "attached" }); await p.waitForTimeout(1500);
      await look("board");
      const pupils = (await ask(p, on)).rows.filter((r) => r.part === "pupil").map((r) => r.key);
      if (!(h < 430 && w < 500)) for (const [i, k] of pupils.entries()) {
        await go(p, `${on}/${encodeURIComponent(k)}`); await look(`pupil${i + 1}`);
        const o = (await names(p, "main .stage .plate.item"))[0];
        if (o) { await press(p, q(o)); await look(`pupil${i + 1}-hand`); await p.keyboard.press("Escape"); }
        if ((await p.locator("main .plate.early").count()) > 0) { await press(p, "main .plate.early"); await look(`pupil${i + 1}-before`); await take(p, `main ${q(`before:${k}`)}`); await look(`pupil${i + 1}-before-hand`); await p.keyboard.press("Escape"); }
        if (language === "en" && i === 0) { await flat(p, true); await look(`pupil${i + 1}-list`); await flat(p, false); }
      }
      await c.close();
    }
    say(`${size}: two languages, light and dark`);
  },
};
let code = 1;
try { await start(); if (!parts[part]) throw new Error(`no part ${part}`); await parts[part](); code = wrong.size ? 1 : 0; } catch (e) { say(`BROKEN ${String(e.stack ?? e).slice(0, 600)}`); } finally {
  await browser.close().catch(() => {});
  if (service && service.exitCode === null && service.signalCode === null) await end("SIGTERM");
  proxy.close(); for (const s of sessions) s.destroy();
}
say(wrong.size ? `${wrong.size} wrong` : code ? "broken" : "ok");
process.exit(code);
