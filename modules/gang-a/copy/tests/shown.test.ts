/**
 * C36 to C40: where a source says nothing, the copy says just that, and an answer of his does nothing that he was not shown
 * (`specs/gang-a/copy.md`, B7, B18, B20, B21, B22, B30).
 */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sources } from "../derive.ts";
import { TODAY, VEGA, writeAll } from "../invented/sources.ts";
import type { BookQuestion, Reading } from "../questions.ts";
import { reportOf } from "../run.ts";
import { readCache, readDays, printedBy, type PaperFile } from "../sources.ts";
import { fromResults, type SectionRow } from "../../contract/store/from-results.ts";
import { BOOK, NOW, readAgain, SECTION, sourcesIn, stands, V, walk, type Stands, type Walk } from "./walk.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
const dir = mkdtempSync(join(tmpdir(), "gang-a-shown-"));
let s: Sources;
beforeAll(() => { s = sourcesIn(dir).s; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FIRST = "900000001001", OTHER = "900000001002", T = (i: number): string => `90000000510${i}`;
const counted = (x: Stands, word: string): number => [...x.d.left].filter(([k]) => k.includes(word)).reduce((n, [, m]) => n + m, 0);
const book = (x: Stands, code = "ZZ05"): BookQuestion => x.d.books.find((b) => b.code === code)!;
const said = (from: Sources, means: Reading["means"], text: string, code = "ZZ05"): Sources => ({ ...from, readings: [{ place: `vega-star|${code}|book`, text, means, provenance: "teacher_confirmed" }] });
const section = (x: Stands, key: string): unknown => x.t.store.get("section_state", `${V}|${key}`)?.props["state"];

describe("C36 answers without a row of their test get it from the reading of its section", () => {
  const TESTING = "900000005097", row = { testingNo: TESTING, paperNo: "900000006004", sourceTitle: SECTION.title, applyDate: "01-05", score: 50, correctCount: 2, itemCount: 4, wrongOrdinals: ["2", "3"] };
  /** The answers of one test in the cache, and beside them these payloads, each later than the one before. */
  function cacheWith(name: string, ...payloads: [string, unknown[]][]): Sources["cache"] {
    const own = join(dir, name); mkdirSync(own); const file = join(writeAll(own).from, "edu-ops-cache.sqlite"), db = new Database(file);
    db.run("DELETE FROM object_attempt_item"); db.run("DELETE FROM object_assessment_result");
    [..."OXXO"].forEach((m, i) => db.query("INSERT INTO object_attempt_item VALUES (?,?,?,?,'900000003001','별의 수','obj',2,?,'',25)").run(VEGA, TESTING, i + 1, `90000000709${i}`, m));
    payloads.forEach(([pupil, sections], i) => db.query("INSERT INTO cache_payload_envelope VALUES (?, 'section_attempt', ?, ?)").run(`textbook:${i}`, JSON.stringify({ student: { studentKey: pupil }, sections }), Date.parse("2027-01-09T00:00:00Z") + i));
    db.close(); return readCache(file, [VEGA]);
  }
  const from = (cache: Sources["cache"]): Sources => ({ ...walk(s, {}), cache: { ...cache, records: walk(s, { lines: [`- ${BOOK}, 4-2 유형다지기`] }).cache.records } });
  test("C36 its wrong answers stand open under the title of the LMS, the day unknown, just as the runner keeps the same section", () => {
    const x = stands(from(cacheWith("named", [VEGA, [{ ...row, sourceTitle: "[유형다지기] an older title" }]], [VEGA, [row]]))), key = `lms:${TESTING}`, sat = x.t.store.get("sitting", key)?.props as Any;
    expect(sat).toMatchObject({ label: "[유형다지기] [가우스] 4-2 어두운 별", kind: "section", date_state: "unknown", items_total: 4, items_wrong: 2, grading: "graded", read_at: "2027-01-09T00:00:00Z" });
    expect([sat.taken_on, section(x, "ZZ05|12|3"), ...[2, 3].map((n) => x.t.store.get("attempt_item", `${key}|${n}`)?.props["state"])]).toEqual([undefined, "open", "open", "open"]);
    expect([counted(x, "neither name nor day"), counted(x, "answer of such a test"), x.d.nameless]).toEqual([0, 0, []]);
    // The runner, from the same section and an empty store.
    const empty = stands(walk(s, {})), rows: SectionRow = { ...row, items: [..."OXXO"].map((result, i) => ({ ordinal: i + 1, lectureKey: `90000000709${i}`, patNo: "900000003001", patName: "별의 수", type: "obj", difficulty: 2, maxScore: 25, result })) };
    for (const b of fromResults({ student: V, now: NOW, day: TODAY, name: "Vega 베가", editions: [...x.d.editions.values()], daysWithoutGap: false, tests: [], sections: [rows] }, { find: (type, k) => empty.t.store.get(type, k), ask: (name, args) => empty.t.fn(name, args) }).batches) expect(empty.t.batch(b, NOW)).toMatchObject({ ok: true });
    const its = empty.t.store.get("sitting", key)?.props as Any;
    for (const f of ["label", "kind", "section", "date_state", "items_total", "items_wrong", "grading", "lms_points", "lms_paper_no"]) expect([f, sat[f]]).toEqual([f, its[f]]);
  });
  test("C36 a section of another pupil or without a title names nothing: the test is named by pupil and number in the report", () => {
    const x = stands(from(cacheWith("nameless", ["900000000009", [row]], [VEGA, [{ ...row, sourceTitle: "" }]])));
    expect([x.t.all("sitting"), x.d.nameless, counted(x, "neither name nor day")]).toEqual([[], [{ place: `vega-star|${TESTING}`, answers: 4, wrong: 2, listed: [] }], 1]);
    expect(reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, [])).toContain(`- vega-star|${TESTING}: 4 answers, 2 wrong\n`);
  });
});

describe("C37 a paper of which the ledger says nothing is neither out nor kept back", () => {
  const manifest = (more: Any): string => JSON.stringify({ student: "vega-star", lessonDate: "2027-01-06", visible: { title: "Similar items E" }, items: [{ lectureKey: "900000008999", patNo: "900000003001", type: "obj", basis: { kind: "similar_of_book_item" } }], ...more });
  /** The invented day with one more file, and what the ledger says of it; null: it has no row. */
  function dayWith(name: string, more: Any, cell: string | null): PaperFile[] {
    const own = join(dir, name); mkdirSync(own); const { days } = writeAll(own), ledger = join(days, "20270106", "PAPERS-20270106.md");
    writeFileSync(join(days, "20270106", "manifests", "new-7.manifest.json"), manifest(more));
    if (cell !== null) writeFileSync(ledger, `${readFileSync(ledger, "utf8")}\n| 7 | Vega | similar | ${cell} | current | | new-7 |`);
    return readDays(days).papers.filter((p) => p.file.endsWith("new-7.manifest.json"));
  }
  test("C37 without a row, or with a cell that does not say it, he is shown the paper, and it is not counted as one that never went out", () => {
    for (const [name, cell] of [["row-none", null], ["row-empty", ""], ["row-dash", "-"], ["row-both", "not printed, ippJobId 7"]] as const) {
      const papers = dayWith(name, {}, cell), x = stands({ ...walk(s, {}), days: { ...s.days, unread: [], papers } });
      expect([name, x.papers(), counted(x, "that was not printed"), counted(x, "does not say whether it was printed"), x.d.unsaid]).toEqual([name, [], 0, 1, [{ pupil: "vega-star", name: "Vega 베가", file: "20270106/new-7.manifest.json", title: "Similar items E", day: "2027-01-06", items: 1, lms_paper_no: "", here: true }]]);
      expect(reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, [])).toContain('- 20270106/new-7.manifest.json: vega-star, 2027-01-06, "Similar items E", 1 items');
    }
    const no = stands({ ...walk(s, {}), days: { ...s.days, unread: [], papers: dayWith("row-no", {}, "not printed (another one was)") } }), yes = stands({ ...walk(s, {}), days: { ...s.days, unread: [], papers: dayWith("row-yes", {}, "ippJobId 7") } });
    expect([no.papers(), counted(no, "that was not printed"), no.d.unsaid, yes.papers()]).toEqual([[], 1, [], ["Similar items E: printed"]]);
  });
  test("C37 a row without a file that does not say it is no row of a sheet that stayed here", () => {
    const own = join(dir, "bare-rows"); mkdirSync(own); const { days } = writeAll(own), ledger = join(days, "20270106", "PAPERS-20270106.md");
    writeFileSync(ledger, `${readFileSync(ledger, "utf8")}\n| 7 | Vega | exam | | trashed | | no file |\n| 8 | Vega | exam | not printed | current | | no file |\n| 9 | Vega | answers | ippJobId 3 | current | | no file |\n| 10 | Vega | exam | ippJobId 4 | replaced 2027-01-07 | | no file |`);
    expect(readDays(days).unread.filter((u) => u.of === undefined).map((u) => [u.kind, u.detail, u.file.replace(/^.* /, "")])).toEqual([["sheet_without_file", "server_dt", "6"], ["row_unsaid", "exam", "7"], ["row_without_file", "not printed", "8"], ["sheet_without_file", "answers", "9"], ["sheet_without_file", "exam", "10"]] as Any);
  });
  test("C37 one graded test marks neither of two sheets of its number while the ledger does not say of one whether it is out", () => {
    const paperNo = "900000006109", own = { title: "[클리닉] 별 유사문항 - Vega 베가", assNo: "1001", paper: paperNo, taken: "2027-01-07", marks: "OOOO" }, of = (more: Partial<PaperFile>): Stands => stands(walk(s, { tests: [own], papers: [{ paperNo, ...more }, { paperNo }] }));
    expect(([{ printed: null }, { printed: true, replaced: null }, { printed: true }, { printed: false }, { printed: true, replaced: true }] as Partial<PaperFile>[]).map((p) => of(p).papers())).toEqual([["Clinic 1: printed"], ["Clinic 1: printed"], ["Clinic 0: printed", "Clinic 1: printed"], ["Clinic 1: marked"], ["Clinic 1: marked"]]);
    expect([counted(of({ printed: null }), "clinic left open: more sheets"), counted(of({ printed: true, replaced: null }), "clinic left open: more sheets")]).toEqual([1, 1]);
  });
  test("C37 a sentence that may mean such a sheet says why it cannot be chosen", () => {
    const x = stands(walk(s, { tests: [{ ...SECTION, marks: "OXOO" }], papers: [{ printed: null }], lines: [`- ${BOOK}, 4-2 유형다지기 오답, 유사클리닉 완료`] })), q = x.d.questions.find((y) => y.of === "record")!;
    expect([q.candidates.map((c) => ("test" in c ? c.test : c.clinic)), q.named]).toEqual([[T(0)], [{ what: "Clinic 0", day: "2027-01-06", why: "not known to be out" }]]);
  });
  test("C37 an answer sheet is known by its variant, never by its title", () => {
    expect(dayWith("title", { visible: { title: "정답률 낮은 문항" }, purpose: "정답률 확인", pdf: { variant: "student" } }, "ippJobId 7").map((p) => [p.title, p.printed])).toEqual([["정답률 낮은 문항", true]]);
    for (const variant of ["answer", "teacher", "teacher_key"]) expect(dayWith(`variant-${variant}`, { pdf: { variant } }, "ippJobId 7")).toEqual([]);
  });
  test("C37b ledger parsing: number after ippJobId, left boundary on file names, multiple rows for one file", () => {
    expect(["ippJobId 0", "ippJobId 7", "ippJobId: 12", "ippJobId=42", "ippJobId `123`", "ippJobIds 12, 13", "ippJobIds: 12, 13", "ippJobId none", "ippJobId: none", "ippJobId", "no ippJobId", "no ippJobId 7", "no ippJobIds 12, 13", "not printed", "not printed, ippJobId 7", "", undefined].map(printedBy))
      .toEqual([true, true, true, true, true, true, true, null, null, null, null, null, null, false, null, null, null]);
    const own = join(dir, "ledger-edge"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    const put = (name: string): void => writeFileSync(join(d, "manifests", `${name}.manifest.json`), manifest({}));
    put("clinic-1"); put("win-1"); put("disagree-1"); put("both-no-1"); put("two-jobs-1");
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 7 | Vega | similar | ippJobId 7 | current | | vega-clinic-1 |",
      "| 8 | Vega | similar | not printed | current | | win-1 |",
      "| 9 | Vega | similar | ippJobId 9 | current | | win-1 |",
      "| 10 | Vega | similar | not printed | current | | disagree-1 |",
      "| 11 | Vega | similar | | current | | disagree-1 |",
      "| 12 | Vega | similar | not printed | current | | both-no-1 |",
      "| 13 | Vega | similar | not printed | current | | both-no-1 |",
      "| 14 | Vega | similar | ippJobId 14 | replaced 2027-01-07 | | two-jobs-1 |",
      "| 15 | Vega | similar | ippJobId 15 | current | | two-jobs-1 |"].join("\n"));
    const read = readDays(days), of = (n: string): PaperFile => read.papers.find((p) => p.file.endsWith(`${n}.manifest.json`))!;
    expect([of("clinic-1").printed, of("win-1").printed, of("disagree-1").printed, of("both-no-1").printed, of("two-jobs-1").printed, of("two-jobs-1").replaced])
      .toEqual([null, null, false, false, true, null]);
    expect(read.unread.filter((u) => u.of === undefined).map((u) => u.file)).toEqual(["20270106/PAPERS row 6", "20270106/PAPERS row 7"]);
  });
  test("C37b disagreeing cross-file replacement with not printed asks about old-1 and prints new-1", () => {
    const own = join(dir, "owner-np"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    const put = (name: string): void => writeFileSync(join(d, "manifests", `${name}.manifest.json`), manifest({}));
    put("old-1"); put("new-1");
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 14 | Vega | similar | not printed | replaced 2027-01-07 | | old-1 |",
      "| 15 | Vega | similar | ippJobId 15 | current | row 14 | new-1, in place of old-1 |"].join("\n"));
    const of = (n: string): PaperFile => readDays(days).papers.find((p) => p.file.endsWith(`${n}.manifest.json`))!;
    expect([of("old-1").printed, of("old-1").replaced, of("new-1").printed, of("new-1").replaced]).toEqual([false, null, null, null]);
  });
  test("C37b disagreeing cross-file replacement with ippJobId on old row asks about old-1 and prints new-1", () => {
    const own = join(dir, "owner-job"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    const put = (name: string): void => writeFileSync(join(d, "manifests", `${name}.manifest.json`), manifest({}));
    put("old-1"); put("new-1");
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 14 | Vega | similar | ippJobId 14 | replaced 2027-01-07 | | old-1 |",
      "| 15 | Vega | similar | ippJobId 15 | current | row 14 | new-1, in place of old-1 |"].join("\n"));
    const of = (n: string): PaperFile => readDays(days).papers.find((p) => p.file.endsWith(`${n}.manifest.json`))!;
    expect([of("old-1").printed, of("old-1").replaced, of("new-1").printed, of("new-1").replaced]).toEqual([true, null, null, null]);
  });
  test("C37b same-file chain of four not-printed rows stays unprinted regardless of replacement", () => {
    const own = join(dir, "chain-4"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    writeFileSync(join(d, "manifests", "chain4-1.manifest.json"), manifest({}));
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 20 | Vega | similar | not printed | replaced 2027-01-07 | | draft chain4-1 |",
      "| 21 | Vega | similar | not printed | replaced 2027-01-07 | row 20 | draft chain4-1 |",
      "| 22 | Vega | similar | not printed | replaced 2027-01-07 | row 21 | draft chain4-1 |",
      "| 23 | Vega | similar | not printed | current | row 22 | final chain4-1 |"].join("\n"));
    const p = readDays(days).papers.find((x) => x.file.endsWith("chain4-1.manifest.json"))!;
    expect([p.printed, p.replaced]).toEqual([false, null]);
  });
  test("C37b same-file chain whose rows disagree on print and replacement is asked", () => {
    const own = join(dir, "chain-job"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    writeFileSync(join(d, "manifests", "chainp-1.manifest.json"), manifest({}));
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 24 | Vega | similar | ippJobId 24 | replaced 2027-01-07 | | first chainp-1 |",
      "| 25 | Vega | similar | not printed | current | row 24 | second chainp-1 |"].join("\n"));
    const p = readDays(days).papers.find((x) => x.file.endsWith("chainp-1.manifest.json"))!;
    expect([p.printed, p.replaced]).toEqual([null, null]);
  });
  test("C37b repeat print row naming the same file is printed and not replaced", () => {
    const own = join(dir, "repeat-row"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    writeFileSync(join(d, "manifests", "repeat-1.manifest.json"), manifest({}));
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 26 | Vega | similar | ippJobId 26 | current | | print repeat-1 |",
      "| 27 | Vega | similar | ippJobId 27 | current | | reprint repeat-1 |"].join("\n"));
    const p = readDays(days).papers.find((x) => x.file.endsWith("repeat-1.manifest.json"))!;
    expect([p.printed, p.replaced]).toEqual([true, false]);
  });
  test("C37b two files whose names contain each other match every named file with boundaries", () => {
    const own = join(dir, "contain-names"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    const put = (name: string): void => writeFileSync(join(d, "manifests", `${name}.manifest.json`), manifest({}));
    put("clip"); put("clip-2"); put("set"); put("set.2");
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 30 | Vega | similar | ippJobId 30 | current | | print clip-2, after clip |",
      "| 31 | Vega | similar | ippJobId 31 | current | | print set.2, after set |"].join("\n"));
    const of = (n: string): PaperFile => readDays(days).papers.find((p) => p.file.endsWith(`${n}.manifest.json`))!;
    expect([of("clip").printed, of("clip-2").printed, of("set").printed, of("set.2").printed]).toEqual([null, null, null, null]);
    expect(readDays(days).unread.filter((u) => u.kind === "sheet_without_file").map((u) => u.file)).toEqual(["20270106/PAPERS row 6", "20270106/PAPERS row 30", "20270106/PAPERS row 31"]);
  });
  test("C37b rows without a file that are mentioned or mention stand in the report", () => {
    const own = join(dir, "orphan-report"); mkdirSync(own); const { days } = writeAll(own), d = join(days, "20270106"), ledger = join(d, "PAPERS-20270106.md");
    writeFileSync(ledger, [readFileSync(ledger, "utf8"),
      "| 40 | Vega | similar | | current | | no manifest here |",
      "| 41 | Vega | similar | | current | row 40 | follow-up without manifest |"].join("\n"));
    const read = readDays(days);
    expect(read.unread.filter((u) => u.of === undefined).map((u) => [u.kind, u.file])).toEqual([["sheet_without_file", "20270106/PAPERS row 6"], ["row_unsaid", "20270106/PAPERS row 40"], ["row_unsaid", "20270106/PAPERS row 41"]]);
    const x = stands({ ...walk(s, {}), days: read });
    expect(reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, [])).toContain("- 20270106, rows without a file: 40, 41");
  });
  test("C37c paper ledger agreement table: rows agree or the teacher is asked with their numbers", () => {
    type Verdict = "printed" | "not printed" | "replaced" | "asked";
    interface Case { name: string; files: string[]; rows: string[]; want: Record<string, { outcome: Verdict; rows: string[] }>; withoutFile: string[] }
    const HEADER = ["| # | student | kind | print | status | replaces | note |", "| --- | --- | --- | --- | --- | --- | --- |"];
    const cases: Case[] = [
      { name: "tbl-printed", files: ["one-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | one-1 |"], want: { "one-1": { outcome: "printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-not-printed", files: ["np-1"], rows: ["| 1 | Vega | similar | not printed | current | | np-1 |"], want: { "np-1": { outcome: "not printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-replaced", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | replaced 2027-01-07 | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | row 14 | new-1 |"], want: { "old-1": { outcome: "replaced", rows: [] }, "new-1": { outcome: "printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-pair-np", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | not printed | replaced | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | row 14 | new-1, in place of old-1 |"], want: { "old-1": { outcome: "not printed", rows: [] }, "new-1": { outcome: "asked", rows: [] } }, withoutFile: ["15"] },
      { name: "tbl-pair-job", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | replaced | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | row 14 | new-1, in place of old-1 |"], want: { "old-1": { outcome: "asked", rows: ["14", "15"] }, "new-1": { outcome: "asked", rows: [] } }, withoutFile: ["15"] },
      { name: "tbl-pair-no-file", files: ["old-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | replaced | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | row 14 | no file, in place of old-1 |"], want: { "old-1": { outcome: "asked", rows: ["14", "15"] } }, withoutFile: [] },
      // Order-independent matching (B30): a row naming two files speaks about neither.
      { name: "tbl-in-place-first", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | not printed | replaced | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | row 14 | in place of old-1: new-1 |"], want: { "old-1": { outcome: "not printed", rows: [] }, "new-1": { outcome: "asked", rows: [] } }, withoutFile: ["15"] },
      { name: "tbl-two-jobs", files: ["two-jobs-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | replaced | | two-jobs-1 |", "| 15 | Vega | similar | ippJobId 15 | current | | two-jobs-1 |"], want: { "two-jobs-1": { outcome: "asked", rows: ["14", "15"] } }, withoutFile: [] },
      { name: "tbl-chain-4-np", files: ["chain4-1"], rows: ["| 20 | Vega | similar | not printed | replaced | | draft chain4-1 |", "| 21 | Vega | similar | not printed | replaced | row 20 | draft chain4-1 |", "| 22 | Vega | similar | not printed | replaced | row 21 | draft chain4-1 |", "| 23 | Vega | similar | not printed | current | row 22 | final chain4-1 |"], want: { "chain4-1": { outcome: "not printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-replaces-name", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | replaced | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | old-1 | new-1 |"], want: { "old-1": { outcome: "asked", rows: ["14"] }, "new-1": { outcome: "printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-replaces-name-disagree", files: ["old-1", "new-1"], rows: ["| 14 | Vega | similar | ippJobId 14 | current | | old-1 |", "| 15 | Vega | similar | ippJobId 15 | current | old-1 | new-1 |"], want: { "old-1": { outcome: "printed", rows: [] }, "new-1": { outcome: "printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-contain", files: ["clip", "clip-2", "set", "set.2"], rows: ["| 30 | Vega | similar | ippJobId 30 | current | | print clip-2 |", "| 31 | Vega | similar | ippJobId 31 | current | | print set.2 |"], want: { clip: { outcome: "asked", rows: [] }, "clip-2": { outcome: "printed", rows: [] }, set: { outcome: "asked", rows: [] }, "set.2": { outcome: "printed", rows: [] } }, withoutFile: [] },
      { name: "tbl-no-file", files: ["one-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | one-1 |", "| 2 | Vega | similar | | current | | no manifest here |"], want: { "one-1": { outcome: "printed", rows: [] } }, withoutFile: ["2"] },
    ];
    for (const c of cases) {
      const own = join(dir, c.name), dayDir = join(own, "days", "20270106");
      mkdirSync(join(dayDir, "manifests"), { recursive: true });
      c.files.forEach((f, i) => writeFileSync(join(dayDir, "manifests", `${f}.manifest.json`), manifest({ visible: { title: f }, items: [{ lectureKey: `90000000899${i}`, patNo: "900000003001", type: "obj", basis: { kind: "similar_of_book_item" } }] })));
      writeFileSync(join(dayDir, "PAPERS-20270106.md"), [...HEADER, ...c.rows].join("\n"));
      const read = readDays(join(own, "days")), x = stands({ ...walk(s, {}), days: read }), report = reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, []);
      const got: Record<string, { outcome: Verdict; rows: string[] }> = {};
      for (const f of c.files) {
        const file = `20270106/${f}.manifest.json`, asked = x.d.unsaid.find((u) => u.file === file);
        const p = read.papers.find((y) => y.file === file)!;
        const entered = x.t.all("paper").some((o) => o.props["title"] === f);
        const outcome: Verdict = entered ? "printed" : asked ? "asked" : p.printed === false ? "not printed" : "replaced";
        got[f] = { outcome, rows: asked?.rows ?? [] };
        if (asked?.rows?.length) expect(report).toContain(`- ${file}: vega-star, 2027-01-06, "${f}", 1 items, rows ${asked.rows.join(", ")}`);
      }
      expect([c.name, got, read.unread.filter((u) => u.of === undefined).map((u) => u.file.replace(/^.*row /, ""))]).toEqual([c.name, c.want, c.withoutFile]);
      expect([c.name, counted(x, "that was not printed"), counted(x, "another one replaced"), counted(x, "paper file of which the ledger does not say")]).toEqual([
        c.name,
        Object.values(c.want).filter((w) => w.outcome === "not printed").length,
        Object.values(c.want).filter((w) => w.outcome === "replaced").length,
        Object.values(c.want).filter((w) => w.outcome === "asked").length,
      ]);
    }
  }, 30_000);
  test("C37e a ledger as the skill writes it (paper-kinds.md, rule 8): the old row is trashed, and the new one names its file on Drive", () => {
    const HEADER = ["| # | KST | student | code | paperNo | kind | label | PDF (name, pages) | Drive (folder, version, id) | replaces | print | status | note |", `|${" --- |".repeat(13)}`];
    const ID = ["1OldOldOldOldOldOldOldOldOldOld_1", "1NewNewNewNewNewNewNewNewNewNew-2"], day = join(dir, "skill-ledger", "days", "20270106");
    mkdirSync(join(day, "manifests"), { recursive: true });
    for (const f of ["foo", "foo-v2"]) writeFileSync(join(day, "manifests", `${f}.manifest.json`), manifest({ visible: { title: f } }));
    const row = (no: number, id: string, replaces: string, status: string, f: string): string => `| ${no} | 18:0${no} | Vega | #YYY2B | 1 | similar | - | ${f}.pdf, 2 | 20270106, v${no}, ${id} | ${replaces} | ippJobId 4${no} | ${status} | ${f}.manifest.json |`;
    const read = (...rows: string[]): unknown[] => { writeFileSync(join(day, "PAPERS-20270106.md"), [...HEADER, ...rows].join("\n")); return readDays(join(day, "..")).papers.toSorted((a, b) => a.file.length - b.file.length).map((p) => [p.printed, p.replaced, p.rows]); };
    const fresh = [true, false, ["2"]];
    for (const said of [`${ID[0]} foo.pdf, trashed`, `${ID[0]}, trashed`, "foo.pdf, trashed", "row 1, trashed"])
      expect([said, ...read(row(1, ID[0]!, "", "trashed", "foo"), row(2, ID[1]!, said, "current", "foo-v2"))]).toEqual([said, [true, true, ["1", "2"]], fresh]);
    // Taken off Drive and nothing in its place, or a row that names another file: nobody says whether the sheet went out in vain.
    expect(read(row(1, ID[0]!, "", "trashed", "foo"), row(2, ID[1]!, "", "current", "foo-v2"))).toEqual([[true, null, ["1"]], fresh]);
    expect(read(row(1, ID[0]!, "", "trashed", "foo"), row(2, ID[1]!, "not-foo.pdf, trashed", "current", "foo-v2"))).toEqual([[true, null, ["1"]], fresh]);
  });
  test("C37d B12 hand-written table of 20 ledgers: forward and reversed rows give the same answer", () => {
    type Verdict = "printed" | "not printed" | "replaced" | "asked";
    interface Case { name: string; files: string[]; rows: string[]; want: Record<string, Verdict>; rowsOf?: Record<string, string[]>; sheets: string[]; outLines?: string[] }
    const HEADER = ["| # | student | kind | print | status | replaces | note |", "| --- | --- | --- | --- | --- | --- | --- |"];
    const cases: Case[] = [
      { name: "h01-two-in-note", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | print new-1, after old-1 |"], want: { "old-1": "asked", "new-1": "asked" }, sheets: ["1"] },
      { name: "h02-after-no-row", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | new-1, after old-1 |"], want: { "old-1": "asked", "new-1": "asked" }, sheets: ["1"] },
      { name: "h03-after-silent", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | | | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | | new-1, after old-1 |"], want: { "old-1": "asked", "new-1": "asked" }, sheets: ["2"] },
      { name: "h04-after-printed", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | | new-1, after old-1 |"], want: { "old-1": "printed", "new-1": "asked" }, sheets: ["2"] },
      { name: "h05-np-after-old", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | not printed | current | | new-1, after old-1 |"], want: { "old-1": "asked", "new-1": "asked" }, sheets: [] },
      { name: "h06-replaced-new-no-file", files: ["old-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | row 1 | no file |"], want: { "old-1": "asked" }, rowsOf: { "old-1": ["1", "2"] }, sheets: ["2"] },
      { name: "h07-orphan-named-in-replaces", files: ["new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | no file |", "| 2 | Vega | similar | ippJobId 2 | current | row 1 | new-1 |"], want: { "new-1": "printed" }, sheets: ["1"] },
      { name: "h08-chain-of-three", files: ["a", "b", "c"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | a |", "| 2 | Vega | similar | ippJobId 2 | replaced | row 1 | b |", "| 3 | Vega | similar | ippJobId 3 | current | row 2 | c |"], want: { a: "asked", b: "replaced", c: "printed" }, rowsOf: { a: ["1", "2"] }, sheets: [], outLines: ['- 20270106/b.manifest.json: vega-star, 2027-01-06, "b", replaced, rows 2, 3'] },
      { name: "h09-self-replaced", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | a |", "| 2 | Vega | similar | ippJobId 2 | replaced | row 1 | a |"], want: { a: "asked" }, rowsOf: { a: ["1", "2"] }, sheets: [] },
      { name: "h10-empty-status-only", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | | | a |"], want: { a: "asked" }, rowsOf: { a: ["1"] }, sheets: [] },
      { name: "h11-empty-status-with-replaced", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | | | old-1 |", "| 3 | Vega | similar | ippJobId 3 | current | row 1 | new-1 |"], want: { "old-1": "replaced", "new-1": "printed" }, sheets: [], outLines: ['- 20270106/old-1.manifest.json: vega-star, 2027-01-06, "old-1", replaced, rows 1, 2, 3'] },
      { name: "h12-three-rows-two-silent-print", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | a |", "| 2 | Vega | similar | | | | a |", "| 3 | Vega | similar | | | | a |"], want: { a: "printed" }, sheets: [] },
      { name: "h13-three-rows-two-silent-np", files: ["a"], rows: ["| 1 | Vega | similar | not printed | current | | a |", "| 2 | Vega | similar | | | | a |", "| 3 | Vega | similar | | | | a |"], want: { a: "not printed" }, sheets: [], outLines: ['- 20270106/a.manifest.json: vega-star, 2027-01-06, "a", not printed, rows 1, 2, 3'] },
      { name: "h14-disagree-print", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | a |", "| 2 | Vega | similar | not printed | current | | a |"], want: { a: "asked" }, rowsOf: { a: ["1", "2"] }, sheets: [] },
      { name: "h15-replaced-no-replacer", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | a |"], want: { a: "asked" }, rowsOf: { a: ["1"] }, sheets: [] },
      { name: "h16-current-with-replacer", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | current | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | row 1 | new-1 |"], want: { "old-1": "asked", "new-1": "printed" }, rowsOf: { "old-1": ["1", "2"] }, sheets: [] },
      { name: "h17-replaces-file-name-ignored", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | old-1 | new-1 |"], want: { "old-1": "asked", "new-1": "printed" }, rowsOf: { "old-1": ["1"] }, sheets: [] },
      { name: "h18-cycle-of-two", files: ["a", "b"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | row 2 | a |", "| 2 | Vega | similar | ippJobId 2 | replaced | row 1 | b |"], want: { a: "asked", b: "asked" }, sheets: [] },
      { name: "h19-replaced-pair-clean", files: ["old-1", "new-1"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced 2027-01-07 | | old-1 |", "| 2 | Vega | similar | ippJobId 2 | current | row 1 | new-1 |"], want: { "old-1": "replaced", "new-1": "printed" }, sheets: [], outLines: ['- 20270106/old-1.manifest.json: vega-star, 2027-01-06, "old-1", replaced, rows 1, 2'] },
      { name: "h20-orphan-print-status-replaced", files: ["a"], rows: ["| 1 | Vega | similar | ippJobId 1 | replaced | | no manifest |"], want: { a: "asked" }, sheets: ["1"] },
    ];
    for (const c of cases) {
      const runOrder = (label: string, rows: string[]): { got: Record<string, Verdict>; rowsGot: Record<string, string[]>; sheets: string[]; report: string; x: Stands } => {
        const own = join(dir, `${c.name}-${label}`), dayDir = join(own, "days", "20270106");
        mkdirSync(join(dayDir, "manifests"), { recursive: true });
        c.files.forEach((f, i) => writeFileSync(join(dayDir, "manifests", `${f}.manifest.json`), manifest({ visible: { title: f }, items: [{ lectureKey: `90000000899${i}`, patNo: "900000003001", type: "obj", basis: { kind: "similar_of_book_item" } }] })));
        writeFileSync(join(dayDir, "PAPERS-20270106.md"), [...HEADER, ...rows].join("\n"));
        const read = readDays(join(own, "days")), x = stands({ ...walk(s, {}), days: read }), report = reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, []);
        const got: Record<string, Verdict> = {}, rowsGot: Record<string, string[]> = {};
        for (const f of c.files) {
          const file = `20270106/${f}.manifest.json`, asked = x.d.unsaid.find((u) => u.file === file), p = read.papers.find((y) => y.file === file)!;
          got[f] = x.t.all("paper").some((o) => o.props["title"] === f) ? "printed" : asked ? "asked" : p.printed === false ? "not printed" : "replaced";
          if (c.rowsOf?.[f]) rowsGot[f] = asked?.rows ?? [];
        }
        const sheets = read.unread.filter((u) => u.kind === "sheet_without_file").map((u) => u.file.replace(/^.*row /, "")).sort((a, b) => Number(a) - Number(b));
        return { got, rowsGot, sheets, report, x };
      };
      const fwd = runOrder("fwd", c.rows), rev = runOrder("rev", [...c.rows].reverse());
      expect([c.name, fwd.got, fwd.sheets]).toEqual([c.name, c.want, c.sheets]);
      if (c.rowsOf) expect([c.name, fwd.rowsGot]).toEqual([c.name, c.rowsOf]);
      expect([c.name, "rev", rev.got, rev.sheets, rev.rowsGot]).toEqual([c.name, "rev", fwd.got, fwd.sheets, fwd.rowsGot]);
      for (const line of c.outLines ?? []) expect(fwd.report).toContain(line);
      for (const sh of c.sheets) {
        const raw = c.rows.find((r) => r.startsWith(`| ${sh} |`))!, note = raw.split("|")[7]!.trim();
        expect(fwd.report).toContain(`- 20270106/PAPERS row ${sh}: 2027-01-06, row ${sh}, "${note}"`);
        expect((fwd.x.d as Any).sheetRows).toContainEqual({ file: `20270106/PAPERS row ${sh}`, day: "2027-01-06", row: sh, note });
      }
      expect([c.name, counted(fwd.x, "printed sheet without a file")]).toEqual([c.name, c.sheets.length]);
    }
  }, 60_000);
  test("C37e property: 500 random ledgers lose no file and no printed orphan row, and row order changes nothing", () => {
    let seed = 0x1234abcd;
    const rand = (): number => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    const HEADER = ["| # | student | kind | print | status | replaces | note |", "| --- | --- | --- | --- | --- | --- | --- |"];
    const own = join(dir, "prop-500"), dayDir = join(own, "days", "20270106"), mdir = join(dayDir, "manifests"), ledger = join(dayDir, "PAPERS-20270106.md");
    mkdirSync(mdir, { recursive: true });
    const allFiles = ["f1", "f2", "f3", "f4"];
    const printOpts = ["", "ippJobId 9", "not printed", "not printed, ippJobId 9"];
    const statusOpts = ["", "current", "replaced", "trashed"];
    const baseWalk = walk(s, {});
    const readOne = (files: string[], rows: string[]): ReturnType<typeof readDays> => {
      for (const f of allFiles) rmSync(join(mdir, `${f}.manifest.json`), { force: true });
      files.forEach((f, i) => writeFileSync(join(mdir, `${f}.manifest.json`), manifest({ visible: { title: f }, items: [{ lectureKey: `90000000900${i}`, patNo: "900000003001", type: "obj", basis: { kind: "similar_of_book_item" } }] })));
      writeFileSync(ledger, [...HEADER, ...rows].join("\n"));
      return readDays(join(own, "days"));
    };
    for (let i = 0; i < 500; i++) {
      const nFiles = 1 + Math.floor(rand() * 4), files = allFiles.slice(0, nFiles), nRows = Math.floor(rand() * 7);
      const rows = Array.from({ length: nRows }, (_, k) => {
        const num = k + 1, pr = pick(printOpts), st = pick(statusOpts);
        const rep = rand() < 0.35 ? (nRows > 0 && rand() < 0.75 ? `row ${1 + Math.floor(rand() * nRows)}` : pick(files)) : "";
        const notePick = rand();
        const note = notePick < 0.2 ? "no manifest" : notePick < 0.65 ? pick(files) : nFiles >= 2 ? `${pick(files)} ${pick(["after", "in place of"])} ${pick(files)}` : pick(files);
        return `| ${num} | Vega | similar | ${pr} | ${st} | ${rep} | ${note} |`;
      });
      const fwdRead = readOne(files, rows), revRead = readOne(files, [...rows].reverse());
      const x = stands({ ...baseWalk, days: fwdRead }), report = reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, []);
      for (const f of files) {
        const file = `20270106/${f}.manifest.json`;
        const inStore = x.t.all("paper").some((o) => o.props["title"] === f);
        const inUnsaid = x.d.unsaid.some((u) => u.file === file);
        const inReport = report.includes(`- ${file}: vega-star, 2027-01-06, "${f}", `);
        expect([i, f, inStore || inUnsaid || inReport]).toEqual([i, f, true]);
        const pf = fwdRead.papers.find((p) => p.file === file)!, pr = revRead.papers.find((p) => p.file === file)!;
        expect([i, f, pr.printed, pr.replaced, pr.rows]).toEqual([i, f, pf.printed, pf.replaced, pf.rows]);
      }
      const fwdSheets = fwdRead.unread.filter((u) => u.kind === "sheet_without_file").map((u) => u.file).sort();
      const revSheets = revRead.unread.filter((u) => u.kind === "sheet_without_file").map((u) => u.file).sort();
      expect([i, revSheets]).toEqual([i, fwdSheets]);
      for (const u of fwdRead.unread.filter((y) => y.kind === "sheet_without_file")) {
        const num = u.file.replace(/^.*row /, ""), raw = rows[Number(num) - 1]!, note = raw.split("|")[7]!.trim();
        expect(report).toContain(`- ${u.file}: 2027-01-06, row ${num}, "${note}"`);
      }
    }
  }, 180_000);
});

describe("C38 `finished` does nothing that the question did not show", () => {
  const B = { title: "[유형다지기] [가우스] 4-2 어두운 별 둘 - Vega 베가", assNo: "1002", paper: SECTION.paper, taken: "2026-12-12", marks: null, score: 60, items: null }, HALF = { title: "[유형다지기] [가우스] 4-1 밝은 별 - Vega 베가", assNo: "1002", paper: "900000006002", taken: "2026-12-08", marks: "OXOO" };
  const w: Walk = { silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }, B, HALF], lines: [`- ${BOOK}, 4-2 유형다지기`] };
  test("C38 the question names the test that nobody could count, the sections that the answer closes, and what waits in the others", () => {
    expect(book(stands(walk(s, w)))).toMatchObject({ uncounted: [{ test: T(1), title: "[유형다지기] [가우스] 4-2 어두운 별 둘", day: "2026-12-12", points: 60 }], last_test: { day: "2026-12-12" }, tests: [{ test: T(0) }, { test: T(2) }],
      sections: [{ section: "ZZ05|11|3", title: "4-1 밝은 별 유형다지기", closes: true, waits: [] }, { section: "ZZ05|12|3", title: "4-2 어두운 별 유형다지기", closes: false, waits: [{ title: "[유형다지기] [가우스] 4-2 어두운 별 둘", day: "2026-12-12", why: "nobody knows how many were wrong" }] }],
      effects: { finished: { ends_on: "2026-12-12", also: ["its report is asked for", "it cannot be given again"] }, open: { from: "2026-12-01", unit: "4-2 어두운 별" } } });
    const why = (more: Any): unknown => book(stands(walk(s, { ...w, tests: [w.tests![0]!, { ...B, ...more }] }))).sections[0]!.waits.map((y) => y.why);
    expect([why({ marks: "OXwO", items: 4 }), why({ marks: "OX", items: 4 }), why({ marks: "OOOO", items: 4 })]).toEqual([["a written answer waits for his mark"], ["not every answer was read"], []]);
  });
  test("C38 `finished` closes exactly these sections; the one with the unread test stays open, and so do its answers to come", () => {
    const from = walk(s, w), q = book(stands(from)), x = stands(said(from, "finished", q.text));
    expect([x.d.refused, x.state(0, 2), x.state(0, 3), section(x, "ZZ05|12|3"), section(x, "ZZ05|11|3")]).toEqual([[], "checked_on_paper", "checked_on_paper", "open", "checked_on_paper"]);
    expect(x.t.all("section_state").filter((o) => o.props["state"] !== "open").map((o) => o.key)).toEqual(q.sections.filter((y) => y.closes).map((y) => `${V}|${y.section}`));
    expect(x.t.all("student_book").map((o) => o.props["until_on"])).toEqual([q.effects.finished!.ends_on]);
  });
  test("C38 a test of the book that nobody could count and that came after his answer voids it, and so does one that is counted since", () => {
    const text = (y: Walk): string => book(stands(walk(s, y))).text, without = { ...w, tests: [w.tests![0]!] }, why = (y: Walk, t: string): unknown => { const x = stands(said(walk(s, y), "finished", t)); return [x.verdicts, x.d.refused.map((r) => r.why)]; };
    expect(why({ ...w, tests: [w.tests![0]!, B] }, text(without))).toEqual([0, ["book_changed"]]);
    expect(why({ ...w, tests: [w.tests![0]!, { ...B, marks: "OXOO", items: 4 }] }, text({ ...w, tests: [w.tests![0]!, B] }))).toEqual([0, ["book_changed"]]);
  });
  test("C38 `open` puts the book where the question said, and of a book whose units nobody knows an answer only ends the question", () => {
    const from = walk(s, w), q = book(stands(from)), p = stands(said(from, "open", q.text)).t.all("student_book")[0]!.props as Any;
    expect([p.from_on, p.at_unit.native_key, q.effects.open]).toEqual(["2026-12-01", "ZZ05|12", { from: "2026-12-01", unit: "4-2 어두운 별" }]);
    expect(stands(walk(s, { ...w, courses: [OTHER, "900000001099"] })).d.books.find((b) => !b.known)).toMatchObject({ effects: { finished: null, open: null }, sections: [], uncounted: [] });
  });
});

describe("C39 his `open` holds also where the LMS gave no day", () => {
  test("C39 the book stands on the board from the first day on which anything is known of it, and never from the day of the copy", () => {
    const w: Walk = { silent: "2027-01-08", courses: [OTHER], tests: [{ ...SECTION, taken: null, marks: "OXXO" }], lines: ["- 별"] }, bare: Walk = { ...w, tests: [], bound: FIRST, label: "" }, days = (y: Walk): unknown => { const from = walk(s, y), q = book(stands(from)); return [stands(said(from, "open", q.text)).t.all("student_book").map((o) => [o.key, o.props["state"], o.props["from_on"]]), q.effects.open!.from]; };
    expect(days(w)).toEqual([[[`${V}|ZZ05`, "in_use", "2027-01-10"]], "2027-01-10"]);
    // Named by a binding alone: nothing is known of it, so it stands from the day the old store first held the pupil.
    expect(days(bare)).toEqual([[[`${V}|ZZ05`, "in_use", "2027-01-02"]], "2027-01-02"]);
  });
});

describe("C40 a book of a series whose names are not read here", () => {
  const w: Walk = { silent: "2026-12-10", called: { [OTHER]: "초5-2 발전(2099개정) v1" }, tests: [], lines: ["- 별"] }, line = (day: string, ...lines: string[]): Walk => ({ ...w, silent: day, lines });
  test("C40 the question says that nobody can read its name, and shows the last record that may name it", () => {
    expect(book(stands(walk(s, w)), "ZZ06")).toMatchObject({ readable: false, day: "", may_be_named: "" }); expect(book(stands(walk(s, w)))).toMatchObject({ readable: true });
    for (const l of ["- 초5-2 발전, 4-1 풀이", "- 발전 5-2, 4-1 풀이", "- 발전 초5-2 4-1 풀이"]) expect([l, book(stands(walk(s, line("2027-01-08", l))), "ZZ06").may_be_named]).toEqual([l, "2027-01-08"]);
    // The advanced daily test, a kind of section and another term are not this book.
    for (const l of ["- 가우스 5-2-1, 4-1 DailyTest 발전", "- 초5-1 발전 4-1", "- 5-2 발전다지기", "- 별"]) expect([l, book(stands(walk(s, line("2027-01-08", l))), "ZZ06")?.may_be_named ?? ""]).toEqual([l, ""]);
  });
  test("C40 a later record that may name it voids `finished`, and he is asked again", () => {
    const text = book(stands(walk(s, w)), "ZZ06").text, x = (y: Walk): Stands => stands(said(walk(s, y), "finished", text, "ZZ06"));
    expect(x(w).d.refused).toEqual([]);
    const later = x(line("2027-01-08", "- 초5-2 발전, 4-1 풀이")); expect([later.d.refused.map((r) => r.why), book(later, "ZZ06").may_be_named]).toEqual([["book_changed"], "2027-01-08"]);
  });
  test("C40 the next reading of the LMS opens nothing in a section that `finished` closed", () => { const from = walk(s, { silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }], lines: [`- ${BOOK}, 4-2 유형다지기`] }); expect(readAgain(stands(said(from, "finished", book(stands(from)).text)), from)).toEqual([]); });
});
