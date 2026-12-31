/** The second invented job: the pad of numbers and the cards of items. It has no main button, so the driver walks only its own states. */
export const kind = "sky_sheet";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
export const main = null;
const key = (t, k) => t.p.keyboard.press(k);
export const states = [
  { name: "pad", go: async () => {} },
  { name: "holes", go: async (t) => { await t.press("n:sheet:print-1|2"); await t.hold("n:sheet:print-1|7"); await t.press("n:sheet:print-1|11"); await t.press("n:paper-4|1"); await t.p.waitForTimeout(80); } },
  { name: "shine", go: async (t) => { await t.press("n:sheet:print-1|2"); await t.service(() => { const j = gangA.page.desk.sheet.job; j.typed.set("shine", "yes"); j.desk.touch(); }); await t.p.waitForTimeout(80); } },
  { name: "cards", go: async (t) => { await t.press("take:sky-101"); await t.press("look:sky-102"); await t.p.waitForTimeout(400); } },
];
/** Two wrong and one blank out of fourteen: typed or tapped, then kept. */
export const count = [
  { name: "a sheet, tapped", most: 4, go: async (t) => { await t.press("n:sheet:print-1|2"); await t.press("n:sheet:print-1|9"); await t.hold("n:sheet:print-1|7"); await t.press("keep:sheet:print-1"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
  { name: "all right", most: 1, go: async (t) => { await t.press("keep:sheet:print-1"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
  { name: "a sheet, typed", most: 1, go: async (t) => { await t.p.locator(".tool-drawer .inside").focus(); for (const k of ["2", "9", "7", "b"]) await key(t, k); await t.press("keep:sheet:print-1"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.said?.how === "kept"); } },
];
