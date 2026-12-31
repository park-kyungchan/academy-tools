/**
 * C19 to C22 and C24: only his own answer closes something out of an old sentence, and nothing is lost without a word (`specs/gang-a/copy.md`, B7,
 * B20 to B27). Each test is a walk of the readers who attacked this command. The sentences that must close nothing are in `walks.test.ts`.
 */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWork } from "../back.ts";
import { CLOCKED, type Sources } from "../derive.ts";
import { books, OLD, READINGS, RECORDS, TEST, TODAY, VEGA, writeAll, writeMemory } from "../invented/sources.ts";
import type { Candidate, Question, Reading, Refused } from "../questions.ts";
import { boardsOn, main as command } from "../run.ts";
import { Engine, StoreFile, write } from "../store.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { enrollmentKey, leftKey, storeRef as ref, studentBookKey } from "../../contract/keys.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { homeworkInputFrom, homeworkSteps, type PastHomework } from "../../contract/rules/propose.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { fromPress } from "../../contract/store/from-press.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { BOOK, DT, items, NO_PLACE, NOW, readAgain, SECTION, sourcesIn, stands, V, walk, type Walk } from "./walk.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
const dir = mkdtempSync(join(tmpdir(), "gang-a-attack-")), none = !Engine.here(), LONG = 60_000;
let s: Sources, at: { from: string; days: string };
beforeAll(() => { ({ s, at } = sourcesIn(dir)); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const main = (...argv: string[]): number => command(argv, { books: books(), today: TODAY });
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };
function said(f: () => number): { code: number; lines: string[] } {
  const lines: string[] = [], real = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((x: string) => { lines.push(...String(x).split("\n").filter(Boolean)); return true; }) as typeof process.stdout.write;
  try { return { code: f(), lines }; } finally { process.stdout.write = real; }
}
const T = (i: number): string => `90000000510${i}`;
const asked = (x: Sources): Question[] => stands(x).d.questions;
/** His answer to the first question: these numbers of these tests, or the clinics by name. */
function answer(x: Sources, means: "nothing" | "open" | (readonly [number, number[]] | string)[]): Reading {
  const q = asked(x)[0]!, of = (id: string): Candidate => q.candidates.find((c) => ("test" in c ? c.test : c.clinic) === id)!;
  return { place: q.place, text: q.text, shown: q.shown, provenance: "teacher_confirmed", means: typeof means === "string" ? means : means.map((m) => (typeof m === "string" ? { clinic: m, facts: of(m).facts } : { test: T(m[0]), facts: of(T(m[0])).facts, numbers: [...m[1]] })) };
}
const line = (...lines: string[]): string[] => lines.map((l) => `- ${BOOK}, ${l}`);

describe("C19 only his own answer closes something, and only while all is as he saw it", () => {
  const w: Walk = { tests: [{ ...SECTION, marks: "OXXX" }], papers: [{ sources: [T(0)], items: items(10, "similar_of_wrong_item") }], lines: line("4-2 유형다지기 오답 3번 빼고, 유사클리닉 10문항 완료") };
  test("C19 a confirmed answer closes the numbers and the clinic it names, each as a copied decision, and nothing beside them", () => {
    const from = walk(s, w), x = stands({ ...from, readings: [answer(from, [[0, [2, 4]], "20270106/p-0"])] });
    expect([x.state(0, 2), x.state(0, 3), x.state(0, 4), x.papers(), x.d.questions, x.d.refused]).toEqual(["checked_on_paper", "open", "checked_on_paper", ["Clinic 0: marked"], [], []]);
    expect(x.t.all("lesson_decision").filter((o) => o.props["kind"] === "judge_item").map((o) => [o.key.startsWith("d-copy-"), o.props["copied_day"], (o.props["seen"] as Any)[0].key])).toEqual([[true, "2027-01-08", `${V}|2027-01-08`], [true, "2027-01-08", `${V}|2027-01-08`]]);
    expect(x.t.all("paper")[0]!.props).toMatchObject({ marked_why: "old_record", marked_at: "2027-01-08T00:00:00Z" });
    // What was carried over is never due, and stands at the day of its record and not at that of the copy.
    const week = (day: string): Any => x.t.fn("sql_week", { from_on: day, until_on: day });
    expect([x.t.fn("sql_decisions_due", { today: "2099-01-01" }), week(NOW.slice(0, 10)), week("2027-01-08").every((r: Any) => r.copied === 1)]).toEqual([[], [], true]);
  });
  test("C19 `nothing` and `open` close nothing, and the sentence is not asked again", () => {
    const from = walk(s, w);
    for (const means of ["nothing", "open"] as const) { const x = stands({ ...from, readings: [answer(from, means)] }); expect([x.verdicts, x.papers(), x.d.questions, x.d.readings]).toEqual([0, ["Clinic 0: printed"], [], 1]); }
  });
  test("C19 an entry is refused by its place, whole, as soon as the sentence, the test, a number or the clinic is another", () => {
    const from = walk(s, w), good = answer(from, [[0, [2, 4]], "20270106/p-0"]), means = good.means as Any[], place = good.place;
    const cases: [string, Refused[], Sources, unknown[]][] = [
      ["sentence", [{ place, why: "sentence_changed" }], walk(s, { ...w, lines: line("4-2 유형다지기 오답, 유사클리닉 10문항 완료") }), [good]],
      ["line", [{ place, why: "no_such_sentence" }], { ...from, cache: { ...from.cache, records: [] } }, [good]],
      ["one more wrong", [{ place, why: "test_changed" }], walk(s, { ...w, tests: [{ ...SECTION, marks: "XXXX" }] }), [good]],
      ["points", [{ place, why: "test_changed" }], walk(s, { ...w, tests: [{ ...SECTION, marks: "OXXX", score: 25 }] }), [good]],
      ["day", [{ place, why: "test_changed" }], walk(s, { ...w, tests: [{ ...SECTION, marks: "OXXX", taken: "2027-01-06" }] }), [good]],
      ["test", [{ place, why: "test_gone" }], walk(s, { ...w, tests: [{ ...SECTION, marks: "OXXX", testing: "900000005199" }] }), [good]],
      ["clinic", [{ place, why: "clinic_changed" }], walk(s, { ...w, papers: [{ ...w.papers![0], items: items(9, "similar_of_wrong_item") }] }), [good]],
      ["no clinic", [{ place, why: "clinic_gone" }], walk(s, { ...w, papers: [] }), [good]],
      ["number", [{ place, why: "number_not_wrong" }], from, [{ ...good, means: [{ ...means[0], numbers: [1, 2] }] }]],
      ["his", [{ place, why: "not_confirmed" }], from, [{ ...good, provenance: "session" }]],
      ["twice", [{ place, why: "twice" }, { place, why: "twice" }], from, [good, { ...good, means: "nothing" }]],
      // The form of the list that a session once made by hand.
      ["form", [{ place: "entry 1", why: "form" }], from, [{ note: "vega-star|2027-01-06", day: "2027-01-06", quote: "x", book: "ZZ05", what: "sections" }]],
    ];
    for (const [name, refused, x, readings] of cases) { const y = stands({ ...x, readings }); expect([name, y.d.refused, y.verdicts, y.papers().filter((p) => p.endsWith("marked")), y.d.left.get("entry of readings.json that was refused")]).toEqual([name, refused, 0, [], refused.length]); }
  });
  test("C19 a clinic with a test of its own that waits for his mark is not asked about, and an answer to it is refused", () => {
    const own = { title: "[클리닉] 별 유사문항 - Vega 베가", assNo: "1001", paper: "900000006109", taken: "2027-01-07", marks: "OOOw" }, before = walk(s, { papers: [{ paperNo: "900000006109" }], lines: line("4-2 유사클리닉 10문항 완료") }), after = { ...walk(s, { papers: [{ paperNo: "900000006109" }], tests: [own], lines: line("4-2 유사클리닉 10문항 완료") }) };
    const x = stands({ ...after, readings: [answer(before, ["20270106/p-0"])] });
    expect([x.papers(), x.d.refused.map((r) => r.why), x.d.questions]).toEqual([["Clinic 0: printed"], ["clinic_has_a_test"], []]);
  });
  test("C19 a written answer that nobody marked is shown, cannot be named, and leaves its test ungraded", () => {
    const from = walk(s, { tests: [{ ...SECTION, marks: "OXwO" }], lines: line("4-2 유형다지기 오답 2·3번 완료") });
    expect(asked(from)[0]!.candidates).toMatchObject([{ wrong: [2], written: [3], open: [2], closes: 1 }]);
    const x = stands({ ...from, readings: [answer(from, [[0, [2]]])] });
    expect([x.state(0, 2), x.state(0, 3), x.sat(0).grading]).toEqual(["checked_on_paper", "open", "ungraded"]);
    expect(openWork(x.t).flatMap((p) => p.sections.flatMap((y) => y.items.map((i) => [i.number, i.waits_for_marking])))).toEqual([[3, true]]);
    expect(stands({ ...from, readings: [answer(from, [[0, [2, 3]]])] }).d.refused.map((r) => r.why)).toEqual(["number_not_wrong"]);
  });
  test("C19 what he confirmed stays closed when the LMS is read again, also in a test whose day nobody knows", () => {
    const from = walk(s, { tests: [{ ...SECTION, taken: "2027-01-10", marks: "OXXO" }], lines: line("4-2 유형다지기 오답 완료") }), x = stands({ ...from, readings: [answer(from, [[0, [2]]])] });
    expect(x.sat(0)).toMatchObject({ date_state: "unknown", grading: "graded", items_wrong: 2 });
    expect(readAgain(x, from)).toEqual([]); expect([x.state(0, 2), x.state(0, 3)]).toEqual(["checked_on_paper", "open"]);
  });
  test("C19 a test without its answers stays ungraded, and the next reading brings all that are wrong", () => {
    const from = walk(s, { tests: [{ marks: null, score: 50, items: 4, correct: 2 }] }), x = stands(from);
    expect(x.sat(0)).toMatchObject({ grading: "ungraded", items_wrong: 2, wrong_unlisted: 2 });
    expect(readAgain(x, { ...from, cache: { ...from.cache, answers: walk(s, { tests: [{ marks: "OXXO" }] }).cache.answers } })).toEqual(["0|2:open", "0|3:open"]);
  });
});

describe("C24 what he is asked", () => {
  test("C24 every test that could be meant stands there, also one of other points and one without a place, but none that the sentence rules out", () => {
    const tests = [{ ...SECTION, score: 50, marks: "OXXO" }, { ...DT, score: 75, marks: "OXwO" }, { ...NO_PLACE, marks: "OOXO" }, { ...NO_PLACE, title: "[실력쌓기] [가우스] 4-1 밝은 별 - Vega 베가", marks: "OOXO" }, { ...SECTION, taken: "2027-01-09", marks: "XOOO" }, { ...SECTION, taken: "2027-01-04", marks: "OOOO" }, { ...SECTION, taken: "2027-01-04", marks: null, items: 4, correct: 2 }];
    // The test of 4-1 is what the note of the day before may mean, and not this sentence.
    const [note, q, ...more] = asked(walk(s, { tests, lines: line("4-2 기본 50점, 오답클리닉 완료") }));
    expect([note!.of, note!.candidates.map((c) => ("test" in c ? c.test : "")), more]).toEqual(["note", [T(3)], []]); expect(q).toMatchObject({ place: "vega-star|2027-01-08|record|1", pupil: "vega-star", name: "Vega 베가", day: "2027-01-08", of: "record", confirmed: true });
    expect(q!.candidates.map((c) => ("test" in c ? [c.test, c.points, c.wrong, c.closes] : []))).toEqual([[T(0), 50, [2, 3], 2], [T(1), 75, [2], 1], [T(2), 50, [3], 1], [T(6), 50, null, 0]]);
  });
  test("C24 a sentence that could close nothing is not asked: all is closed, or it names neither unit, exam, code nor clinic", () => {
    const one = { ...SECTION, marks: "OXOO" }, none = { ...SECTION, marks: "OOOO" };
    expect(asked(walk(s, { tests: [none], lines: line("4-2 오답풀이 완료") }))).toEqual([]); expect(asked(walk(s, { tests: [one], lines: ["- 숙제 오답 완료"] }))).toEqual([]); expect(asked(walk(s, { tests: [one], lines: line("4-1 오답풀이 완료", "4-2 유형다지기 풀이 완료") }))).toEqual([]);
    const from = walk(s, { tests: [one], lines: line("4-2 오답풀이 완료", "4-2 유형다지기 오답까지 완료") });
    expect(asked(from).map((q) => q.place.at(-1))).toEqual(["1", "2"]); expect(asked({ ...from, readings: [answer(from, [[0, [2]]])] })).toEqual([]);
  });
  test("C24 a code names its test, an exam its kind, and a note is asked about with the word whether he confirmed it", () => {
    const coded = walk(s, { tests: [{ title: "[단원평가] 먼 별 - Vega 베가", assNo: "1001", paper: "900000006110" }, {}], lines: ["- 단원평가(#8ZZZZ) 오답 완료", "- 학력인증평가 오답 완료"], codes: [["8ZZZZ", "900000006110"]] });
    expect(asked(coded).map((q) => q.candidates.map((c) => ("test" in c ? c.test : "")))).toEqual([[T(0)], [T(1)]]);
    const note = (provenance: string): Question[] => asked(walk(s, { tests: [{ ...SECTION, title: "[유형다지기] [가우스] 4-1 밝은 별 - Vega 베가", paper: "900000006002", marks: "OXwO" }], provenance }));
    expect([note("teacher_confirmed"), note("unconfirmed")]).toMatchObject([[{ of: "note", confirmed: true, day: "2027-01-06" }], [{ of: "note", confirmed: false }]]);
  });
  test("C24 homework that is not entered stands beside the questions: without a due day or due on a closed day", () => {
    const why = (homework: string): Any => { const x = stands(walk(s, { homework })); return [x.t.all("homework").length, x.d.homework.map((h) => h.why)]; };
    expect(why("- 유형다지기 5문항")).toEqual([0, ["no_due_day"]]); expect(why("- 2027-01-12까지\n- 유형다지기 5문항")).toEqual([0, ["due_on_a_closed_day"]]); expect(why("- 2027-01-13까지\n- 4-2 풀이")).toEqual([1, []]); expect(why("- 2027-01-13까지\n- 유형다지기 5문항")).toEqual([1, []]);
    const x = stands(walk(s, { homework: "- 2027-01-13까지\n- 유형다지기 5문항" }));
    expect(x.t.all("lesson_decision").map((o) => [o.props["kind"], o.props["tapped_at"], (o.props["seen"] as Any)[0].read_at])).toEqual([["set_homework", "2027-01-08T00:00:00Z", "2027-01-10T09:00:00Z"]]);
  });
  test("C24 the command writes the questions for a page, takes the answers back, and `make` closes by them; the terminal names nobody", () => {
    const own = join(dir, "ask"), there = writeAll((mkdirSync(own), own)), out = join(dir, "ask-out"), file = join(out, "questions.json"), argv = [`--from=${there.from}`, `--days=${there.days}`, `--out=${out}`], read = (): Any => JSON.parse(readFileSync(file, "utf8")); rmSync(join(own, "readings.json"));
    // Nobody has said what this one means; the nameless homework below it could mean anything and is not asked.
    const SIMILAR = "vega-star|2027-01-04|record|2";
    const first = said(() => main("questions", ...argv)), all = read().questions as Question[];
    expect([first.code, statSync(file).mode & 0o777, all.map((q) => q.place)]).toEqual([0, 0o600, ["vega-star|2027-01-04|record|1", SIMILAR, "vega-star|2027-01-06|note|1", "vega-star|2027-01-06|record|1", "vega-star|2027-01-06|record|2"]]);
    const again = said(() => main("questions", ...argv)); expect([again.code, read().questions]).toEqual([0, all]);
    for (const word of ["vega", "베가", "어두운"]) expect([...first.lines, ...again.lines].join(" ")).not.toContain(word);
    // The page answers with what it was given; one answer speaks of a test that is another by now.
    const answers = READINGS.map(({ provenance: _, ...r }, i) => (i === 1 ? { ...r, means: [{ ...(r.means as Any[])[0], facts: "of another reading" }] } : r)), page = join(dir, "answers.json"), give = (x: unknown): string => { writeFileSync(page, JSON.stringify(x)); return `--answers=${page}`; };
    expect(refusal(() => main("questions", ...argv, give({ provenance: "session", answers })))).toBe("answers_not_confirmed"); expect(refusal(() => main("questions", ...argv, give({ answers })))).toBe("answers_unreadable"); expect(existsSync(join(out, "readings.json"))).toBe(false);
    const taken = said(() => main("questions", ...argv, give({ provenance: "teacher_confirmed", answers }))), kept = JSON.parse(readFileSync(join(out, "readings.json"), "utf8")) as Reading[];
    expect([taken.code, taken.lines[0]!.startsWith("3 answers taken"), kept.map((r) => r.place), read().refused, read().questions.map((q: Question) => q.place)]).toEqual([1, true, [0, 2, 3].map((i) => READINGS[i]!.place), [{ place: READINGS[1]!.place, why: "test_changed" }], [SIMILAR, READINGS[1]!.place]]);
    expect(said(() => main("questions", ...argv, give({ provenance: "teacher_confirmed", answers: answers.toSpliced(1, 1, { ...READINGS[1]!, provenance: undefined } as Any) }))).code).toBe(0);
    expect(new Set((JSON.parse(readFileSync(join(out, "readings.json"), "utf8")) as Reading[]).map((r) => JSON.stringify(r)))).toEqual(new Set(READINGS.map((r) => JSON.stringify(r)))); expect(read().questions.map((q: Question) => q.place)).toEqual([SIMILAR]);
  });
  test.skipIf(none)("C24 `make` names a refused entry in the report and only counts it on the terminal", () => {
    const own = join(dir, "stale"), there = writeAll((mkdirSync(own), own)), out = join(dir, "stale-out"); writeFileSync(join(own, "readings.json"), JSON.stringify([{ ...READINGS[0]!, text: "other words" }, ...READINGS.slice(1)]));
    const r = said(() => main("make", `--from=${there.from}`, `--days=${there.days}`, `--out=${out}`)), report = readFileSync(join(out, "report-sqlite.md"), "utf8");
    expect(r.code).toBe(0); expect(report).toContain(`- ${READINGS[0]!.place}: sentence_changed`); expect(r.lines.join(" ")).toContain("3 entries count, 1 are refused"); expect(r.lines.join(" ")).not.toContain("vega");
    expect(new Engine(join(out, "sqlite")).all("attempt_item").filter((o) => o.key.startsWith(`lms:${TEST.clear}|`)).map((o) => o.props["state"])).toEqual(["open", "open"]);
  }, LONG);
});

describe("C20 the second count, and one key for each pupil", () => {
  const from = (): string[] => [`--from=${at.from}`, `--days=${at.days}`];
  test.skipIf(none)("C20 every row of the sources is in the store or named as left out, and one that is dropped in silence is a difference", () => {
    const own = join(dir, "tally"), there = writeAll((mkdirSync(own), own)), days = join(there.days, "20270106", "manifests"), argv = [`--from=${there.from}`, `--days=${there.days}`], item = [{ lectureKey: "900000008999", patNo: "900000003001", basis: { kind: "principle" } }];
    // A paper of a word that no pupil has, one that was replaced, an unknown field, a test whose answers alone are there.
    writeFileSync(join(days, "nobody.manifest.json"), JSON.stringify({ student: "deneb-star", lessonDate: "2027-01-06", items: item }));
    writeFileSync(join(days, "old-9.manifest.json"), JSON.stringify({ student: "vega-star", lessonDate: "2027-01-06", items: item }));
    writeFileSync(join(days, "new-10.manifest.json"), JSON.stringify({ student: "vega-star", lessonDate: "2027-01-06", items: item }));
    writeFileSync(join(there.days, "20270106", "PAPERS-20270106.md"), `${readFileSync(join(there.days, "20270106", "PAPERS-20270106.md"), "utf8")}\n| 7 | Vega | similar | ippJobId 7 | replaced | | old-9 |\n| 8 | Vega | similar | ippJobId 8 | current | row 7 | new-10 |`);
    const memory = new Database(join(there.from, "academy_memory.sqlite")); memory.run(`UPDATE heads SET fields = json_set(fields, '$.due', json('{"kind":"unknown"}')) WHERE key = 'R-CLOSED'`); memory.close();
    // Three tests that the list lacks: a section that was read names the second; the third has an answer without a pupil, and one of his has that test.
    const cache = new Database(join(there.from, "edu-ops-cache.sqlite")), answer = (pupil: string, test: string, n: number, result: string): void => { cache.query("INSERT INTO object_attempt_item VALUES (?, ?, ?, NULL, '', '', 'obj', 1, ?, '', 1)").run(pupil, test, n, result); };
    answer(VEGA, "900000005098", 1, "X"); answer(VEGA, "900000005097", 1, "X"); answer(VEGA, "900000005097", 2, "O"); answer("", TEST.clear, 1, "X");
    cache.query("INSERT INTO cache_payload_envelope VALUES ('textbook:1', 'section_attempt', ?, 1799571600000)").run(JSON.stringify({ student: { studentKey: VEGA }, sections: [{ testingNo: "900000005097", paperNo: "900000006003", sourceTitle: "[필수예제] [가우스] 4-2 어두운 별 - Vega 베가", applyDate: "01-05", score: 50, correctCount: 1, itemCount: 2, wrongOrdinals: ["1"] }] })); cache.close();
    const out = join(dir, "tally-out"), first = said(() => main("make", ...argv, `--out=${out}`)), report = (): string => readFileSync(join(out, "report-sqlite.md"), "utf8");
    expect([first.code, first.code === 0 ? "" : report()]).toEqual([0, ""]);
    for (const x of ["1: paper file of somebody who is no pupil of version 6", "1: paper file that another one replaced", "1: field of version 6 that holds no plain value (reminder.due: unknown)", "1: answer of such a test", "1: paper file of an answer sheet", "1: test of which the cache holds the answers and neither name nor day", "1: answer that the cache holds without saying whose it is"]) expect(report()).toContain(`- ${x}`);
    // What stays without a name is named by pupil and number.
    expect(report()).toContain("- vega-star|900000005098: 1 answers, 1 wrong\n"); expect(report()).toContain(`- nobody|${TEST.clear}: 1 answers, 1 wrong; a test with this number is on the list of vega-star`); expect(report()).not.toContain("|900000005097: ");
    expect(new Engine(join(out, "sqlite")).all("attempt_item").filter((o) => o.key.startsWith("lms:900000005097|")).map((o) => o.props["state"])).toEqual(["open"]);
    expect(report()).not.toContain("DIFFERS");
    // Two rows of one test make one object, and nobody would have seen it.
    const twice = new Database(join(there.from, "edu-ops-cache.sqlite")); twice.run(`INSERT INTO object_assessment_result SELECT * FROM object_assessment_result WHERE testing_no = '${TEST.own}'`); twice.close();
    const second = said(() => main("make", ...argv, `--out=${join(dir, "tally-two")}`, `--pupils=${join(out, "pupils.json")}`));
    expect([second.code, readFileSync(join(dir, "tally-two", "report-sqlite.md"), "utf8").match(/\| cache: tests of his pupils .*DIFFERS/)?.length]).toEqual([1, 1]);
  }, LONG);
  test.skipIf(none)("C20 another list of pupils is refused before anything is written, into the store or into that list", () => {
    const out = join(dir, "keys"), list = join(dir, "keys.json"), rows = (): number => new Engine(join(out, "sqlite")).all("student").length;
    expect(said(() => main("make", ...from(), `--out=${out}`, `--pupils=${list}`)).code).toBe(0);
    const before = rows();
    expect(refusal(() => main("make", ...from(), `--out=${out}`))).toBe("pupil_key_differs");
    expect([rows(), existsSync(join(out, "pupils.json"))]).toEqual([before, false]);
    writeFileSync(join(dir, "swapped.json"), JSON.stringify({ "vega-star": JSON.parse(readFileSync(list, "utf8"))["mira-star"], "mira-star": "p-dddddddddd" }));
    expect(refusal(() => main("make", ...from(), `--out=${out}`, `--pupils=${join(dir, "swapped.json")}`))).toBe("pupil_key_differs");
    expect(said(() => main("make", ...from(), `--out=${out}`, `--pupils=${list}`)).code).toBe(0); expect(rows()).toBe(before);
  }, LONG);
  test("C20 two pupils where one's word is the other's LMS number are refused before writing", () => {
    const own = join(dir, "collide"), there = writeAll((mkdirSync(own), own));
    rmSync(join(there.from, "academy_memory.sqlite"));
    writeMemory(join(there.from, "academy_memory.sqlite"), [...OLD, { type: "student", key: VEGA, props: { slug: VEGA, name: "Other", student_id: "900000000099", status: "active", class_slot: "Class 1 (Mon/Wed Session 1)" } }]);
    const outMake = join(dir, "collide-make"), outQ = join(dir, "collide-q"), page = join(dir, "collide-answers.json");
    writeFileSync(page, JSON.stringify({ provenance: "teacher_confirmed", answers: [] }));
    expect(refusal(() => main("make", `--from=${there.from}`, `--days=${there.days}`, `--out=${outMake}`))).toBe("word_is_number");
    expect([existsSync(join(outMake, "pupils.json")), existsSync(join(outMake, "sqlite"))]).toEqual([false, false]);
    expect(refusal(() => main("questions", `--from=${there.from}`, `--days=${there.days}`, `--out=${outQ}`, `--answers=${page}`))).toBe("word_is_number");
    expect([existsSync(join(outQ, "pupils.json")), existsSync(join(outQ, "readings.json")), existsSync(join(outQ, "questions.json"))]).toEqual([false, false, false]);
  });
});

describe("C20 whose row is in the store", () => {
  let there: { from: string; days: string }, out: string, list: string, vega: string, mira: string, pick: (type: string) => string, paperKeyWorked: string;
  const runCompare = (name: string, type: string, key: string, fields: string, sql: (db: Database, key: string) => void): void => {
    const copyOut = join(dir, `whose-${name.replace(/\W+/g, "-")}`);
    cpSync(join(out, "sqlite"), join(copyOut, "sqlite"), { recursive: true });
    const db = new Database(join(copyOut, "sqlite", "academy_memory.sqlite"), { readwrite: true });
    sql(db, key);
    db.close();
    const res = said(() => main("compare", `--from=${there.from}`, `--days=${there.days}`, `--out=${copyOut}`, `--pupils=${list}`));
    const report = readFileSync(join(copyOut, "report-sqlite.md"), "utf8");
    expect([name, res.code, report.includes(`- whose ${type} ${key} ${fields}`), report.includes("| rows with another pupil or nobody | 1 | 0 | 0 | DIFFERS |")]).toEqual([name, 1, true, true]);
    const term = res.lines.join(" ");
    for (const secret of ["vega", "베가", "mira", "미라", "Similar items", "Mira progress", "밝은 별", "유형다지기"]) expect(term).not.toContain(secret);
  };
  beforeAll(() => {
    if (none) return;
    const own = join(dir, "whose-suite");
    there = writeAll((mkdirSync(own), own));
    const cache = new Database(join(there.from, "edu-ops-cache.sqlite"));
    cache.query("INSERT INTO object_lesson_record VALUES ('900000000003','2027-01-06','Y','- Mira progress only','- Mira homework only','','5','-1',0,'2027-01-10T09:00:00Z')").run();
    cache.close();
    const numFile = join(there.days, "20270106", "manifests", "own-4.manifest.json");
    writeFileSync(numFile, JSON.stringify({ ...JSON.parse(readFileSync(numFile, "utf8")) as object, student: VEGA }));
    out = join(dir, "whose-suite-out");
    expect(said(() => main("make", `--from=${there.from}`, `--days=${there.days}`, `--out=${out}`)).code).toBe(0);
    list = join(out, "pupils.json");
    const pupils = JSON.parse(readFileSync(list, "utf8")) as Record<string, string>;
    vega = pupils["vega-star"]!; mira = pupils["mira-star"]!;
    const eng = new Engine(join(out, "sqlite"));
    pick = (type: string): string => eng.all(type).find((o) => (o.props["student"] as { native_key: string })?.native_key === vega)!.key;
    paperKeyWorked = eng.all("paper").find((o) => o.props["lms_paper_no"] === "900000006109")!.key;
  }, 120_000);
  test.skipIf(none)("C20 clean class with a number-named paper stays at 0 differences", () => {
    const clean = said(() => main("compare", `--from=${there.from}`, `--days=${there.days}`, `--out=${out}`, `--pupils=${list}`));
    const report = readFileSync(join(out, "report-sqlite.md"), "utf8");
    expect([clean.code, report.includes("Differences: 0"), report.includes("DIFFERS"), report.includes("| rows with another pupil or nobody | 0 | 0 | 0 |  |")]).toEqual([0, true, false, true]);
  }, LONG);
  test.skipIf(none)("C20 moved sitting is reported as whose", () => {
    runCompare("sitting", "sitting", pick("sitting"), "student", (db, key) => db.run("UPDATE heads SET fields = json_set(fields, '$.student.value.native_key', ?) WHERE type = 'sitting' AND key = ?", [mira, key]));
  }, LONG);
  test.skipIf(none)("C20 moved attempt_item is reported as whose", () => {
    runCompare("attempt_item", "attempt_item", pick("attempt_item"), "student", (db, key) => db.run("UPDATE heads SET fields = json_set(fields, '$.student.value.native_key', ?) WHERE type = 'attempt_item' AND key = ?", [mira, key]));
  }, LONG);
  test.skipIf(none)("C20 moved lesson_record is reported as whose", () => {
    runCompare("lesson_record", "lesson_record", `${vega}|2027-01-04`, "student", (db, key) => db.run("UPDATE heads SET fields = json_set(fields, '$.student.value.native_key', ?) WHERE type = 'lesson_record' AND key = ?", [mira, key]));
  }, LONG);
  test.skipIf(none)("C20 moved paper (number-named file) is reported as whose", () => {
    runCompare("paper", "paper", paperKeyWorked, "student", (db, key) => db.run("UPDATE heads SET fields = json_set(fields, '$.student.value.native_key', ?) WHERE type = 'paper' AND key = ?", [mira, key]));
  }, LONG);
  test.skipIf(none)("C20 lesson_record with another pupil's text of the same day is reported as whose", () => {
    runCompare("lesson_record same-day text", "lesson_record", `${mira}|2027-01-06`, "progress, homework", (db, key) => db.run("UPDATE heads SET fields = json_set(fields, '$.progress.value', ?, '$.homework.value', ?) WHERE type = 'lesson_record' AND key = ?", [RECORDS[1]!.progress, RECORDS[1]!.homework, key]));
  }, LONG);
});

describe("C21 the way back says what is open, and what it leaves out", () => {
  test("C21 what an older choice made is not shown as open; exams of a grade and sections without an open answer are", () => {
    const { t } = stands(walk(s, { tests: [{ ...SECTION, marks: "OXOO" }], homework: "- 2027-01-13까지\n- 유형다지기 5문항" })), who = ref("student", V), teacher = ref("teacher", "t-1"), me = { teacher, device: "pc", tapped_at: NOW };
    const say = (action_type: string, parameters: Any): void => { expect([action_type, t.batch({ request_id: `tap-${action_type}`, actions: [{ request_id: "1", action_type, parameters }] }, NOW)]).toMatchObject([action_type, { ok: true }]); };
    const decision = { ...me, proposal_by: "nobody", seen: [], options: [], blind: false, on_paper_first: false, expected: "x", check_on: "2027-01-13" }, first = t.all("lesson_decision").find((o) => o.props["kind"] === "set_homework")!;
    say("set_homework", { this: ref("lesson_decision", "d-tap-again"), ...decision, choice: "3", supersedes: ref("lesson_decision", first.key), correction: "changed_mind", homework: ref("homework", "h-tap-again"), student: who, given_on: "2027-01-08", due_on: "2027-01-13", text: "- 유형다지기 3문항", units: [], item_count: 3, free_days: 3 });
    say("draft_exam", { this: ref("paper", "c-tap-exam"), title: "Exam of the stars", grade: "초5", items: [], types: [], dropped: [], pupils: [], made_on: "2027-01-08", ...me });
    say("judge_item", { this: ref("lesson_decision", "d-tap-item"), ...decision, choice: "done", attempt_item: ref("attempt_item", "lms:900000005100|2"), verdict: "done", solved_again: true });
    const all = openWork(t), vega = all.find((x) => x.pupil === "vega-star")!;
    expect(vega.homework.map((h) => h.text)).toEqual(["- 유형다지기 3문항"]);
    expect(vega.sections).toMatchObject([{ since: "2027-01-05", items: [] }]);
    expect(all.at(-1)).toMatchObject({ pupil: "", papers: [{ title: "Exam of the stars", grade: "초5" }] });
  });
  test.skipIf(none)("C21 what version 6 has no place for is listed without `--version-6` too, with its number in the last line", () => {
    const out = join(dir, "left"); said(() => main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`));
    const last = JSON.parse(said(() => main("back", `--out=${out}`)).lines.at(-1)!), left = JSON.parse(readFileSync(join(out, "back", "left.json"), "utf8"));
    expect([left.rows.length > 0, last.left, last.left_since]).toEqual([true, left.rows.length, 0]); expect(existsSync(join(out, "back", "academy"))).toBe(false);
  }, LONG);
  test.skipIf(none)("C21 killed between the two renames: what was whole has its name again before the store is even opened", () => {
    for (const kept of ["back.new", "back.old"]) {
      const out = join(dir, `cut-${kept}`), whole = (): string => readFileSync(join(out, "back", "effects.json"), "utf8"); said(() => main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`)); said(() => main("back", `--out=${out}`));
      const good = whole();
      renameSync(join(out, "back"), join(out, "back.old"));
      if (kept === "back.new") { mkdirSync(join(out, "back.new")); for (const f of ["effects.json", "open-work.json"]) writeFileSync(join(out, "back.new", f), readFileSync(join(out, "back.old", f))); }
      writeFileSync(join(out, "sqlite", "academy_memory.sqlite"), "no store any more");
      expect(refusal(() => main("back", `--out=${out}`))).not.toBe("none"); expect(whole()).toBe(good);
      expect(readdirSync(out).filter((x) => x === "back.old")).toEqual([]);
    }
  }, LONG);
});

