/** Browser proof states and press counts for homework_check (R14 to R17, R89). */
export const kind = "homework_check";
export const subject = "p-invented-1";
export const input = { student: subject, homework: "h-invented-2", day: "2027-01-11" };
// No external effect: like sky_sheet, the driver walks our own states and counts.
export const main = null;

const propose = (t, hidden) => t.service(([hw, hiddenFlag]) => {
  const s = gangA.service.jobs;
  s.beside.proposals = [{ object: `homework:${hw}`, rule: "all_done_a@1", value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: hiddenFlag }];
  s.tellBeside();
}, [input.homework, hidden]);

/** The six seconds in which he can take a stamp back are let go, as they end by themselves. */
const letGo = (t) => t.service(() => gangA.page.desk.flushMoments());
const kept = async (t) => { await letGo(t); await t.p.waitForFunction(() => { const j = gangA.page.desk.sheet.job; return j.said?.how === "kept" && j.held("homework:h-invented-2") === "" && j.ready; }); };
/** What stands on the paper must be what the store holds: the imprint only when kept, the stamp while it is on its way. */
const says = async (t, imprint, words) => {
  const now = await t.p.evaluate(() => ({ seal: document.querySelector(".hw-seal b")?.textContent ?? "", all: document.querySelector(".tool-drawer").innerText }));
  if (now.seal !== imprint) throw new Error(`the imprint says "${now.seal}", not "${imprint}"`);
  if (words && !words.some((x) => now.all.includes(x))) throw new Error(`nowhere: ${words.join(" / ")}`);
};
const rest = (t) => t.p.waitForTimeout(640);

export const states = [
  { name: "proposed", go: async (t) => { await propose(t, false); await t.p.waitForTimeout(80); await says(t, "", ["Not checked", "검사 전"]); if (await t.p.locator(".hw-stamp.lit").count()) throw new Error("a grade is lit before his press"); } },
  { name: "hidden", go: async (t) => { await propose(t, true); await t.p.waitForTimeout(80); if (await t.p.locator(".hw-stamp.lit").count()) throw new Error("a hidden proposal is lit"); } },
  { name: "two-torn", go: async (t) => { await propose(t, false); await t.press("tab:1"); await t.press("tab:2"); await t.p.waitForTimeout(80); } },
  // Marked, and nobody has stored it yet.
  { name: "given", go: async (t) => { await propose(t, false); await t.service(() => gangA.service.setLine({ slow: 4000 })); await t.press("grade:4"); await t.p.waitForTimeout(400); await says(t, "", ["Not stored yet", "저장 전"]); } },
  { name: "kept", go: async (t) => { await propose(t, false); await t.press("grade:4"); await kept(t); await rest(t); await says(t, "A"); } },
  // Fault 1 of the evaluation: the foot must not say Kept beside what he has changed since.
  { name: "changed-since", go: async (t) => { await propose(t, false); await t.press("grade:0"); await kept(t); await rest(t); await t.press("tab:1"); await t.p.waitForTimeout(80); await says(t, await t.p.evaluate(() => gangA.page.desk.word("hw_grade_0")), ["Stamp a grade", "등급을 찍으면"]); if (await t.p.locator(".foot").getAttribute("data-stand") === "kept") throw new Error("Kept beside lines that are not"); } },
  { name: "guessed-otherwise", go: async (t) => { await propose(t, true); await t.press("grade:3"); await kept(t); await rest(t); await says(t, "B+", ["The code had guessed", "코드 짐작은"]); } },
  { name: "why", go: async (t) => { await propose(t, false); await t.press("grade:4"); await kept(t); await rest(t); await t.press("grade:2"); await t.p.waitForTimeout(80); await says(t, "A"); } },
  // Round 2: while he corrects, the red says only what is stored.
  { name: "why-torn", go: async (t) => { await propose(t, false); await t.press("grade:4"); await kept(t); await rest(t); await t.press("tab:1"); await t.press("grade:3"); await t.p.waitForTimeout(80); const x = await t.p.evaluate(() => [document.querySelector(".hw-seal").textContent, document.querySelector(".hw-now").textContent]); if (!/100/.test(x[0]) || !/67/.test(x[1])) throw new Error(x.join(" | ")); } },
  { name: "all-missing-first", go: async (t) => { await propose(t, false); await t.press("tab:1"); await t.press("grade:0"); await t.p.waitForTimeout(80); await says(t, "", ["Not stored yet", "저장 전"]); if ((await t.p.locator(".hw-tab.torn").count()) !== 3) throw new Error("not every line is out"); } },
  { name: "reasons", go: async (t) => { await propose(t, false); await t.press("hw:excuse"); await t.p.waitForTimeout(80); } },
  { name: "excused-here", go: async (t) => { await propose(t, false); await t.press("hw:excuse"); await rest(t); await t.press("excuse:hw_why_book"); await kept(t); await rest(t); await says(t, "", ["Forgot the book", "책 안 가져옴"]); } },
  { name: "none-brought", go: async (t) => { await propose(t, false); for (const i of [0, 1, 2]) await t.press(`tab:${i}`); await t.press("grade:5"); await kept(t); await rest(t); await says(t, "A+", ["no line brought", "해 온 줄 없이"]); } },
  { name: "take-back-in-hand", go: async (t) => { await propose(t, false); await t.press("tab:1"); await t.press("grade:3"); await rest(t); await t.press("hw:take-back"); await t.p.waitForTimeout(80); await says(t, "", ["Stamp a grade", "등급을 찍으면"]); if (await t.p.evaluate(() => gangA.page.desk.outbox.count)) throw new Error("something still waits"); } },
  { name: "take-back", go: async (t) => { await propose(t, false); await t.press("grade:4"); await kept(t); await rest(t); await t.press("hw:take-back"); await kept(t); await t.p.waitForTimeout(80); await says(t, "", ["Taken back", "되돌림"]); } },
  { name: "from-before", go: async (t) => { await propose(t, false); await t.press("grade:4"); await kept(t); await t.p.evaluate(() => { const d = gangA.page.desk, j = d.sheet.job; d.show(null); void d.openJob(j.face.kind, j.subject, j.input); }); await rest(t); await t.p.evaluate(() => gangA.page.desk.takeBack()); await t.p.waitForTimeout(80); await says(t, "A", ["Uncheck", "검사 취소"]); } },
];

