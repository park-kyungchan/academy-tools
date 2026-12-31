/**
 * Invented sources in the form of the real ones: an old store, a cache, day files and one book. Nobody in them
 * exists; the pupils are the stars of contract/invented/class.ts, every number has twelve digits.
 */
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { storeRef as ref } from "../../contract/keys.ts";
import { Books } from "../../contract/store/books.ts";
import { digest, factsOf, type Reading } from "../questions.ts";
import type { OldObject } from "../sources.ts";

export const TODAY = "2027-01-11", VEGA = "900000000001", MIRA = "900000000003", STRANGER = "900000000009";
const COURSE = "900000001001", OTHER_COURSE = "900000001002";
const T = "900000005", paper = (n: number): string => `90000000600${n}`;
/** Tests by what they show. */
export const TEST = { clear: `${T}001`, half: `${T}002`, dt: `${T}003`, written: `${T}004`, undated: `${T}005`, uncounted: `${T}006`, chapter: `${T}007`, final: `${T}008`, similar: `${T}009`, stranger: `${T}010`, again: `${T}011`, blank: `${T}012`, counted: `${T}013`, own: `${T}014` } as const;
/** Behind the clinics: attempts of `edu-ops`, and the number of the one that was saved as a paper. */
export const ATTEMPT = ["90000000-0000-4000-8000-000000000001", "90000000-0000-4000-8000-000000000002", "90000000-0000-4000-8000-000000000003"] as const, SAVED = "900000006105", WORKED = "900000006109";

const sections = (first: number, chapterTest: boolean): unknown[] => [
  { order: 1, name: "기본문제", status: "management", paperNo: null }, { order: 2, name: "필수예제", status: "paper_observed", paperNo: paper(first) },
  { order: 3, name: "유형다지기", status: "paper_observed", paperNo: paper(first + 1) }, { order: 4, name: "실력쌓기", status: "no_paper_seen", paperNo: null },
  { order: 5, name: "대단원총괄평가", status: chapterTest ? "paper_observed" : "no_paper_seen", paperNo: chapterTest ? paper(9) : null },
];
/** One chapter with two units. The titles are made up; the code of the book is ZZ05. */
export const books = (): Books => new Books({ records: [
  { bookCode: "ZZ05", courseKeys: [COURSE], units: [
    { sunitKey: "11", bunitKey: "10", major: { code: "4", no: 4, title: "별의 밝기" }, middle: { code: "4-1", no: 1, title: "밝은 별" }, minor: null, sections: sections(1, false) },
    { sunitKey: "12", bunitKey: "10", major: { code: "4", no: 4, title: "별의 밝기" }, middle: { code: "4-2", no: 2, title: "어두운 별" }, minor: null, sections: sections(3, true) },
  ] },
  { bookCode: "ZZ06", courseKeys: [OTHER_COURSE], units: [
    { sunitKey: "21", bunitKey: "20", major: { code: "4", no: 4, title: "달의 길" }, middle: { code: "4-1", no: 1, title: "보름달" }, minor: null, sections: sections(5, false) },
  ] },
] }, { records: [] });

