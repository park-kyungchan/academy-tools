/**
 * The tools in a real browser, on the built page with the invented class (the call is that of run.mjs):
 *
 *   node screen/proof/jobs.mjs <gang-a.html> <part> [pictures directory] [job]
 *
 * Parts: `states` (every state of R8, on a PC and a phone, light in English and dark in Korean), `sizes` (one tool at all sizes of screen R19),
 * `count` (presses and time to the end), `keys` (the whole tool by keyboard), `rest` (a double tap), `bench` (not here, for next time, the class), or `all`.
 * `states/1` to `states/4` take one size and language each, `keys+rest` two parts in one call. Every `proof/jobs/<job>.mjs` is walked, or the one that is named.
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { faults } from "./faults.mjs";

const [file, part = "all", pictures, only] = process.argv.slice(2), from = process.env.GANG_A_PLAYWRIGHT, here = dirname(fileURLToPath(import.meta.url));
if (!file || !from) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/jobs.mjs <gang-a.html> states|sizes|count|keys|rest|bench|all [pictures] [job]"); process.exit(2); }
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core");
const home = join(homedir(), ".cache/ms-playwright"), shell = existsSync(home) && readdirSync(home).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch(shell ? { executablePath: join(home, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {});
const piece = Number(part.split("/")[1] ?? 0), wrong = new Set(), say = (...x) => console.log(...x);
const bad = (where, what) => { const line = `${where}: ${what}`; if (!wrong.has(line)) { wrong.add(line); say(`WRONG ${line}`); } };
if (pictures) mkdirSync(pictures, { recursive: true });
const jobs = await Promise.all(readdirSync(join(here, "jobs")).filter((f) => f.endsWith(".mjs")).map((f) => import(join(here, "jobs", f))));

export async function open(job, { w = 1280, h = 800, dark = false, language = "en", fold, still = true, tool = true, where = "" }) {
  const narrow = w < 700, c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light", reducedMotion: still ? "reduce" : "no-preference", hasTouch: narrow, isMobile: narrow, deviceScaleFactor: narrow ? 2 : 1 });
  const p = await c.newPage(); p.setDefaultTimeout(8000);
  p.on("console", (m) => { if (["error", "warning"].includes(m.type())) bad(where, `console: ${m.text()}`); });
  p.on("pageerror", (e) => bad(where, `error: ${String(e.stack).slice(0, 300)}`));
  p.on("request", (r) => { if (!/^(data|file|blob):/.test(r.url())) bad(where, `goes out: ${r.url()}`); });
  if (fold) await (await c.newCDPSession(p)).send("Emulation.setDevicePostureOverride", { posture: { type: fold } });
  await p.goto(`file://${resolve(file)}?look=today&bare&drawn&job=${job.kind}`);
  await p.waitForFunction(() => globalThis.gangA?.page.desk.pupils().length > 0);
  await p.evaluate(({ kind, subject, input, language, tool }) => { const d = gangA.page.desk; d.change({ language }); if (tool) void d.openJob(kind, subject, input); }, { ...pick(job), language, tool });
  if (tool) { await p.waitForSelector(".tool-drawer .sheet:not(.feed), .tool-drawer .light-table"); await p.waitForTimeout(80); }
  const press = async (id) => { const k = p.locator(`[data-press="${id}"]`).first(); if (narrow) await k.tap(); else await k.click(); t.presses++; };
  const t = {
    p, narrow, presses: 0, press, still,
    /** A long press, as he makes it: with the finger or the mouse. */
    hold: async (id) => { const b = await p.locator(`[data-press="${id}"]`).first().boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; if (narrow) { const c = await p.context().newCDPSession(p); await c.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await p.waitForTimeout(560); await c.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); } else { await p.mouse.move(x, y); await p.mouse.down(); await p.waitForTimeout(560); await p.mouse.up(); } t.presses++; },
    /** He scrolls the roll to its end. */
    see: async () => { await p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside"); i.scrollTop = i.scrollHeight; }); await p.waitForTimeout(60); },
    type: async (field, text) => { await p.locator(`[data-field="${field}"]`).fill(text); await p.waitForFunction(() => gangA.page.desk.sheet.job.ready); await p.waitForTimeout(40); },
    stands: async (wanted) => { const is = narrow && job.pcOnly && ["first", "no_line"].includes(wanted) ? "pc" : wanted; // "Ready for the PC" is said before both
      await p.waitForFunction((x) => document.querySelector(".foot")?.dataset.stand === x, is).catch(async () => bad(where, `stands as ${await p.locator(".foot").getAttribute("data-stand")}, not ${is}`)); },
    /** One step of the effect, as the service would tell it. */
    step: async (to) => { await p.waitForFunction(() => gangA.page.desk.sheet.job.line); await p.evaluate((x) => { const j = gangA.page.desk.sheet.job; gangA.service.jobs.step(j.line.effect, x); }, to); await p.waitForTimeout(60); },
    service: (f, x) => p.evaluate(f, x),
    begin: () => begin(t, job),
  };
  return t;
}
const pick = ({ kind, subject, input }) => ({ kind, subject, input });
/** His press on the main button. What only the PC sends (`pcOnly`) was pressed there, and the phone sees what comes of it. */
const begin = async (t, job) => { if (!(t.narrow && job.pcOnly)) return t.press(`does:${job.main}`); await t.service(() => { const j = gangA.page.desk.sheet.job; gangA.service.answer({ ...j.answer.press, saw: {}, tap: "t-from-the-pc", at: "2027-01-11T09:30:00Z", device: "pc" }); }); };
const sent = async (t, job) => { await t.see(); await begin(t, job); await t.stands("queued"); };

