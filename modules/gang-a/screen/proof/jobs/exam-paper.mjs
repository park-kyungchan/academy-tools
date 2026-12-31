/**
 * Browser proof for `exam_paper` (R53 to R58, R91): paste-up. The key that makes something on the LMS stands behind a door of its own, so the
 * common states that begin with it are walked here by hand (`made`, `unsure`, `happened`). A check that fails throws, and counts as wrong.
 */
export const kind = "exam_paper";
export const subject = "class";
export const input = { paper: "c-invented-exam", day: "2027-01-11", group: "Part 1", grade: "M1" };
export const main = null;

const need = (yes, what) => { if (!yes) throw new Error(what); };
const still = async (t) => { await t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.ready && gangA.page.desk.outbox.count === 0 && gangA.page.desk.sheet.job.heldWord() === ""); await t.p.waitForTimeout(60); };
/** What has just come under his finger takes no press for a moment (aim.ts, REST_MS). */
const rests = (t) => t.p.waitForTimeout(640);
/** By the thumb where that key is there, else on the cutting itself. */
const pick = async (t, n, x) => t.press((await t.p.locator(`[data-press="take:${n}:${x}"]`).count() ? "take:" : "pick:") + n + ":" + x);
const go = async (t, n) => { if (!(await t.p.locator(`[data-press="slot:${n}"]`).count())) await t.press("nos:all"); await t.press("slot:" + n); };
const share = (t, n, p) => t.press((t.narrow ? "share:" : "pct:") + n + ":" + p);
/** 24 is the one number of the seed whose share nobody has said: with it the exam is whole. */
const whole = async (t) => { await share(t, 24, 60); await still(t); };
const chosen = async (t) => { await whole(t); await rests(t); await t.press("choose:all"); await still(t); await rests(t); };
const door = async (t) => { await chosen(t); await t.press("tab:lms"); await still(t); };
/** He reads down to the end: what was in sight for less than a third of a second does not count as seen. */
const read = async (t) => { for (let i = 0; i < 40; i++) { await t.p.waitForTimeout(340); if (await t.p.evaluate(() => { const e = document.querySelector(".tool-drawer .inside"), was = e.scrollTop; e.scrollTop += e.clientHeight * 0.7; return Math.abs(e.scrollTop - was) < 2; })) return; } };
const make = async (t) => { await door(t); await read(t); await t.p.waitForFunction(() => !document.querySelector('[data-press="does:make_paper"]')?.hasAttribute("aria-disabled")); await t.press("does:make_paper"); await t.stands("queued"); };
const lms = (t, kind) => t.service((kind) => gangA.service.jobs.open(kind), kind);
const printed = async (t) => { await chosen(t); await t.service(() => { const j = gangA.service.jobs; j.lines.set("e-p", { effect: "e-p", kind: "print", job: "print", subject: "class:Part 1", thing: "c-invented-exam", day: "2027-01-11", state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 4, stop_printer_first: false, printer: "" }); void gangA.page.desk.sheet.job.ask(); }); await still(t); };
const begin = async (t) => { await t.press("open:list"); await still(t); await rests(t); await t.press("begin:submit"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.input.paper !== "c-invented-exam" && document.querySelectorAll(".ep-cut").length === 2); await still(t); await rests(t); };

