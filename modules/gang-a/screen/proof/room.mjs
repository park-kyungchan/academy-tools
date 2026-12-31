/**
 * The room (`?look=bench`) walked in a real browser, in Korean, with the invented class: what a press does, whether anything is cut, how long the page takes.
 *
 *   node screen/proof/room.mjs <gang-a.html> [pictures] [part ...]
 *
 * Parts: `looks` (every picture and what is cut in it), `homework`, `print`, `record` (each from the machine to its end and back), `plate` (an item judged and taken back), `phone`,
 * `kept` (opened anew without its server). `<part>:drawn` walks it as a computer without a graphics card shows it. None named: all, both ways.
 * On the PC: tools/pc-browser.sh <worktree> <pictures> screen/proof/room.mjs '{page}' '{pictures}'.
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const [file, pictures, ...parts] = process.argv.slice(2), from = process.env.GANG_A_PLAYWRIGHT;
if (!file || !from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/room.mjs <gang-a.html> [pictures] [looks|plate|homework|print|record|phone|kept[:drawn] ...]"); process.exit(2); }
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core"), home_ = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home_) && readdirSync(home_).filter((d) => d.startsWith("chromium_headless")).sort().pop();
// Without its 3D the page is drawn by the graphics on a software renderer: the hardest of the ways, and the one that once left a black band. With 3D that alone would take a minute for one picture.
const start = (args) => chromium.launch({ args, ...(shell ? { executablePath: join(home_, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {}) }), plain = await start([]), forced = await start(["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]), wrong = [], say = (...x) => console.log(...x), bad = (where, what) => { wrong.push(what); say(`WRONG ${where}: ${what}`); };
if (pictures) mkdirSync(pictures, { recursive: true });
/** The room without its 3D: said by the name of the part. */
let drawn = false;
const PC = [1440, 900], EVENING = Date.parse("2027-01-11T11:05:00Z"), JOBS = "&job=homework_check&job=daily_record&job=print";

