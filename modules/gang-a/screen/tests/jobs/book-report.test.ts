/** Tests for book_report (R69, R70, R71). */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { conform } from "../../../contract/job/conform.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import bookReportKind, { computeBookGaps } from "../../../contract/job/kinds/book-report.ts";
import { storeRef, studentBookKey } from "../../../contract/keys.ts";
import { endsTerm, termVolumes } from "../../../contract/rules/term-end.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { WORDS } from "../../../contract/words.ts";
import pupilCardKind from "../../../contract/job/kinds/pupil-card.ts";
import bookReportFace from "../../jobs/book-report.ts";
import pupilCardFace from "../../jobs/pupil-card.ts";
import { model as reportModel } from "../../jobs/model/book-report.ts";
import { all, bench, until, wait } from "./open.ts";

const DENEB = PUPILS.deneb.key;
const ZZ02 = studentBookKey(DENEB, "ZZ02");
const ZZ01 = studentBookKey(DENEB, "ZZ01");

const INPUT_ZZ02 = {
  student: DENEB,
  lms: PUPILS.deneb.lms,
  day: TODAY,
  report: ZZ02,
  name: PUPILS.deneb.name,
  title: "Lantern 1-1",
  course: "900000001002",
  book: "900000002002",
};

const PDF_OK = { outputPath: "/tmp/invented/book-report.pdf", sha256: "8".repeat(64), pages: 4 };

test("Q69 small units show what is missing: sections, clinic, DailyTest basic/advanced, book total, unit total", () => {
  const units = [
    { key: "B|10", parent: "", level: "large", title: "Big", printed_no: "1", position: 1, page: 1, paper_no: "" },
    { key: "B|11", parent: "B|10", level: "small", title: "Small 1", printed_no: "1", position: 2, page: 1, paper_no: "" },
    { key: "B|11|1", parent: "B|11", level: "section", title: "Step 1", printed_no: "1", position: 3, page: 1, paper_no: "" },
    { key: "B|11|2", parent: "B|11", level: "section", title: "Step 2", printed_no: "2", position: 4, page: 2, paper_no: "" },
    { key: "B|12", parent: "B|10", level: "small", title: "Small 2", printed_no: "2", position: 5, page: 5, paper_no: "" },
    { key: "B|12|1", parent: "B|12", level: "section", title: "Step 1", printed_no: "1", position: 6, page: 5, paper_no: "" },
  ];
  const work = [
    { what: "section", key: "p|B|11|1", unit: "B|11|1", kind: "", level: "", state: "done", day: "2027-01-04" },
    { what: "section", key: "p|B|11|2", unit: "B|11|2", kind: "", level: "", state: "open", day: "2027-01-05" },
    { what: "sitting", key: "s1", unit: "B|11", kind: "clinic", level: "", state: "graded", day: "2027-01-06" },
    { what: "sitting", key: "s2", unit: "B|11", kind: "daily_test", level: "basic", state: "graded", day: "2027-01-06" },
    // Small 2 has everything done except book_unit_test / lms_unit_test.
    { what: "section", key: "p|B|12|1", unit: "B|12|1", kind: "", level: "", state: "checked_on_paper", day: "2027-01-07" },
    { what: "paper", key: "c1", unit: "B|12", kind: "wrong_items", level: "", state: "marked", day: "2027-01-08" },
    { what: "sitting", key: "s3", unit: "B|12", kind: "daily_test", level: "basic", state: "graded", day: "2027-01-08" },
    { what: "sitting", key: "s4", unit: "B|12", kind: "daily_test", level: "advanced", state: "graded", day: "2027-01-08" },
    { what: "sitting", key: "s5", unit: "", kind: "lms_unit_test", level: "", state: "graded", day: "2027-01-09" },
  ];

  const g = computeBookGaps(units, work, false, 1);
  expect(g.smallUnits.length).toBe(2);
  expect(g.smallUnits[0]).toMatchObject({
    key: "B|11",
    title: "Small 1",
    openSections: ["B|11|2"],
    missingSections: ["B|11|2"],
    hasClinic: true,
    hasDailyBasic: true,
    hasDailyAdvanced: false,
  });
  expect(g.smallUnits[1]).toMatchObject({
    key: "B|12",
    title: "Small 2",
    openSections: [],
    missingSections: [],
    hasClinic: true,
    hasDailyBasic: true,
    hasDailyAdvanced: true,
  });
  expect(g.hasBookTotal).toBe(false);
  expect(g.hasUnitTotal).toBe(true);
  expect(g.missingUnitKeys).toEqual(["B|11|2"]);
  expect(g.certificationRequired).toBe(false);

  // Exception `daily_test_advanced`: advanced DailyTest is waived, never counted as missing.
  const gEx = computeBookGaps(units, work, true, 1);
  expect(gEx.smallUnits[0]!.dailyAdvancedWaived).toBe(true);
  expect(gEx.smallUnits[0]!.missingCount).toBe(1); // only B|11|2
});