export const OLD: OldObject[] = (() => {
  const student = (slug: string): unknown => ref("student", slug), o = (type: string, key: string, props: Record<string, unknown>): OldObject => ({ type, key, props });
  return [
    o("student", "vega-star", { slug: "vega-star", name: "Vega 베가", student_id: VEGA, status: "active", class_slot: "Class 1 (Mon/Wed Session 1)", surface: "- vega-star works in one book", updated_at: "2027-01-10" }),
    o("student", "mira-star", { slug: "mira-star", name: "Mira 미라", student_id: MIRA, status: "archived", class_slot: "Moved" }),
    o("textbook_binding", "vega-star|900000002001", { student: student("vega-star"), book_no: "900000002001", course_key: COURSE, book_label: "가우스 5-1-2", status: "active", provenance: "server_observed" }),
    o("textbook_binding", "vega-star|900000002002", { student: student("vega-star"), book_no: "900000002002", course_key: "not read", status: "retired" }),
    o("observation", "vega-star|dailytest|2027-01-06|2027-01-06T05:00:00Z", { student: student("vega-star"), kind: "dailytest", lesson_date: "2027-01-06", observed_at: "2027-01-06T05:00:00Z", summary: "one test, see vega-star|2027-01-06" }),
    o("lesson_note", "vega-star|2027-01-06", { student: student("vega-star"), lesson_date: "2027-01-06", text: "4-1 유형다지기는 선생님이 완료 판정.\n끝", provenance: "teacher_confirmed" }),
    o("counseling", "vega-star|2026-12-01", { student: student("vega-star"), date: "2026-12-01", purpose: "winter", form: "1. pace", result: "goes well", status: "held", stored_at: "2026-12-01T09:00:00Z" }),
    o("inquiry", "vega-star|Q1", { student: student("vega-star"), received_on: "2026-12-02", channel: "call", asker_role: "parent", topic: "schedule", summary: "another day", state: "open" }),
    o("reminder", "R-OPEN", { student: student("vega-star"), text: "Bring the notebook", status: "open", due: TODAY, kind: "follow_up", provenance: "teacher_confirmed" }),
    o("reminder", "R-CLOSED", { text: "Order chalk", status: "closed", updated_at: "2027-01-05" }),
    o("assessment_grade", `vega-star|1002|${TEST.final}`, { student: student("vega-star"), ass_no: "1002", testing_no: TEST.final, test_label: "[유형다지기] 4-2", taken_date: "2027-01-05", server_score: 90, server_observed_at: "2027-01-05T09:00:00Z",
      written_items: true, written_request: "act-rq-900000000000000000000000000000aa", written_at: "2027-01-05T09:10:00Z", final_score: 80, basis: "teacher_graded_written_answers", final_request: "act-rq-900000000000000000000000000000ab", final_at: "2027-01-05T09:20:00Z" }),
  ];
})();
/** The two tables of the old store that the copy reads. */
export function writeMemory(file: string, objects: readonly OldObject[]): void {
  const db = new Database(file, { create: true }); db.run("PRAGMA synchronous = OFF");
  db.run("CREATE TABLE schema_installs (version INTEGER)"); db.run("INSERT INTO schema_installs VALUES (6)");
  db.run("CREATE TABLE heads (type TEXT, key TEXT, fields TEXT, retracted INTEGER)");
  db.run("CREATE TABLE history (sequence INTEGER PRIMARY KEY, type TEXT, key TEXT, fields TEXT, change TEXT, ingested_at INTEGER)");
  const fields = (p: Record<string, unknown>): string => JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, value]) => [k, { kind: "value", value }])));
  for (const o of objects) {
    db.query("INSERT INTO heads VALUES (?,?,?,0)").run(o.type, o.key, fields(o.props));
    db.query("INSERT INTO history (type, key, fields, change, ingested_at) VALUES (?,?,?,'initial',?)").run(o.type, o.key, fields({ ...o.props, ...(o.key === "R-CLOSED" ? { status: "open" } : {}) }), Date.parse("2027-01-02T00:00:00Z") / 1000);
  }
  db.query("INSERT INTO history (type, key, fields, change, ingested_at) VALUES ('reminder','R-CLOSED',?,'update',?)").run(fields({ status: "closed" }), Date.parse("2027-01-05T03:00:00Z") / 1000);
  db.close();
}

interface Said { day: string; progress: string; homework: string }
export const RECORDS: readonly Said[] = [
  { day: "2027-01-04", progress: "- 가우스 5-1-2, 4-1 밝은 별 필수예제 오답풀이 완료\n- 가우스 5-1-2, 4-2 어두운 별 필수예제 유사클리닉 오답까지 완료\n- 숙제 오답클리닉 완료", homework: "- 2027-01-06까지\n- 가우스 5-1-2, 4-2 어두운 별 풀이" },
  { day: "2027-01-06", progress: "- 가우스 5-1-2, 4-2 어두운 별 DailyTest 기본 50점, 오답 2번 풀이 완료\n- 가우스 5-1-2, 4-2 유사클리닉 2문항 완료", homework: "- 2027-01-13까지\n- 가우스 5-1-2, 4-2 어두운 별 유형다지기 5문항 풀이" },
];
const his = (place: string, words: string, means: Reading["means"]): Reading => ({ place, text: digest(words), means, provenance: "teacher_confirmed" });
const seen = (test: string, title: string, day: string, points: number, wrong: number[], numbers: number[], written: number[] = []): Reading["means"] => [{ test, facts: factsOf({ title, day, points, final: null, wrong, written }), numbers }];
/** What he said four of the sentences mean; the similar items of the first day and the nameless homework are left to be asked. */
export const READINGS: readonly Reading[] = [
  his("vega-star|2027-01-04|record|1", "- 가우스 5-1-2, 4-1 밝은 별 필수예제 오답풀이 완료", seen(TEST.clear, "[필수예제] [가우스] 4-1 밝은 별", "2027-01-02", 50, [2, 3], [2, 3])),
  his("vega-star|2027-01-06|record|1", "- 가우스 5-1-2, 4-2 어두운 별 DailyTest 기본 50점, 오답 2번 풀이 완료", seen(TEST.dt, "[DT/ZT] 1-4-2 어두운 별", "2027-01-06", 50, [2, 4], [2], [3])),
  his("vega-star|2027-01-06|record|2", "- 가우스 5-1-2, 4-2 유사클리닉 2문항 완료", [{ clinic: "20270106/done-2.manifest.json", facts: factsOf({ title: "Similar items A", day: "2027-01-06", items: ["900000008000", "900000008001"] }) }]),
  his("vega-star|2027-01-06|note|1", "4-1 유형다지기는 선생님이 완료 판정.", seen(TEST.half, "[유형다지기] [가우스] 4-1 밝은 별", "2027-01-05", 75, [1], [1])),
];