/** The states of R8. Each begins at the open tool of a page of its own kind; `effect` ones after his press. */
const COMMON = [
  ["idle", async () => {}], ["seen", async (t) => t.see()],
  ["reading", async (t) => { await t.service(() => { gangA.service.jobs.reading = true; const j = gangA.page.desk.sheet.job; void j.ask(); }); await t.stands("reading"); await t.service((k) => gangA.service.jobs.on.event({ is: "progress", job: k, word: "reading", n: 3, of: 8 }), await t.p.evaluate(() => gangA.page.desk.sheet.job.face.kind)); await t.p.waitForTimeout(40); }],
  ["locked", async (t) => { await t.service(() => { const k = gangA.page.desk.sheet.job.kind; gangA.service.jobs.open(k, "locked"); }); await t.stands("locked"); }],
  ["first", async (t) => { await t.service(() => { const j = gangA.page.desk.sheet.job; gangA.service.jobs.open(j.kind, "first", j.about); }); await t.stands("first"); await t.see(); }],
  ["restore", async (t) => { await t.service(() => { const s = gangA.service.jobs; s.beside.restores = [{ key: "r-1", revision: "1", since: "2027-01-11T08:00:00Z", found_at: "2027-01-11T09:00:00Z", lost: 3, presses: [{ at: "2027-01-11T08:10:00Z", do: "remind", object: "", student: "p-invented-3" }, { at: "2027-01-11T08:12:00Z", do: "judge_item", object: "", student: "p-invented-2" }] }]; s.tellBeside(); }); await t.stands("restore_unseen"); }],
  ["no-line", async (t) => { await t.service(() => gangA.service.setLine({ away: true })); await t.stands("no_line"); }],
];
const AFTER = [
  ["pressed", { slow: true }], ["queued", { ahead: 2 }, "queued"], ["row", { state: "waiting" }, "row"], ["still-yes", { ask: "still_yes" }, "still_yes"], ["counting", { cancel_s: 42 }, "counting"], ["sending", { state: "sending" }, "sending"],
  ["done", { state: "confirmed" }, "confirmed"], ["refused", { state: "refused", code: "text_too_long" }, "refused"], ["drift", { state: "refused", code: "plan_differs", there: JSON.stringify({ title: "Winter evening, looking south", text: "Clouds since eight.\nNothing was seen after that.", stars: [] }) }, "drift"],
  ["restored", { state: "refused", code: "restored" }, "restored"], ["not-certain", { state: "uncertain", code: "look_failed" }, "uncertain"], ["happened", { state: "uncertain", ask: "happened", code: "partly_done" }, "happened"],
  ["stop-printer", { state: "uncertain", ask: "sheets", sheets_total: 5, stop_printer_first: true, printer: "Bench" }, "stop_printer"], ["sheets", { state: "uncertain", ask: "sheets", sheets_total: 5, printer: "Bench" }, "sheets"],
];
const LOOKS = [[1280, 800, false, "en"], [360, 760, true, "ko"], [1920, 1080, true, "ko"], [360, 760, false, "en"]];
const SIZES = [[1280, 800], [1920, 1080], [360, 760], [360, 760, "folded"], [360, 880], [374, 360], [430, 932], [512, 641], [820, 1180]];