async function open(name, { size = PC, more = "&paper", dark = false, kept = false } = {}) {
  const where = drawn ? `${name}-drawn` : name, touch = size[0] < 700, c = await (drawn ? forced : plain).newContext({ viewport: { width: size[0], height: size[1] }, timezoneId: "Asia/Seoul", colorScheme: dark ? "dark" : "light", hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 }), p = await c.newPage(), solid = () => (drawn ? p.waitForTimeout(400) : p.waitForFunction(() => document.documentElement.classList.contains("k-solid"), null, { timeout: 25000 })); p.setDefaultTimeout(8000);
  // The invented evening is now, or no board would be today's.
  if (kept) await p.addInitScript((by) => { const now = Date.now.bind(Date), Real = Date; globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now() + by); } static now() { return now() + by; } }; }, EVENING - Date.now());
  p.on("pageerror", (e) => bad(where, String(e.stack).slice(0, 300))); p.on("console", (m) => { if (m.type() === "error") bad(where, m.text().slice(0, 200)); });
  await p.goto(`file://${resolve(file)}?patient&bare${drawn ? "&drawn" : ""}${JOBS}${more}`);
  await p.waitForFunction(() => globalThis.gangA?.page.desk.pupils().length > 0); await p.evaluate(() => { gangA.page.desk.change({ language: "ko" }); gangA.service.jobs.pace = 350; });
  await solid(); await p.waitForTimeout(1200);
  const press = async (id) => { const k = p.locator(`[data-press="${id}"]`).first(); await (touch ? k.tap() : k.click()); };
  const t = { p, where, press, rest: (ms = 900) => p.waitForTimeout(ms), shot: async (name) => { if (pictures) await p.screenshot({ path: join(pictures, `${name}${drawn ? "-drawn" : ""}.jpg`), type: "jpeg", quality: 82, timeout: 40000 }); if (drawn) for (const b of await black(p)) bad(`${where} ${name}`, `black from ${b[0]} to ${b[1]}`); }, solid, until: (f, x) => p.waitForFunction(f, x),
    /** Words that do not fit into what holds them, keys whose word leaves the body, targets he cannot press, and a page wider than itself. */
    cut: async (name, long) => { const short = []; for (const f of await p.evaluate(() => {
      const out = [], top = document.querySelector("dialog.near") ?? document.getElementById("app"), W = document.documentElement.clientWidth, seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && r.left < W && r.right > 0; };
      if (document.documentElement.scrollWidth > W) out.push(`sideways by ${document.documentElement.scrollWidth - W}`);
      for (const e of top.querySelectorAll("strong, small, span, h2, h3, p, b")) { if (!seen(e) || e.closest("[aria-hidden]") || getComputedStyle(e).display === "inline") continue; if (e.scrollWidth > e.clientWidth + 1 || (e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== "visible")) out.push(`cut: ${e.textContent.slice(0, 40)}`); }
      for (const e of top.querySelectorAll("button")) { if (!seen(e) || e.closest(".k-word, .r-roll, .hw-place")) continue; const box = e.getBoundingClientRect(), all = document.createRange(); all.selectNodeContents(e); for (const r of all.getClientRects()) if (r.width > 0 && (r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 4 || r.bottom > box.bottom + 4)) { out.push(`leaves its key: ${e.textContent.slice(0, 40)}`); break; } if (box.right > W + 1 || box.left < -1) out.push(`outside the page: ${e.textContent.slice(0, 40)}`); if (box.width < 47 || (box.height < 45)) out.push(`target ${Math.round(box.width)}x${Math.round(box.height)}: ${e.textContent.slice(0, 30)}`); }
      return [...new Set(out)];
    })) if (long?.test(f)) short.push(f); else bad(`${where} ${name}`, f); if (short.length) say(`${where} ${name}: ${short.length} long names end in …`); },
    /** Nothing may be drawn once all is still; one picture for each drawing of the page itself is no unrest. */
    still: async (name) => { await p.waitForTimeout(1500); /* One picture takes this software card two or three seconds: what still falls must have landed, within half a minute, before rest is measured. */ if (!(await p.evaluate(async () => { const s = gangA.page.stage.scene; if (!s) return true; const draw = s.draw.bind(s); let last = performance.now(); const from = last; s.draw = (...x) => { const y = draw(...x); last = performance.now(); return y; }; while (performance.now() - last < 4000 && performance.now() - from < 30_000) await new Promise((f) => setTimeout(f, 200)); s.draw = draw; return performance.now() - last >= 4000; }))) bad(`${where} ${name}`, "never comes to rest"); const n = await p.evaluate(async () => { const s = gangA.page.stage.scene; if (!s) return document.getAnimations().filter((a) => a.playState === "running").length; const draw = s.draw.bind(s); const stage = gangA.page.stage, lay = stage.lay; let n = 0, laid = 0; stage.lay = function (x) { laid++; return lay.call(this, x); }; s.draw = (...x) => { n++; return draw(...x); }; await new Promise((f) => setTimeout(f, 3000)); s.draw = draw; delete stage.lay; return n - laid; }); say(`${where} ${name}: ${n} pictures in 3 s of rest`); if (n > 1) bad(`${where} ${name}`, `draws ${n} pictures at rest`); },
    said: () => p.evaluate(() => ({ foot: document.querySelector(".near .foot .state")?.innerText ?? "", stand: document.querySelector(".near .foot")?.dataset.stand ?? "", window: document.querySelector(".r-window")?.innerText ?? "", off: [...document.querySelectorAll(".near [aria-disabled=true]")].map((x) => x.innerText.replace(/\s+/g, " ")).join(" | ") })),
    end: async () => { const ms = await p.evaluate(() => gangA.page.took.map((x) => Math.round(x))); say(`${where}: presses answered in ${ms.join(", ")} ms`); if (Math.max(0, ...ms) > 150) bad(where, `a press took ${Math.max(...ms)} ms`); await c.close(); } };
  return t;
}
/** Rows of the picture that are black over most of their width: nothing of the room is. */
const black = async (p) => p.evaluate(async (b) => {
  const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob()), c = new OffscreenCanvas(i.width, i.height), x = c.getContext("2d"); x.drawImage(i, 0, 0);
  const d = x.getImageData(0, 0, i.width, i.height).data, out = []; let from = -1;
  for (let y = 0; y <= i.height; y++) { let n = 0; if (y < i.height) for (let k = 0; k < i.width; k++) { const o = (y * i.width + k) * 4; if (d[o] < 4 && d[o + 1] < 4 && d[o + 2] < 4) n++; } const is = n > i.width * 0.4; if (is && from < 0) from = y; if (!is && from >= 0) { if (y - from > 8) out.push([from, y]); from = -1; } }
  return out;
}, (await p.screenshot({ type: "png", timeout: 40000 })).toString("base64"));
const machine = (t, kind) => t.p.evaluate((k) => document.querySelector(`[data-press="job:${k}"] .r-label`).innerText.replace(/\s+/g, " "), kind);
const home = async (t) => { await t.press("close"); await t.until(() => !document.querySelector("dialog")); await t.rest(700); };

