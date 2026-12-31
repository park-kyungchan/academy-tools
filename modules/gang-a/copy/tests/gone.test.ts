/**
 * C30 to C34: no list of the LMS, no silence and no day leaves out an answer or finishes a book; his word on a book is read before anything
 * else; a pupil who left keeps the open work for a return (`specs/gang-a/copy.md`, B7, B17, B18, B22, B23, B28).
 */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { correctedAt, correctedFor, growCorrected } from "../corrected.ts";
import { entryId, takenAt } from "../answers.ts";
import type { Sources } from "../derive.ts";
import { books, READINGS, TODAY, VEGA, writeAll } from "../invented/sources.ts";
import type { BookQuestion, Question, Reading } from "../questions.ts";
import { main as command, reportOf } from "../run.ts";
import { readCache, readDays } from "../sources.ts";
import { Engine } from "../store.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { storeRef as ref } from "../../contract/keys.ts";
import { BOOK, NOW, readAgain, SECTION, sourcesIn, stands, V, walk, type Stands, type Walk } from "./walk.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
const dir = mkdtempSync(join(tmpdir(), "gang-a-gone-"));
let s: Sources;
beforeAll(() => { s = sourcesIn(dir).s; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FIRST = "900000001001", OTHER = "900000001002", NOBODYS = "900000001099", PLACE = "vega-star|ZZ05|book";
const main = (...argv: string[]): number => { const real = process.stdout.write; process.stdout.write = (() => true) as typeof process.stdout.write; try { return command(argv, { books: books(), today: TODAY }); } finally { process.stdout.write = real; } };
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };
const counted = (x: Stands, word: string): number => [...x.d.left].filter(([k]) => k.includes(word)).reduce((n, [, m]) => n + m, 0);
const book = (x: Stands, code = "ZZ05"): BookQuestion | undefined => x.d.books.find((b) => b.code === code);
const said = (from: Sources, means: Reading["means"], text: string): Sources => ({ ...from, readings: [{ place: PLACE, text, means, provenance: "teacher_confirmed" }] });
const month: Walk = { silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }], lines: [`- ${BOOK}, 4-2 유형다지기`] };

