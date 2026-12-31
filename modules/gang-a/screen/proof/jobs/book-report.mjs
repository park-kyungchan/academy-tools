/** Browser proof states and press counts for book_report (R69 to R71). */
export const kind = "book_report";
export const subject = "p-invented-5";
export const input = {
  student: subject,
  day: "2027-01-11",
  report: "p-invented-5|ZZ02",
  name: "Deneb 데네브",
  title: "Lantern 1-1",
  course: "900000001002",
  book: "900000002002",
};
// Initial invented report has a gap, so states walk the explicit decision steps.
export const main = null;

/** A key that comes to lie where he has just pressed another one rests for 0.6 s (aim.ts, REST_MS). */
const REST = 660;
/** The book that he is still in, with holes in every unit. */
const inUse = async (t) => {
  await t.p.evaluate((i) => { const d = gangA.page.desk; d.show(null); void d.openJob("book_report", i.student, { ...i, report: "p-invented-5|ZZ01", title: "Orrery 1-1", course: "900000001001", book: "900000002001" }); }, input);
  await t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.input.report === "p-invented-5|ZZ01" && gangA.page.desk.sheet.job.shown); await t.p.waitForTimeout(120);
};
/** Holes below the edge are shown first: the same key brings him to them, as often as it takes. */
const lookFirst = async (t) => { for (let i = 0; i < 12 && await t.p.locator('[data-press="br:look"]').count() > 0; i++) { await t.press("br:look"); await t.p.waitForTimeout(REST); } };
const state = (t, is) => t.p.waitForFunction((x) => gangA.page.desk.sheet.job.shown?.view.pages.flatMap((p) => p.blocks).some((b) => b.word === "br.report_state" && b.text === x), is);
/** He goes on with the gap, and the way to Drive is open. */
const goOn = async (t) => { await t.service(() => gangA.service.jobs.open("drive", "open")); await lookFirst(t); await t.press("br:go-on"); await t.p.waitForFunction(() => document.querySelector(".br.ready")); await t.p.waitForTimeout(REST); };
const put = async (t) => { await goOn(t); await t.see(); await t.press("does:put_on_drive"); await t.stands("queued"); };
/** A book of twelve units as a real one has them: most of it whole, one volume 2, with one test that nobody has marked. */
const long = (t) => t.service(() => {
  const b = gangA.page.desk.sheet.job.shown.view.pages[0].blocks, whole = "s:2/2,c:ok,b:ok,a:ok", kinds = { 2: "s:2/2,c:no,b:ok,a:no", 4: "s:1/2,c:ok,b:ok,a:ok", 8: "s:0/2,c:ug,b:no,a:no" };
  const set = (word, lines) => { const x = b.find((y) => y.word === word); if (x) x.lines = lines; else b.push({ is: "list", word, lines }); };
  set("br.small_units", Array.from({ length: 12 }, (_, i) => ({ key: `u${i}`, text: `Adding and taking away whole numbers ${i + 1}`, kind: kinds[i] ?? whole, choice: "", mark: kinds[i] ? "warn" : "good" })));
  set("br.gaps", [{ key: "u4|2", text: "Step 2", choice: "u4" }, { key: "u8|1", text: "Step 1", choice: "u8" }, { key: "u8|2", text: "Step 2", choice: "u8" }]); set("br.open_sections", [{ key: "u8|1", text: "Step 1", choice: "u8" }]);
  b.push({ is: "text", word: "br.cert_missing", text: "" }); gangA.page.desk.touch();
});

export const states = [
  { name: "in-use", go: inUse },
  { name: "end-asked", go: async (t) => { await inUse(t); await lookFirst(t); await t.press("br:end-ask"); await t.p.waitForTimeout(80); } },
  { name: "gaps", go: async () => {} },
  { name: "long-book", go: async (t) => { await long(t); await t.p.waitForTimeout(80); } },
  { name: "long-book-end", go: async (t) => { await long(t); await t.p.waitForTimeout(80); await t.see(); } },
  { name: "held-back", go: async (t) => { await t.press("br:hold-back"); await state(t, "held_back"); } },
  { name: "go-on", go: goOn },
  { name: "on-its-way", go: put },
  { name: "drive-exists", go: async (t) => { await put(t); await t.step({ state: "refused", code: "drive_file_exists" }); await t.p.waitForTimeout(80); } },
  { name: "new-version", go: async (t) => { await put(t); await t.step({ state: "refused", code: "drive_file_exists" }); await t.p.waitForTimeout(REST); await t.press("br:bump-version"); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready); await t.p.waitForTimeout(80); } },
  { name: "on-drive", go: async (t) => { await put(t); await t.step({ state: "confirmed" }); await t.p.waitForTimeout(80); } },
  { name: "handing-in", go: async (t) => { await put(t); await t.step({ state: "confirmed" }); await t.p.waitForTimeout(REST); await t.press("br:hand-in"); await t.p.waitForTimeout(80); } },
  { name: "handed-in", go: async (t) => { await put(t); await t.step({ state: "confirmed" }); await t.p.waitForTimeout(REST); await t.press("br:hand-in"); await state(t, "submitted"); } },
];

export const count = [
  { name: "book with a gap to Drive", most: 2, go: put },
];
