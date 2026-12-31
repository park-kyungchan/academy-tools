/** The record of one pupil for one day in a real browser (`proof/jobs.mjs`). */
export const kind = "daily_record";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
export const main = "save";
export const states = [
  { name: "clean-record", go: async (t) => { await whole(t); await t.see(); } },
  { name: "last-leaf", go: async (t) => { for (const leaf of ["leaf:last", "leaf:today"]) if (await t.p.locator(`[data-press="${leaf}"]`).count()) await t.press(leaf); await t.p.waitForTimeout(80); } },
  // The messy day: what stands up lies above all else, and pencil goes in and out by the same tap.
  { name: "messy-day", go: async (t) => { await t.p.evaluate(() => { const d = gangA.page.desk; void d.openJob("daily_record", "p-invented-2", { student: "p-invented-2", day: "2027-01-11" }); }); await t.p.waitForSelector(".dr-up"); await t.p.waitForTimeout(120); await begins(t); } },
  { name: "struck-out", go: async (t) => { await messy(t); for (const id of ["fix:take_line:progress:0", "fix:take_line:code:dailyTestAssessment"]) if (await t.p.locator(`[data-press="${id}"]`).count()) { await t.press(id); await t.p.waitForTimeout(80); } if (!(await t.p.locator(".dr-struck").count())) throw new Error("what he took out is gone"); } },
  { name: "endings", go: async (t) => { await t.press("ends"); await t.press("end:count"); await t.press("end:havruta"); await t.p.waitForTimeout(80); } },
  // The record he has just left hangs above the next leaf; a refused one leads back to it.
  { name: "left-behind", go: async (t) => { await t.see(); await t.press(`does:${main}`); await t.stands("queued"); await messy(t); await t.p.waitForSelector('[data-press="way:cancel"]'); await begins(t); } },
  { name: "corrected-after", go: async (t) => { await t.see(); await t.press(`does:${main}`); await t.stands("queued"); await t.step({ state: "confirmed" }); await t.stands("confirmed"); await t.p.locator('[data-field="lessonMemo"]').pressSequentially("-"); await t.stands("idle"); } },
  { name: "absent", go: async (t) => { await t.p.evaluate(() => { const d = gangA.page.desk; void d.openJob("daily_record", "p-invented-3", { student: "p-invented-3", day: "2027-01-11" }); }); await t.p.waitForSelector(".dr-up-empty"); await t.p.waitForTimeout(120); } },
  { name: "typed-memo", go: async (t) => { await t.type("lessonMemo", "- 오늘 집중력이 좋았습니다."); } },
  { name: "open-daily-test-choices", go: async (t) => { await t.press("code:dailyTestAssessment"); } },
  {
    name: "one-correction",
    go: async (t) => {
      await t.press("code:dailyTestAssessment");
      await t.press("choice:dailyTestAssessment:7");
      await t.p.waitForTimeout(80);
    },
  },
  {
    name: "cancel-save",
    go: async (t) => {
      await t.see();
      await t.press(`does:${main}`);
      await t.stands("queued");
      await t.press("stand:cancel");
      await t.p.waitForTimeout(80);
    },
  },
  {
    name: "two-pupils",
    go: async (t) => {
      await t.see();
      await t.press(`does:${main}`);
      await t.stands("queued");
      await t.step({ state: "confirmed" });
      await t.stands("confirmed");
      // The next pupil lies where "Save" lay.
      const at = (id) => t.p.locator(`[data-press="${id}"]`).first().boundingBox();
      const key = await at("next_pupil");
      await t.p.waitForTimeout(650); // what has just come under his thumb takes no press for 0.6 s
      await t.press("next_pupil");
      await t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.subject !== "p-invented-1" && gangA.page.desk.sheet?.job?.ready);
      await t.p.waitForTimeout(400);
      const save = await at(`does:${main}`);
      const x = key.x + key.width / 2, y = key.y + key.height / 2;
      if (x < save.x + 20 || x > save.x + save.width - 20 || y < save.y + 10 || y > save.y + save.height - 10) throw new Error("the next pupil does not lie under the same thumb");
    },
  },
];
const messy = async (t) => { await t.p.evaluate(() => { const d = gangA.page.desk; void d.openJob("daily_record", "p-invented-2", { student: "p-invented-2", day: "2027-01-11" }); }); await t.p.waitForSelector(".dr-up"); await t.p.waitForTimeout(120); };
/** Whatever stands up above it, the first line that the parent reads lies on the first screen of a phone held upright, and of a PC. */
const begins = async (t) => {
  const r = await t.p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside").getBoundingClientRect(), x = document.querySelector('[data-field="progress"]').getBoundingClientRect(), line = parseFloat(getComputedStyle(document.querySelector('[data-field="progress"]')).lineHeight); return { below: Math.round(x.top + line - i.bottom), high: document.documentElement.clientHeight >= 740 }; });
  if (r.high && r.below > 0) throw new Error(`the text begins ${r.below} px below the first screen`);
};
/** Below 1280x800 nothing may scroll inside a field, and there a clean record is read without scrolling. */
const whole = async (t) => {
  const r = await t.p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside"); return { cut: [...i.querySelectorAll("textarea")].filter((x) => x.scrollHeight > x.clientHeight + 1).map((x) => x.dataset.field), wide: document.documentElement.clientWidth >= 1280, scrolls: i.scrollHeight > i.clientHeight + 1 }; });
  if (r.cut.length) throw new Error(`a line is cut off in ${r.cut.join(", ")}`);
  if (r.wide && r.scrolls) throw new Error("a clean record has to be scrolled on a PC");
};
/** Counted presses from the open tool to Save: 1 press when nothing has to be changed. */
export const count = [
  { name: "save unchanged record", most: 1, go: async (t) => { await t.see(); await t.press(`does:${main}`); await t.stands("queued"); } },
  { name: "save and stand at the next pupil", most: 2, go: async (t) => { await t.see(); await t.press(`does:${main}`); await t.stands("queued"); await t.p.waitForTimeout(650); await t.press("next_pupil"); await t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.subject !== "p-invented-1"); } },
];
