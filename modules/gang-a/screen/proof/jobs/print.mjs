/** Browser proof states and press counts for print (R38 to R44, R90). A print is pressed on the PC only: on the phone the same print is one that was asked for there. */
export const kind = "print";
export const subject = "p-invented-3";
export const input = { subject: "p-invented-3", student: "p-invented-3", day: "2027-01-11", thing: "c-try", paper: "c-try" };
export const main = "print_n_sheets";
export const pcOnly = true;
export const counts = true;

const file = (n, pages, title, more = {}) => ({ name: `paper-${n}.pdf`, sha256: String(n).repeat(64), pages, role: "student", title, ...more });
const CLINIC = file(7, 9, "Clinic on quadratic equations, unit 3, second part"), ANSWERS = file(6, 1, "Clinic on quadratic equations, unit 3", { role: "answer", answers: "known" });
const BENCH = { name: "bench", state: "ready", color: true, twoSided: true, ink: [{ name: "Black", percent: 72 }, { name: "Cyan", percent: 40 }, { name: "Magenta", percent: 55 }, { name: "Yellow", percent: 61 }] };
const HALL = { id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }, LASER = { id: "p-1a1b2c3d", name: "Laser at the desk", state: "ready", color: false, twoSided: false }, OFF = { id: "p-2a1b2c3d", name: "Second floor", state: "away", whyNot: "no_answer" };
const last = (id) => [{ key: "e-last", day: "2027-01-10", recipient: `printer:${id}`, content: "{}", settled_at: "2027-01-10T08:00:00Z" }], used = ["bench", HALL.id, LASER.id].map((id) => ({ printer: `printer:${id}` }));
const USUAL = { pupil: { key: "p-invented-3", revision: "1", props: { name: "Invented Three" } }, on_drive: [], open: [], files: [CLINIC], printers: [BENCH], found: [HALL, LASER, OFF], last_print: last("bench"), printers_used: used };

const THREE = { ...USUAL, files: [CLINIC, file(8, 2, "DailyTest 3-2 basic"), file(9, 2, "DailyTest 3-2 advanced")] };

/** On a PC the usual print is one press: nothing has to be scrolled before the key is on. */
const atOnce = async (t) => { if (t.narrow) return; await t.p.waitForTimeout(500); const off = await t.p.evaluate(() => document.querySelector('[data-press="does:print_n_sheets"]')?.getAttribute("aria-disabled")); if (off === "true") throw new Error("the key to print is off before anything was scrolled: " + await t.p.evaluate(() => JSON.stringify({ blocks: gangA.page.desk.sheet.job.shown.view.pages.flatMap((p) => p.blocks).length, marked: [...document.querySelectorAll("[data-n]")].map((x) => x.dataset.n) }))); };
/** The tool opened anew on these facts, as the service would have found them. */
const on = async (t, facts, who) => {
  await t.service(({ facts, who }) => {
    const s = gangA.service, d = gangA.page.desk;
    s.job = async (k, ask) => { const answer = s.jobs.draw(k, ask, { facts: ask.input.rest_of ? { ...facts, files: [{ ...facts.files[0], sha256: "8".repeat(64), pages: 3 }] } : facts }); return { view: answer.view, example: false, answer }; };
    if (who) void d.openJob("print", "class", who); else void d.sheet.job.ask();
  }, { facts, who });
  await t.p.waitForFunction((n) => { const j = gangA.page.desk.sheet?.job; return j?.ready && j.answer.content.files.length === n && document.querySelectorAll(".pr-stack:not(.none)").length === n; }, facts.files.length);
  await t.p.waitForTimeout(60);
};
/** On the phone it was asked for on the PC. */
const begin = async (t) => {
  if (t.narrow) await t.service(() => { const j = gangA.page.desk.sheet.job; gangA.service.answer({ ...j.answer.press, saw: {}, tap: "t-from-the-pc", at: "2027-01-11T09:30:00Z", device: "pc" }); });
  else await t.press("does:print_n_sheets");
  await t.p.waitForFunction(() => gangA.page.desk.sheet.job.line !== undefined);
};
const short = async (t) => { await on(t, USUAL); await begin(t); await t.step({ state: "uncertain", ask: "sheets", code: "how_many_sheets" }); await t.press("stand:sheets:3"); await t.stands("refused"); await t.p.waitForTimeout(700); }; // a key that has just come takes no press for 0.6 s
const gone = async (t) => { if (await t.p.locator(".foot .main").count()) throw new Error("the paper is there, and the key that prints it again lies in the foot"); };
const set = async (t, edits) => { await t.service((e) => gangA.page.desk.sheet.job.set(e), edits); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready); await t.p.waitForTimeout(80); };

