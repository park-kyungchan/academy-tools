/** Proof configuration for `marks` (R35, R81, R82, R83, R90 of jobs.md). A check that fails throws, and counts as wrong. */
export const kind = "marks";
export const subject = "p-invented-2";
export const input = { student: subject, day: "2027-01-11", sitting: "lms:910000000003" };
export const main = null;
const DAILY = ["p-invented-1", { student: "p-invented-1", day: "2027-01-11", paper: "c-daily-1" }], WRITTEN = [subject, input], EXAM = ["class", { day: "2027-01-11", exam: "c-invented-exam" }], PAPER = "n:c-daily-1|";
const POINTS = "paper_points:c-daily-1";
const need = (yes, what) => { if (!yes) throw new Error(what); };
const ready = (t) => t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.ready);
const openAs = async (t, [s, i], items = 0) => {
  // An invented paper has few items; a real one has twenty to thirty.
  if (items) await t.p.evaluate((n) => { const values = Map.prototype.values, long = (v) => { if (v && ["c-daily-1", "c-invented-exam"].includes(v.key) && Array.isArray(v.items) && v.items.length < n) v.items = Array.from({ length: n }, (_, i) => String(900000005000 + i)); return v; }; Map.prototype.values = function () { for (const v of values.call(this)) long(v); return values.call(this); }; }, items);
  await t.p.evaluate(({ s, i }) => gangA.page.desk.openJob("marks", s, i), { s, i });
  await ready(t); await t.p.waitForTimeout(60); t.presses = 0;
};
const sentNow = (t) => t.p.evaluate(() => [...gangA.page.desk.said.values()].filter((s) => s.press.do.startsWith("mark_")).map((s) => [s.how, s.press.student ?? "", s.press.wrong?.map((x) => x.number) ?? []]));
/** The sheet on top lies still, and its key takes a press. */
const still = (t) => t.p.waitForFunction(() => !document.querySelector(".marks-sheet.rests"));
/** Kept in the store: what still rests its six seconds on the device goes now. */
const kept = (t, n = 1) => t.p.waitForFunction((n) => (gangA.page.desk.flushMoments(), true) && [...gangA.page.desk.said.values()].filter((s) => s.how === "kept").length >= n && gangA.page.desk.outbox.count === 0, n);
const topOf = (t) => t.p.evaluate(() => document.querySelector(".marks-main").dataset.press.replace("exam-next:", ""));
const boxes = (t, of) => t.p.evaluate((of) => JSON.stringify([...document.querySelectorAll(of)].map((e) => { const b = e.getBoundingClientRect(); return [e.dataset.press ?? e.className, Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })), of);
const HAND = ".marks-hand > *, .marks-pens", NUMBERS = ".marks-no";

export const states = [
  { name: "written-marked", go: async (t) => { await t.press("wa:lms:910000000003|7"); await t.type("final_points", "80"); } },
  { name: "written-right-again", go: async (t) => { await t.press("pen:right"); await t.press("wa:lms:910000000003|3"); await ready(t); } },
  { name: "written-reason", go: async (t) => { await t.press("pen:right"); await t.press("wa:lms:910000000003|3"); await t.type("final_points", "90"); await t.press("written:rest"); await t.p.waitForSelector(".slip"); } },
  { name: "paper", go: (t) => openAs(t, DAILY, 20) },
  { name: "paper-pricked", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.press(PAPER + 17); await t.press("pen:blank"); await t.press(PAPER + 9); await ready(t); } },
  { name: "paper-kept", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.press("keep:c-daily-1"); await kept(t); await ready(t); } },
  { name: "paper-changed", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.press("keep:c-daily-1"); await kept(t); await ready(t); await t.press(PAPER + 4); await t.press(PAPER + 5); await ready(t); } },
  { name: "paper-points", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.press(PAPER + 17); await t.type(POINTS, "95"); await ready(t); } },
  { name: "paper-points-over", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.type(POINTS, "955"); } },
  { name: "paper-points-stay", go: async (t) => { await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.type(POINTS, "97.5"); await t.press("keep:c-daily-1"); await kept(t); await ready(t); await t.press(PAPER + 17); await ready(t); } },
  { name: "paper-leave", go: async (t) => { await openAs(t, DAILY); await t.press("leave-paper:c-daily-1"); } },
  { name: "paper-answers", go: async (t) => { await openAs(t, DAILY); await t.press("answers:c-daily-1"); await ready(t); } },
  { name: "exam", go: (t) => openAs(t, EXAM, 24) },
  { name: "exam-pricked", go: async (t) => { await openAs(t, EXAM, 24); const who = await topOf(t); await t.press(`n:c-invented-exam|${who}|3`); await t.press("pen:star"); await t.press(`n:c-invented-exam|${who}|7`); await ready(t); } },
  { name: "exam-absent", go: async (t) => { await openAs(t, EXAM, 24); const who = await topOf(t); await t.press("exam-absent:" + who); await t.p.waitForTimeout(120); await t.press("top:c-invented-exam|" + who); } },
  { name: "exam-rests", go: async (t) => { await openAs(t, EXAM, 24); const who = await topOf(t); await t.press(`n:c-invented-exam|${who}|3`); await t.press("exam-next:" + who); await still(t); } },
  { name: "exam-reason", go: async (t) => { await openAs(t, EXAM, 24); const who = await topOf(t); await t.press(`exam-next:${who}`); await kept(t); await ready(t); await t.press("top:c-invented-exam|" + who); await t.press(`n:c-invented-exam|${who}|3`); await t.press(`exam-next:${who}`); await t.p.waitForSelector(".slip.bears"); } },
  { name: "exam-kept", go: async (t) => { await openAs(t, EXAM, 24); await t.press(`exam-next:${await topOf(t)}`); await kept(t); await ready(t); } },
];
export const count = [
  { name: "paper all right", most: 1, go: async (t) => { await openAs(t, DAILY); need(await t.p.evaluate(() => document.querySelector(".marks-under").getBoundingClientRect().height) < 60, "the share right costs a line"); await t.press("keep:c-daily-1"); await kept(t); } },
  { name: "paper three wrong numbers of one digit", most: 4, go: async (t) => { await openAs(t, DAILY); for (const n of [1, 2, 3]) await t.press(PAPER + n); await t.press("keep:c-daily-1"); await kept(t); } },
  {
    name: "twenty items stand in sight with the key, and nothing moves while he marks", most: 5,
    go: async (t) => {
      await openAs(t, DAILY, 20);
      const seen = await t.p.evaluate(() => { const i = document.querySelector(".inside").getBoundingClientRect(), l = [...document.querySelectorAll(".marks-no")].map((e) => e.getBoundingClientRect()), k = document.querySelector(".marks-main").getBoundingClientRect(); return [l.length, l.every((b) => b.top >= i.top && b.bottom <= i.bottom), k.bottom <= document.documentElement.clientHeight]; });
      need(JSON.stringify(seen) === "[20,true,true]", `not all in sight: ${JSON.stringify(seen)}`);
      const hand = await boxes(t, HAND), numbers = await boxes(t, NUMBERS);
      await t.press(PAPER + 4); await t.hold(PAPER + 9); await t.press("pen:blank"); await t.press(PAPER + 20); await ready(t);
      // The pen in his hand stands higher than the one that lies; the groove and the keys stay.
      need(await boxes(t, HAND) === hand, "the foot moved while he marked"); need(await boxes(t, NUMBERS) === numbers, "the numbers moved while he marked");
      await t.press("keep:c-daily-1"); await kept(t); await ready(t); await t.p.waitForTimeout(60);
      need(await boxes(t, NUMBERS) === numbers, "the numbers moved when the marks were kept");
      need(JSON.stringify((await sentNow(t))[0][2]) === "[4,9,20]", `kept ${JSON.stringify(await sentNow(t))}`);
    },
  },
  {
    name: "one wrong and other points than the share right", most: 2,
    go: async (t) => {
      await openAs(t, DAILY, 20); await t.press(PAPER + 4); await t.type(POINTS, "97.5"); await t.press("keep:c-daily-1"); await kept(t);
      const said = await t.p.evaluate(() => [...gangA.page.desk.said.values()].map((s) => s.press.final_points)); need(JSON.stringify(said) === '["97.5"]', `kept ${JSON.stringify(said)}`);
    },
  },
  { name: "written answer", most: 2, go: async (t) => { await openAs(t, WRITTEN); await t.press("wa:lms:910000000003|7"); await t.type("final_points", "80"); await t.press("written:keep"); await kept(t); } },
  {
    name: "an exam of three pupils, one wrong each", most: 6,
    go: async (t) => {
      await openAs(t, EXAM, 24); const told = [];
      for (const n of [3, 7, 21]) { const who = await topOf(t); told.push([who, [n]]); await t.press(`n:c-invented-exam|${who}|${n}`); await t.press("exam-next:" + who); await still(t); }
      await kept(t, 3); const got = (await sentNow(t)).map((x) => x.slice(1));
      need(JSON.stringify(got) === JSON.stringify(told), `kept ${JSON.stringify(got)}, not ${JSON.stringify(told)}`);
    },
  },
  {
    name: "one press takes the last sheet back whole, and nothing of it has gone out", most: 4,
    go: async (t) => {
      await openAs(t, EXAM, 24); const who = await topOf(t), no = `n:c-invented-exam|${who}|3`;
      await t.press(no); await t.press("exam-next:" + who); await still(t); need(await topOf(t) !== who, "the next pupil's sheet did not come");
      await t.press("marks:back"); await still(t);
      need(await topOf(t) === who, "another pupil's sheet came back"); need((await sentNow(t)).length === 0, "something of it went out");
      need(await t.p.evaluate((no) => document.querySelector(`[data-press="${no}"]`).getAttribute("aria-pressed"), no) === "true", "his mark is lost");
    },
  },
  {
    name: "a quick press on a number after the key lands on nobody", most: 2,
    go: async (t) => {
      await openAs(t, EXAM, 24); const who = await topOf(t); await t.press("exam-next:" + who);
      for (const ms of [100, 300]) { await t.p.waitForTimeout(ms); await t.p.evaluate(() => document.querySelectorAll(".marks-no")[13].click()); }
      await still(t); need(await t.p.evaluate(() => document.querySelectorAll('.marks-no[aria-pressed="true"]').length) === 0, "a mark lies on the next pupil");
    },
  },
  {
    name: "a double tap keeps one pupil, never the next one", most: 0,
    go: async (t) => {
      await openAs(t, EXAM);
      await t.p.evaluate(async () => { const b = document.querySelector(".marks-main").getBoundingClientRect(), tap = () => document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest("[data-press]")?.click(); tap(); await new Promise((f) => setTimeout(f, 60)); tap(); await new Promise((f) => setTimeout(f, 250)); tap(); await new Promise((f) => setTimeout(f, 500)); });
      need((await sentNow(t)).length === 1, `kept ${JSON.stringify(await sentNow(t))}`);
    },
  },
  {
    name: "by keys alone: the focus lies on the pad, no figure is lost, and nothing closes under his hand", most: 0,
    go: async (t) => {
      const { p } = t, still = () => p.locator(".tool-drawer .marks-table").count(); await openAs(t, DAILY, 20);
      need(await p.evaluate(() => document.activeElement?.closest(".tool-drawer .inside") !== null && !document.activeElement?.closest(".shut")), "the focus does not open on the pad");
      await p.keyboard.type("4 12"); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); await p.keyboard.press("Space"); need(await still(), "space or Enter closed the tool");
      need((await sentNow(t)).length === 0, "Enter after a figure sent the marks");
      await p.keyboard.type("17"); await p.keyboard.press("Control+Enter"); await kept(t);
      need(JSON.stringify((await sentNow(t))[0][2]) === "[4,12,17]", `kept ${JSON.stringify(await sentNow(t))}`);
      await p.keyboard.press("Enter"); await p.keyboard.press("Space"); need(await still(), "space or Enter closed the tool after the press");
      await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("dialog"));
    },
  },
];
