/** Browser proof states and press counts for next_time (R18 to R21, R89, R92 of jobs.md). */
export const kind = "next_time";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
// No external effect: the driver walks our own states and counts.
export const main = null;

const [FIRST, SECOND] = ["line:ZZ01|12|1", "line:ZZ01|12|2"];
const beside = (t, what) => t.service((x) => { const s = gangA.service.jobs; Object.assign(s.beside, x); s.tellBeside(); }, what);
const blind = (t) => beside(t, { proposals: [{ object: "student:" + subject, rule: "homework_amount@1", value: { units: ["ZZ01|12|1"], item_count: 8 }, reason: "homework_amount", hidden: true }] });
/** The six seconds in which he can take it back are let go, as they end by themselves; so is a question that needs no answer. */
const letGo = (t) => t.service(() => { gangA.page.desk.because(); gangA.page.desk.flushMoments(); });
const ready = (t) => t.p.waitForFunction(() => { const s = gangA.page.desk.sheet; return s?.is === "job" && s.job.ready && s.job.heldWord() === ""; });
const kept = async (t) => { await letGo(t); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); await ready(t); };
const drawn = (t) => t.p.evaluate(() => ({ sum: document.querySelector(".nt-sum").innerText, slip: document.querySelector(".nt-slip").innerText, stop: document.querySelector(".nt-plate.stop")?.dataset.press ?? "", lit: [...document.querySelectorAll(".nt-day")].filter((d) => Number(d.style.getPropertyValue("--light")) > 0).length, stored: Boolean(document.querySelector(".nt-stamp.stored")), given: Boolean(document.querySelector(".nt-stamp.given")), foot: document.querySelector(".foot").dataset.stand }));
/** The picture must say what is so, and no more. */
const is = async (t, what, f) => { await t.p.waitForTimeout(80); const d = await drawn(t); if (!f(d)) throw new Error(what + ": " + JSON.stringify(d)); };

/** The drill begins with one section proposed and chosen: which pupil's proposal is hidden is drawn by rule and day, and a unit proposed whole has tests of its own. `bare`: as the tool opens. */
const begin = async (t) => { await beside(t, { proposals: [{ object: "student:" + subject, rule: "homework_amount@2", value: { units: ["ZZ01|12|1"], item_count: 8 }, reason: "hw_next_units", hidden: false }] }); await t.service(() => gangA.page.desk.sheet.job.set({ units: ["ZZ01|12|1"] })); await ready(t); await t.p.waitForSelector(".nt-plate.stop"); t.presses = 0; };
const drill = (list) => list.map((s) => (s.bare ? s : { ...s, go: async (t) => { await begin(t); await s.go(t); } }));

/** More stands ready: a test that stands in no book, a clinic that was given, an exam of the grade; and a section with three answers still wrong, a chapter with its unit test. */
const more = async (t) => { await t.service(async () => {
  const n = gangA.service.nextTime, f = n.facts, him = "p-invented-1", row = f.board.find((r) => r.part === "book");
  n.full.add(him);
  for (const k of [1, 4, 6]) f.board.push({ ...row, part: "item", key: "own:invented-wrong|" + k, revision: "r1", about: "ZZ01|11|2", label: String(k), state: "open", kind: "section", day: "2027-01-06", n: k, text: "" });
  f.sections.find((s) => s.section === "ZZ01|11|2").state = "open";
  const unit = (key, parent, level, title, position) => f.book.push({ key, parent, level, title, printed_no: "", position, page: 0, paper_no: "" });
  unit("ZZ01|13", "ZZ01|10", "small", "Common multiples", 8); unit("ZZ01|13|1", "ZZ01|13", "section", "Step 1", 9); unit("ZZ01|13|2", "ZZ01|13", "section", "대단원총괄평가", 10);
  f.sections.push({ section: "ZZ01|13|1", parent: "ZZ01|13", position: 9, state: "", since_on: "", items: "9", copied: 0 }, { section: "ZZ01|13|2", parent: "ZZ01|13", position: 10, state: "", since_on: "", items: "20", copied: 0 });
  await gangA.page.desk.sheet.job.ask();
}); await ready(t); await t.p.waitForSelector(".nt-tag"); };
const [WRONG, EXAM, CLINIC, PREVIEW, UNIT] = ["line:ZZ01|11|2", "line:paper:c-invented-january", "line:paper:c-invented-given-p-invented-1", "line:ZZ01|13", "line:ZZ01|13|2"];
const says = (t, what, ...words) => is(t, what, (d) => words.every((x) => d.slip.includes(x)));
/** Only this, and nothing of what the rule proposed. */
const only = async (t, id) => { await more(t); await t.service(() => gangA.page.desk.sheet.job.set({ units: [] })); await ready(t); t.presses = 0; await t.press(id); await ready(t); await t.press("does:give_homework"); await kept(t); };

