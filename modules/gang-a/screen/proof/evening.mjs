/**
 * One evening of the class in the room, in a real browser on the real service and runner with the invented class:
 *
 *   GANG_A_PLAYWRIGHT=<directory with playwright-core> node screen/proof/evening.mjs [pictures directory] [pc|phone ...]
 *
 * Both parts have pupils. The homework of today is checked with a grade; the grade stands in the record of that evening and changes the next homework;
 * the next homework is given, the record approved and read back, the lesson closed; on the next lesson day lies what was given. At the end the loop
 * reading of the store: every homework and every verdict on a section must have its basis. Everything that was started ends with this command.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const [pictures, ...more] = process.argv.slice(2), named = more.filter((x) => x === "pc" || x === "phone"), from = process.env.GANG_A_PLAYWRIGHT, root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (!from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/evening.mjs [pictures] [pc|phone ...]"); process.exit(2); }
if (pictures) mkdirSync(pictures, { recursive: true });
const DAY = "2027-01-11", EVENING = Date.parse("2027-01-11T11:05:00Z"), LOGIN = "teacher@tailnet.invalid", ORIGIN = "https://gang-a.invalid", wrong = [], say = (...x) => console.log(...x), bad = (w) => { wrong.push(w); say(`WRONG ${w}`); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(join(tmpdir(), "gang-a-evening-")), page = join(work, "page");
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
/** Service, runner and engine live on the invented evening too (life/clock.ts): what the rules say hangs on the day. */
const later = () => {
  const dir = mkdtempSync(join(work, "clock-")), at = join(dir, "seconds"), ont = execFileSync("sh", ["-c", "command -v ont"]).toString().trim(); writeFileSync(at, String(Math.round((EVENING - Date.now()) / 1000)));
  writeFileSync(join(dir, "ont"), `#!/bin/sh\ncase " $* " in *" --now "*) exec ${ont} "$@" ;; esac\nexec ${ont} --now $(( $(date +%s) + $(cat ${at}) )) "$@"\n`, { mode: 0o700 });
  return { GANG_A_CLOCK: at, PATH: `${dir}:${process.env.PATH}`, BUN_OPTIONS: `--preload=${join(root, "screen/proof/life/clock.ts")}` };
};
let host, heard;
const begin = async () => { host = spawn("bun", [join(root, "screen/proof/life/host.ts"), ORIGIN, page], { cwd: root, stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...later() } }); heard = createInterface({ input: host.stdout })[Symbol.asyncIterator](); socket = (await hear()).socket; };
const end = async () => { if (!host) return; host.stdin.end(); await Promise.race([new Promise((r) => (host.exitCode === null ? host.once("exit", r) : r())), wait(8000)]); host.kill("SIGKILL"); };
const hear = async () => { const l = await heard.next(); if (l.done) throw new Error("service and runner did not start, or ended"); return JSON.parse(l.value); };
const tell = async (...a) => { host.stdin.write(`${JSON.stringify(a)}\n`); const r = await hear(); if ("no" in r) throw new Error(`${a[0]}: ${r.no}`); return r.ok; };