describe("C22 an old file is not taken for the store, and an error names nobody", () => {
  test("C22 a directory that says its store lies in PostgreSQL, or is shut, is refused as `--store` and as `--from`", () => {
    for (const [name, mark, code] of [["pg", '{"backend":"postgresql"}', "store_lies_elsewhere"], ["shut", '{"backend":"closed"}', "store_lies_elsewhere"], ["broken", "{", "store_lies_elsewhere"], ["here", '{"backend":"sqlite"}', "store_not_version_7"]] as const) {
      const moved = join(dir, `moved-${name}`); mkdirSync(moved); writeMemory(join(moved, "academy_memory.sqlite"), OLD); writeFileSync(join(moved, "backend.json"), mark);
      expect([name, refusal(() => main("back", `--store=${moved}`, `--out=${join(dir, `moved-out-${name}`)}`))]).toEqual([name, code]);
      if (code === "store_lies_elsewhere") for (const c of ["make", "compare"]) expect([name, refusal(() => main(c, `--from=${moved}`, `--days=${at.days}`, `--out=${join(dir, `moved-out-${name}`)}`))]).toEqual([name, code]);
      const scratch = join(dir, `moved-scratch-${name}`); mkdirSync(scratch); expect(refusal(() => new StoreFile(moved, scratch))).toBe(code);
    }
  });
  test("C22 what breaks is told by kind and place, never in words that hold a name", async () => {
    const from = join(dir, "broken"); mkdirSync(from); const there = writeAll(from);
    const run = async (...argv: string[]): Promise<[number, string]> => { const p = Bun.spawn([process.execPath, "--no-env-file", join(import.meta.dir, "../invented/run.ts"), ...argv], { stdout: "ignore", stderr: "pipe" }); const err = await new Response(p.stderr).text(); return [await p.exited, err]; };
    const make = ["make", `--from=${there.from}`, `--days=${there.days}`, `--out=${join(dir, "broken-out")}`];
    writeFileSync(join(from, "readings.json"), '[{"note": vega-star}]');
    const [code, err] = await run(...make);
    expect([code, err.trim().split("\n").length]).toEqual([2, 1]); expect(err).toMatch(/^copy_broken: SyntaxError at copy\/answers\.ts:\d+\n$/);
    writeFileSync(join(from, "readings.json"), "[]"); writeFileSync(join(there.days, "20270106", "manifests", "vega-star.json"), "{ vega");
    const [, other] = await run(...make); expect(other).toMatch(/^copy_broken: SyntaxError at copy\/sources\.ts:\d+\n$/);
  }, LONG);
});