async function look(t, where, name) {
  await t.p.waitForTimeout(40);
  for (const f of await faults(t.p, t.narrow)) bad(`${where}, ${name}`, f);
  for (const f of await t.p.evaluate(() => {
    const out = [], foot = document.querySelector(".tool-drawer .foot"), d = document.querySelector(".tool-drawer"); if (!foot) return out;
    const r = foot.getBoundingClientRect(), box = d.getBoundingClientRect(), inside = d.querySelector(".inside").getBoundingClientRect();
    if (r.bottom > box.bottom + 1) out.push(`the foot ends ${Math.round(r.bottom - box.bottom)} px below the page`);
    if (inside.height < 120) out.push(`only ${Math.round(inside.height)} px are left for the sheets`);
    if (d.scrollWidth > d.clientWidth + 1) out.push("the drawer scrolls sideways");
    for (const e of d.querySelectorAll(".key .face, .state p, .sheet p, .sheet li, .top h2")) { if (!e.getClientRects().length) continue; const b = e.getBoundingClientRect(); if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline") out.push(`cut off: ${e.textContent}`); if (b.right > document.documentElement.clientWidth + 1) out.push(`off the page: ${e.textContent}`); }
    for (const k of foot.querySelectorAll("button")) { if (!k.getClientRects().length) continue; const b = k.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); if (at && !k.contains(at)) out.push(`covered: ${k.textContent} by ${at.className}`); }
    if (!foot.querySelector(".state b")?.textContent.trim()) out.push("the state is not said in words");
    return out;
  })) bad(`${where}, ${name}`, f);
}
const shot = async (t, name) => { if (pictures) await t.p.screenshot({ path: join(pictures, `${name}.jpg`), type: "jpeg", quality: 70 }); };

