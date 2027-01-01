/**
 * The shaft of days beside a homework check, in a real browser with the invented class: a picture of each state, and what is cut, covered or leaves its place.
 *
 *   node screen/proof/days.mjs <gang-a.html> <pictures> <state>:<width>x<height>:<en|ko>[:dark][:drawn][:real] ...      real: six pupils, titles as long as those of a book
 *   node screen/proof/days.mjs <gang-a.html> <pictures> typing      a reading ends while he types a reason: the time is new, his words and the caret stay
 *   node screen/proof/days.mjs <gang-a.html> <pictures> films:<width>x<height> ...      one check worked through with a film that comes meanwhile: no key and no line moves (R97)
 *   `:top` leaves the paper of a phone at its first line; without it the picture is of its end; `:end` does so on a wide page
 *
 * The states are those of transport/invented-evidence.ts. On the PC: tools/pc-browser.sh <worktree> <pictures> days.mjs '{page}' '{pictures}' list:1920x1080:ko
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const [file, pictures, ...wanted] = process.argv.slice(2), from = process.env.GANG_A_PLAYWRIGHT;
if (!file || !from || !wanted.length) { console.error("usage: GANG_A_PLAYWRIGHT=<dir> node screen/proof/days.mjs <gang-a.html> <pictures> <state>:<w>x<h>:<en|ko>[:dark][:drawn] | typing ..."); process.exit(2); }
const { chromium } = createRequire(join(resolve(from), "/"))("playwright-core"), at = join(homedir(), ".cache/ms-playwright"), shell = existsSync(at) && readdirSync(at).filter((d) => d.startsWith("chromium_headless")).sort().pop();
const browser = await chromium.launch(shell ? { executablePath: join(at, shell, "chrome-headless-shell-linux64/chrome-headless-shell") } : {});
mkdirSync(pictures, { recursive: true });
let bad = 0;
const wrong = (where, what) => { bad++; console.log(`WRONG ${where}: ${what}`); };

async function open(name, state, [w, h], lang, { dark = false, drawn = false, real = false } = {}) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, timezoneId: "Asia/Seoul", colorScheme: dark ? "dark" : "light" }), p = await c.newPage();
  p.setDefaultTimeout(60000); p.on("pageerror", (e) => wrong(name, String(e.stack).slice(0, 300))); p.on("console", (m) => { if (m.type() === "error") wrong(name, m.text().slice(0, 200)); });
  await p.goto(`file://${resolve(file)}?patient&bare&job=homework_check&evidence=${state}${drawn ? "&drawn" : ""}${real ? "&six&real" : ""}`);
  await p.waitForFunction(() => globalThis.gangA?.page.desk.pupils().length > 0);
  await p.evaluate(async ([l, homework]) => { const d = gangA.page.desk; d.change({ language: l }); await d.openJob("homework_check", "p-invented-1", { student: "p-invented-1", homework, day: "2027-01-11" }); }, [lang, real ? "h-six-p-invented-1-2027-01-11-0" : "h-invented-2"]);
  await p.waitForSelector("dialog.near .d-shaft"); if (!drawn) await p.waitForFunction(() => document.documentElement.classList.contains("k-solid"));
  if (drawn) await p.waitForTimeout(1500);
  // All has come to rest when nothing was drawn for half a second.
  await p.evaluate(async () => { const s = gangA.page.stage.scene; if (!s) return; const draw = s.draw.bind(s); let last = performance.now(); s.draw = (...x) => { const y = draw(...x); last = performance.now(); return y; }; const from = last; while (performance.now() - last < 700 && performance.now() - from < 15000) await new Promise((r) => setTimeout(r, 60)); });
  return { p, c };
}
/** Words cut, plates over the head or the floor, marbles over words, a page wider than itself. */
const faults = (p) => p.evaluate(() => {
  const out = [], near = document.querySelector("dialog.near"), W = document.documentElement.clientWidth, H = document.documentElement.clientHeight, box = (e) => e.getBoundingClientRect(), shaft = near.querySelector(".d-shaft"), S = box(shaft), paper = shaft.classList.contains("on-paper");
  if (document.documentElement.scrollWidth > W) out.push("sideways");
  for (const e of near.querySelectorAll(".d-shaft :is(b, small, span, p, h3, em, li), .hw-tab-text, .hw-stamp b, .hw-note, .d-brief, .d-reel :is(b, small), .hw-excuse span")) { const r = box(e); if (!r.width || getComputedStyle(e).display === "inline") continue; if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 5) out.push(`cut: ${e.textContent.slice(0, 50)}`); }
  for (const e of near.querySelectorAll(".d-shaft *")) { const r = box(e); if (r.width && (r.left < S.left - 5 || r.right > S.right + 5 || r.bottom > S.bottom + 5)) out.push(`leaves the shaft: ${e.className || e.tagName} ${e.textContent.slice(0, 30)}`); }
  if (!paper) {
    if (S.bottom > H - 26) out.push(`the shaft ends at ${S.bottom} of ${H}`);
    const blocks = [...shaft.children].map((e) => [e.className, box(e)]).filter(([, r]) => r.height > 0); blocks.forEach(([n, r], i) => { const next = blocks[i + 1]; if (next && r.bottom > next[1].top + 9) out.push(`${n} lies over ${next[0]}`); });
    const way = box(shaft.querySelector(".d-way")), high = [...shaft.querySelectorAll(".d-way > *")].map((e) => box(e).top); if (Math.min(...high) < way.top - 1) out.push(`the shelves are ${Math.round(way.top - Math.min(...high))} px too high`);
  }
  const feet = [...near.querySelectorAll(".d-foot")]; for (const f of feet) if (f.scrollWidth > f.clientWidth + 1) out.push(`foot cut: ${f.textContent}`);
  return [...new Set(out)];
});
async function one(spec) {
  const [state, size, lang, ...more] = spec.split(":"), name = spec.replaceAll(":", "-"), { p, c } = await open(name, state, size.split("x").map(Number), lang, { dark: more.includes("dark"), drawn: more.includes("drawn"), real: more.includes("real") });
  for (const f of await faults(p)) wrong(name, f);
  if (more.includes("end") || (!more.includes("top") && await p.locator(".d-shaft.on-paper").count())) await p.evaluate(() => { const i = document.querySelector(".near .inside"); i.scrollTop = i.scrollHeight - i.clientHeight; });
  await p.screenshot({ path: join(pictures, `${name}.jpg`), type: "jpeg", quality: 84, timeout: 60000 }); await c.close();
}
async function typing() {
  const { p, c } = await open("typing", "list", [1920, 1080], "ko", { drawn: true });
  await p.locator('[data-press="tab:1"]').click(); await p.locator('[data-press="hw:excuse"]').click(); const f = p.locator('[data-field="excuse_text"]'); await f.fill("할머니 댁에 다녀옴"); await f.evaluate((e) => e.setSelectionRange(4, 6));
  const see = () => p.evaluate(() => { const f = document.querySelector('[data-field="excuse_text"]'); return { at: document.querySelector(".d-head p").textContent, has: document.activeElement === f, value: f.value, caret: [f.selectionStart, f.selectionEnd], torn: document.querySelectorAll(".hw-tab.torn").length, edits: JSON.stringify(gangA.page.desk.sheet.job.edits) }; });
  const before = await see(); await p.evaluate(() => gangA.service.read("p-invented-1")); await p.waitForFunction((was) => document.querySelector(".d-head p").textContent !== was, before.at); const after = await see();
  console.log("typing", JSON.stringify(before), JSON.stringify(after));
  if (!after.has || after.value !== before.value || String(after.caret) !== String(before.caret) || after.torn !== before.torn || after.edits !== before.edits) wrong("typing", "a reading touched what he typed");
  await c.close();
}
/** He opens the check, tears a line, a reading ends with a film, he stamps: where each key and line stood before, there it stands after, and the stamps are in sight. */
async function films(size) {
  const name = `films-${size}`, { p, c } = await open(name, "film_never", size.split("x").map(Number), "ko", { drawn: true });
  const where = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.near :is([data-press^="grade:"], [data-press="hw:excuse"], [data-press^="tab:"], .d-reel)')].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.press ?? "reel", [r.left, r.top, r.width, r.height].map(Math.round).join()]; })));
  const seen = () => p.evaluate(() => [...document.querySelectorAll('.near [data-press^="grade:"]')].every((e) => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.7); return r.bottom <= document.documentElement.clientHeight && e.contains(at); }));
  const shot = (n) => p.screenshot({ path: join(pictures, `walk-${size}-${n}.jpg`), type: "jpeg", quality: 84 }), says = () => p.locator(".d-reel").first().innerText(), first = await where();
  // The hour of the invented day, so that each reading is one after the homework.
  await p.evaluate(() => { let n = 0; gangA.service.now = () => `2027-01-11T09:45:${String(++n).padStart(2, "0")}Z`; });
  await p.locator('[data-press="tab:1"]').click(); await p.waitForTimeout(500); const before = await where(), told = [await says()]; await shot(1); if (Object.keys(first).some((k) => /^(grade|hw)/.test(k) && first[k] !== before[k])) wrong(name, "a torn line moved a key of the machine");
  for (const state of ["film_failed", "film_none", "film_marked"]) {
    const was = await says(); await p.evaluate(async (s) => { gangA.service.evidence = s; await gangA.service.read("p-invented-1", true); }, state);
    await p.waitForFunction((x) => document.querySelector(".d-reel").innerText !== x, was); told.push(await says());
    const now = await where(); if (JSON.stringify(now) !== JSON.stringify(before)) wrong(name, `${state} moved: ${Object.keys(before).filter((k) => before[k] !== now[k]).map((k) => `${k} ${before[k]} -> ${now[k]}`).join("; ")}`);
    if (!await seen()) wrong(name, `${state}: a stamp is not in sight`);
  }
  await p.waitForTimeout(1200); await shot(2); await p.locator('[data-press="grade:3"]').click(); await p.waitForFunction(() => document.querySelector('.near [data-press="grade:3"]').classList.contains("stands")); await p.waitForTimeout(8000); await shot(3);
  console.log(name, JSON.stringify(told), "foot:", JSON.stringify((await p.locator(".near .foot").innerText()).slice(0, 80)), "torn:", await p.locator(".hw-tab.torn").count()); await c.close();
}
// Side by side, for each picture waits longest for the software that draws it.
const all = [...wanted], work = async () => { for (let s; (s = all.shift());) try { await (s === "typing" ? typing() : s.startsWith("films:") ? films(s.slice(6)) : one(s)); } catch (e) { wrong(s, String(e).slice(0, 300)); } };
await Promise.all([1, 2, 3, 4].map(work));
await browser.close(); console.log(`${wanted.length} looked at, ${bad} wrong`); process.exit(bad ? 1 : 0);
