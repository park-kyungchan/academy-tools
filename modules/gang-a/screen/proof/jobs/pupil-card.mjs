/** Browser proof states and press counts for pupil_card (R86, R87, Q87). */
export const kind = "pupil_card";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
// Store-only tool with no external effects.
export const main = null;

const open = (t, student) => t.p.evaluate((k) => void gangA.page.desk.openJob("pupil_card", k || "class", { student: k, day: "2027-01-11" }), student);
const toClass = async (t) => { await open(t, ""); await t.p.waitForSelector('[data-press="roster:900000000088"]'); };
/** A pupil who was taken in by name, and whose name the LMS lists now. */
const toComet = async (t) => {
  const key = await t.p.evaluate(() => Object.keys(gangA.service.answer({ do: "take_in", tap: "t-seed-comet", at: "2027-01-11T08:00:00Z", device: "pc", saw: {}, name: "Comet 코멧", class_label: "Part 1", part: 1, weekdays: ["mon", "wed"], from_on: "2027-01-11" }).revisions).find((k) => k.startsWith("student:")).slice(8));
  await open(t, key);
  await t.p.waitForSelector('[data-press="same:courses:900000000088"]');
};

export const states = [
  { name: "new-book", go: async (t) => { await t.p.waitForTimeout(60); } },
  { name: "own-book-form", go: async (t) => { await t.press("book:own-open"); await t.p.waitForTimeout(60); } },
  { name: "exception-on", go: async (t) => { await t.press("exception:daily_test_advanced"); await t.p.waitForTimeout(80); } },
  {
    name: "class-roster",
    go: async (t) => {
      await t.p.evaluate(() => void gangA.page.desk.openJob("pupil_card", "class", { student: "", day: "2027-01-11" }));
      await t.p.waitForTimeout(80);
    },
  },
  { name: "a-pupil-in-the-hand", go: async (t) => { await toClass(t); await t.press("roster:900000000088"); await t.p.waitForTimeout(80); } },
  {
    name: "taken-in-by-name-days-to-pick",
    go: async (t) => {
      await t.p.evaluate(() => { const d = gangA.page.desk; for (const r of d.rows()) if (r.part === "class" && r.student === "p-invented-5") d.hear({ is: "rows", seq: 0, put: [{ ...r, text: "tue thu" }], gone: [] }, 2); });
      await toClass(t);
      await t.press("take-in:open-name");
      await t.p.locator('[data-field="pupil_name"]').fill("Nova 노바");
      await t.p.waitForTimeout(700);
    },
  },
  { name: "other-days", go: async (t) => { await t.press("class:day:fri"); await t.p.waitForTimeout(80); } },
  { name: "leaves", go: async (t) => { await t.press("class:leave:p-invented-1|t-1|2026-09-07"); await t.p.waitForTimeout(80); } },
  { name: "the-same-pupil", go: async (t) => { await toComet(t); } },
  {
    name: "the-same-pupil-side-by-side",
    go: async (t) => {
      await toComet(t);
      await t.press("same:courses:900000000088");
      await t.p.waitForSelector('[data-press="same:class:900000000088"]');
      await t.p.waitForTimeout(700);
    },
  },
  {
    name: "the-same-pupil-every-line-fits",
    go: async (t) => {
      await toComet(t);
      await t.press("same:courses:900000000088");
      await t.p.waitForSelector('[data-press="same:class:900000000088"]');
      await t.p.waitForTimeout(700); await t.press("same:class:900000000088");
      await t.p.waitForTimeout(300);
    },
  },
  { name: "not-the-same-pupil", go: async (t) => { await toComet(t); await t.press("same:no:900000000088"); await t.p.waitForTimeout(80); } },
  { name: "a-new-book-in-its-moment", go: async (t) => { await t.press("begin-book:900000001002"); await t.p.waitForSelector('[data-press="card:take-back"]'); await t.p.waitForTimeout(60); } },
  { name: "leaving-in-its-moment", go: async (t) => { await t.press("class:leave:p-invented-1|t-1|2026-09-07"); await t.p.waitForTimeout(700); await t.press("class:leave-now:p-invented-1|t-1|2026-09-07"); await t.p.waitForSelector('[data-press="card:take-back"]'); await t.p.waitForTimeout(60); } },
  { name: "a-book-begun-by-mistake", go: async (t) => { await t.press("begin-book:900000001002"); await t.p.evaluate(() => gangA.page.desk.flushMoments()); await t.p.waitForSelector('[data-press="book:open:p-invented-1|ZZ02"]'); await t.p.waitForTimeout(700); await t.press("book:open:p-invented-1|ZZ02"); await t.p.waitForTimeout(80); } },
  { name: "left-by-mistake", go: async (t) => { await t.press("class:leave:p-invented-1|t-1|2026-09-07"); await t.p.waitForTimeout(700); await t.press("class:leave-now:p-invented-1|t-1|2026-09-07"); await t.p.evaluate(() => gangA.page.desk.flushMoments()); await t.p.waitForSelector('[data-press="class:stays:p-invented-1|t-1|2026-09-07"]'); await t.p.waitForTimeout(80); } },
  { name: "the-name-is-on-the-list", go: async (t) => { await toClass(t); await t.press("take-in:open-name"); await t.p.locator('[data-field="pupil_name"]').fill("Comet 코멧"); await t.p.waitForSelector('[data-press="take-in:not-this"]'); await t.p.waitForTimeout(80); } },
];

export const count = [
  {
    name: "a new book begun",
    most: 1,
    go: async (t) => {
      await t.press("begin-book:900000001002");
      // Its six seconds, in which he can take it back, are over by themselves.
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept", null, { timeout: 9000 });
    },
  },
  {
    name: "an exception",
    most: 1,
    go: async (t) => {
      await t.press("exception:daily_test_advanced");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
  {
    name: "a pupil of the list taken in with the days of his class",
    most: 2,
    go: async (t) => {
      await t.p.evaluate(() => void gangA.page.desk.openJob("pupil_card", "class", { student: "", day: "2027-01-11" }));
      await t.p.waitForSelector('[data-press="roster:900000000088"]');
      t.presses = 0;
      await t.press("roster:900000000088");
      await t.press("take-in:hang:1");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept");
    },
  },
];