/** A stored homework changed in the drawer, and the key pressed: now he is asked why. */
const corrects = async (t) => { await t.press("does:give_homework"); await kept(t); await t.press(SECOND); await ready(t); await t.press("does:give_homework"); };

export const states = drill([
  { name: "proposed", go: async (t) => { await is(t, "the stop on the proposal, nothing given", (d) => d.stop === FIRST && d.lit > 0 && !d.stored && !d.given); } },
  { name: "further", go: async (t) => { await t.press(SECOND); await ready(t); await is(t, "18 items, more than five evenings", (d) => d.stop === SECOND && d.sum.includes("18") && d.lit === 5); if (!(await t.p.locator(".nt-day.burns").count())) throw new Error("too much, and nothing burns"); } },
  { name: "day-open", go: async (t) => { await t.press("day:2027-01-14"); } },
  { name: "due-open", go: async (t) => { await t.press("day:2027-01-18"); } },
  { name: "day-closed", go: async (t) => { await t.press("day:2027-01-14"); await t.press("set-day:2027-01-14:closed"); await t.p.waitForSelector(".nt-day.closed + .nt-day.closed"); await ready(t); await is(t, "a day off is no homework given", (d) => d.foot !== "kept" && !d.stored); } },
  { name: "due-later", go: async (t) => { await t.press("day:2027-01-18"); await t.press("due:2027-01-20"); await ready(t); await is(t, "due on the 20th, one press back", (d) => d.slip.includes("2027-01-20")); if (!(await t.p.locator('[data-press="due:2027-01-18"]').count())) throw new Error("no way back to the next lesson"); } },
  { name: "no-section", go: async (t) => { await t.press(FIRST); await ready(t); await is(t, "nothing chosen, no light", (d) => d.stop === "" && d.lit === 0); } },
  { name: "hidden", bare: true, go: async (t) => { await blind(t); await is(t, "a hidden proposal tells nothing", (d) => d.stop === "" && d.lit === 0 && !/\d+ ?(items|문항)/.test(d.sum)); } },
  { name: "stopped", bare: true, go: async (t) => { await beside(t, { rules_stopped: [{ rule: "homework_amount", revision: "1", version: "1", fault: "wrong_done", at: "2027-01-11T09:00:00Z" }] }); await is(t, "a stopped rule proposes nothing", (d) => d.stop === "" && d.lit === 0); } },
  { name: "sentence", go: async (t) => { await t.type("say", "Always write your working"); await ready(t); await t.press(SECOND); await ready(t); await is(t, "his sentence stays, and is no homework", (d) => d.sum.includes("18") && !/at least|이상/.test(d.sum)); if ((await t.p.locator('[data-field="say"]').inputValue()) !== "Always write your working") throw new Error("his sentence is gone"); } },
  { name: "typed-text", go: async (t) => { await t.press("write"); await t.type("text", "- 2027-01-18까지\n- Common divisors, Step 2 10문항"); await ready(t); } },
  { name: "whole-book", go: async (t) => { await t.press("where-next"); await t.press("whole-book"); } },
  { name: "next-unit", go: async (t) => { if (await t.p.locator('[data-press^="next:"]').count()) throw new Error("another beginning is one slip of the thumb away"); await t.press("where-next"); await t.press("next:ZZ01|12|2"); await t.p.waitForSelector(".nt-notes"); await ready(t); await is(t, "the next unit is no homework given", (d) => d.foot !== "kept" && !d.stored); if (!(await t.p.locator('.nt-notes [data-press="next:ZZ01|12|1"]').count())) throw new Error("no way back to the unit before"); } },
  { name: "given", go: async (t) => { await t.press("does:give_homework"); await is(t, "in his hand is not stored", (d) => d.given && !d.stored); } },
  { name: "taken-back", go: async (t) => { await t.press("does:give_homework"); await t.p.waitForTimeout(400); await t.press("nt:take-back"); await is(t, "taken back", (d) => !d.given && !d.stored); if (await t.p.evaluate(() => gangA.page.desk.outbox.count)) throw new Error("something still waits"); } },
  { name: "given-why", go: async (t) => { await t.press(SECOND); await ready(t); await t.press("does:give_homework"); await is(t, "given, and asked why", (d) => d.given); } },
  { name: "stored", go: async (t) => { await t.press("does:give_homework"); await kept(t); await is(t, "stored", (d) => d.stored && !d.given); } },
  { name: "fixing", go: async (t) => { await t.press("does:give_homework"); await kept(t); await t.press(SECOND); await ready(t); await is(t, "changed is not stored", (d) => !d.stored && !d.given && d.stop === SECOND); } },
  { name: "fixing-why", go: async (t) => { await corrects(t); for (const c of ["typo", "new_fact", "changed_mind"]) if (!(await t.p.locator(`.foot [data-press="why:${c}"]`).isVisible())) throw new Error("no reason to choose: " + c); await is(t, "asked why first", (d) => !d.stored && !d.given); } },
  { name: "fixed", go: async (t) => { await corrects(t); await t.press("why:changed_mind"); await is(t, "the correction is in his hand", (d) => d.given && !d.stored); await kept(t); await is(t, "stored again", (d) => d.stored && !d.given && d.slip.includes("Step 2")); } },
  { name: "day-closed-all", go: async (t) => { await t.press("day:2027-01-14"); await t.press("scope:all"); await t.press("set-day:2027-01-14:closed"); await t.p.waitForSelector(".nt-day.closed + .nt-day.closed"); await ready(t); } },
  { name: "long-slip", go: async (t) => { await t.press("write"); await t.type("text", ["- 2027-01-18까지", ...Array.from({ length: 9 }, (_, i) => `- Common divisors, exercise ${i + 1}`)].join("\n")); await t.press("write-done"); await ready(t); if (!(await t.p.locator('[data-press="all-lines"]').isVisible())) throw new Error("lines are missing, and nothing says so"); } },
  { name: "how-correct", go: async (t) => { await t.press("how:ZZ01|12|1"); await says(t, "one press, and it reads so", "Step 1 오답풀이"); await ready(t); await says(t, "the draft says the same", "Step 1 오답풀이"); } },
  { name: "how-preview", go: async (t) => { await t.press(SECOND); await ready(t); await t.press("how:ZZ01|12|2"); await ready(t); await t.press("how:ZZ01|12|2"); await ready(t); await is(t, "a preview has no items", (d) => d.slip.includes("Step 2 예습 및 예습영상 업로드") && d.sum.includes("8")); } },
  { name: "how-given", go: async (t) => { await t.press("how:ZZ01|12|1"); await ready(t); await t.press("does:give_homework"); await kept(t); await is(t, "stored as it was turned", (d) => d.stored && d.slip.includes("오답풀이")); } },
  { name: "ready", go: async (t) => { await more(t); const n = await t.p.locator(".nt-tag").count(); if (n !== 4) throw new Error("four at most, not " + n); await t.p.locator(".nt-tags").scrollIntoViewIfNeeded(); } },
  { name: "ready-chosen", go: async (t) => { await more(t); await t.press("more-ready"); for (const id of [EXAM, PREVIEW]) { await t.p.locator('[data-press="' + id + '"]').scrollIntoViewIfNeeded(); await t.p.waitForTimeout(400); await t.press(id); await ready(t); }
    if (await t.p.locator('[data-press="all-lines"]').count()) await t.press("all-lines"); await says(t, "they stand on the slip", "1월 월말평가", "예습 및 예습영상 업로드"); await t.p.locator(".nt-tags").scrollIntoViewIfNeeded(); } },
  { name: "unit-test", go: async (t) => { await more(t); await t.press(UNIT); await ready(t); await is(t, "alone, and named after the chapter", (d) => d.slip.includes("Whole numbers, 대단원총괄평가") && !d.slip.includes("Common multiples")); await t.p.locator('[data-press="' + UNIT + '"]').scrollIntoViewIfNeeded(); } },
  { name: "none-today", go: async (t) => { await t.service(() => gangA.page.desk.leave("homework", "p-invented-1|2027-01-11", "p-invented-1", true)); await t.p.waitForSelector('[data-press="undo-declined"]'); } },
]);