export function writeCache(file: string): void {
  const db = new Database(file, { create: true }), at = "2027-01-10T09:00:00Z"; db.run("PRAGMA synchronous = OFF");
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  let item = 0;
  /** `marks`: O right, X wrong, x wrong and nobody can say which item, w a written answer the LMS counts as right. Without marks only `right` of four is known. */
  const test = (pupil: string, testing: string, ass: string, paperNo: string, title: string, day: string, score: number, marks: string | null, right: number | null = null): void => {
    db.query("INSERT INTO object_assessment_result VALUES (?,?,?,?,?,?,?,?,?,NULL,?)").run(pupil, ass, testing, paperNo, `${title} - Vega 베가`, day, score, marks?.length ?? 4, right, at);
    [...(marks ?? "")].forEach((m, i) => db.query("INSERT INTO object_attempt_item VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(pupil, testing, i + 1, m === "x" ? null : `9000000070${String(++item).padStart(2, "0")}`, "900000003001", "별의 수", m === "w" ? "des" : "obj", 2, /x/i.test(m) ? "X" : "O", "900000007900", 2.5));
  };
  test(VEGA, TEST.clear, "1002", paper(1), "[필수예제] [가우스] 4-1 밝은 별", "2027-01-02", 50, "OXXO");
  test(VEGA, TEST.similar, "1002", paper(3), "[필수예제] [가우스] 4-2 어두운 별", "2027-01-03", 75, "OOXO");
  test(VEGA, TEST.dt, "1005", "900000006101", "[DT/ZT] 1-4-2 어두운 별", "2027-01-06", 50, "OXwX");
  test(VEGA, TEST.half, "1002", paper(2), "[유형다지기] [가우스] 4-1 밝은 별", "2027-01-05", 75, "XOOO");
  test(VEGA, TEST.written, "1000", "900000006102", "[학력인증평가] 초5-1", "2027-01-08", 75, "OXwx");
  test(VEGA, TEST.again, "1002", paper(2), "[유형다지기] [가우스] 4-1 밝은 별", "2027-01-09", 100, "OOOO");
  test(VEGA, TEST.blank, "1000", "900000006107", "[학력인증평가] 초5-2", "2027-01-10", 75, "OwXO");
  test(VEGA, TEST.counted, "1000", "900000006108", "[학력인증평가] 초4-2", "2027-01-08", 50, null, 2);
  test(VEGA, TEST.undated, "1001", paper(9), "[대단원총괄평가] [가우스] 4단원 별의 밝기 대단원 총괄", "2027-01-10", 75, "XOOO");
  test(VEGA, TEST.uncounted, "1005", "900000006103", "[DT/ZT] 1-4-1 밝은 별", "2027-01-07", 75, null);
  test(VEGA, TEST.chapter, "1005", "900000006104", "[DT/ZT] 1-4 별의 밝기 대단원 총괄", "2027-01-07", 100, null);
  test(VEGA, TEST.final, "1002", paper(4), "[유형다지기] [가우스] 4-2 어두운 별", "2027-01-05", 90, "OXwO");
  // Worked on the LMS on a clinic that has its number there, and another clinic was made from it.
  test(VEGA, TEST.own, "1001", WORKED, "[클리닉] 별 유사문항", "2027-01-07", 100, "OOOO");
  test(STRANGER, TEST.stranger, "1002", paper(1), "[필수예제] [가우스] 4-1 밝은 별", "2027-01-05", 0, "XXXX");
  for (const r of RECORDS) db.query("INSERT INTO object_lesson_record VALUES (?,?,'Y',?,?,'','5','-1',0,?)").run(VEGA, r.day, r.progress, r.homework, at);
  db.query("INSERT INTO object_lesson_record VALUES (?,'2027-01-11','','','','','-1','-1',0,?)").run(VEGA, at);
  const payload = (key: string, kind: string, value: unknown): void => { db.query("INSERT INTO cache_payload_envelope VALUES (?,?,?,?)").run(key, kind, JSON.stringify(value), Date.parse(at)); };
  payload("book:1", "registered_book", { student: { studentKey: VEGA }, teachers: [{ isLoggedInTeacher: true, teacher_pri_no: "900000000100", teacher_name: "Teacher One" }], courses: [{ course_key: COURSE, course_name: "초5-1 가우스 2권 v1", regist_datetime: "2026-12-01 10:00:00" }, { course_key: OTHER_COURSE, course_name: "초5-2 가우스 1권 v1", regist_datetime: "2026-12-01 10:00:00" }], workbooks: [], todayClass: [{ group_name: "월수1부" }] });
  payload(`assessment_coverage:x:${VEGA}|all`, "coverage", { to: "2027-01-12" });
  db.close();
}

export function writeDays(dir: string): string {
  const day = join(dir, "days", "20270106"), items = (n: number, basis: string): unknown[] => Array.from({ length: n }, (_, i) => ({ lectureKey: `90000000800${i}`, patNo: "900000003001", patName: "별의 수", difficulty: 2, type: "obj", basis: { kind: basis } }));
  mkdirSync(join(day, "manifests"), { recursive: true });
  writeFileSync(join(dir, "STATE.md"), "# STATE\n- **Closed** (teacher-confirmed): 2027-01-12 (Tue) Star day, and 2027-02-08 (Mon) to 2027-02-09 (Tue) Moon days.\n");
  const file = (name: string, o: Record<string, unknown>): void => writeFileSync(join(day, "manifests", `${name}.manifest.json`), JSON.stringify({ student: "vega-star", lessonDate: "2027-01-06", ...o }));
  file("done-2", { visible: { title: "Similar items A" }, source: { anchorTestingNos: [TEST.similar], attemptId: ATTEMPT[0] }, items: items(2, "similar_of_wrong_item") });
  file("out-3", { visible: { title: "Similar items B" }, source: { attemptIds: [ATTEMPT[1], ATTEMPT[2]] }, lmsSaveAttempt: { paperNo: SAVED, readbackVerified: true }, items: items(5, "similar_of_book_item").slice(2) });
  // By name this one comes before the clinic whose test it was made from.
  file("from-5", { visible: { title: "Similar items D" }, source: { anchorTestingNos: [TEST.own] }, items: items(10, "similar_of_book_item").slice(9) });
  file("own-4", { visible: { title: "Similar items C" }, lmsSaveAttempt: { paperNo: WORKED, readbackVerified: true }, items: items(9, "similar_of_book_item").slice(5) });
  file("why-1", { visible: { title: "Principles" }, items: items(1, "principle") });
  file("answers", { visible: { title: "정답" }, pdf: { variant: "answer" }, items: items(1, "principle") });
  writeFileSync(join(day, "PAPERS-20270106.md"), ["| # | student | kind | print | status | replaces | note |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...["done-2", "out-3", "why-1", "own-4", "from-5"].map((n, i) => `| ${i + 1} | Vega | similar | ippJobId ${i} | current | | ${n} |`), "| 6 | Vega | server_dt | ippJobId 9 | current | | no file |"].join("\n"));
  return join(dir, "days");
}
/** All of it in one directory, as `--from` and `--days` expect it. */
export function writeAll(dir: string): { from: string; days: string } {
  writeMemory(join(dir, "academy_memory.sqlite"), OLD); writeCache(join(dir, "edu-ops-cache.sqlite"));
  writeFileSync(join(dir, "readings.json"), JSON.stringify(READINGS));
  return { from: dir, days: writeDays(dir) };
}