export const count = [
  {
    name: "all done",
    most: 1,
    go: async (t) => {
      await propose(t, false);
      await t.p.waitForTimeout(40);
      await t.press("grade:4");
      await letGo(t);
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
  {
    name: "all done while the proposal is hidden",
    most: 1,
    go: async (t) => {
      await propose(t, true);
      await t.p.waitForTimeout(40);
      await t.press("grade:4");
      await letGo(t);
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
  {
    name: "two tabs missing and a grade",
    most: 3,
    go: async (t) => {
      await propose(t, false);
      await t.p.waitForTimeout(40);
      await t.press("tab:1");
      await t.press("tab:2");
      await t.press("grade:2");
      await letGo(t);
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
  {
    name: "here, and has a reason",
    most: 2,
    go: async (t) => {
      await propose(t, false);
      await t.p.waitForTimeout(40);
      await t.press("hw:excuse");
      // On a phone this reason comes to lie where he has just pressed, and a key that does so rests.
      await rest(t);
      await t.press("excuse:hw_why_book");
      await letGo(t);
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
  {
    // From the board to the board; on a phone from the pupil's page, which is its board.
    name: "tag, stamp, back on the board",
    most: 3,
    go: async (t) => {
      await propose(t, false);
      await t.p.evaluate((narrow) => { const d = gangA.page.desk; d.show(null); if (narrow) d.goPupil("p-invented-1"); }, t.narrow);
      await rest(t);
      await t.press("tray:p-invented-1");
      await t.p.waitForSelector('[data-press="grade:4"]');
      await t.press("grade:4");
      await t.press("hw:close");
      await letGo(t);
      await t.p.waitForFunction(() => !document.querySelector("dialog") && gangA.page.desk.outbox.count === 0);
    },
  },
];