export const count = drill([
  { name: "proposed homework given", most: 1, go: async (t) => { await t.press("does:give_homework"); await kept(t); } },
  { name: "another amount given", most: 2, go: async (t) => { await t.press(SECOND); await ready(t); await t.press("does:give_homework"); await kept(t); } },
  { name: "his own choice before a hidden proposal", bare: true, most: 2, go: async (t) => { await blind(t); await t.p.waitForTimeout(80); await t.press(FIRST); await ready(t); await t.press("does:give_homework"); await kept(t); } },
  { name: "corrections of a section, alone", most: 2, go: (t) => only(t, WRONG) },
  { name: "an exam paper, alone", most: 2, go: (t) => only(t, EXAM) },
  { name: "a clinic paper, alone", most: 2, go: (t) => only(t, CLINIC) },
  { name: "the unit test, alone", most: 2, go: (t) => only(t, UNIT) },
  { name: "a preview and its film, alone", most: 3, go: async (t) => { await more(t); await t.service(() => gangA.page.desk.sheet.job.set({ units: [] })); await ready(t); t.presses = 0; if (!(await t.p.locator('[data-press="' + PREVIEW + '"]').count())) { await t.press("more-ready"); await t.p.waitForTimeout(700); } await t.press(PREVIEW); await ready(t); await t.press("does:give_homework"); await kept(t); } },
  { name: "the proposal, to be corrected instead of solved", most: 2, go: async (t) => { await t.press("how:ZZ01|12|1"); await ready(t); await t.press("does:give_homework"); await kept(t); } },
  { name: "next unit and homework", most: 3, go: async (t) => { await t.press("where-next"); await t.press("next:ZZ01|12|2"); await t.p.waitForSelector(".nt-notes"); await ready(t); await t.press("does:give_homework"); await kept(t); } },
  { name: "a stored homework corrected", most: 3, go: async (t) => { await t.press("does:give_homework"); await kept(t); t.presses = 0; await t.press(SECOND); await ready(t); await t.press("does:give_homework"); await t.press("why:typo"); await kept(t); } },
  { name: "given, and on to the next pupil", most: 2, go: async (t) => { await t.press("does:give_homework"); await t.press("next-pupil"); await letGo(t); await t.p.waitForFunction(() => { const d = gangA.page.desk; return d.sheet?.is === "job" && d.sheet.job.pupil !== "p-invented-1" && d.outbox.count === 0; }); } },
]);