const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core"), home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {});
/** The device's clock: the invented evening, or so many days later. */
const clock = (c, days = 0) => c.addInitScript((by) => { const Real = globalThis.RealDate ?? Date, now = Real.now.bind(Real); globalThis.RealDate = Real; globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now() + by); } static now() { return now() + by; } }; }, EVENING - Date.now() + days * 864e5);
const VEGA = "p-invented-1", ALTAIR = "p-invented-4";
async function walk(name, w, h) {
  await begin(); let n = 0; const phone = w < 700, c = await browser.newContext({ viewport: { width: w, height: h }, timezoneId: "Asia/Seoul", locale: "ko-KR", hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1 }); await clock(c); await c.addInitScript(() => { /* The page draws itself without 3D on software graphics, as this proof has them; here it is told that it has a card. */ const g = WebGL2RenderingContext.prototype, was = g.getParameter; g.getParameter = function (n) { return n === 37446 ? "a card" : was.call(this, n); }; g.clientWaitSync = () => 0x911a; });
  const open = async (part, day = DAY) => { const p = await c.newPage(); p.setDefaultTimeout(15_000); p.on("pageerror", (e) => bad(`${name}: ${String(e.stack).slice(0, 300)}`)); const s = await c.newCDPSession(p); await s.send("Network.enable"); await s.send("Network.emulateNetworkConditions", { offline: false, latency: 1, downloadThroughput: -1, uploadThroughput: -1 }); await p.goto(`${origin}/?day=${day}#/${part}`); await p.waitForSelector(".r-shaft, .r-one"); await p.waitForFunction(() => document.documentElement.classList.contains("k-solid")); await p.waitForTimeout(1500); return p; };
  const press = (p, id) => p.evaluate((x) => { const e = document.querySelector(`dialog [data-press="${x}"]`) ?? document.querySelector(`[data-press="${x}"]`); if (!e) throw new Error(`no ${x}`); if (e.getAttribute("aria-disabled")) throw new Error(`${x} is off: ${e.getAttribute("aria-label")}`); e.click(); }, id);
  /** Nothing of an open tool may run out of its sheet at the right. */
  const runsOut = (p) => p.evaluate(() => { const s = document.querySelector("dialog .r-near-sheet"); if (!s) return ""; const right = s.getBoundingClientRect().right + 1; return [...s.querySelectorAll("*")].filter((e) => e.childElementCount === 0 && e.textContent.trim() && e.getClientRects().length && e.getBoundingClientRect().right > right).map((e) => e.textContent.trim().slice(0, 30)).slice(0, 4).join(" | "); });
  const shot = async (p, what) => { await p.waitForTimeout(900); const out = await runsOut(p); if (out) bad(`${name}: ${what}: runs out of the sheet: ${out}`); if (pictures) await p.screenshot({ path: join(pictures, `evening-${name}-${String(++n).padStart(2, "0")}-${what}.jpg`), type: "jpeg", quality: 82 }); };
  const text = (p, sel = "dialog") => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, " ")).join(" / "), sel), keys = (p) => p.evaluate(() => [...document.querySelectorAll("dialog [data-press]")].map((e) => (e.getAttribute("aria-disabled") ? "-" : "") + e.dataset.press).join(" "));
  const tool = async (p, kind, who) => { if (await p.locator("dialog").count()) { await press(p, "close"); await p.waitForTimeout(900); } await press(p, `job:${kind}`); await p.waitForSelector("dialog .foot, dialog .r-near-sheet"); await p.waitForTimeout(900); if (who && (await p.locator(`dialog [data-press="whom:${who}"][aria-pressed="false"]`).count())) { await press(p, `whom:${who}`); await p.waitForTimeout(900); } await ready(p); };
  /** Until the draft is there: nothing is being read or made. */
  const stand = (p) => p.evaluate(() => document.querySelector("dialog .foot")?.dataset.stand ?? ""), ready = async (p) => { await p.waitForTimeout(500); await p.waitForFunction(() => !["reading", "making"].includes(document.querySelector("dialog .foot")?.dataset.stand ?? "") && !/읽는 중|준비 중/.test(document.querySelector("dialog")?.innerText ?? "")).catch(() => bad(`${name}: it goes on reading`)); await p.waitForTimeout(400); };
  const tellAll = async (p, what) => { say(`${name} ${what}: ${(await text(p)).slice(0, 700)}`); say(`   keys: ${(await keys(p)).slice(0, 700)}`); };
  const PARTS = { 1: [VEGA, "p-invented-2", "p-invented-3"], 2: [ALTAIR, "p-invented-5", "p-invented-6"] }, who = Object.fromEntries([["1", "Vega"], ["2", "Rigel"], ["3", "Mira"], ["4", "Altair"], ["5", "Deneb"], ["6", "Spica"]].map(([k, v]) => [`p-invented-${k}`, v]));
  let p = await open(1); await press(p, "look"); await p.waitForTimeout(600); await press(p, "set:language:ko"); await p.waitForTimeout(400); await press(p, "set:motion:none"); await p.waitForTimeout(400); await press(p, "close"); await p.waitForTimeout(700);
  for (const x of Object.keys(who)) await tell("row", x, "empty");
  await shot(p, "part-1"); await press(p, "part:2"); await shot(p, "part-2"); await press(p, "part:1"); await p.waitForTimeout(700);
  /** What the guess would be, and how he comes back from it with nothing given. */
  const guess = async () => { await tool(p, "next_time", VEGA); if (await p.locator('dialog [data-press="fill"]').count()) { if (/Common divisors \d|이어서|제안은/.test(await text(p, ".nt-slip"))) bad(`${name}: the hidden guess is told`); await press(p, "fill"); await ready(p); } return text(p, ".nt-text"); };
  const before = await guess(); await p.close(); p = await open(1);
  await tool(p, "homework_check", VEGA); await shot(p, "homework"); await press(p, "tab:0"); await p.waitForTimeout(500); await press(p, "grade:2"); await p.waitForTimeout(500); await shot(p, "grade-pressed"); await p.waitForFunction(() => /저장됨/.test(document.querySelector("dialog")?.innerText ?? "")); await shot(p, "grade-kept"); say(`${name}: the grade: ${(await text(p)).slice(0, 260)}`);
  await tool(p, "next_time", VEGA); await shot(p, "next-hidden"); const after = await guess(); say(`${name}: the guess before the grade "${before}", after it "${after}"`); if (before === after) bad(`${name}: the grade does not change the next homework`); await shot(p, "next-filled");
  /** Gives it, answers no question, and waits until the store has it. */
  const give = async (what) => { await press(p, "does:give_homework"); await p.waitForTimeout(700); if (what) await shot(p, what); await p.waitForFunction(() => /숙제 냄\s*저장됨/.test(document.querySelector("dialog")?.innerText ?? ""), null, { timeout: 25_000 }); };
  await give("next-pressed"); await shot(p, "next-given"); if (/저장하는 중/.test(await text(p))) bad(`${name}: a homework that is kept is said to be on its way`);
  /** The record: a line of progress in his words, looked at to its end, saved, and read back. */
  const record = async (x, pictures) => {
    await tool(p, "daily_record", x); await p.locator('dialog textarea[data-field="progress"]').fill("약수와 배수, 문제 풀이"); await p.waitForTimeout(1200); await ready(p); const said = await text(p);
    if (x === VEGA && !/숙제 평가 [ABC]/.test(said)) bad(`${name}: the grade does not stand in the record: ${said.slice(0, 200)}`); if (pictures) { say(`${name}: the record: ${said.slice(0, 330)}`); await shot(p, "record"); }
    await p.evaluate(() => { for (const e of document.querySelectorAll("dialog *")) if (e.scrollHeight > e.clientHeight + 4) e.scrollTop = e.scrollHeight; }); await p.waitForTimeout(500);
    const off = await p.locator('dialog [data-press="does:save"]').getAttribute("aria-disabled"); if (off) { say(`${name}: ${who[x]}: the record cannot be saved: ${await text(p, "dialog .foot")}`); await shot(p, `record-off-${who[x]}`); return; }
    await press(p, "does:save"); await p.waitForTimeout(300); if (pictures) await shot(p, "record-pressed"); await p.waitForFunction(() => document.querySelector("dialog .foot")?.dataset.stand === "confirmed", null, { timeout: 30_000 }).catch(async () => { bad(`${name}: ${who[x]}: the record stands as ${await stand(p)}: ${await text(p, "dialog .foot")}`); await shot(p, `record-stands-${who[x]}`); }); if (pictures) await shot(p, "record-read-back");
  };
  await record(VEGA, true);
  for (const x of PARTS[1].slice(1)) { await tool(p, "next_time", x); await press(p, "fill"); await ready(p); await give(""); await record(x, false); }
  await press(p, "close"); await p.waitForTimeout(900); await shot(p, "part-1-closed"); say(`${name}: part 1 at its end: ${await text(p, ".r-shaft .k-flag, .r-label, .aside-bar")}`);
  // The second part: a grade, and a homework that is another one than the guess.
  await press(p, "part:2"); await p.waitForTimeout(900); await tool(p, "homework_check", ALTAIR); await press(p, "grade:4"); await p.waitForFunction(() => /저장됨/.test(document.querySelector("dialog")?.innerText ?? ""));
  await tool(p, "next_time", ALTAIR); await press(p, (await keys(p)).split(" ").find((k) => k.startsWith("line:"))); await ready(p); await give("next-other-choice"); await shot(p, "next-other-given"); await record(ALTAIR, false);
  for (const x of PARTS[2].slice(1)) { await tool(p, "next_time", x); if (await p.locator('dialog [data-press="fill"]').count()) { await press(p, "fill"); await ready(p); await give(""); } else { say(`${name}: ${who[x]}: no guess: ${(await text(p)).slice(0, 300)}`); await shot(p, `next-${who[x]}`); } await record(x, false); }
  await press(p, "close"); await p.waitForTimeout(900);
  // A section of Deneb with nothing open in it: no guess is told, and he says "done".
  if (phone) { await press(p, "tab:p-invented-5"); await p.waitForTimeout(900); }
  await press(p, "section_state:p-invented-5|ZZ01|12|2"); await p.waitForTimeout(700); await shot(p, "section-in-hand"); await press(p, "verdict:0"); await p.waitForTimeout(9000); await shot(p, "part-2-closed"); say(`${name}: part 2 at its end: ${await text(p, ".r-shaft .k-flag, .r-label, .aside-bar")}`);
  await p.close();
  const read = await tell("loop", DAY, DAY); say(read);
  for (const kind of ["set_homework", "judge_section"]) { const l = read.split("\n").find((x) => x.includes(`- ${kind}:`) && x.includes("basis=")); if (!l || !/ total=(\d+) basis=\1 /.test(l)) bad(`${name}: ${kind} without a basis: ${l ?? "no such decision"}`); }
  // The next lesson day.
  await tell("days", "7"); await clock(c, 7); p = await open(1, "2027-01-18"); await shot(p, "next-lesson"); await tool(p, "homework_check", VEGA); await shot(p, "next-lesson-homework"); const there = await text(p); say(`${name}: on the next lesson day: ${there.slice(0, 300)}`); if (!there.includes("2027-01-18") && !/Linear|Common|Prime/.test(there)) bad(`${name}: what was given does not lie there`);
  await p.close();
  await c.close(); await end(); host = null;
}
let code = 1;
try { for (const x of [["pc", 1440, 900], ["phone", 412, 915]]) if (!named.length || named.includes(x[0])) await walk(...x); code = wrong.length ? 1 : 0; } catch (e) { say(`BROKEN ${String(e.stack ?? e).slice(0, 900)}`); } finally {
  await browser.close().catch(() => {}); await end().catch(() => {}); proxy.close(); proxy.closeAllConnections(); rmSync(work, { recursive: true, force: true });
}
say(wrong.length ? `${wrong.length} wrong` : code ? "broken" : "all right"); process.exit(code);