test("Q69 conform holds all four fixtures of book_report and preserves reviewed drive effect", async () => {
  expect(await conform(bookReportKind, memoryStore())).toEqual([]);
  expect(bookReportKind.effects.map((e) => e.kind)).toEqual(["drive"]);
  expect(bookReportKind.unseen).toEqual(["sha256"]);
});

test("Q70 end_book -> auto check_book_report -> hold back / go on with N gaps -> Drive / print blocked before decision -> hand in", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] });
  const t = await b.tool(DENEB, { student: DENEB, day: TODAY, report: ZZ02, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" });
  await until(() => t.job.ready);

  // Deneb's ZZ02 is finished with 1 gap (ZZ02|10|1), draft state, not handed in yet.
  let m = reportModel(t.job);
  expect(m.reportState).toBe("draft");
  expect(m.missingUnits.map((x) => x.key)).toEqual(["ZZ02|10|1"]);
  expect(m.handedIn).toBe(false);
  expect(m.needsGapDecision).toBe(true);
  // Before decision: Print and Put on Drive are off with sections_without_result.
  expect(m.keys.print.off).toBe("sections_without_result");
  expect(t.off("does:put_on_drive")).toBeTruthy();

  // Hold back keeps state held_back, and Drive/print stay blocked until go_on.
  expect(t.press("br:hold-back")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "move_book_report", book_report: ZZ02, state: "held_back", on: TODAY });
  await until(() => reportModel(t.job).reportState === "held_back");
  expect(reportModel(t.job).keys.print.off).toBe("sections_without_result");

  // Go on with 1 gap: saves gaps_accepted, unblocks Drive & print without asking again.
  expect(t.press("br:go-on")).toBe("");
  await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ do: "move_book_report", book_report: ZZ02, state: "go_on", on: TODAY, gaps: ["ZZ02|10|1"] });
  await until(() => !reportModel(t.job).needsGapDecision);
  expect(reportModel(t.job).keys.print.off).toBe("");

  // On phone: print is off with ready_for_pc.
  b.desk.kind = "phone";
  expect(reportModel(t.job).keys.print.off).toBe("ready_for_pc");
  b.desk.kind = "pc";

  // Put on Drive (main button) does NOT hand in the book.
  b.page.jobs.open("drive", "open");
  await until(() => b.desk.gateOf("drive").state === "open");
  t.look();
  expect(t.press("does:put_on_drive")).toBe("");
  await until(() => b.sent.length === 3);
  expect(b.sent[2]).toMatchObject({ do: "request_effect", kind: "drive", thing: ZZ02 });
  await until(() => t.job.line !== undefined);
  b.page.jobs.step(t.job.line!.effect, { state: "confirmed" });
  await until(() => t.stand().is === "confirmed");
  expect(reportModel(t.job).handedIn).toBe(false);
  expect(t.says()).toContain(WORDS["not_handed_in"]![0]);

  // Handed in closes the report; afterwards no re-draft, hold_back, go_on, or Drive is allowed. It rests its six seconds first (R92).
  expect(t.press("br:hand-in")).toBe("");
  expect(reportModel(t.job).handing).toBe("rests");
  b.desk.outbox.releaseMoment(t.job.tap);
  await until(() => b.sent.length === 4);
  expect(b.sent[3]).toMatchObject({ do: "move_book_report", book_report: ZZ02, state: "submitted", on: TODAY });
  await until(() => reportModel(t.job).handedIn);
  m = reportModel(t.job);
  expect(m.keys.holdBack.off).toBe("handed_in_already");
  expect(m.keys.recheck.off).toBe("handed_in_already");
  expect(m.keys.handIn.off).toBe("handed_in_already");
  expect(m.keys.print.off).toBe("handed_in_already");
  b.desk.close();
});