const walks = {
  /** Six pupils with six evenings: each flag leads to the thing it names, and no two shafts say the same. */
  async six() {
    const t = await open("six", { more: "&six&paper&job=marks&job=clinic&job=next_time" }); await t.shot("home-6"); await t.cut("");
    const says = await t.p.evaluate(() => [...document.querySelectorAll(".r-shaft")].map((s) => ({ who: s.getAttribute("aria-label"), away: !!s.querySelector(".r-blind"), line: s.querySelector(".r-name span").innerText, flags: [...s.querySelectorAll(".k-flag")].map((f) => f.dataset.press.split(":")[1]).join("+"), heights: [...s.querySelectorAll(".k-rings")].map((r) => r.offsetHeight).join("+") })));
    for (const s of says) say(JSON.stringify(s)); if (new Set(says.map((s) => [s.away, s.line, s.flags, s.heights].join("|"))).size !== says.length) bad("six", "two pupils look the same");
    const rows = await t.p.evaluate(() => [...document.querySelectorAll(".r-tells")].map((x) => [...x.children].map((r) => Math.round(r.getBoundingClientRect().top)).join())); if (rows.some((r) => r.split(",").some((y, i) => Math.abs(y - rows[0].split(",")[i]) > 1))) bad("six", `the rows of the machines are not at one height: ${[...new Set(rows)].join(" / ")}`);
    const met = new Set(), flags = await t.p.evaluate(() => [...document.querySelectorAll(".k-flag")].map((f) => f.dataset.press));
    for (const id of flags) { const [, kind, key] = id.split(":"); await t.press(id); await t.rest(500); const is = await t.p.evaluate(() => { const s = gangA.page.desk.sheet; return s?.is === "job" ? `${s.job.face.kind}:${s.job.face.about?.(s.job) ?? s.job.subject}` : "nothing"; }); if (is !== `${kind}:${key}`) bad("six", `${id} led to ${is}`); if (!met.has(kind)) { met.add(kind); await t.cut(kind); await t.shot(`${kind}-6`); } await home(t); }
    say(`${flags.length} flags, each pressed once`); await t.press("pupil:p-invented-4"); await t.rest(700); await t.cut("one"); await t.shot("one-of-6"); await t.p.evaluate(() => gangA.page.desk.out()); await t.rest(500); await t.press("part:2"); await t.rest(900); await t.cut("part 2"); await t.shot("part-2"); await t.still("six"); await t.end();
  },
  /** Below the bar of the practice house, with names as long as real ones, in both languages: nothing lies under the edge or behind another thing. And a key while the service takes its time. */
  async bar() {
    const LONG = /세 수의|약수와 배수/;
    for (const [name, size] of [["", PC], ["phone-", [412, 915]]]) for (const lang of ["ko", "en"]) {
      const t = await open(`bar-${name}${lang}`, { size, more: "&six&real&paper&job=marks&job=clinic&job=next_time" }); await t.p.evaluate(([px, l]) => { document.documentElement.style.setProperty("--bar", px); gangA.page.desk.change({ language: l }); dispatchEvent(new Event("resize")); }, [size[0] < 700 ? "48px" : "32px", lang]); await t.rest(1500);
      const under = () => t.p.evaluate(() => { const { clientWidth: across, clientHeight: down } = document.documentElement, out = []; for (const e of document.querySelectorAll(".r-label strong, .r-label small, .r-label span")) { const r = e.getBoundingClientRect(); if (r.width === 0 || r.left < 0 || r.right > across || (document.documentElement.scrollHeight > down + 1 && r.top > down)) continue; const at = document.elementFromPoint((r.left + r.right) / 2, Math.min(r.bottom - 2, down - 1)), key = e.closest("button, [data-press]"); if (r.bottom > down || (key && at && !key.contains(at))) out.push(`${e.textContent.slice(0, 30)} ends at ${Math.round(r.bottom)} of ${down}`); } return out; });
      if (size === PC) for (const x of await under()) bad(`bar ${lang}`, x);
      await t.cut("", LONG); await t.shot(`bar-${name}${lang}`); if (size !== PC) { await t.p.evaluate(() => scrollTo(0, 9999)); await t.rest(); await t.shot(`bar-${name}${lang}-below`); await t.p.evaluate(() => scrollTo(0, 0)); }
      await t.p.evaluate(() => gangA.page.desk.goPupil("p-invented-4")); await t.rest(); await t.cut("one", LONG); await t.shot(`bar-${name}${lang}-one`); await t.p.evaluate(() => gangA.page.desk.out()); await t.rest(500);
      if (lang === "ko") { const [job, key] = size === PC ? ["print", "does:print_n_sheets"] : ["homework_check", "grade:3"]; await t.press(`job:${job}`); await t.until(() => gangA.page.desk.sheet?.job?.ready); await t.rest(); await t.p.evaluate(() => { gangA.service.line.slow = 2500; }); await t.press(key); await t.rest(200); const off = (await t.said()).off; const { foot } = await t.said(); if (!/누름|적었습니다/.test(foot) || !/\S/.test(off)) bad("bar", `a pressed key says ${foot}`); await t.shot(`bar-${name}works`); await t.cut("works", LONG); }
      await t.p.context().close();
    }
  },
  async looks() {
    for (const [name, o, go] of [["home-3", {}], ["home-6", { more: "&six&paper" }], ["home-60", { more: "&full=60" }], ["dark", { dark: true }], ["home-350", { more: "&full=2100" }],
      ["pupil", {}, async (t) => { await t.p.evaluate(() => { gangA.page.desk.goPupil("p-invented-3"); }); await t.rest(); await t.p.locator(".r-tray .k-marble").first().click(); }],
      ["pupil-6", { more: "&six" }, (t) => t.p.evaluate(() => { gangA.page.desk.goPupil("p-invented-5"); })]]) { const t = await open(name, o); await go?.(t); await t.rest(); await t.shot(name); await t.cut(""); await t.p.context().close(); }
  },
  async plate() {
    const t = await open("plate"), n = () => t.p.evaluate(() => gangA.page.desk.pupils().reduce((a, x) => a + x.count, 0)), before = await n();
    if (await t.p.locator(".r-keys .k-key:not(.off)").count()) bad("plate", "a verdict key is on with nothing in his hand");
    await t.p.locator(".r-shaft .k-marble").first().click(); await t.rest(150); await t.p.locator(".r-keys .k-key").first().click(); await t.rest(1500); if (await n() !== before - 1) bad("plate", `${before} open, then ${await n()}`);
    await t.still("home"); await t.shot("home-after"); await t.press("take-back"); await t.rest(1200); if (await n() !== before) bad("plate", "taking back did not bring it back"); await t.end();
  },
  async homework() {
    const t = await open("homework"); say("the machine says:", await machine(t, "homework_check")); await t.press("job:homework_check"); await t.rest(230); await t.shot("half-way"); await t.rest(); await t.still("near"); await t.cut("open"); await t.shot("homework");
    await t.press("tab:1"); await t.rest(400); await t.press("grade:3"); await t.rest(500); await t.shot("homework-stamped"); await t.p.evaluate(() => { gangA.page.desk.flushMoments(); }); await t.until(() => gangA.page.desk.sheet.job.said?.how === "kept"); await t.rest(700); say(JSON.stringify(await t.said())); await t.cut("kept"); await t.shot("homework-kept");
    await home(t); say("and then:", await machine(t, "homework_check")); await t.end();
  },
  async print() {
    const t = await open("print"); say("the machine says:", await machine(t, "print")); await t.press("job:print"); await t.until(() => gangA.page.desk.sheet?.job?.ready); await t.rest(); say(JSON.stringify(await t.said())); await t.cut("open"); await t.shot("print");
    await t.press("does:print_n_sheets"); await t.rest(500); await t.shot("print-runs"); await t.until(() => document.querySelector(".foot")?.dataset.stand === "confirmed"); await t.rest(); say(JSON.stringify(await t.said())); await t.cut("done"); await t.shot("print-done");
    await home(t); say("and then:", await machine(t, "print")); await t.press("job:print"); await t.rest(600); say("pressed again with nothing waiting:", JSON.stringify(await t.said())); await t.end();
  },
  async record() {
    const t = await open("record"); say("the machine says:", await machine(t, "daily_record")); await t.press("job:daily_record"); await t.until(() => gangA.page.desk.sheet?.job?.ready); await t.press("whom:p-invented-1"); await t.until(() => gangA.page.desk.sheet?.job?.ready && gangA.page.desk.sheet.job.subject === "p-invented-1"); await t.rest(); say(JSON.stringify(await t.said())); await t.cut("open"); await t.shot("record");
    await t.p.evaluate(() => { const i = document.querySelector(".inside"); i.scrollTop = i.scrollHeight; }); await t.rest(300);
    await t.press("does:save_record").catch(async () => { say("keys:", await t.p.evaluate(() => [...document.querySelectorAll(".foot button")].map((x) => x.dataset.press).join())); await t.p.locator(".foot .main").first().click(); }); await t.rest(400); await t.shot("record-runs"); await t.until(() => document.querySelector(".foot")?.dataset.stand === "confirmed"); await t.rest(); say(JSON.stringify(await t.said())); await t.cut("done"); await t.shot("record-done");
    await home(t); say("and then:", await machine(t, "daily_record")); await t.end();
  },
  /** The evening is on the device; the page is opened anew, and its server says nothing. */
  async kept() {
    for (const [name, size] of [["kept", PC], ["kept-phone", [412, 915]]]) {
      const t = await open(name, { size, kept: true }), live = await t.p.evaluate(() => { gangA.page.desk.keepBoard(true); return gangA.page.desk.pupils().map((x) => x.count).join(); }); await t.rest(500);
      await t.p.goto(`${t.p.url().split("#")[0]}&today=never`); await t.until(() => gangA.page.desk.keptAt !== ""); await t.p.evaluate(() => { gangA.page.desk.settings = { ...gangA.page.desk.settings, language: "ko" }; gangA.page.desk.changed(); }); await t.solid(); await t.rest(1200);
      const is = await t.p.evaluate(() => ({ counts: gangA.page.desk.pupils().map((x) => x.count).join(), band: document.querySelector(".kept-band")?.innerText ?? "", px: parseFloat(getComputedStyle(document.querySelector(".kept-band strong")).fontSize), on: [...document.querySelectorAll("[data-press]")].filter((e) => /^(verdict|job|digit|scene|look|class|counter|take-back)/.test(e.dataset.press) && !e.hasAttribute("aria-disabled")).map((e) => e.dataset.press) }));
      if (is.counts !== live) bad(name, `kept ${is.counts}, live ${live}`); if (!is.band.includes("8:05")) bad(name, `the time is not there: ${is.band}`); if (is.on.length) bad(name, `a key is on: ${is.on.join()}`);
      say(`${t.where}: "${is.band.replace(/\s+/g, " ")}", the time in ${is.px} px`); await t.cut("kept"); await t.shot(name); await t.still("kept");
      await t.p.locator('[data-press="job:homework_check"]').first().click({ force: true }); await t.rest(500); if (await t.p.locator("dialog").count()) bad(name, "a tool opened"); await t.shot(`${name}-pressed`);
      await t.p.evaluate(() => { gangA.page.desk.goPupil("p-invented-3"); }); await t.rest(); await t.cut("kept, one pupil"); await t.shot(`${name}-pupil`); await t.end();
    }
  },
  async phone() {
    for (const [name, size, more] of [["phone", [430, 932], "&paper"], ["phone-412", [412, 915], "&paper"], ["phone-360", [360, 760], "&paper"], ["phone-412-6", [412, 915], "&six&paper"], ["phone-360-6", [360, 760], "&six"]]) {
      const t = await open(name, { size, more }); await t.shot(name); await t.cut(""); await t.p.evaluate(() => { const r = document.querySelector(".r-roll"); r.scrollLeft = r.clientWidth * 0.6 + 20; }); await t.rest(600); await t.shot(`${name}-rolled`);
      if (name === "phone") say(JSON.stringify(await t.p.evaluate(async () => { document.querySelector('[data-press="job:daily_record"]').click(); await new Promise((f) => setTimeout(f, 1200)); const o = [".r-near-machine", ".r-engine", ".r-engine .foot", ".r-engine .foot-keys", ".r-engine .of-main", ".r-engine .of-main .key", ".r-engine .state", ".r-engine .course", ".r-blocks", ".r-near-apron"].map((q) => { const e = document.querySelector(q), r = e?.getBoundingClientRect(); return r && [q, Math.round(r.top), Math.round(r.bottom)]; }); document.querySelector('[data-press="close"]').click(); await new Promise((f) => setTimeout(f, 700)); return o; })));
      if (name.endsWith("-6")) { await t.p.context().close(); continue; }
      for (const kind of ["homework_check", "daily_record"]) { await t.p.evaluate((k) => document.querySelector(`[data-press="job:${k}"]`).click(), kind); await t.until(() => gangA.page.desk.sheet?.job?.ready); await t.rest(); await t.shot(`${name}-${kind}`); await t.cut(kind); await home(t); }
      await t.end();
    }
  },
};
for (const w of parts.length ? parts : [":drawn", ""].flatMap((d) => Object.keys(walks).map((n) => n + d))) { drawn = w.endsWith(":drawn"); await walks[w.split(":")[0]]().catch((e) => bad(w, `stopped: ${String(e.message ?? e).split("\n").slice(0, 3).join(" ")}`)); }
await plain.close(); await forced.close(); say(wrong.length ? `${wrong.length} wrong` : "all right"); process.exit(wrong.length ? 1 : 0);