describe("C30 a book that is not registered, silent or not known keeps its answers open and is asked about", () => {
  test("C30 an old list lacks a book registered since, of a series that records name: yesterday's answers stand open, and he is asked with all that is known", () => {
    const x = stands(walk(s, { silent: "2027-01-08", courses: [OTHER], called: { [FIRST]: "초5-1 오일러 v3" }, tests: [{ ...SECTION, taken: "2027-01-09", marks: "OXXO" }], lines: ["- 오일러 초5-1, 4-2 유형다지기 풀이"] }));
    expect([x.state(0, 2), x.state(0, 3), x.sat(0).grading, x.t.all("section_state").map((o) => o.props["state"])]).toEqual(["open", "open", "graded", ["open"]]);
    expect(book(x)).toMatchObject({ place: PLACE, code: "ZZ05", label: "초5-1 오일러 v3", listed: "no", listed_on: "2027-01-10", bound: false, day: "2027-01-08", last_test: { title: "[유형다지기] [가우스] 4-2 어두운 별", day: "2027-01-09" }, open: 2 });
    expect(counted(x, "no longer registered")).toBe(0);
  });
  test("C30 whatever the list says or lacks, a month of silence leaves no answer out", () => {
    for (const [courses, listed] of [[undefined, "yes"], [[OTHER], "no"], [[], "no"], [null, "not_known"], [[NOBODYS], "not_known"]] as const) {
      const x = stands(walk(s, { ...month, ...(courses === undefined ? {} : { courses: courses as string[] | null }) }));
      expect([listed, x.state(0, 2), x.state(0, 3), x.sat(0).grading, x.sat(0).wrong_unlisted, book(x)?.listed, book(x)?.open]).toEqual([listed, "open", "open", "graded", undefined, listed, 2]);
      expect(x.t.all("student_book").some((o) => o.key === `${V}|ZZ05`)).toBe(false);
    }
  });
  test("C30 a course or an active binding whose book nobody can tell is asked about by its own name, and closes nothing", () => {
    const x = stands(walk(s, { ...month, courses: [OTHER, NOBODYS], bound: "not read" })), unknown = x.d.books.filter((b) => !b.known);
    expect(unknown.map((b) => [b.place, b.label, b.listed, b.bound, b.open])).toEqual([["vega-star|binding:900000002009|book", "a book of his", "not_known", true, 0], [`vega-star|course:${NOBODYS}|book`, "a book nobody knows", "yes", false, 0]]);
    expect([x.state(0, 2), book(x)?.listed]).toEqual(["open", "not_known"]);
  });
  test("C30 an active binding keeps its book on the board; when the list lacks it he is asked beside that", () => {
    const x = stands(walk(s, { ...month, courses: [OTHER], bound: FIRST }));
    expect([x.state(0, 2), x.t.all("student_book").map((o) => [o.key, o.props["state"]]), book(x)?.bound, book(x)?.listed]).toEqual(["open", [[`${V}|ZZ05`, "in_use"]], true, "no"]);
  });
  test("C30 a binding alone, without a label, a test or a place on the list, still names its book, and one without a course names it by its label", () => {
    const alone = stands(walk(s, { silent: "2026-12-10", courses: [OTHER], alone: true, bound: FIRST, label: "" }));
    expect([book(alone)?.bound, book(alone)?.label, alone.t.store.get("book_edition", "ZZ05")?.props["label"], alone.t.all("student_book")]).toEqual([true, `Course ${FIRST}`, `Course ${FIRST}`, []]);
    const named = stands(walk(s, { ...month, bound: "not read", label: BOOK })); expect([named.t.all("student_book").map((o) => o.key), book(named), named.state(0, 2)]).toEqual([[`${V}|ZZ05`], undefined, "open"]);
  });
  test("C30b a bound book without a day when the list is not_known is not given an invented day, is asked about, and is named in the report", () => {
    const x = stands(walk(s, { silent: "2026-12-10", courses: null, alone: true, bound: FIRST, label: "" }));
    expect(x.t.all("student_book")).toEqual([]);
    expect(counted(x, "without the day it was registered")).toBe(1);
    expect(book(x)).toMatchObject({ place: PLACE, code: "ZZ05", bound: true, listed: "not_known", registered: "" });
    expect(reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, [])).toContain("vega-star|ZZ05");
  });
  test("C30 two editions of one name are told apart by label and code, and a line that may mean either says so", () => {
    const x = stands(walk(s, { ...month, silent: "2027-01-08", called: { [FIRST]: "초5-1 가우스 2권 v1", [OTHER]: "초5-1 가우스 2권 v2" } }));
    expect(x.d.books.map((b) => [b.code, b.label, b.day, b.may_be_named])).toEqual([["ZZ05", "초5-1 가우스 2권 v1", "", "2027-01-08"], ["ZZ06", "초5-1 가우스 2권 v2", "", "2027-01-08"]]);
    expect(x.state(0, 2)).toBe("open");
  });
  test("C30 a course that the LMS lists without a key is counted, and the list is not taken for whole", () => {
    const own = join(dir, "keyless"); mkdirSync(own); const { from } = writeAll(own), file = join(from, "edu-ops-cache.sqlite"), db = new Database(file);
    db.run(`UPDATE cache_payload_envelope SET payload_json = json_set(payload_json, '$.courses', json('[{"course_key": 0, "course_name": "no key"}, {"course_key": ${OTHER}, "course_name": "초5-2 가우스 1권 v1", "regist_datetime": "2026-12-01 10:00:00"}]')) WHERE cache_key = 'book:1'`); db.close();
    const cache = readCache(file, [VEGA]), w = walk(s, month), x = stands({ ...w, cache: { ...w.cache, courses: cache.courses, listedOn: cache.listedOn, keyless: cache.keyless } });
    expect([cache.listedOn.get(VEGA), counted(x, "without a key"), book(x)?.listed, x.state(0, 2)]).toEqual(["2027-01-10", 1, "not_known", "open"]);
  });
});

