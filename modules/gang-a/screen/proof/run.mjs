/**
 * The page in a real browser, with the invented class. Needs a Playwright and its Chromium from outside this module:
 *
 *   GANG_A_PLAYWRIGHT=<directory with playwright-core> node screen/proof/run.mjs <gang-a.html> <part> [pictures directory]
 *
 * Parts: sizes, letters, long, presses, time, day, line, bench, or `all` (all but time, which wants a browser of its own). Each ends 1 with what is wrong, in lines. On a busy
 * computer take a piece of one: `sizes/1` to `sizes/9` (one size each), `presses/1` to `presses/5`, `time/1` to
 * `time/3` (a PC, a PC and a phone with a quarter of the processor). The pictures are taken in light with English and in dark with Korean.
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { faults } from "./faults.mjs";

const [file, part, pictures] = process.argv.slice(2), from = process.env.GANG_A_PLAYWRIGHT;
if (!file || !part || !from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/run.mjs <gang-a.html> sizes|letters|long|presses|time|day|line|bench|all [pictures]"); process.exit(2); }
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core");
const home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch({ ...(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {}), // Only 3D needs the emulated graphics card. It is far slower than any real one, so a press is timed without it.
  args: part.startsWith("time") ? ["--disable-gpu"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const piece = Number(part.split("/")[1] ?? 0), wrong = new Set(), say = (...x) => console.log(...x);
// Said at once: a run that is cut short has still told what it found.
const bad = (where, what) => { const line = `${where}: ${what}`; if (!wrong.has(line)) { wrong.add(line); say(`WRONG ${line}`); } };
if (pictures) mkdirSync(pictures, { recursive: true });

async function open({ w = 1280, h = 800, dark = false, still = true, fold, query = "bare&drawn", place = "", language, where = "" }) {
  const narrow = w < 700;
  const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light", reducedMotion: still ? "reduce" : "no-preference", hasTouch: narrow, isMobile: narrow, deviceScaleFactor: narrow ? 2 : 1 });
  const p = await c.newPage(); p.setDefaultTimeout(20000);
  p.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/GPU stall|ReadPixels/.test(m.text())) bad(where, `console: ${m.text()}`); });
  p.on("pageerror", (e) => bad(where, `error: ${String(e.stack).slice(0, 300)}`));
  p.on("request", (r) => { if (!/^(data|file|blob):/.test(r.url())) bad(where, `goes out: ${r.url()}`); });
  // The browser itself plays the folded phone, so the page asks its real interface.
  if (fold) await (await c.newCDPSession(p)).send("Emulation.setDevicePostureOverride", { posture: { type: fold } });
  await p.goto(`file://${resolve(file)}?look=today&${query}${place ? `#/${place}` : ""}`);
  await p.waitForFunction(() => globalThis.gangA?.page.desk.pupils().length > 0 && document.querySelector("main .bed, main .list"));
  if (language) { await p.evaluate((l) => gangA.page.desk.change({ language: l }), language); await p.waitForTimeout(60); }
  return p;
}
const object = (o) => `[data-object="${o}"]`, item = (k) => object(`attempt_item:lms:${k}`);
const MIRA5 = item("910000000005|5"), MIRA4 = item("910000000004|4"), RIGEL3 = item("910000000003|3"), RIGEL7 = item("910000000003|7");
const verdict = (word) => `.verdict.v-${word}`;
const stand = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); return e ? (e.classList.contains("up") ? "up" : "level") : "gone"; }, sel);
const settled = (p) => p.waitForFunction(() => gangA.page.desk.outbox.waiting.length === 0);


const SIZES = [[1280, 800], [1920, 1080], [360, 760], [360, 760, "folded"], [360, 880], [374, 360], [430, 932], [512, 641], [820, 1180]];

const parts = {
  async sizes() {
    const jobs = SIZES.flatMap(([w, h, fold]) => [[false, "en"], [true, "ko"], [false, "ko"], [true, "en"]].map(([dark, language]) => async () => {
      const where = `${w}x${h}${fold ? " folded" : ""} ${dark ? "dark" : "light"} ${language}`, p = await open({ w, h, fold, dark, language, where }), narrow = w < 700, look = async (state) => { for (const f of await faults(p, narrow)) bad(`${where}, ${state}`, f); };
      const shot = async (n) => { if (pictures && dark === (language === "ko")) await p.screenshot({ path: join(pictures, `${w}x${h}${fold ? "-folded" : ""}-${dark ? "dark" : "light"}-${language}-${n}.png`) }); };
      await look("open"); await shot("board");
      const mode = await p.evaluate(() => gangA.page.layout.mode);
      if ((mode === "half") !== Boolean(fold)) bad(where, `laid out as ${mode}`);
      if (mode !== "glance") {
        await p.locator(MIRA5).click(); await look("in hand"); await shot("in-hand");
        await p.evaluate(() => gangA.page.desk.goPupil("p-invented-3")); await p.waitForTimeout(80); await look("pupil"); await shot("pupil");
        await p.evaluate(() => gangA.page.desk.change({ scene: "flat" })); await p.waitForTimeout(80); await look("list"); if (dark) await shot("list");
      }
      await p.evaluate(() => { gangA.page.desk.show({ is: "look" }); }); await p.waitForTimeout(80); await look("look"); if (!dark) await shot("look");
      await p.context().close();
    })).filter((_, i) => !piece || (i >> 2) + 1 === piece);
    for (const job of jobs) await job();
    say(`${jobs.length} pages looked at, each in five states`);
  },

  async long() {
    // A book as real ones are: long titles, many units, three levels. No label under the ball, no item of today folded away.
    for (const [w, h, language] of [[1280, 800, "ko"], [1920, 1080, "en"], [360, 760, "ko"], [820, 1180, "en"]]) for (const place of w < 900 ? ["1/p-invented-3"] : ["", "1/p-invented-3"]) {
      const where = `long book ${w}x${h} ${place ? "pupil" : "board"}`, p = await open({ w, h, language, where, place, query: "bare&drawn&long" });
      for (const f of await faults(p, w < 700)) bad(where, f);
      const shown = await p.locator(".plate.item b").allTextContents(); for (const n of ["1", "5"]) if (!shown.includes(n)) bad(where, `item ${n} of today is folded away`);
      for (const f of await p.evaluate(() => [...document.querySelectorAll(".way")].flatMap((way) => {
        const ball = way.querySelector(".ball").getBoundingClientRect(), on = [];
        for (const lip of way.querySelectorAll(".lip")) {
          const style = getComputedStyle(lip), box = lip.getBoundingClientRect(), left = box.left + parseFloat(style.paddingLeft), right = box.right - parseFloat(style.paddingRight), all = document.createRange(); all.selectNodeContents(lip);
          for (const r of all.getClientRects()) if (Math.max(r.left, left) < ball.right - 3 && Math.min(r.right, right) > ball.left + 3) { on.push(`the ball lies on ${lip.textContent}`); break; }
        }
        return on;
      }))) bad(where, f);
      if (pictures) await p.screenshot({ path: join(pictures, `long-${w}-${place ? "pupil" : "board"}.png`) });
      await p.context().close();
    }
    say("a long book, at four sizes");
  },

  async letters() {
    // The largest letters he may choose must not break the page either.
    for (const [w, h] of [[1280, 800], [360, 760]]) { const p = await open({ w, h, where: `${w} with 24 px` }); await p.evaluate(() => gangA.page.desk.change({ text_px: 24, parts_scale: 1.3 })); await p.waitForTimeout(80); for (const f of await faults(p, w < 700)) if (/sideways|covered|off the page/.test(f)) bad(`${w} with 24 px`, f); if (pictures) await p.screenshot({ path: join(pictures, `${w}-24px.png`) }); await p.context().close(); }
    // Nor the smallest: there every word gets smaller, and none smaller than he said.
    for (const [w, h] of [[1280, 800], [360, 760]]) {
      const where = `${w} with 11 px`, p = await open({ w, h, where }); await p.evaluate(() => gangA.page.desk.change({ text_px: 11 })); await p.waitForTimeout(80);
      for (const f of await faults(p, w < 700)) if (!/letters|px of text/.test(f)) bad(where, f);
      const sizes = await p.evaluate(() => { const by = {}, walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const e = walk.currentNode.parentElement; if (!walk.currentNode.data.trim() || !e.getClientRects().length) continue; const s = Math.round(parseFloat(getComputedStyle(e).fontSize) * 10) / 10; by[s] ??= walk.currentNode.data.trim().slice(0, 30); } return by; });
      for (const [s, text] of Object.entries(sizes)) if (Number(s) < 11 || Number(s) > 30) bad(where, `"${text}" has ${s} px`);
      if (pictures) await p.screenshot({ path: join(pictures, `${w}-11px.png`) }); await p.context().close();
    }
    say("letters of 24 and 11 px, on a PC and a phone");
  },

  async presses() {
    // Finger, mouse, keyboard: two presses, one back.
    for (const [how, o] of [["mouse", {}], ["finger", { w: 360, h: 760 }], ["keyboard", {}]].filter((_, i) => !piece || i + 1 === piece)) {
      const p = await open({ ...o, where: how }); let n = 0;
      await p.evaluate(() => { gangA.page.desk.present = "p-invented-3"; });
      const go = async (sel, key) => { n++; if (how === "keyboard") await p.keyboard.press(key); else if (how === "finger") await p.locator(sel).tap(); else await p.locator(sel).click(); };
      await go(MIRA5, "5"); await go(verdict("done"), "d");
      if ((await stand(p, MIRA5)) !== "level") bad(how, "two presses made no verdict");
      say(`${how}: a verdict in ${n} presses`);
      await go(".back", "Backspace");
      if ((await stand(p, MIRA5)) !== "up") bad(how, "one press did not take it back");
      await p.context().close();
    }
    // The same presses in the list, by keyboard alone.
    if (!piece || piece === 4) {
    const l = await open({ where: "list" });
    await l.keyboard.press("l"); await l.waitForTimeout(650); await l.locator(`.line${MIRA5}`).focus(); await l.keyboard.press("Enter"); await l.keyboard.press("d");
    if (!/Done/.test(await l.locator(`.line${MIRA5}`).textContent())) bad("list", "Enter and D made no verdict"); await l.context().close(); say("list: Enter and a letter");
    }
    // What he chose to go to takes his press at once, a double tap is one press, and what slid under his finger from outside takes none (R13).
    if (piece && piece !== 5) return;
    for (const [how, w, h, first, then, is] of [["finger", 360, 760, ".tab:nth-of-type(2)", RIGEL3, "hand"], ["mouse", 1440, 900, '[data-press="pupil:p-invented-3"]', '[data-press="job:clinic:p-invented-3"]', "sheet"]]) for (const ms of [0, 100, 250, 400]) {
      const q = await open({ w, h, where: `${how} after ${ms} ms` }), places = {};
      const tap = async (sel) => { const b = places[sel] ?? await q.locator(sel).first().boundingBox(), x = b.x + b.width / 2, y = b.y + Math.min(b.height / 2, 60); if (how === "finger") await q.touchscreen.tap(x, y); else await q.mouse.click(x, y); };
      // Where it will lie is measured beforehand, so that the press comes when it says.
      await tap(first); await q.waitForTimeout(700); places[then] = await q.locator(then).first().boundingBox(); await q.evaluate(() => gangA.page.desk.goTo("")); await q.waitForTimeout(700);
      await tap(first); await q.waitForTimeout(ms); await tap(then); await q.waitForTimeout(400);
      if (!(await q.evaluate((is) => (is === "hand" ? gangA.page.desk.hand !== "" : gangA.page.desk.sheet?.is === "job" && gangA.page.desk.sheet.job.face.kind === "clinic"), is))) bad(`${how} after ${ms} ms`, "the press is lost");
      await q.context().close();
    }
    const d = await open({ w: 1440, h: 900, where: "double tap" }), at = await d.locator('[data-press="pupil:p-invented-3"]').boundingBox();
    await d.mouse.dblclick(at.x + 100, at.y + 150, { delay: 20 }); await d.waitForTimeout(100);
    const place = () => d.evaluate(() => gangA.page.desk.address());
    if ((await place()) !== "1/p-invented-3") bad("double tap", `it went on to ${await place()}`);
    await d.waitForTimeout(400); await d.mouse.click(at.x + 100, at.y + 150); if ((await place()) === "1/p-invented-3") bad("double tap", "a later press at the same place is lost");
    await d.context().close();
    const m = await open({ w: 1440, h: 900, where: "slid" }), one = await m.locator('[data-press="pupil:p-invented-3"]').boundingBox();
    await m.evaluate(() => { const e = document.querySelector('[data-press="pupil:p-invented-3"]').closest("[data-id]"); e.parentElement.style.paddingTop = "241px"; gangA.page.desk.touch(); });
    await m.waitForTimeout(700); await m.evaluate(() => { document.querySelector('[data-press="pupil:p-invented-3"]').closest("[data-id]").parentElement.style.paddingTop = ""; gangA.page.desk.touch(); });
    await m.waitForTimeout(50); await m.mouse.click(one.x + 100, one.y + 241 + 100);
    if ((await m.evaluate(() => gangA.page.desk.line?.word)) !== "moved_press_again" || (await m.evaluate(() => gangA.page.desk.at.pupil))) bad("slid", "a key that slid under the pointer took the press");
    await m.waitForTimeout(700); await m.mouse.click(one.x + 100, one.y + 241 + 100); if (!(await m.evaluate(() => gangA.page.desk.at.pupil))) bad("slid", "after the rest it takes none");
    await m.context().close(); say("a press after 0, 100, 250 and 400 ms is taken; a double tap is one press; a key that slid takes none for 0.6 s");
  },

  async time() {
    // The time of a press, six pupils and 200 open items; also with a processor held back to a quarter, as on a phone.
    for (const [where, slow, o] of [["PC", 1, {}], ["PC", 4, {}], ["phone", 4, { w: 360, h: 760 }]].filter((_, i) => !piece || i + 1 === piece)) {
      const p = await open({ ...o, query: "bare&drawn&full=200", still: false, where: "time" });
      if (slow > 1) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: slow });
      const t = await p.evaluate(async () => {
        const took = [], empty = [], next = async (does) => { const t = performance.now(); does(); await new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); })); return performance.now() - t; };
        // An empty picture before each press shows what the computer itself takes at that moment.
        const press = async (e) => { empty.push(await next(() => {})); took.push(await next(() => e.click())); };
        const up = () => [...document.querySelectorAll(".plate.item.up:not(.t-unmarked)")];
        for (let i = 0; i < 12; i++) {
          // A phone shows one unit of one pupil; when it is empty he goes to the next pupil.
          if (!up().length) { gangA.page.desk.nextPupil(); await new Promise((r) => setTimeout(r, 700)); }
          const plates = up(); await press(plates[(i * 7) % plates.length]); await press(document.querySelector(".v-done")); await new Promise((r) => setTimeout(r, 40)); }
        took.sort((a, b) => a - b); empty.sort((a, b) => a - b); return { empty: Math.round(empty[empty.length >> 1]), emptyMost: Math.round(empty.at(-1)), n: took.length, middle: Math.round(took[took.length >> 1]), p95: Math.round(took[Math.floor(took.length * 0.95)]), most: Math.round(took.at(-1)), items: gangA.page.desk.pupils().reduce((n, p) => n + p.count, 0) + 12 };
      });
      say(`press to picture, ${where}, ${t.items} open items, processor 1/${slow}: middle ${t.middle} ms, 95 of 100 within ${t.p95} ms, longest ${t.most} ms (${t.n} presses; an empty picture: middle ${t.empty}, longest ${t.emptyMost})`);
      if (t.p95 > 150) bad("time", `${t.p95} ms, ${where} at 1/${slow}`);
      await p.context().close();
    }
  },

  async day() {
    const p = await open({ where: "day" }), press = async (sel) => { await p.locator(sel).click(); }, says = () => p.locator(".in-hand").textContent();
    const rigel = object("section_state:p-invented-2|ZZ01|12|1"), old = object("section_state:p-invented-3|ZZ01|11|2"), young = object("section_state:p-invented-3|ZZ01|12|1");
    await press(rigel); await p.locator(verdict("done")).click({ force: true }); if (!/still open/.test(await says())) bad("day", `open work is not named: ${await says()}`);
    await press(RIGEL3); await press(verdict("done")); if ((await stand(p, RIGEL3)) !== "level") bad("day", "item 3");
    await press(RIGEL7); await press(verdict("right")); if ((await stand(p, RIGEL7)) !== "level") bad("day", "item 7");
    await press(rigel); await press(verdict("done")); await settled(p); if ((await stand(p, rigel)) !== "level") bad("day", "the section is not done");
    // The phone had seen it open: one question, on the plate; what is there stays.
    await p.evaluate(() => { const d = gangA.page.desk, own = d.pupils().find((x) => x.key === "p-invented-3"); void own; gangA.service.judgeElsewhere("section_state:p-invented-3|ZZ01|12|1", "waived"); });
    await press(young); await press(verdict("assumed")); await settled(p); await p.waitForSelector(".ask");
    if (!/There now: Waived/.test(await p.locator(".ask").textContent())) bad("day", "the question does not say what is there");
    if (pictures) await p.screenshot({ path: join(pictures, "day-question.png") });
    await p.waitForTimeout(650); await press('[data-press="settle:take_mine"]'); await settled(p); await p.waitForTimeout(60);
    if ((await p.locator(".ask").count()) || !(await p.locator(`${young}.t-assumed.up`).count())) bad("day", "take mine did not settle it");
    // Checked on paper takes the open items along; he changes his mind.
    await p.locator('[data-press="pupil:p-invented-3"]').click(); await p.waitForTimeout(650);
    await p.locator('.track .plate').first().click(); await p.waitForTimeout(650);
    await press(old); await press(verdict("checked_on_paper")); if ((await stand(p, MIRA4)) !== "level") bad("day", "the items did not go with it");
    await p.waitForTimeout(650); await press(old); await press(verdict("open"));
    // A finished word that he changes asks why, and goes out with his answer (R7 of jobs.md).
    await press('[data-press="why:changed_mind"]'); await settled(p); if ((await stand(p, old)) !== "up") bad("day", "changed mind");
    if (pictures) await p.screenshot({ path: join(pictures, "day-end.png") });
    if (await p.evaluate(() => gangA.page.desk.asking().length)) bad("day", "something still asks");
    say("the board's part of the invented day, press by press");
    await p.context().close();
  },

  async line() {
    const p = await open({ w: 360, h: 760, where: "line" }), n = () => p.locator(".counter").getAttribute("aria-label");
    await p.evaluate(() => gangA.service.setLine({ away: true }));
    await p.locator(MIRA5).tap(); await p.locator(verdict("done")).tap();
    await p.locator(".tab").nth(1).tap(); await p.waitForTimeout(650);
    await p.locator(RIGEL3).tap(); await p.locator(verdict("waived")).tap(); await p.locator(".back").tap(); await p.waitForTimeout(100);
    if (!/^Not sent yet: 3/.test(await n())) bad("line", `three presses, and it says ${await n()}`);
    if (pictures) await p.screenshot({ path: join(pictures, "line-away.png") });
    // Closed and opened again while nothing was sent: the presses come back from the device.
    await p.addInitScript(() => { const t = setInterval(() => { if (globalThis.gangA) { gangA.service.line.away = false; clearInterval(t); } }, 1); });
    await p.reload(); await p.waitForFunction(() => globalThis.gangA?.page.desk.pupils().length > 0); await settled(p);
    if (!/^Not sent yet: 0/.test(await n())) bad("line", `after the line is back: ${await n()}`);
    const left = await p.evaluate(async () => (await gangA.page.o.device.taps.all()).taps?.length); if (left !== 0) bad("line", `${left} left on the device`);
    const mira = await p.evaluate(() => gangA.page.desk.pupils().find((x) => x.key === "p-invented-3").count); if (mira !== 3) bad("line", `Mira has ${mira} open, not 3`);
    // A slow line holds nothing up.
    await p.evaluate(() => gangA.service.setLine({ slow: 1500 })); await p.locator('.tab').first().tap(); await p.waitForTimeout(650);
    await p.locator(item("910000000006|1")).tap(); await p.locator(verdict("done")).tap(); if ((await stand(p, item("910000000006|1"))) !== "level") bad("line", "a slow line holds the plate up");
    say("line away, page closed, line back, slow line: nothing lost");
    // Hidden by a button, and by drawing the head down.
    const blurred = () => p.evaluate(() => getComputedStyle(document.querySelector(".tabs strong")).filter);
    await p.locator('[data-press="hide"]').tap(); if (!/blur/.test(await blurred())) bad("hide", "the button does not hide"); await p.locator('[data-press="hide"]').tap(); if (/blur/.test(await blurred())) bad("hide", "one press does not show again");
    await p.mouse.move(150, 20); await p.mouse.down(); await p.mouse.move(150, 60); await p.mouse.move(150, 110); await p.mouse.up(); await p.waitForTimeout(60); if (!/blur/.test(await blurred())) bad("hide", "the gesture does not hide");
    await p.context().close();
  },

  async bench() {
    // The first press does not wait for 3D; a bench at rest draws nothing; without movement nothing travels.
    const p = await open({ w: 900, h: 620, query: "bare&patient", still: false, where: "3D", place: "1/p-invented-3" });
    const early = await p.evaluate((s) => { const solid = document.querySelector("main").classList.contains("solid"), t = performance.now(); document.querySelector(s).click(); return { solid, ms: Math.round(performance.now() - t), held: gangA.page.desk.hand !== "" }; }, MIRA5);
    if (early.solid || !early.held) bad("3D", `the first press waited: ${JSON.stringify(early)}`); say(`first press before the 3D bench is there: ${early.ms} ms`);
    await p.waitForSelector("main.solid", { timeout: 40000 });
    const frames = () => p.evaluate(() => gangA.page.motion.frames), rest = async () => { await p.waitForFunction(() => !gangA.page.motion.moving, null, { timeout: 40000 }); const a = await frames(); await p.waitForTimeout(700); return [a, await frames()]; };
    let [a, b] = await rest(); if (a !== b) bad("3D", `${b - a} pictures at rest`);
    await p.locator(verdict("done")).click(); await p.waitForTimeout(300); const during = (await frames()) - b; [a, b] = await rest(); if (during < 2) bad("3D", "a verdict does not move"); if (a !== b) bad("3D", "it does not come to rest");
    say(`3D: ${during} pictures or more for a verdict, none at rest`);
    await p.context().close();
    const q = await open({ still: true, where: "no movement" });
    const places = await q.evaluate(async (s) => {
      const e = document.querySelector(s), seen = [], stop = performance.now() + 700; e.click(); document.querySelector(".v-done").click();
      while (performance.now() < stop) { const v = document.querySelector(s).style.getPropertyValue("--r"); if (seen.at(-1) !== v) seen.push(v); await new Promise(requestAnimationFrame); }
      return seen;
    }, MIRA5);
    if (places.length !== 1 || parseFloat(places[0]) !== 0) bad("no movement", `the plate travels: ${places.join(", ")}`); say(`with no movement wished the plate is at its place at once: ${places.join(", ")}`);
    await q.context().close();
  },
};
const run = part === "all" ? Object.keys(parts).filter((n) => n !== "time") : [part.split("/")[0]];
for (const n of run) await parts[n]().catch((e) => bad(n, `stopped: ${String(e.message ?? e).split("\n").slice(0, 4).join(" ")}`));
await browser.close();
say(wrong.size ? `${wrong.size} wrong` : "all right");
process.exit(wrong.size ? 1 : 0);