test("Q70 end_book on an in-use book names open sections first and auto-sends check_book_report after kept", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] });
  const t = await b.tool(DENEB, { student: DENEB, day: TODAY, report: ZZ01, name: PUPILS.deneb.name, title: "Orrery 1-1", course: "900000001001", book: "900000002001" });
  await until(() => t.job.ready);

  const m = reportModel(t.job);
  expect(m.bookState).toBe("in_use");
  expect(m.openSectionTitles.length).toBeGreaterThan(0);
  expect(t.says()).toContain(m.openSectionTitles[0]!);

  // Nothing brings a book back: with holes in it the first press says how many there are, and "Not yet" leaves all as it was.
  expect(t.off("br:end-book")).toBe("not there");
  expect(t.press("br:end-ask")).toBe("");
  expect(t.says()).toContain(WORDS["br.ends_with"]![0].replace("{n}", String(m.missingUnits.length)));
  expect(t.press("br:end-not")).toBe("");
  expect(t.off("br:end-book")).toBe("not there");
  expect(b.sent).toEqual([]);

  // Pressing "The book is finished" sends end_book, then automatically sends check_book_report after kept!
  expect(t.press("br:end-ask")).toBe("");
  expect(t.press("br:end-book")).toBe("");
  await until(() => b.sent.length >= 2, "end_book then check_book_report");
  expect(b.sent[0]).toMatchObject({ do: "end_book", student_book: ZZ01, on: TODAY });
  expect(b.sent[1]).toMatchObject({ do: "check_book_report", student_book: ZZ01 });
  b.desk.close();
});

test("Q70 Drive refuses duplicate name and prompts for a new version; handed_in_already blocks drafting anew", async () => {
  const store = memoryStore();
  // Real store check: handed_in_already refuses check_book_report once submitted.
  const run = (p: Record<string, unknown>, rev = ""): string => {
    const made = fromPress({ tap: `tap-q71-${Math.random().toString(36).slice(2, 10)}`, at: "2027-01-11T09:00:00Z", device: "pc", saw: { [`book_report:${ZZ02}`]: rev }, ...p } as Press, {
      teacher: "t-1", now: "2027-01-11T09:00:00Z", find: store.get.bind(store), ...NOTHING_READ, ask: store.fn.bind(store), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
    });
    if (!made.ok) return made.code;
    const ans = answerTo("tap-x", store.batch(made.batch, "2027-01-11T09:00:00Z"), 1);
    return ans.is === "refused" ? ans.code : ans.is;
  };
  const rev0 = store.get("book_report", ZZ02)!.revision;
  expect(run({ do: "move_book_report", book_report: ZZ02, state: "submitted", on: TODAY }, rev0)).toBe("sections_without_result");
  expect(run({ do: "move_book_report", book_report: ZZ02, state: "go_on", gaps: ["ZZ02|10|1"], on: TODAY }, rev0)).toBe("kept");
  const revG = store.get("book_report", ZZ02)!.revision;
  expect(run({ do: "move_book_report", book_report: ZZ02, state: "submitted", on: TODAY }, revG)).toBe("kept");
  const rev1 = store.get("book_report", ZZ02)!.revision;
  expect(run({ do: "check_book_report", student_book: ZZ02, missing: [] }, rev1)).toBe("handed_in_already");

  // Draft with submitted report stops with handed_in_already.
  const dSubmitted = draftOf(bookReportKind, INPUT_ZZ02, {
    report: { key: ZZ02, revision: "r2", props: { state: "submitted", missing: [] } },
    pdf: PDF_OK,
  }, { go_on: false, version: "v1" });
  expect(dSubmitted.stops).toContain("handed_in_already");

  // Historical key unverified from op refusal surfaces as stop.
  const dUnverified = draftOf(bookReportKind, INPUT_ZZ02, {
    report: { key: ZZ02, revision: "r1", props: { state: "draft", missing: [] } },
    data: { refused: "historical_key_unverified" },
    pdf: PDF_OK,
  }, { go_on: false, version: "v1" });
  expect(dUnverified.stops).toContain("historical_key_unverified");

  // drive_file_exists prompts teacher to bump version on screen.
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] });
  b.page.jobs.open("drive", "open");
  const t = await b.tool(DENEB, { student: DENEB, day: TODAY, report: ZZ02, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" });
  await until(() => t.job.ready);
  t.press("br:go-on");
  await until(() => !reportModel(t.job).needsGapDecision);
  t.look();
  t.press("does:put_on_drive");
  await until(() => t.job.line !== undefined);
  b.page.jobs.step(t.job.line!.effect, { state: "refused", code: "drive_file_exists" });
  await until(() => reportModel(t.job).needsNewVersion);
  expect(t.says()).toContain(WORDS["drive_file_exists"]![0]);
  expect(reportModel(t.job).suggestedVersion).toBe("v2");
  b.desk.close();
});