describe("C31 his word on a book is read before anything else", () => {
  const gone: Walk = { ...month, courses: [OTHER] };
  test("C31 `open` holds when the list of that day lacks the book: on the board, its answers open, nothing refused", () => {
    for (const w of [gone, { ...gone, alone: true as const }, { ...gone, left: true as const }]) {
      const x = stands(said(walk(s, w), "open", "what he saw then"));
      expect([x.state(0, 2), x.d.refused, x.d.readings, x.t.all("student_book").map((o) => [o.key, o.props["state"]]), book(x)]).toEqual(["open", [], 1, [[`${V}|ZZ05`, "in_use"]], undefined]);
    }
  });
  test("C31 `finished` closes what he saw, also when the LMS has dropped the book since; where nobody gives the book a name any more he is asked again", () => {
    const text = book(stands(walk(s, month)))!.text;
    for (const w of [month, gone, { ...gone, left: true as const }]) { const x = stands(said(walk(s, w), "finished", text)); expect([x.d.refused, x.state(0, 2), x.state(0, 3), x.t.all("student_book").map((o) => o.props["state"])]).toEqual([[], "checked_on_paper", "checked_on_paper", ["finished"]]); }
    // Without its name no record can be read for it, so nobody can say that none has named it since.
    const x = stands(said(walk(s, { ...gone, alone: true }), "finished", text)); expect([x.d.refused.map((r) => r.why), x.state(0, 2), book(x)?.open]).toEqual([["book_changed"], "open", 2]);
  });
  test("C31 `finished` is asked again when a binding, or a line that may mean the book, came since", () => {
    const text = book(stands(walk(s, gone)))!.text, why = (w: Walk): unknown => { const x = stands(said(walk(s, w), "finished", text)); return [x.verdicts, x.state(0, 2), x.d.refused.map((r) => r.why)]; };
    expect(why({ ...gone, bound: FIRST })).toEqual([0, "open", ["book_in_use"]]);
    const two: Walk = { ...month, called: { [FIRST]: "초5-1 가우스 2권 v1", [OTHER]: "초5-1 가우스 2권 v2" }, lines: ["- 별"] }, before = book(stands(walk(s, two)))!.text, x = stands(said(walk(s, { ...two, silent: "2026-12-11", lines: month.lines! }), "finished", before));
    expect([x.verdicts, x.d.refused.map((r) => r.why)]).toEqual([0, ["book_changed"]]);
  });
  test("C31 an answer about a book that no source names any more is refused by that name", () => {
    expect(stands({ ...walk(s, {}), readings: [{ place: "vega-star|ZZ99|book", text: "x", means: "open", provenance: "teacher_confirmed" }] }).d.refused).toEqual([{ place: "vega-star|ZZ99|book", why: "book_gone" }]);
  });
});

describe("C32 a pupil who left shows nothing, and a return shows the open work", () => {
  const w: Walk = { left: true, tests: [{ ...SECTION, marks: "OXwO" }, { title: "[클리닉] 별 - Vega 베가", assNo: "1001", marks: "XOOO" }], lines: ["- 별"] }, DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  /** What the screen shows of a day: who sits in a part, and the board of those. */
  const screen = (x: Stands, today: string): BoardRow[] => { const here = DAYS.flatMap((weekday) => (x.t.fn("sql_lesson_part", { today, weekday }) as { student: string }[]).map((p) => p.student)); return x.t.fn("sql_board", { students: [...new Set(here)], today, recent: today }) as BoardRow[]; };
  test("C32 the wrong answers and those that wait stand open, on no board and in no list; the return shows them, also those that the first reading does not reach", () => {
    const from = walk(s, w), x = stands(from);
    expect([x.state(0, 2), x.state(0, 3), x.state(1, 1), x.sat(0).grading, x.sat(1).grading, x.t.all("enrollment"), x.d.books, x.d.questions, x.d.homework]).toEqual(["open", "open", "open", "ungraded", "graded", [], [], [], []]);
    expect(screen(x, TODAY)).toEqual([]);
    // Every other question of the screen that names no pupil.
    for (const [fn, args] of [["sql_decisions_due", { today: "2099-01-01" }], ["sql_effects_open", {}], ["sql_unread", {}], ["sql_exams_open", {}], ["sql_week", { from_on: "2027-01-01", until_on: "2027-12-31" }]] as const) expect([fn, x.t.fn(fn, args)]).toEqual([fn, []]);
    const r = x.t.batch({ request_id: "tap-join", actions: [{ request_id: "1", action_type: "register_student", parameters: { student: ref("student", V), slug: "vega-star", status: "active" } },
      { request_id: "2", action_type: "enroll_student", parameters: { this: ref("enrollment", `${V}|t-1|2027-03-01`), student: ref("student", V), teacher: ref("teacher", "t-1"), class_label: "Mon 1", part: 1, weekdays: ["mon"], from_on: "2027-03-01" } }] }, "2027-03-01T01:00:00Z");
    expect(r).toMatchObject({ ok: true });
    const rows = screen(x, "2027-03-01"), of = (part: string): unknown[] => rows.filter((b) => b.part === part).map((b) => [b.key, b.state, b.early]).sort();
    expect(of("item")).toEqual([["lms:900000005100|2", "open", 1], ["lms:900000005100|3", "ungraded", 1], ["lms:900000005101|1", "open", 1]]);
    expect(of("section")).toEqual([[`${V}|ZZ05|12|3`, "open", 1]]); expect(readAgain(x, { ...from, cache: { ...from.cache, results: [], answers: [] } })).toEqual([]);
  });
  test("C32 a test that lacks answers and that no reading reaches is counted and named in the report; one after the first day is not", () => {
    const old = { ...SECTION, marks: null, items: 4, correct: 2 }, x = stands(walk(s, { tests: [{ ...old, taken: "2026-12-01" }, { ...old, taken: "2027-01-09" }, { ...SECTION, taken: "2026-12-01", marks: "OXXO" }] })), word = "no later reading completes it";
    expect([counted(x, word), x.d.never, [...x.d.notes].filter(([k]) => k.startsWith("test older than the first day of the class")).map(([, n]) => n)]).toEqual([1, [{ place: "vega-star|900000005100", title: "[유형다지기] [가우스] 4-2 어두운 별", day: "2026-12-01", wrong: 2 }], [2]]);
    expect(reportOf(x.d, { counts: {}, differences: [] }, { counts: {}, differences: [] }, [])).toContain("- vega-star|900000005100: 2026-12-01, [유형다지기] [가우스] 4-2 어두운 별, 2 wrong");
    expect(counted(stands(walk(s, { left: true, tests: [{ ...old, taken: "2027-01-09" }] })), word)).toBe(1);
  });
});