export const states = [
  { name: "usual", go: async (t) => { await on(t, USUAL); if (await t.p.locator(".pr-slip").count()) throw new Error("a slip hangs in the usual case"); await atOnce(t); } },
  { name: "three-papers", go: async (t) => { await on(t, THREE); await t.press("paper:1"); await t.p.waitForTimeout(60); } },
  { name: "cannot", go: async (t) => { await on(t, USUAL); await set(t, { printer: LASER.id }); await t.stands(t.narrow ? "pc" : "off"); } },
  { name: "unusual", go: async (t) => { await on(t, USUAL); await set(t, { printer: LASER.id, color: "monochrome", sides: "one-sided", copies: 2 }); } },
  { name: "first-time-low-ink", go: async (t) => { await on(t, { ...USUAL, printers: [{ ...BENCH, ink: [{ name: "Black", percent: 4 }] }], printers_used: [], last_print: last(OFF.id) }); await set(t, { copies: 3 }); } },
  { name: "no-printer", go: async (t) => { await on(t, { ...USUAL, printers: [{ name: "bench", state: "away", whyNot: "no_answer" }], found: [OFF] }); } },
  { name: "no-file", go: async (t) => { await on(t, { ...USUAL, files: [] }); } },
  { name: "answers", go: async (t) => { await t.service(() => gangA.service.jobs.open("print", "open", "teacher:t-invented")); await on(t, { ...USUAL, files: [ANSWERS] }, { subject: "teacher:t-invented", day: "2027-01-11", thing: "answers" }); } },
  { name: "answers-in-a-packet", go: async (t) => { await on(t, { ...USUAL, files: [CLINIC, ANSWERS] }); } },
  { name: "it-is-there", go: async (t) => { await on(t, USUAL); await begin(t); await t.step({ state: "sending" }); await t.step({ state: "confirmed" }); await t.stands("confirmed"); await gone(t); await t.p.waitForTimeout(700); await t.press("stand:close"); await t.p.waitForTimeout(80); await gone(t); } },
  { name: "once-more", go: async (t) => { await on(t, USUAL); await begin(t); await t.step({ state: "confirmed" }); await t.p.waitForTimeout(700); await t.press("print:again"); await t.p.waitForTimeout(80); } },
  { name: "three-papers-short", go: async (t) => { await on(t, THREE); await begin(t); await t.step({ state: "uncertain", ask: "sheets", code: "how_many_sheets" }); await t.press("stand:sheets:6"); await t.stands("refused"); await t.p.waitForTimeout(700); } },
  { name: "waits-in-colour", go: async (t) => { await on(t, USUAL); await begin(t); await set(t, { color: "monochrome" }); if (!t.narrow && await t.p.locator(".pr-waits").count() !== 1) throw new Error("nothing says that the colour print still waits"); } },
  { name: "cancelled", go: async (t) => { await on(t, USUAL); await begin(t); await t.press("stand:cancel"); await t.p.waitForFunction(() => [...gangA.page.desk.effects.values()].some((l) => l.state === "cancelled")); await t.p.waitForTimeout(80); } },
  { name: "to-drive", go: async (t) => { await on(t, USUAL); await t.press("print:drive"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready && document.querySelector(".pr-folder")); await t.p.waitForTimeout(80); } },
  { name: "asks-on-the-board", go: async (t) => { await on(t, USUAL); await begin(t); await t.step({ state: "uncertain", ask: "sheets", code: "how_many_sheets" }); await t.service(() => gangA.page.desk.show(null)); await t.p.waitForSelector(".tray.asks"); await t.p.waitForTimeout(400); } },
  { name: "short", go: async (t) => { await short(t); await gone(t); } },
  { name: "short-closed", go: async (t) => { await short(t); await t.press("stand:close"); await t.p.waitForTimeout(120); await gone(t); } },
  { name: "the-rest", go: async (t) => { await short(t); await t.press("stand:rest"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.input.rest_of && gangA.page.desk.sheet.job.ready); await t.p.waitForTimeout(80); } },
];

/** On the phone nothing can be printed: there it is counted that no press is needed to read it. */
const onPc = (go) => async (t) => { if (t.narrow) return; await go(t); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.line !== undefined); };
export const count = [
  { name: "the usual print", most: 1, go: onPc(async (t) => { await on(t, USUAL); await t.press("does:print_n_sheets"); }) },
  { name: "another printer and black and white", most: 3, go: onPc(async (t) => { await on(t, USUAL); await t.press(`printer:${HALL.id}`); await t.press("color:monochrome"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready); await t.press("does:print_n_sheets"); }) },
  { name: "the rest of a short print, from the question", most: 3, go: onPc(async (t) => { await on(t, USUAL); await begin(t); t.presses = 0; await t.step({ state: "uncertain", ask: "sheets", code: "how_many_sheets" }); await t.press("stand:sheets:3"); await t.stands("refused"); await t.p.waitForTimeout(700); await t.press("stand:rest"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.input.rest_of && gangA.page.desk.sheet.job.ready); await t.press("does:print_n_sheets"); }) },
];