test("Q71 after second volume of a term, certification report is offered and missing certification test is named unasked", async () => {
  const store = memoryStore();
  // Create a volume-2 book record for testing R71.
  store.batch({
    request_id: "tap-vol2-seed",
    actions: [
      {
        action_type: "record_book",
        request_id: "1",
        parameters: { this: storeRef("book", "b-vol2"), title: "Orrery 1-2", series: "Orrery", grade: "M1", term: 1, volume: 2 },
      },
      {
        action_type: "record_edition",
        request_id: "2",
        parameters: { this: storeRef("book_edition", "ZZ03"), book: storeRef("book", "b-vol2"), label: "Orrery 1-2", course_key: "900000001003" },
      },
    ],
  }, "2027-01-10T04:00:00Z");

  const bookInfo = store.fn("sql_edition_book", { edition: "ZZ03" });
  const d = draftOf(bookReportKind, { ...INPUT_ZZ02, report: `${DENEB}|ZZ03`, title: "Orrery 1-2" }, {
    report: { key: `${DENEB}|ZZ03`, revision: "r1", props: { state: "draft", missing: [] } },
    pdf: PDF_OK,
    book_info: bookInfo,
    work: [],
    units: [],
  }, { go_on: false, version: "v1" });
  const viewWords = JSON.stringify(bookReportKind.view(d as never, "pc"));
  expect(viewWords).toContain("br.cert_missing");

  // With a graded certification sitting present, it is NOT flagged as missing.
  const dWithCert = draftOf(bookReportKind, { ...INPUT_ZZ02, report: `${DENEB}|ZZ03`, title: "Orrery 1-2" }, {
    report: { key: `${DENEB}|ZZ03`, revision: "r1", props: { state: "draft", missing: [] } },
    pdf: PDF_OK,
    book_info: bookInfo,
    work: [{ what: "sitting", key: "lms:99", unit: "", kind: "certification", level: "", state: "graded", day: "2027-01-10" }],
    units: [],
  }, { go_on: false, version: "v1" });
  const certWords = JSON.stringify(bookReportKind.view(dWithCert as never, "pc"));
  expect(certWords).toContain("br.cert_ready");
});