describe("C33 no day and no missing count leaves an answer out", () => {
  test("C33 a wrong answer whose day nobody knows stands open since the day it was read, and its test counts as graded", () => {
    const from = walk(s, { tests: [{ ...SECTION, taken: "2027-01-10", marks: "OXXO" }] }), x = stands(from), a = x.t.store.get("attempt_item", "lms:900000005100|2")?.props;
    expect([a?.["state"], a?.["opened_on"], x.sat(0)]).toMatchObject(["open", "2027-01-10", { date_state: "unknown", grading: "graded", items_wrong: 2 }]); expect(x.sat(0)).not.toHaveProperty("wrong_unlisted"); expect(readAgain(x, from)).toEqual([]);
  });
  test("C33 a test with every answer read and no item count is counted from its answers, as the runner counts it", () => {
    const from = walk(s, { tests: [{ ...SECTION, marks: "OXXO", items: null, points: 25 }] }), x = stands(from), empty = stands({ ...from, cache: { ...from.cache, results: [], answers: [] } });
    readAgain(empty, from);
    const facts = (y: Stands): unknown => { const { items_total, items_wrong, grading } = y.sat(0); return [items_total, items_wrong, grading, y.state(0, 2), y.state(0, 3)]; };
    expect(facts(x)).toEqual([4, 2, "graded", "open", "open"]); expect(facts(x)).toEqual(facts(empty));
  });
  test("C33 without an item count, answers whose points do not make up the test are not all of it: it waits for the next reading, which completes it", () => {
    // Two of four were read, both right, and the LMS gave 50 points; without the points nobody can say it either way.
    for (const [marks, points, score] of [["OO", 25, 50], ["OO", undefined, 50], ["OX", 25, 25], ["OX", 50, 100]] as const) {
      const x = stands(walk(s, { tests: [{ ...SECTION, marks, items: null, score, ...(points === undefined ? {} : { points }) }] }));
      expect([marks, points, x.sat(0).grading, [...x.d.notes.keys()].some((k) => k.startsWith("test of which only some answers"))]).toEqual([marks, points, "ungraded", true]);
    }
    const half = walk(s, { tests: [{ ...SECTION, marks: "OO", items: null, points: 25, score: 50 }] }), x = stands(half);
    expect(readAgain(x, walk(s, { tests: [{ ...SECTION, marks: "OOXX", score: 50 }] }))).toEqual(["0|3:open", "0|4:open"]); expect(x.sat(0)).toMatchObject({ grading: "graded", items_wrong: 2 });
  });
  test("C33 without an item count, a wrong number that is not among the answers says that some were not read", () => {
    const x = stands(walk(s, { tests: [{ ...SECTION, marks: "OX", items: null, wrongNumbers: [2, 4] }] }));
    expect([x.sat(0), x.state(0, 2)]).toMatchObject([{ items_total: 3, items_wrong: 2, wrong_unlisted: 1, grading: "ungraded" }, "open"]);
  });
  test("C33 an LMS that contradicts itself, with a wrong number beyond its own count, stops nothing", () => {
    const x = stands(walk(s, { tests: [{ ...SECTION, marks: "XX", items: 2, wrongNumbers: [1, 2, 5] }] })); expect([x.sat(0), x.state(0, 1), x.state(0, 2)]).toMatchObject([{ items_total: 2, items_wrong: 2, grading: "ungraded" }, "open", "open"]);
  });
  test("C33 only a word of the ledger that says so replaces a printed sheet; a status nobody knows does not, and of a trashed one he is asked", () => {
    const own = join(dir, "ledger"); mkdirSync(own); const { days } = writeAll(own), file = join(days, "20270106", "PAPERS-20270106.md"), was = readFileSync(file, "utf8"), out = (status: string): unknown => { writeFileSync(file, was.replace("ippJobId 1 | current", `ippJobId 1 | ${status}`)); return readDays(days).papers.find((p) => p.file.endsWith("out-3.manifest.json"))?.replaced; };
    expect(["current", "printed", "trashed", "local only", "", "replaced", "replaced 2027-01-07"].map(out)).toEqual([false, false, null, false, null, null, null]);
  });
});