const parts = {
  async states(job) {
    await Promise.all(LOOKS.map(async ([w, h, dark, language], i) => {
      if (piece && piece !== i + 1) return;
      const where = `${job.kind} ${w}x${h} ${dark ? "dark" : "light"} ${language}`, name = (n) => `${job.kind}-${w}-${dark ? "dark" : "light"}-${n}`;
      const own = [...(job.main ? COMMON.map(([n, go]) => ({ name: n, go })) : []), ...(job.states ?? [])];
      for (const s of own) { const t = await open(job, { w, h, dark, language, where }); await s.go(t); await look(t, where, s.name); await shot(t, name(s.name)); await t.p.context().close(); }
      if (!job.main) return;
      const t = await open(job, { w, h, dark, language, where });
      await t.service(() => gangA.service.setLine({ slow: 300 })); await t.see(); await begin(t, job); await look(t, where, "pressed"); await shot(t, name("pressed")); await t.stands("queued"); await t.service(() => gangA.service.setLine({ slow: 0 }));
      for (const [n, to, is] of AFTER) { if (to.slow) continue; await t.step({ state: "queued", ask: "nothing", code: "", cancel_s: 0, ahead: 0, stop_printer_first: false, printer: "", there: undefined, ...to }); await t.stands(is); await look(t, where, n); await shot(t, name(n)); }
      await t.p.context().close();
    }));
    say(`${job.kind}: every state of R8, looked at`);
  },
  async sizes(job) {
    for (const [i, [w, h, fold]] of SIZES.entries()) {
      if (piece && piece !== i + 1) continue;
      const dark = i % 2 === 1, language = i % 3 === 1 ? "ko" : "en", where = `${job.kind} ${w}x${h}${fold ? " folded" : ""}`, t = await open(job, { w, h, fold, dark, language, where });
      await look(t, where, "open"); await shot(t, `size-${w}x${h}${fold ? "-folded" : ""}`);
      // A closed cover shows one number and opens no tool, but one that was open when he closed it must not break.
      await t.see(); await look(t, where, "end"); await t.p.context().close();
    }
    say(`${job.kind}: at ${SIZES.length} sizes`);
  },
  async count(job) {
    for (const c of job.count ?? []) for (const [w, h] of [[1280, 800], [360, 760]]) {
      const where = `${job.kind}, ${c.name}, ${w}`, t = await open(job, { w, h, where }), t0 = Date.now(); t.presses = 0; await c.go(t);
      const work = await t.p.evaluate(() => ({ ...gangA.page.desk.sheet?.job?.work }));
      say(`${where}: ${t.presses} presses (at most ${c.most}), typed ${work.typed ?? 0} times, ${Date.now() - t0} ms by machine`);
      if (t.presses > c.most) bad(where, `${t.presses} presses, at most ${c.most}`);
      await t.p.context().close();
    }
  },
  async keys(job) {
    if (!job.main) return;
    // Opened, read, written, sent and closed without a pointer.
    const t = await open(job, { where: "keys" }), { p } = t, at = () => p.evaluate(() => document.activeElement?.closest("dialog") !== null);
    await p.locator(".tool-drawer .inside").focus(); await p.keyboard.press("End"); await p.waitForFunction(() => !document.querySelector(".foot .main").hasAttribute("aria-disabled"), null, { timeout: 3000 }).catch(() => {});
    if (await p.locator(".foot .main").first().getAttribute("aria-disabled")) bad("keys", `the main button stays off: ${await p.locator(".foot .main").first().textContent()}`);
    await p.keyboard.press("Control+Enter"); await t.stands("queued"); if (!(await at())) bad("keys", "the keyboard is behind the drawer");
    if (job.counts) {
      // A print is never "did it happen": he counts the sheets (R42).
      await t.step({ state: "uncertain", ask: "sheets", sheets_total: 1 }); await t.stands("sheets"); await p.locator('[data-press="stand:sheets:1"]').focus(); await p.keyboard.press("Enter");
    } else { await t.step({ state: "uncertain", ask: "happened" }); await t.stands("happened"); if (await p.locator(".there-number input").count()) { await p.locator(".there-number input").focus(); await p.keyboard.type("4711"); } else await p.waitForTimeout(600); await p.waitForFunction(() => !document.querySelector('[data-press="stand:yes"]').hasAttribute("aria-disabled")); await p.locator('[data-press="stand:yes"]').focus(); await p.keyboard.press("Enter"); }
    await t.stands("confirmed");
    if (!(await at())) bad("keys", "after the answer the keyboard is behind the drawer");
    await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("dialog")).catch(() => bad("keys", "Escape does not close it"));
    say(`${job.kind}: by keyboard alone`); await p.context().close();
  },
  async rest(job) {
    if (!job.main) return;
    // A double tap on the main button is one press, and its second half does not hit the key that comes up in its place.
    for (const [w, h] of [[1280, 800], [360, 760]]) {
      const t = await open(job, { w, h, where: `double tap ${w}` }); await t.see();
      const r = await t.p.evaluate(async (id) => { const k = document.querySelector(`[data-press="${id}"]`); if (!k) return []; const b = k.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, tap = () => document.elementFromPoint(x, y)?.closest("[data-press]")?.click(); tap(); await new Promise((f) => setTimeout(f, 60)); tap(); await new Promise((f) => setTimeout(f, 120)); tap(); await new Promise((f) => setTimeout(f, 200)); const lines = [...gangA.service.jobs.lines.values()]; return lines.map((l) => l.state); }, `does:${job.main}`);
      if (JSON.stringify(r) !== (t.narrow && job.pcOnly ? "[]" : '["queued"]')) bad(`double tap ${w}`, `three taps left ${JSON.stringify(r)}`);
      await t.p.context().close();
    }
    say(`${job.kind}: three quick taps are one press`);
  },
  async bench(job) {
    await Promise.all(LOOKS.map(async ([w, h, dark, language], i) => {
      if (piece && piece !== i + 1) return;
      const where = `bench ${w}x${h} ${language}`, t = await open(job, { w, h, dark, language, where, tool: false }), { p } = t, name = (n) => `bench-${w}-${dark ? "dark" : "light"}-${n}`;
      const at = async (n, sel) => { if (sel) await p.locator(sel).first().scrollIntoViewIfNeeded(); await p.waitForTimeout(650); for (const f of await faults(p, t.narrow)) bad(`${where}, ${n}`, f); await shot(t, name(n)); };
      await p.evaluate(() => gangA.page.desk.goPupil("p-invented-1")); await at("pupil");
      await t.press("not-here:p-invented-1"); await at("why", ".bench-state"); await t.press("absent:ill:p-invented-1"); await at("absent", ".bench-state");
      await t.press("remind:p-invented-1"); await p.locator('[data-field="remind"]').fill("Bring the compass and the old map"); await p.waitForTimeout(60); await at("slip", ".slip-form"); await t.press("remind:follow_up:p-invented-1"); await at("kept", ".for-next");
      if (!(await p.locator(".for-next").textContent()).includes("compass")) bad(where, "the slip does not lie there");
      await t.press("class"); await at("class"); await t.press("close");
      // What a rule proposes, that it is hidden, and why he chose otherwise or corrects: the slip above the keys.
      const step = await p.evaluate(() => { const d = gangA.page.desk, s = d.pupils().flatMap((x) => x.units.flatMap((u) => u.sections.map((c) => [x, u, c]))).find(([, , c]) => c.known && c.open && !c.early && c.items.length && !c.before.length && c.items.every((i) => i.state !== "ungraded")); d.goUnit(s[0].key, s[1].key); for (const i of s[2].items) { d.take(i.object); d.press(d.keys().find((k) => k.word === "done")); } return s[2].object; });
      const offer = (hidden) => p.evaluate(([object, hidden]) => { const s = gangA.service; s.proposes = false; s.jobs.beside.proposals = hidden === null ? [] : [{ object, rule: "done_all_solved@1", value: { verdict: "done" }, reason: "done_all_solved", hidden }]; s.jobs.tellBeside(); }, [step, hidden]);
      await p.waitForFunction(() => gangA.page.desk.outbox.count === 0); await offer(false); await p.waitForTimeout(750); await t.press(step); await at("offer");
      if (!(await p.locator(".verdict.lit").count())) bad(where, "the proposed key is not lit");
      await offer(true); await p.waitForTimeout(60); await at("hidden"); if (await p.locator(".verdict.lit").count()) bad(where, "a hidden proposal is lit");
      await p.locator(".verdict.v-assumed").click(); await at("reasons"); await t.press("why:no_time"); await p.waitForFunction(() => gangA.page.desk.outbox.count === 0); await offer(null);
      await p.waitForTimeout(700); await t.press(step); await p.locator(".verdict.v-waived").click(); await p.waitForFunction(() => gangA.page.desk.outbox.count === 0); await p.waitForTimeout(700); await t.press(step); await p.locator(".verdict.v-done").click(); await at("correction"); await t.press("why:new_fact"); await at("corrected");
      await p.context().close();
    }));
    say("every bench: not here, for next time, the class");
  },
};
const run = part === "all" ? Object.keys(parts) : part.split("/")[0].split("+");
for (const n of run) for (const job of jobs.filter((j) => !only || j.kind === only)) { if (n === "bench" && job.kind !== (only ?? "star_map")) continue; await parts[n](job).catch((e) => bad(`${n} ${job.kind}`, `stopped: ${String(e.message ?? e).split("\n").slice(0, 4).join(" ")}`)); }
await browser.close();
say(wrong.size ? `${wrong.size} wrong` : "all right");
process.exit(wrong.size ? 1 : 0);