describe("C41 homework without a total number of items", () => {
  const v7 = JSON.parse(readFileSync(V7_PATH, "utf8")) as unknown;
  test("C41 a homework with no number at all is entered without item_count or item_count_known, with units, and boards say unknown", () => {
    const homework = `- 2027-01-13까지\n- ${BOOK}, 4-2 어두운 별 풀이`;
    const from = walk(s, { homework }), x = stands(from), hw = x.t.all("homework")[0]!;
    expect(x.d.homework).toEqual([]);
    expect(hw.props).not.toHaveProperty("item_count");
    expect(hw.props).not.toHaveProperty("item_count_known");
    expect(hw.props["units"]).toEqual([ref("book_unit", "ZZ05|12")]);
    expect(hw.props["free_days"]).toBe(3);
    const board = boardsOn(from, { "vega-star": V, "mira-star": "p-bbbbbbbbbb" }, "2027-01-11", v7);
    const hwLine = board.split("\n").find((l) => l.trimStart().startsWith("homework:"))!;
    expect(hwLine).toContain("| unknown");
    expect(hwLine).not.toContain("| -1");
    expect(hwLine).not.toContain("| 0");
    expect([...x.d.notes.keys()].some((k) => k.includes("unknown"))).toBe(true);
    // Zero is never stored in item_count or item_count_known.
    const zero = stands(walk(s, { homework: "- 2027-01-13까지\n- 유형다지기 0문항" })).t.all("homework")[0]!;
    expect(zero.props).not.toHaveProperty("item_count");
    expect(zero.props).not.toHaveProperty("item_count_known");
  });
  test("C41 a homework with counted, uncounted, and rest lines enters item_count_known only, and the contract takes its check without reading past item_count", () => {
    const homework = `- 2027-01-13까지\n- ${BOOK}, 4-2 어두운 별 유형다지기 5문항\n- 클리닉 3문항\n- 남은 2문항\n- 나머지 4문항\n- 4-1 풀이`;
    const from = walk(s, { homework }), x = stands(from), hw = x.t.all("homework")[0]!;
    expect(x.d.homework).toEqual([]);
    expect(hw.props).not.toHaveProperty("item_count");
    expect(hw.props["item_count_known"]).toBe(8);
    expect(hw.props["units"]).toEqual([ref("book_unit", "ZZ05|12")]);
    // Contract proof: check_homework on the copied homework is taken, sql_homework_past reports -1, homeworkSteps ignores past item_count and derives item_count only from proposed sections.
    const check = pressSchema.parse({
      do: "check_homework", tap: "tap-c41-check", at: NOW, device: "pc",
      homework: hw.key, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false,
      saw: { [`homework:${hw.key}`]: hw.revision },
    }) as Press;
    const made = fromPress(check, {
      teacher: "t-1", now: NOW, find: (type, key) => x.t.store.get(type, key),
      ...NOTHING_READ, ask: (fn, args) => x.t.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft: () => null,
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(x.t.batch(made.batch, NOW)).toMatchObject({ ok: true });
    const past = x.t.fn("sql_homework_past", { student: V }) as (PastHomework & { key: string })[];
    const row = past.find((r) => r.key === hw.key)!;
    expect(row.item_count).toBe(-1);
    const book = x.t.fn("sql_book", { edition: "ZZ05" }) as { key: string; parent: string; level: string; title: string }[];
    const sections = x.t.fn("sql_section_states", { student: V, edition: "ZZ05" }) as { section: string; parent: string; state: string; items: string }[];
    const countedSections = sections.map((sec) => ({
      ...sec,
      items: ({ "ZZ05|12|2": "2", "ZZ05|12|3": "3", "ZZ05|12|5": "5" } as Record<string, string>)[sec.section] ?? sec.items,
    }));
    const sectionItems = (rows: typeof sections, units: readonly string[]): number | undefined => {
      const input = homeworkInputFrom({ book, sections: rows, at: "", past: [], today: TODAY, due: "2027-01-14" })!;
      let total = 0;
      for (const u of units) {
        const direct = input.book.find((b) => b.unit === u);
        const parts = direct ? [direct] : input.book.filter((b) => !b.test && b.small === u);
        if (parts.length === 0 || parts.some((b) => b.items === null)) return undefined;
        total += parts.reduce((sum, b) => sum + b.items!, 0);
      }
      return total;
    };
    const checkPast = (pastRows: readonly PastHomework[], sectionRows: typeof sections, expectedUnits: string[]): void => {
      const input = homeworkInputFrom({ book, sections: sectionRows, at: "", past: pastRows, today: TODAY, due: "2027-01-14" });
      expect(input).not.toBeNull();
      const prop = homeworkSteps(input!);
      expect(prop).not.toBeNull();
      expect(prop!.units).toEqual(expectedUnits);
      const expected = sectionItems(sectionRows, prop!.units);
      if (prop!.item_count !== undefined) expect(prop!.item_count).not.toBe(-1);
      expect(prop!.item_count).toBe(expected);
    };
    const excused: PastHomework = { ...row, done_percent: -1, absent_reason: "ill" };
    checkPast([row], sections, ["ZZ05|12|5"]);
    checkPast([excused], sections, ["ZZ05|12"]);
    checkPast([row], countedSections, ["ZZ05|12|5"]);
    checkPast([excused], countedSections, ["ZZ05|12"]);
  });
});

describe.skipIf(none)("C42 taken-back books, stayed enrollments, and unwaived papers through back and back --version-6", () => {
  test("C42 back and back --version-6 exclude a taken-back book from open work and v6, keep a stayed enrollment out of v6, and count an unwaived paper by its state", () => {
    const out = join(dir, "c42"), list = join(dir, "c42-list.json");
    expect(said(() => main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`, `--pupils=${list}`)).code).toBe(0);
    const pupils = JSON.parse(readFileSync(list, "utf8")) as Record<string, string>, vega = pupils["vega-star"]!;
    const store = new Engine(join(out, "sqlite"));
    const send = (p: Record<string, unknown>, saw: Record<string, string> = {}): Any => {
      const cache = new Map<string, ReturnType<Engine["all"]>>();
      const find = (type: string, key: string) => { const list = cache.get(type) ?? store.all(type); cache.set(type, list); return list.find((o) => o.key === key) ?? null; };
      const parsed = pressSchema.parse({ at: NOW, device: "pc", saw, ...p }) as Press;
      const made = fromPress(parsed, {
        teacher: "t-1", now: NOW, find,
        ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args),
        ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft: () => null,
      });
      if (!made.ok) throw new Error(`refused ${made.code}`);
      const res = store.batch(made.batch, NOW);
      if (!res.ok) throw new Error(`batch failed ${res.code} ${res.failed.join(",")}`);
      return res;
    };
    // 1. Begin an unused book (ZZ06) and take it back.
    const sbKey = studentBookKey(vega, "ZZ06");
    send({ do: "begin_book", tap: "t-c42-bg", student: vega, edition: "ZZ06", role: "extra", on: TODAY });
    const sbRev = store.all("student_book").find((o) => o.key === sbKey)!.revision;
    send({ do: "unbegin_book", tap: "t-c42-ub", student_book: sbKey }, { [`student_book:${sbKey}`]: sbRev });
    // 2. End Vega's enrollment, then take the leaving back (stayed: true, until_on remains).
    const enObj = store.all("enrollment").find((o) => (o.props["student"] as Any).native_key === vega)!;
    const enKey = enObj.key;
    send({ do: "end_class", tap: "t-c42-ec", enrollment: enKey, until_on: "2027-01-08" }, { [`enrollment:${enKey}`]: enObj.revision });
    const enRev = store.all("enrollment").find((o) => o.key === enKey)!.revision;
    send({ do: "stay_in_class", tap: "t-c42-st", enrollment: enKey }, { [`enrollment:${enKey}`]: enRev });
    // 3. Waive a printed paper, then take back the waiving.
    const paperObj = store.all("paper").find((o) => o.props["state"] === "printed")!;
    const pKey = paperObj.key, pTitle = String(paperObj.props["title"]);
    send({ do: "leave_out", tap: "t-c42-w1", what: "paper", object: pKey, student: vega, on: TODAY, in_force: true }, { [`paper:${pKey}`]: paperObj.revision });
    const pRev = store.all("paper").find((o) => o.key === pKey)!.revision;
    const lKey = leftKey("paper", pKey), lRev = store.all("left_out").find((o) => o.key === lKey)!.revision;
    send({ do: "leave_out", tap: "t-c42-w2", what: "paper", object: pKey, student: vega, on: TODAY, in_force: false, takes_back: lKey }, { [`paper:${pKey}`]: pRev, [`left_out:${lKey}`]: lRev });
    // Checkpoint WAL before running back.
    const db = new Database(join(out, "sqlite", "academy_memory.sqlite")); db.query("PRAGMA wal_checkpoint(TRUNCATE)").get(); db.close();

    for (const args of [[], ["--version-6"]]) {
      const backOut = join(dir, `c42-back-${args.length}`);
      expect(said(() => main("back", `--store=${join(out, "sqlite")}`, `--out=${backOut}`, `--pupils=${list}`, ...args)).code).toBe(0);
      const open = JSON.parse(readFileSync(join(backOut, "back", "open-work.json"), "utf8")) as Any[];
      const vegaOpen = open.find((x) => x.pupil === "vega-star")!;
      expect(vegaOpen.books.some((b: Any) => String(b.book).includes("ZZ06") || String(b.book).includes("달의 길"))).toBe(false);
      expect(vegaOpen.papers.some((p: Any) => p.title === pTitle)).toBe(true);
      const left = JSON.parse(readFileSync(join(backOut, "back", "left.json"), "utf8")) as { rows: Any[] };
      expect(left.rows.find((r) => r.type === "student_book" && r.key === sbKey)?.props["state"]).toBe("taken_back");
      expect(left.rows.find((r) => r.type === "enrollment" && r.key === enKey)?.props).toMatchObject({ stayed: true, until_on: "2027-01-08" });
      expect(left.rows.find((r) => r.type === "paper" && r.key === pKey)?.props["state"]).toBe("printed");
      expect(JSON.parse(readFileSync(join(backOut, "back", "differences.json"), "utf8")).differences).toEqual([]);
      if (args.length) {
        const six = new Engine(join(backOut, "back", "academy"));
        expect(six.all("textbook_binding").some((b) => b.props["course_key"] === "900000001002")).toBe(false);
        expect(six.all("student").find((s) => s.key === "vega-star")?.props["status"]).toBe("active");
      }
    }
    // Sanity: the enrollment key matches enrollmentKey helper.
    expect(enKey).toBe(enrollmentKey(vega, "t-1", String(enObj.props["from_on"])));
  }, 180_000);
});