test("Q71 the last volume of the term calls for the certification test, whatever its number; an unread one is never guessed", () => {
  const of = (series: string, volume: number, term = 1) => ({ series, grade: "E5", term, volume });
  const list = [of("Solo", 1), of("Pair", 1), of("Pair", 2), of("Trio", 1), of("Trio", 2), of("Trio", 3), of("Solo", 1, 2), of("Solo", 2, 2)];
  const required = (b: ReturnType<typeof of>, from = list): boolean => computeBookGaps([], [], false, b.volume, endsTerm(b, from)).certificationRequired;
  // The only volume of its term, although the other term of the series has two.
  expect([endsTerm(of("Solo", 1), list), required(of("Solo", 1))]).toEqual(["yes", true]);
  expect([endsTerm(of("Pair", 1), list), required(of("Pair", 1))]).toEqual(["no", false]);
  expect([endsTerm(of("Pair", 2), list), required(of("Pair", 2))]).toEqual(["yes", true]);
  expect([endsTerm(of("Trio", 2), list), required(of("Trio", 2))]).toEqual(["no", false]);
  expect([endsTerm(of("Trio", 3), list), required(of("Trio", 3))]).toEqual(["yes", true]);
  // Not in the list, no list, no number: unknown, and then only a second volume calls for the test, as before.
  expect([endsTerm(of("Other", 1), list), endsTerm(of("Solo", 1), []), endsTerm(of("Solo", 0), list)]).toEqual(["unknown", "unknown", "unknown"]);
  expect([required(of("Other", 1)), required(of("Other", 2)), required(of("Solo", 0))]).toEqual([false, true, false]);
});

test("Q71 the list of books is read, and the view follows it for each numbered volume", () => {
  const list = termVolumes();
  expect(list.length).toBeGreaterThan(0);
  for (const v of list) {
    const last = Math.max(...list.filter((x) => x.series === v.series && x.grade === v.grade && x.term === v.term).map((x) => x.volume));
    const d = draftOf(bookReportKind, INPUT_ZZ02, {
      report: { key: ZZ02, revision: "r1", props: { state: "draft", missing: [] } },
      pdf: PDF_OK,
      book_info: [{ key: "b-listed", title: "A listed book", ...v }],
      work: [],
      units: [],
    }, { go_on: false, version: "v1" });
    expect(JSON.stringify(bookReportKind.view(d as never, "pc")).includes("br.cert_missing")).toBe(v.volume === last);
  }
});

const ZZ02_IN = { student: DENEB, day: TODAY, report: ZZ02, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" };
const ZZ01_IN = { student: DENEB, day: TODAY, report: ZZ01, name: PUPILS.deneb.name, title: "Orrery 1-1", course: "900000001001", book: "900000002001" };

test("Q70 a book ended without the line: the holes are sent and the pupil's card opens once the store has the end", async () => {
  const b = await bench({ kinds: [bookReportKind, pupilCardKind], faces: [bookReportFace, pupilCardFace] }), t = await b.tool(DENEB, ZZ01_IN);
  await until(() => t.job.ready);
  b.page.setLine({ away: true });
  await until(() => !b.desk.outbox.line);
  b.desk.sheet = { is: "job", job: t.job };
  reportModel(t.job).keys.endBook.go();
  await wait(60);
  expect(b.sent.map((p) => p.do)).not.toContain("check_book_report");
  expect(b.desk.sheet).toMatchObject({ is: "job", job: t.job });
  b.page.setLine({ away: false });
  await until(() => b.sent.some((p) => p.do === "check_book_report"), "the holes after the line came back", 4000);
  expect(b.sent.filter((p) => p.do === "end_book")).toHaveLength(1);
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.face.kind === "pupil_card", "the card for the next book");
  b.desk.close();
});

test("R49 every block of the view lies on the page once the report may go out, so that seen means seen", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] }), t = await b.tool(DENEB, ZZ02_IN);
  await until(() => t.job.ready);
  t.press("br:go-on");
  await until(() => !reportModel(t.job).needsGapDecision);
  const n = t.job.shown!.view.pages.flatMap((p) => p.blocks).length, shown = t.drawn().map((x) => x.props["data-n"]).filter((x): x is number => typeof x === "number");
  expect([...shown].sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i));
  b.desk.close();
});