describe("C34 no answer of his is passed over by `make`, and the list of `back` is taken as `back` writes it", () => {
  test("C34 `make` refuses, before it writes anything, when `--out` holds answers that `--from` lacks, and goes on when it has them", () => {
    const own = join(dir, "newer"); mkdirSync(own); const { from, days } = writeAll(own), out = join(dir, "newer-out"), given = join(from, "readings.json"), mine = join(out, "readings.json"), make = (): string => refusal(() => main("make", `--from=${from}`, `--days=${days}`, `--out=${out}`)); mkdirSync(out);
    writeFileSync(given, JSON.stringify(READINGS.slice(0, 1))); writeFileSync(mine, JSON.stringify(READINGS.slice(0, 2)));
    expect([make(), existsSync(join(out, "pupils.json")), existsSync(join(out, "sqlite"))]).toEqual(["answers_newer", false, false]);
    // An answer that was withdrawn there is newer too, though it closes nothing.
    writeFileSync(mine, JSON.stringify([{ ...READINGS[0]!, provenance: "withdrawn", instead: ["x"] }])); expect(make()).toBe("answers_newer");
    rmSync(given); expect(make()).toBe("answers_newer");
    writeFileSync(given, JSON.stringify(READINGS)); writeFileSync(mine, JSON.stringify(READINGS.slice(0, 2))); if (Engine.here()) expect(make()).toBe("none");
  }, 180_000);
  test("C34 an answer that he took back through one output does not close again through another one", () => {
    const own = join(dir, "taken-back"), page = join(dir, "taken-page.json"), list = `--pupils=${join(dir, "taken-list", "pupils.json")}`; mkdirSync(own); const { from, days } = writeAll(own), given = join(from, "readings.json"), at = [`--from=${from}`, `--days=${days}`, list], [A, B, C] = ["taken-a", "taken-b", "taken-c"].map((n) => join(dir, n)) as [string, string, string];
    const { place, text } = READINGS[0]!, make = (out: string): string => refusal(() => main("make", ...at, `--out=${out}`));
    rmSync(given); main("questions", ...at, `--out=${C}`); const shown = (JSON.parse(readFileSync(join(C, "questions.json"), "utf8")) as { questions: Question[] }).questions.find((q) => q.place === place)!.shown;
    writeFileSync(given, JSON.stringify(READINGS)); writeFileSync(page, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown, means: "open" }] }));
    expect(main("questions", ...at, `--out=${A}`, `--answers=${page}`)).toBe(0);
    // `--from` still holds the older answer, which closes. Neither a copy nor a list of questions begins with it.
    expect([make(B), existsSync(join(B, "sqlite")), refusal(() => main("questions", ...at, `--out=${B}`))]).toEqual(["answers_newer", false, "answers_newer"]);
    // An answer that was only taken elsewhere is not passed over either.
    writeFileSync(given, JSON.stringify(READINGS.slice(1))); expect(make(B)).toBe("answers_newer");
    writeFileSync(given, readFileSync(join(A, "readings.json"))); if (Engine.here()) expect(make(B)).toBe("none");
    // The list beside the pupils holds digests and no word of his.
    const kept = readFileSync(join(dir, "taken-list", "taken.json"), "utf8"); expect(kept).not.toContain("vega"); writeFileSync(join(dir, "taken-list", "taken.json"), "{}"); expect(make(B)).toBe("answers_list_broken");
  }, 180_000);
  test("C34 `corrected.json` of `back`, laid beside the list as the refusal says, is read; one of another form is not", () => {
    const list = join(dir, "beside", "pupils.json"); mkdirSync(join(dir, "beside")); const at = correctedAt(list), m = { ...s.memory, returned: true };
    expect(refusal(() => correctedFor(m, list))).toBe("corrections_missing");
    writeFileSync(at, JSON.stringify([{ kind: "judge_item", about: "lms:1|2", decision: "d-copy-x", by: "d-tap", pressed: NOW }, "lms:1|3"]));
    expect([...correctedFor(m, list).entries()]).toEqual([["lms:1|2", { by: "d-tap", pressed: NOW }], ["lms:1|3", { by: "", pressed: "" }]]);
    // An older correction never replaces a later one, and an unknown-time entry never replaces a known one.
    growCorrected(list, [{ kind: "judge_item", about: "lms:1|2", decision: "d-copy-x", by: "d-older", pressed: "2027-01-10T01:00:00Z" }, { kind: "judge_item", about: "lms:1|2", decision: "d-copy-x", by: "", pressed: "" }]);
    expect(correctedFor(m, list).get("lms:1|2")).toEqual({ by: "d-tap", pressed: NOW });
    growCorrected(list, [{ kind: "judge_item", about: "lms:1|2", decision: "d-copy-x", by: "d-newer", pressed: "2027-01-12T01:00:00Z" }, { kind: "judge_item", about: "lms:1|3", decision: "d-copy-y", by: "d-known", pressed: NOW }]);
    expect([...correctedFor(m, list).entries()]).toEqual([["lms:1|2", { by: "d-newer", pressed: "2027-01-12T01:00:00Z" }], ["lms:1|3", { by: "d-known", pressed: NOW }]]);
    for (const x of ["{}", '[{"kind": "judge_item"}]', '[{"about": "lms:1|2"}]', '[{"about": "lms:1|2", "by": "d-tap"}]', "[1]", "[null]"]) { writeFileSync(at, x); expect(refusal(() => correctedFor(m, list))).toBe("corrections_broken"); }
  });
  test("C34b `questions` killed between its first and second write still blocks `make` on another output, and a retry completes it", () => {
    const own = join(dir, "killed-q"), page = join(dir, "killed-q-page.json"), listFile = join(dir, "killed-q-list", "pupils.json"), list = `--pupils=${listFile}`;
    mkdirSync(own); const { from, days } = writeAll(own), given = join(from, "readings.json"), at = [`--from=${from}`, `--days=${days}`, list], [A, B, C] = ["killed-q-a", "killed-q-b", "killed-q-c"].map((n) => join(dir, n)) as [string, string, string];
    const { place, text } = READINGS[0]!;
    rmSync(given); main("questions", ...at, `--out=${C}`);
    const shown = (JSON.parse(readFileSync(join(C, "questions.json"), "utf8")) as { questions: Question[] }).questions.find((q) => q.place === place)!.shown;
    writeFileSync(given, JSON.stringify(READINGS));
    writeFileSync(page, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown, means: "open" }] }));
    // Spawn a real subprocess that SIGKILLs itself immediately after the first rename inside `questions --answers`.
    const runPath = join(import.meta.dir, "../run.ts"), invPath = join(import.meta.dir, "../invented/sources.ts");
    const script = `import { renameSync } from "node:fs"; import { main } from ${JSON.stringify(runPath)}; import { books, TODAY } from ${JSON.stringify(invPath)};
let n = 0;
main(process.argv.slice(1), { books: books(), today: TODAY, rename: (f, t) => { renameSync(f, t); if (++n === 1) process.kill(process.pid, "SIGKILL"); } });`;
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "-e", script, "questions", ...at, `--out=${A}`, `--answers=${page}`]);
    expect(child.signalCode).toBe("SIGKILL");
    // `make` into another output with the old `--from` must refuse because the replacement was recorded before readings.json.
    expect(refusal(() => main("make", ...at, `--out=${B}`))).toBe("answers_newer");
    expect(existsSync(join(B, "sqlite"))).toBe(false);
    // Retrying `questions --answers` on A repairs A/readings.json cleanly.
    expect(main("questions", ...at, `--out=${A}`, `--answers=${page}`)).toBe(0);
    expect((JSON.parse(readFileSync(join(A, "readings.json"), "utf8")) as Reading[]).find((r) => r.place === place)?.means).toBe("open");
  }, 60_000);
  test("C34b `questions` killed between its two writes lets him give a different answer afterwards; `make` goes on and the lost entry counts as gone", () => {
    const own = join(dir, "killed-q2"), page1 = join(dir, "killed-q2-page1.json"), page2 = join(dir, "killed-q2-page2.json"), listFile = join(dir, "killed-q2-list", "pupils.json"), list = `--pupils=${listFile}`;
    mkdirSync(own); const { from, days } = writeAll(own), given = join(from, "readings.json"), at = [`--from=${from}`, `--days=${days}`, list], [A, B, C, D] = ["killed-q2-a", "killed-q2-b", "killed-q2-c", "killed-q2-d"].map((n) => join(dir, n)) as [string, string, string, string];
    const { place, text } = READINGS[0]!;
    rmSync(given); main("questions", ...at, `--out=${C}`);
    const shown = (JSON.parse(readFileSync(join(C, "questions.json"), "utf8")) as { questions: Question[] }).questions.find((q) => q.place === place)!.shown;
    writeFileSync(given, JSON.stringify(READINGS));
    const lostEntry = { place, text, shown, means: "open" as const, provenance: "teacher_confirmed", instead: [entryId(READINGS[0]!)] };
    const lostId = entryId(lostEntry);
    writeFileSync(page1, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown, means: "open" }] }));
    writeFileSync(page2, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown, means: "nothing" }] }));
    const runPath = join(import.meta.dir, "../run.ts"), invPath = join(import.meta.dir, "../invented/sources.ts");
    const script = `import { renameSync } from "node:fs"; import { main } from ${JSON.stringify(runPath)}; import { books, TODAY } from ${JSON.stringify(invPath)};
let n = 0;
main(process.argv.slice(1), { books: books(), today: TODAY, rename: (f, t) => { renameSync(f, t); if (++n === 1) process.kill(process.pid, "SIGKILL"); } });`;
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "-e", script, "questions", ...at, `--out=${A}`, `--answers=${page1}`]);
    expect(child.signalCode).toBe("SIGKILL");
    // While unfinished, `make` with old `--from` still refuses.
    expect(refusal(() => main("make", ...at, `--out=${B}`))).toBe("answers_newer");
    // Giving a DIFFERENT answer for the same place succeeds, marks the lost entry as gone, and lets `make` proceed.
    expect(main("questions", ...at, `--out=${A}`, `--answers=${page2}`)).toBe(0);
    const saved = JSON.parse(readFileSync(join(A, "readings.json"), "utf8")) as Reading[];
    expect(saved.find((r) => r.place === place)?.means).toBe("nothing");
    const taken = JSON.parse(readFileSync(takenAt(listFile), "utf8")) as { stand: string[]; gone: string[]; pending?: unknown[] };
    expect(taken.gone).toContain(lostId);
    expect(taken.stand).not.toContain(lostId);
    expect(taken.pending ?? []).toEqual([]);
    writeFileSync(given, readFileSync(join(A, "readings.json")));
    if (Engine.here()) {
      expect(refusal(() => main("make", ...at, `--out=${D}`))).toBe("none");
      expect(existsSync(join(D, "sqlite"))).toBe(true);
    }
    // And a real newer answer in another output still refuses when someone passes the old `--from` with another answer.
    const E = join(dir, "killed-q2-e"), F = join(dir, "killed-q2-f");
    writeFileSync(given, JSON.stringify(READINGS));
    expect(refusal(() => main("questions", ...at, `--out=${E}`, `--answers=${page1}`))).toBe("answers_newer");
    expect(refusal(() => main("make", ...at, `--out=${F}`))).toBe("answers_newer");
  }, 180_000);
  test("C34c killed while taking an answer, next answer moves the lost digest to gone, then giving the first answer again leaves gone and lets make run", () => {
    const own = join(dir, "re-given"), page1 = join(dir, "re-given-1.json"), pageBad = join(dir, "re-given-bad.json"), listFile = join(dir, "re-given-list", "pupils.json"), list = `--pupils=${listFile}`;
    mkdirSync(own); const { from, days } = writeAll(own), given = join(from, "readings.json"), at = [`--from=${from}`, `--days=${days}`, list], [A, C, D] = ["re-given-a", "re-given-c", "re-given-d"].map((n) => join(dir, n)) as [string, string, string];
    const { place, text } = READINGS[0]!;
    rmSync(given); main("questions", ...at, `--out=${C}`);
    const shown = (JSON.parse(readFileSync(join(C, "questions.json"), "utf8")) as { questions: Question[] }).questions.find((q) => q.place === place)!.shown;
    const firstEntry = { place, text, shown, means: "open" as const, provenance: "teacher_confirmed" };
    const firstId = entryId(firstEntry);
    writeFileSync(page1, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown, means: "open" }] }));
    writeFileSync(pageBad, JSON.stringify({ provenance: "teacher_confirmed", answers: [{ place, text, shown: "wrong-shown", means: "open" }] }));
    const runPath = join(import.meta.dir, "../run.ts"), invPath = join(import.meta.dir, "../invented/sources.ts");
    const script = `import { renameSync } from "node:fs"; import { main } from ${JSON.stringify(runPath)}; import { books, TODAY } from ${JSON.stringify(invPath)};
let n = 0;
main(process.argv.slice(1), { books: books(), today: TODAY, rename: (f, t) => { renameSync(f, t); if (++n === 1) process.kill(process.pid, "SIGKILL"); } });`;
    // 1. Killed while taking the first answer: its digest stays in pending.
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "-e", script, "questions", ...at, `--out=${A}`, `--answers=${page1}`]);
    expect(child.signalCode).toBe("SIGKILL");
    // 2. Next answer for that place is refused, moving the lost digest into gone.
    expect(main("questions", ...at, `--out=${A}`, `--answers=${pageBad}`)).toBe(1);
    const afterBad = JSON.parse(readFileSync(takenAt(listFile), "utf8")) as { stand: string[]; gone: string[]; pending?: unknown[] };
    expect(afterBad.gone).toContain(firstId);
    expect(afterBad.stand).not.toContain(firstId);
    // 3. Giving the first answer again writes it, moves its digest out of gone into stand, and lets `make` succeed.
    expect(main("questions", ...at, `--out=${A}`, `--answers=${page1}`)).toBe(0);
    const afterAgain = JSON.parse(readFileSync(takenAt(listFile), "utf8")) as { stand: string[]; gone: string[]; pending?: unknown[] };
    expect(afterAgain.gone).not.toContain(firstId);
    expect(afterAgain.stand).toContain(firstId);
    expect(afterAgain.pending ?? []).toEqual([]);
    writeFileSync(given, readFileSync(join(A, "readings.json")));
    if (Engine.here()) {
      expect(refusal(() => main("make", ...at, `--out=${D}`))).toBe("none");
      expect(existsSync(join(D, "sqlite"))).toBe(true);
    }
  }, 180_000);
  test("C34 a sentence about the work of a pupil who left is not asked, and an answer that he gave to it before counts all the same", () => {
    const w: Walk = { tests: [{ ...SECTION, marks: "OXXO" }], lines: [`- ${BOOK}, 4-2 유형다지기 오답 완료`] }, q = stands(walk(s, w)).d.questions.find((x: Question) => x.of === "record")!, c = q.candidates[0] as Any, x = stands({ ...walk(s, { ...w, left: true }), readings: [{ place: q.place, text: q.text, means: [{ test: c.test, facts: c.facts, numbers: [2] }], provenance: "teacher_confirmed" }] });
    expect([x.state(0, 2), x.state(0, 3), x.d.questions, x.d.refused]).toEqual(["checked_on_paper", "open", [], []]);
  });
});