const named = (list) => list.map((s) => ({ ...s, go: (t) => s.go(t).catch((e) => { throw new Error(`${s.name}: ${String(e.message).split("\n")[0]}`); }) }));
export const states = named([
  { name: "begin", go: async (t) => { await t.press("open:list"); await still(t); } },
  { name: "begin-pupil", go: async (t) => { await t.press("open:list"); await t.press("begin:pupil"); await t.press("single:p-invented-1"); await still(t); } },
  { name: "new", go: begin },
  { name: "picked", go: async (t) => { await go(t, 7); await rests(t); await pick(t, 7, "B"); await still(t); } },
  { name: "pinned", go: async (t) => { await go(t, 7); await rests(t); await t.service(() => gangA.service.setLine({ slow: 5000 })); await pick(t, 7, "B"); await t.p.waitForSelector(".ep-place.pinned"); } },
  { name: "fell", go: async (t) => { await go(t, 7); await rests(t); await t.service(() => { const s = gangA.service, was = s.answer.bind(s); s.answer = (p) => (p.do === "set_exam_slot" ? { is: "refused", tap: p.tap, code: "paper_made_already" } : was(p)); }); await pick(t, 7, "B"); await t.p.waitForSelector(".ep-place.fell"); } },
  { name: "others", go: async (t) => { await go(t, 7); await t.press("others"); await still(t); } },
  { name: "answers", go: async (t) => { await t.press("answers"); await t.p.waitForTimeout(60); } },
  { name: "wording", go: async (t) => { await go(t, 7); await t.type("catch:7", "Counts 1 as a prime"); } },
  { name: "one-pupil", go: async (t) => { await t.press("open:list"); await t.press("begin:pupil"); await t.press("single:p-invented-1"); await still(t); await rests(t); await t.press("begin:submit"); await t.p.waitForFunction(() => document.querySelectorAll(".ep-cut").length === 2); await still(t); const h = await t.p.locator(".tool-drawer h2 strong").textContent(); need(h === await t.service(() => gangA.page.desk.nameOf("p-invented-1")), "the tool bears " + h); } },
  { name: "whole", go: whole },
  { name: "paper", go: chosen },
  { name: "mine", go: async (t) => { await chosen(t); await t.press("pile:teacher"); } },
  { name: "changed", go: async (t) => { await printed(t); await go(t, 5); await rests(t); await pick(t, 5, "B"); await still(t); await t.p.waitForSelector(".ep-slip.wrong"); } },
  { name: "door", go: door },
  { name: "door-pool", go: async (t) => { await door(t); await t.press("as:pool"); await still(t); } },
  { name: "door-locked", go: async (t) => { await door(t); await lms(t, "exam_paper"); await t.service(() => { gangA.page.desk.sheet.job.tap = ""; gangA.service.jobs.open("exam_paper", "locked"); }); await t.stands("locked"); } },
  { name: "made", go: make },
  { name: "unsure", go: async (t) => { await make(t); await t.step({ state: "uncertain", code: "no_answer", cancel_s: 0 }); await t.stands("uncertain"); } },
  { name: "happened", go: async (t) => { await make(t); await t.step({ state: "uncertain", ask: "happened", cancel_s: 0 }); await t.stands("happened"); } },
  { name: "refused", go: async (t) => { await make(t); await t.step({ state: "refused", code: "plan_differs", ask: "nothing", cancel_s: 0 }); await t.stands("refused"); } },
  { name: "there", go: async (t) => { await make(t); await t.step({ state: "confirmed", ask: "nothing", cancel_s: 0 }); await t.service(() => void gangA.page.desk.sheet.job.ask()); await still(t); } },
  { name: "assign", go: async (t) => { await make(t); await t.step({ state: "confirmed", ask: "nothing", cancel_s: 0 }); await t.service(() => void gangA.page.desk.sheet.job.ask()); await t.p.waitForSelector('[data-press="tab:assign"]'); await rests(t); await t.press("tab:assign"); await still(t); await t.type("assign_minutes", "60"); } },
]);

const twentyFour = async (t, first) => {
  if (first) { await go(t, 1); await rests(t); }
  for (let n = 1; n <= 24; n++) {
    await pick(t, n, n % 2 === 1 ? "A" : "B"); await still(t);
    // Where no pupil has a first try nobody knows the share, and he says it.
    if (await t.p.evaluate((n) => { const e = document.querySelector('[data-press="slot:' + n + '"].asks'); return Boolean(e); }, n)) { await rests(t); await share(t, n, 60); await still(t); }
    await rests(t);
  }
};
export const count = named([
  { name: "24 numbers chosen between A and B and kept", most: 28, go: async (t) => { await twentyFour(t, true); await t.press("choose:all"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
  { name: "a new exam begun and its 24 numbers kept", most: 28, go: async (t) => { await begin(t); t.presses = 1; await twentyFour(t, false); await t.press("choose:all"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
  { name: "one number changed and chosen again", most: 4, go: async (t) => { await chosen(t); t.presses = 0; await go(t, 5); await rests(t); await pick(t, 5, "B"); await still(t); await t.press("choose:all"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
  {
    name: "a second tap at the same place never takes the next number", most: 3,
    go: async (t) => {
      await go(t, 7); await rests(t);
      const n = await t.p.evaluate(async (id) => { const b = document.querySelector('[data-press="' + id + '"]').getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + Math.min(30, b.height / 2), tap = () => document.elementFromPoint(x, y)?.closest("[data-press]")?.click(), wait = (ms) => new Promise((f) => setTimeout(f, ms)); tap(); await wait(70); tap(); await wait(120); tap(); await wait(250); return [...gangA.page.desk.said.values()].filter((s) => s.press.do === "set_exam_slot").map((s) => s.press.number); }, (t.narrow ? "take" : "pick") + ":7:B");
      t.presses++; need(JSON.stringify(n) === "[7]", "numbers kept: " + JSON.stringify(n));
    },
  },
  {
    name: "six presses at one place, 0.42 s apart, are six numbers", most: 2,
    go: async (t) => {
      await go(t, 1); await rests(t);
      const n = await t.p.evaluate(async (id) => { const b = document.querySelector('[data-press="' + id + '"]').getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + Math.min(60, b.height / 2); for (let i = 0; i < 6; i++) { document.elementFromPoint(x, y)?.closest("[data-press]")?.click(); await new Promise((f) => setTimeout(f, 420)); } return [...gangA.page.desk.said.values()].filter((s) => s.press.do === "set_exam_slot").map((s) => s.press.number); }, (t.narrow ? "take" : "pick") + ":1:B");
      need(JSON.stringify(n) === "[1,2,3,4,5,6]", "numbers kept: " + JSON.stringify(n));
    },
  },
  {
    name: "Ctrl+Enter makes nothing on the LMS while its door is shut", most: 4,
    go: async (t) => { await chosen(t); await t.p.keyboard.press("Control+Enter"); await t.p.waitForTimeout(200); need(await t.service(() => ![...gangA.service.jobs.lines.values()].some((l) => l.kind === "exam_paper")), "something went to the LMS"); },
  },
]);