test("R69 a hole whose unit is whole by now is offered to be counted anew and is not sent again as missing", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] }), t = await b.tool(DENEB, ZZ02_IN);
  await until(() => t.job.ready);
  const blocks = t.job.shown!.view.pages[0]!.blocks, units = blocks.find((x) => x.word === "br.small_units"), lines = [{ key: "ZZ02|10", text: "Review", kind: "s:1/1,c:ok,b:ok,a:ok", mark: "good" as const }];
  if (units?.is === "list") units.lines = lines; else blocks.push({ is: "list", word: "br.small_units", lines });
  const gaps = blocks.find((x) => x.word === "br.gaps");
  if (gaps?.is === "list") gaps.lines = [{ key: "ZZ02|10|1", text: "All of it", choice: "ZZ02|10", mark: "warn" }];
  expect(reportModel(t.job).filledSince).toBe(1);
  expect(t.off("br:go-on")).toBe("not there");
  expect(t.press("br:recheck")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "check_book_report", student_book: ZZ02, missing: [] });
  b.desk.close();
});

test("R71 the certification report is named with what stands in its way, and its key never goes: no job makes it yet", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] }), t = await b.tool(DENEB, ZZ02_IN);
  await until(() => t.job.ready);
  t.job.shown!.view.pages[0]!.blocks.push({ is: "text", word: "br.cert_ready", text: "" });
  expect(t.says()).toContain(WORDS["br.cert_not_here"]![0]);
  reportModel(t.job).keys.certReport.go();
  await wait(20);
  expect(b.sent).toEqual([]);
  b.desk.close();
});

/** The finished book with its gap taken along, and its report on Drive. */
async function onDrive(size: "pc" | "phone" = "pc"): Promise<{ b: Awaited<ReturnType<typeof bench>>; t: Awaited<ReturnType<Awaited<ReturnType<typeof bench>>["tool"]>> }> {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace], size });
  b.page.jobs.open("drive", "open");
  const t = await b.tool(DENEB, ZZ02_IN);
  await until(() => t.job.ready);
  t.press("br:go-on");
  await until(() => !reportModel(t.job).needsGapDecision);
  return { b, t };
}
const up = async (x: Awaited<ReturnType<typeof onDrive>>): Promise<void> => { x.t.look(); expect(x.t.press("does:put_on_drive")).toBe(""); await until(() => x.t.job.line !== undefined); x.b.page.jobs.step(x.t.job.line!.effect, { state: "confirmed" }); await until(() => x.t.stand().is === "confirmed"); };

test("R70 'handed in' is not there before anything is printed or lies on Drive; it can be taken back for six seconds and corrected after them", async () => {
  const { b, t } = await onDrive();
  expect(t.off("br:hand-in")).toBe("not there");
  reportModel(t.job).keys.handIn.go();
  expect(b.sent).toHaveLength(1);
  await up({ b, t });
  // Its place is the paper, not the foot where other keys lay.
  const foot = all(t.drawn().find((n) => String(n.props.class ?? "").includes("br-keys")));
  expect(foot.some((n) => n.props["data-press"] === "br:hand-in")).toBe(false);
  expect(t.press("br:hand-in")).toBe("");
  expect(t.off("br:hand-in")).toBe("not there");
  expect(t.says()).toContain(WORDS["br.not_stored"]![0]);
  expect(t.press("br:hand-back")).toBe("");
  await wait(20);
  expect([b.sent.length, reportModel(t.job).handing, t.off("br:hand-in")]).toEqual([2, "", undefined]);
  // Once kept it is a correction, and all is as before.
  expect(t.press("br:hand-in")).toBe("");
  b.desk.outbox.releaseMoment(t.job.tap);
  await until(() => reportModel(t.job).handedIn);
  expect(t.press("br:not-handed")).toBe("");
  await until(() => !reportModel(t.job).handedIn);
  expect(b.sent.at(-1)).toMatchObject({ do: "move_book_report", state: "not_handed_in", book_report: ZZ02 });
  await until(() => t.off("br:hand-in") === undefined);
  b.desk.close();
});

