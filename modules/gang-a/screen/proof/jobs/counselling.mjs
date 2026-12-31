/** Browser proof states and press counts for counselling (R65 to R68, R84). */
export const kind = "counselling";
export const subject = "p-invented-4";
export const input = { student: subject, day: "2027-01-12" };
// No external effect: buttons live in the drawer itself.
export const main = null;

/** A key that comes to lie where he has just pressed another one rests for 0.6 s (aim.ts, REST_MS). */
const REST = 660;
/** Another pupil, whose form is not kept yet. */
const before = async (t) => {
  await t.p.evaluate(() => { const d = gangA.page.desk; d.show(null); void d.openJob("counselling", "p-invented-5", { student: "p-invented-5", day: "2027-01-11" }); });
  await t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.subject === "p-invented-5" && gangA.page.desk.sheet.job.ready); await t.p.waitForTimeout(80);
};
const held = async (t, text) => {
  await t.type("result", text); await t.press("talk:result");
  await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.status === "held"); await t.p.waitForTimeout(REST);
};

export const states = [
  { name: "before", go: before },
  { name: "fact-to-card", go: async (t) => { await before(t); await t.p.locator('.tk-strip[aria-pressed="false"]').first().click(); await t.p.waitForTimeout(80); } },
  { name: "whole-form", go: async (t) => { await before(t); await t.press("talk:write"); await t.p.waitForTimeout(80); await t.see(); } },
  { name: "call", go: async () => {} },
  { name: "cards-said", go: async (t) => { await t.press("card:0"); await t.press("card:2"); await t.p.waitForTimeout(80); } },
  { name: "looked-up", go: async (t) => { await t.press("talk:facts"); await t.p.waitForTimeout(80); await t.see(); } },
  { name: "written", go: async (t) => { await t.type("result", "Shorter homework until March"); await t.type("promise_text", "Send revised plan"); } },
  { name: "held", go: async (t) => held(t, "Shorter homework until March") },
  { name: "corrected", go: async (t) => { await held(t, "Shorter homework until March"); await t.press("talk:fix"); await t.p.waitForTimeout(80); } },
  { name: "copy-manual", go: async (t) => { await held(t, "Parent agreed to extra practice"); await t.service(() => { const j = gangA.page.desk.sheet.job; j.typed.set("talk:copy-manual", "yes"); j.desk.touch(); }); await t.p.waitForTimeout(80); } },
  {
    name: "closed",
    go: async (t) => {
      await held(t, "Follow-up in two weeks");
      await t.press("talk:entered");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.entered_on !== ""); await t.p.waitForTimeout(REST);
      await t.press("talk:close");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.status === "closed");
    },
  },
];

export const count = [
  {
    name: "kept form to finished with one promise",
    most: 4,
    go: async (t) => {
      await t.type("result", "Shorter homework until March");
      await t.type("promise_text", "Send revised plan");
      await t.press("talk:result");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.status === "held"); await t.p.waitForTimeout(REST);
      await t.press("talk:copy"); await t.p.waitForTimeout(REST);
      await t.press("talk:entered");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.entered_on !== ""); await t.p.waitForTimeout(REST);
      await t.press("talk:close");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.answer?.content?.status === "closed");
    },
  },
];