test("R70 the store takes a report that was not handed in after all back to where it lay, and only then", () => {
  const store = memoryStore();
  const run = (state: string): string => {
    const at = store.get("book_report", ZZ02)!, made = fromPress({ do: "move_book_report", book_report: ZZ02, state, ...(state === "go_on" ? { gaps: ["ZZ02|10|1"] } : {}), on: TODAY, tap: `tap-back-${Math.random().toString(36).slice(2, 10)}`, at: "2027-01-11T09:00:00Z", device: "pc", saw: { [`book_report:${ZZ02}`]: at.revision } } as Press, {
      teacher: "t-1", now: "2027-01-11T09:00:00Z", find: store.get.bind(store), ...NOTHING_READ, ask: store.fn.bind(store), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
    });
    if (!made.ok) return made.code;
    const ans = answerTo("tap-x", store.batch(made.batch, "2027-01-11T09:00:00Z"), 1);
    return ans.is === "refused" ? ans.code : ans.is;
  };
  expect([run("not_handed_in"), run("submitted"), run("go_on")]).toEqual(["not_handed_in", "sections_without_result", "kept"]);
  expect([run("submitted"), run("not_handed_in"), store.get("book_report", ZZ02)!.props["state"], run("submitted")]).toEqual(["kept", "kept", "printed", "kept"]);
});

test("R70 the foot tells only of this book: another one of the same pupil on its way to Drive is none of it", async () => {
  const { b, t } = await onDrive();
  t.look();
  expect(t.press("does:put_on_drive")).toBe("");
  await until(() => t.job.line !== undefined);
  const other = await b.tool(DENEB, ZZ01_IN);
  await until(() => other.job.ready || other.job.shown !== undefined);
  expect([other.job.line, other.off("br:end-ask")]).toEqual([undefined, undefined]);
  b.desk.close();
});

test("R70 a hole of a finished book opens its unit on the board with what is missing, and he can judge it there", async () => {
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] }), t = await b.tool(DENEB, ZZ02_IN);
  await until(() => t.job.ready);
  const hole = reportModel(t.job).missingUnits[0]!;
  expect(t.press(`hole:${hole.parent}`)).toBe("");
  await until(() => b.desk.sheet === null && b.desk.at.unit !== "");
  const p = b.desk.pupils().find((x) => x.key === DENEB)!, u = p.units.find((x) => x.key === b.desk.at.unit)!;
  expect(u.sections.map((s) => s.key)).toEqual([hole.key]);
  b.desk.take(u.sections[0]!.object);
  expect(b.desk.keys().length).toBeGreaterThan(0);
  // The books in use are as they were, and the finished one is gone again when he leaves it.
  b.desk.goPupil(DENEB);
  expect(b.desk.pupils().find((x) => x.key === DENEB)!.units.some((x) => x.key === u.key)).toBe(false);
  b.desk.close();
});

test("R71 the phone says that printing is done on the PC, and the word on the version goes once it was changed", async () => {
  const x = await onDrive("phone"), { b, t } = x;
  t.look();
  expect(t.says()).toContain(WORDS["br.print_on_pc"]![0]);
  expect(t.press("does:put_on_drive")).toBe("");
  await until(() => t.job.line !== undefined);
  b.page.jobs.step(t.job.line!.effect, { state: "refused", code: "drive_file_exists" });
  await until(() => reportModel(t.job).needsNewVersion);
  expect(t.press("br:bump-version")).toBe("");
  await until(() => t.job.ready && reportModel(t.job).version === "v2");
  t.look();
  expect(t.says()).toContain(WORDS["br.say_version"]![0].replace("{v}", "v2"));
  expect(t.says()).not.toContain(WORDS["drive_file_exists"]![0]);
  expect(t.off("does:put_on_drive")).toBeUndefined();
  b.desk.close();
});
