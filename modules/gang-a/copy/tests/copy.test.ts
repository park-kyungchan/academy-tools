import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leftOver, NOTES_HEAD, notesOf, oldPart, openWork, wordsBack, writeOld } from "../back.ts";
import { compareNew, compareOld } from "../compare.ts";
import { asOf, CLOCKED, countItems, derive, TEACHER, TOOL, type Derived, type Sources } from "../derive.ts";
import { goOn, NEW_PUPIL, PRESSED, REASON } from "../invented/after.ts";
import { ATTEMPT, books, MIRA, OLD, READINGS, SAVED, TEST, TODAY, VEGA, WORKED, writeAll } from "../invented/sources.ts";
import { LIVE, notLive, outside, writeWhole } from "../places.ts";
import { digest, factsOf } from "../questions.ts";
import { grow, pupilKeys, pupilsKnown, readList } from "../pupils.ts";
import { boardsOn, main as command } from "../run.ts";
import { readCache, readDays, readMemory } from "../sources.ts";
import { Engine, InMemory, throwAway, write } from "../store.ts";
import { V6_PATH, V7_PATH } from "../../contract/schema/build.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { bookActions } from "../../contract/store/books.ts";
import { fromResults, type TestRow } from "../../contract/store/from-results.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
const dir = mkdtempSync(join(tmpdir(), "gang-a-copy-")), NOW = "2027-01-11T01:00:00Z";
const KEYS = { "vega-star": "p-aaaaaaaaaa", "mira-star": "p-bbbbbbbbbb" }, V = KEYS["vega-star"];
const v7 = await Bun.file(V7_PATH).json(), v6 = await Bun.file(V6_PATH).json();
const main = (...argv: string[]): number => command(argv, { books: books(), today: TODAY });
let s: Sources, d: Derived, t: InMemory, at: { from: string; days: string };
beforeAll(() => {
  at = writeAll(dir);
  s = { memory: readMemory(join(dir, "academy_memory.sqlite")), cache: readCache(join(dir, "edu-ops-cache.sqlite"), [VEGA, MIRA]), days: readDays(at.days), readings: READINGS, books: books() };
  d = derive(s, KEYS, TODAY); t = new InMemory(v7); write(t, d.steps, CLOCKED, NOW);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const of = (type: string): { key: string; props: Any }[] => t.all(type);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };
const sat = (testing: string): Any => of("sitting").find((o) => o.key === `lms:${testing}`)!.props, answer = (testing: string, n: number): Any => of("attempt_item").find((o) => o.key === `lms:${testing}|${n}`)!.props;
/** Open answers as `<test>:<number>`: what stands after the copy. */
const OPEN = [`${TEST.dt}:3`, `${TEST.dt}:4`, `${TEST.final}:2`, `${TEST.final}:3`, `${TEST.similar}:3`, `${TEST.written}:2`, `${TEST.written}:3`, `${TEST.written}:4`, `${TEST.blank}:2`, `${TEST.blank}:3`, `${TEST.undated}:1`].sort();
const open = (x: { all: InMemory["all"] }): string[] => x.all("attempt_item").filter((o) => o.props["state"] === "open").map((o) => `${(o.props["sitting"] as Any).native_key.slice(4)}:${o.props["number"]}`).sort();

describe("C1 only copies are read, and nothing real lands in the repository", () => {
  test("C1 a live directory is refused before it is opened, also as a target", () => {
    if (existsSync("/var/lib")) expect(refusal(() => new Engine("/var/lib/ontology-platform/academy"))).toBe("live_store_refused");
    if (existsSync("/var/lib/ontology-platform")) expect(refusal(() => notLive("/var/lib/ontology-platform"))).toBe("live_store_refused");
    expect(refusal(() => notLive(join(dir, "nothing")))).toBe("source_missing");
  });
  test("C1 an output inside the repository is refused", () => {
    expect(refusal(() => outside(join(import.meta.dir, "real")))).toBe("inside_repository");
    expect(existsSync(join(import.meta.dir, "real"))).toBe(false);
    expect(refusal(() => main("make", `--out=${dir}/out`))).toBe("option_missing");
  });
});

describe("C2 every object of version 6 is there, and a second run changes nothing", () => {
  test("C2 the same number and content under the new key, the old word as alias", () => {
    const c = compareOld(s.memory, t, KEYS);
    expect(c.differences).toEqual([]);
    expect(Object.values(c.counts).reduce((n, x) => n + x.now, 0)).toBe(OLD.length);
    expect(t.fn("sql_student_by_alias", { alias: "vega-star" })).toMatchObject([{ key: V, slug: "vega-star" }]);
    // A text that holds the old word is content and stays as it was.
    expect((of("observation").find((o) => o.props.tool !== TOOL)!.props.summary)).toContain("vega-star|2027-01-06");
  });
  test("C2 a second run writes nothing; a run after a break goes on where it stopped", () => {
    expect(write(t, d.steps, CLOCKED, NOW)).toMatchObject({ steps: 0, actions: 0, drift: [], there: d.steps.length });
    const half = new InMemory(v7), n = Math.floor(d.steps.length / 2);
    write(half, d.steps.slice(0, n), CLOCKED, NOW);
    expect(write(half, d.steps, CLOCKED, NOW)).toMatchObject({ there: n, steps: d.steps.length - n });
    expect(compareNew(d.steps, half).differences).toEqual([]);
  });
});

describe("C3 the comparison finds each kind of difference", () => {
  test("C3 missing, changed and extra are named with their fields", () => {
    const less = { ...s.memory, objects: s.memory.objects.filter((o) => o.key !== "R-OPEN") }, other = { ...s.memory, objects: s.memory.objects.map((o) => (o.key === "R-OPEN" ? { ...o, props: { ...o.props, text: "Bring the ruler" } } : o)) };
    expect(compareOld(less, t, KEYS).differences).toEqual([{ what: "extra", type: "reminder", key: "R-OPEN", fields: [] }]);
    expect(compareOld(other, t, KEYS).differences).toEqual([{ what: "changed", type: "reminder", key: "R-OPEN", fields: ["text"] }]);
    expect(compareOld(s.memory, new InMemory(v7), KEYS).differences.length).toBe(OLD.length);
    expect(compareNew(d.steps, t).differences).toEqual([]);
    expect(compareNew(d.steps.filter((x) => x.makes[0]!.type !== "paper" && x.makes[1]?.type !== "paper"), t).differences.map((x) => x.what)).toContain("extra");
  });
});

describe("C4 no guess becomes a fact", () => {
  test("C4 only what he confirmed is closed (C19): the other sentences close nothing", () => {
    expect(open(t)).toEqual(OPEN);
  });
  test("C4 no effect and no verdict is made but what he confirmed (C17); what was read is an observation with its source", () => {
    for (const type of ["section_verdict", "next_step", "effect", "effect_gate", "answer_mark", "text_version", "outcome"]) expect(of(type)).toEqual([]);
    expect(of("section_state").every((o) => o.props.state === "open")).toBe(true);
    const mine = of("observation").filter((o) => o.props.tool === TOOL);
    expect(mine.length).toBe(2);
    expect(mine.every((o) => Boolean(o.props.record_id) && o.props.kind === "other")).toBe(true);
  });
  test("C4 a day that is only the day of the reading is `unknown`; its wrong answers stand open since the day they were read", () => {
    expect(sat(TEST.undated)).toMatchObject({ date_state: "unknown", grading: "graded", items_wrong: 1 }); expect(sat(TEST.undated)).not.toHaveProperty("wrong_unlisted");
    expect(answer(TEST.undated, 1)).toMatchObject({ result: "wrong", state: "open", opened_on: "2027-01-10" });
  });
  test("C4 a test without the number of its wrong answers is counted and not entered; 100 points mean none", () => {
    expect(of("sitting").some((o) => o.key === `lms:${TEST.uncounted}`)).toBe(false);
    expect(of("sitting").find((o) => o.key === `lms:${TEST.chapter}`)!.props).toMatchObject({ items_wrong: 0, kind: "lms_unit_test", section: { native_key: "ZZ05|10" } });
  });
  test("C4 a written answer waits for his mark, also when his final score is under that of the LMS: nothing says which one was wrong", () => {
    expect(of("attempt_item").find((o) => o.key === `lms:${TEST.written}|3`)!.props).toMatchObject({ result: "unread", grading: "ungraded" });
    expect(of("sitting").find((o) => o.key === `lms:${TEST.final}`)!.props).toMatchObject({ grading: "ungraded", lms_points: "90", final_points: "80" });
    expect(answer(TEST.final, 3)).toMatchObject({ result: "unread", grading: "ungraded", state: "open" });
  });
  test("C4 a written answer without a day waits all the same, since the day it was read; a number without an item stands without one", () => {
    expect(sat(TEST.blank)).toMatchObject({ date_state: "unknown", grading: "ungraded", items_wrong: 1 }); expect(sat(TEST.blank)).not.toHaveProperty("wrong_unlisted");
    expect(answer(TEST.blank, 2)).toMatchObject({ result: "unread", grading: "ungraded", opened_on: "2027-01-10" });
    expect(answer(TEST.written, 4)).toMatchObject({ result: "wrong", grading: "graded" }); expect(answer(TEST.written, 4)).not.toHaveProperty("item");
  });
  test("C4 wrong answers that are not entered stay counted, so that no later count and no later reading differs", () => {
    for (const o of of("sitting")) {
      expect([o.key, t.fn("sql_wrong_in_sitting", { sitting: { object_type: "sitting", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: o.key } })]).toEqual([o.key, o.props.items_wrong]);
    }
    expect(sat(TEST.clear)).toMatchObject({ items_wrong: 2, grading: "graded" }); for (const x of [TEST.clear, TEST.similar]) expect(sat(x)).not.toHaveProperty("wrong_unlisted");
  });
  test("C4 a test read without its answers is ungraded, and the next reading of the runner completes it", () => {
    expect(sat(TEST.counted)).toMatchObject({ grading: "ungraded", items_wrong: 2, wrong_unlisted: 2 });
    const read = (testing_no: string, paper_no: string, marks: string): Any => fromResults({ student: V, now: NOW, day: TODAY, name: "Vega 베가", editions: [], daysWithoutGap: false,
      tests: [{ ass_no: "1000", testing_no, paper_no, paper_title: "[학력인증평가] 초4-2 - Vega 베가", taken_date: "2027-01-08", score: 50, item_count: 4, correct_count: 2, items: [...marks].map((m, i) => ({ ordinal: i + 1, lectureKey: `90000000880${i}`, patNo: "900000003001", patName: "별의 수", type: "obj", difficulty: 2, result: m })) }] },
    { find: (type: string, key: string) => t.store.get(type, key), ask: (name: string, args: Record<string, unknown>) => t.fn(name, args) } as Any);
    expect(read(TEST.counted, "900000006108", "OXXO").batches.flatMap((b: Any) => b.actions.map((a: Any) => a.action_type))).toContain("complete_sitting");
    // One whose finished answers stand under his word is known, and nothing of it is written or called another.
    expect(read(TEST.clear, "900000006001", "OXXO")).toEqual({ batches: [], differs: [], left: [] });
  });
  test("C4 his final score names him, the terminal and its own time; a fact of the LMS names nobody", () => {
    expect(sat(TEST.final)).toMatchObject({ teacher: { native_key: TEACHER }, device: "terminal", tapped_at: "2027-01-05T09:20:00Z" });
    for (const k of ["teacher", "device", "tapped_at"]) expect(sat(TEST.dt)).not.toHaveProperty(k);
    expect(of("lesson_decision").every((o) => o.props.device === "terminal" && o.props.tapped_at < NOW)).toBe(true);
  });
  test("C4 the number of the paper stands with each test, and only a second one with it is a later try", () => {
    expect([sat(TEST.half).lms_paper_no, sat(TEST.half).try_state, sat(TEST.again).lms_paper_no, sat(TEST.again).try_state]).toEqual(["900000006002", "unknown", "900000006002", "later"]);
  });
  test("C4 pupils he does not have are not taken from the cache, a pupil who left has no open work", () => {
    expect(s.cache.results.some((r) => r.testing === TEST.stranger)).toBe(false);
    expect(of("enrollment").map((o) => o.props.student.native_key)).toEqual([V]);
  });
});

describe("C6 what the board needs", () => {
  test("C6 the book with today's unit, homework, papers and records are on one board", () => {
    const rows = t.fn("sql_board", { students: [V], today: TODAY, recent: "2027-01-01" }) as BoardRow[], part = (p: string): BoardRow[] => rows.filter((r) => r.part === p);
    expect(part("book").map((r) => [r.about, r.text])).toEqual([["ZZ05", "ZZ05|12"]]);
    expect(part("homework")).toMatchObject([{ day: "2027-01-13", n: 5 }]);
    expect(part("paper").map((r) => [r.label, r.state]).sort()).toEqual([["Similar items B", "printed"], ["Similar items D", "printed"]]);
    expect(part("class")).toMatchObject([{ n: 1, about: TEACHER }]);
    expect(part("item").length).toBe(OPEN.length);
    expect(part("reminder").map((r) => r.key)).toEqual(["R-OPEN"]);
    expect(of("homework")[0]!.props).toMatchObject({ free_days: 5, units: [{ native_key: "ZZ05|12" }] });
    expect(of("lesson_record").every((o) => o.props.state === "on_lms")).toBe(true);
  });
  test("C6 a clinic is entered only when its file says why it was given, and is marked by its test or by his word", () => {
    expect(of("paper").map((o) => [o.props.title, o.props.state, o.props.occasion]).sort()).toEqual([["Similar items A", "marked", "book_or_lesson"], ["Similar items B", "printed", "book_or_lesson"], ["Similar items C", "marked", "book_or_lesson"], ["Similar items D", "printed", "book_or_lesson"]]);
    const paper = (title: string): Any => of("paper").find((o) => o.props.title === title)!.props;
    // Each number in its own place, and the section that the tests behind a clinic share.
    expect(paper("Similar items A")).toMatchObject({ clinic_attempt: ATTEMPT[0], section: { native_key: "ZZ05|12|2" }, pupils: [] }); expect(paper("Similar items A")).not.toHaveProperty("lms_paper_no");
    expect(paper("Similar items B")).toMatchObject({ lms_paper_no: SAVED }); expect(paper("Similar items B")).not.toHaveProperty("clinic_attempt");
    expect(d.left.get("attempt of `edu-ops` behind a clinic that several of them made (a paper holds one)")).toBe(2);
    expect(d.left.get("clinic on paper whose occasion nothing says")).toBe(1);
    expect(d.left.get("printed sheet without a file of its items (server_dt)")).toBe(1);
  });
  /** Clinic B with a test on its number: what stands of the paper, and whether the test names it. */
  const withTest = (marks: string, change: (x: Sources) => Sources = (x) => x, more: Any = {}): Any => {
      const r = s.cache.results.find((x) => x.testing === TEST.written)!, on = { ...r, testing: "900000005099", paper: SAVED, items: marks.length, ...more }, answers = [...marks].map((m, i) => ({ pupil: VEGA, testing: on.testing, number: i + 1, item: "", type: "", typeName: "", form: m === "w" ? "des" : "obj", difficulty: null, right: m !== "X", outer: "", points: null }));
      const x = new InMemory(v7); write(x, derive(change({ ...s, cache: { ...s.cache, results: [...s.cache.results, on], answers: [...s.cache.answers, ...answers] } }), KEYS, TODAY).steps, CLOCKED, NOW);
      const paper = x.all("paper").find((o) => o.props["title"] === "Similar items B")!;
      return [paper.props["state"], paper.props["marked_why"], (x.all("sitting").find((o) => o.key === "lms:900000005099")!.props["paper"] as Any)?.native_key === paper.key];
    };
  test("C6 the test on the number of a clinic names it and marks it, but not while a written answer waits for his mark", () => {
    expect([withTest("OXO"), withTest("OXw")]).toEqual([["marked", undefined, true], ["printed", undefined, true]]);
    // On the engine too (C16): a clinic of its own test, and another one made from that test, whose file comes first.
    const c = of("paper").find((o) => o.props.title === "Similar items C")!;
    expect(c.props).toMatchObject({ state: "marked", lms_paper_no: WORKED }); expect(c.props).not.toHaveProperty("marked_why");
    expect(sat(TEST.own).paper.native_key).toBe(c.key); expect(of("sitting").filter((o) => "paper" in o.props).length).toBe(1);
  });
  test("C6 a test names no paper where that is not certain: the number stands on two papers, or the test is older than the paper", () => {
    const twice = (x: Sources): Sources => ({ ...x, days: { ...x.days, papers: [...x.days.papers, ...x.days.papers.filter((p) => p.paperNo === SAVED).map((p) => ({ ...p, file: "20270106/again", printed: false }))] } });
    expect(withTest("OXO", twice)).toEqual(["marked", "test_on_lms", false]); expect(withTest("OXw", twice)).toEqual(["printed", undefined, false]);
    expect(withTest("OXO", undefined, { taken: "2027-01-05" })).toEqual(["printed", undefined, false]);
    // A clinic that is said to be made from its own test.
    const own = (x: Sources): Sources => ({ ...x, days: { ...x.days, papers: x.days.papers.map((p) => (p.paperNo === SAVED ? { ...p, sources: ["900000005099"] } : p)) } });
    expect(withTest("OXO", own)).toEqual(["marked", "test_on_lms", false]);
  });
  test("C6 a clinic that he confirmed as finished is called marked by the old record, with who, where and its day", () => {
    expect(of("paper").find((o) => o.props.title === "Similar items A")!.props).toMatchObject({ state: "marked", marked_why: "old_record", marked_by: { native_key: TEACHER }, marked_device: "terminal", marked_at: "2027-01-06T00:00:00Z" });
    expect(d.steps.flatMap((x) => x.actions).filter((a) => a.action_type === "call_marked").length).toBe(1);
  });
  test("C6 a book has the key and the content that the runner would give it, and only a section has a state, also one whose answers he confirmed", () => {
    const made = [...d.editions.values()].flatMap((e) => bookActions(e, () => false)).map((a) => (a.parameters["this"] as Any).native_key as string);
    expect(["book", "book_edition", "book_unit"].flatMap((x) => of(x).map((o) => o.key)).sort()).toEqual([...new Set(made)].sort());
    expect(of("section_state").map((o) => o.key).sort()).toEqual([`${V}|ZZ05|11|2`, `${V}|ZZ05|11|3`, `${V}|ZZ05|12|2`, `${V}|ZZ05|12|3`, `${V}|ZZ05|12|5`]);
  });
  test("C6 the number of items is counted only when each line names one", () => {
    expect(countItems("- 2027-01-13까지\n- 유형다지기 5문항\n- 클리닉 3문항")).toBe(8);
    for (const text of ["- 4-2 풀이", "- 20문항 중 남은 문항과 유사 30문항", "- 남은 5문항"]) expect(countItems(text)).toBe(null);
  });
  test("C6 the board of a past day holds only what was known that morning", () => {
    const at = new Date("2027-01-05T00:00:00+09:00"), before = readMemory(join(dir, "academy_memory.sqlite"), at);
    expect(before.objects.find((o) => o.key === "R-CLOSED")!.props["status"]).toBe("open");
    expect(readMemory(join(dir, "academy_memory.sqlite"), new Date("2028-01-01")).objects.find((o) => o.key === "R-CLOSED")!.props).toEqual(OLD.find((o) => o.key === "R-CLOSED")!.props);
    const x = new InMemory(v7); write(x, derive(asOf(s, "2027-01-05", before), KEYS, "2027-01-05").steps, CLOCKED, NOW);
    expect(open(x)).toEqual([`${TEST.similar}:3`]);
    expect(boardsOn(s, KEYS, "2027-01-06", v7)).toContain("### Vega 베가");
  });
});

describe("C7 the way back", () => {
  test("C7 the old store comes back under the old words, without what the copy added", () => {
    const back = new InMemory(v6); writeOld(t, back, NOW);
    expect(compareOld(readMemory(join(dir, "academy_memory.sqlite")), back, {}).differences).toEqual([]);
    expect(oldPart(t).objects.length).toBe(OLD.length);
  });
  test("C7 a record becomes notes in the form of `edu-ops dailyrecord`, and one with a line that would be lost becomes text", async () => {
    // By a name in a variable: the parser of today is run here, and its package keeps its own type rules.
    const today = "../../../academy-workbench/tools/edu-ops/src/dailyrecord-rules.ts", { parseTeacherNotes } = await import(today) as { parseTeacherNotes: (raw: string) => Any };
    const last = of("lesson_record").find((o) => o.key.endsWith("2027-01-06"))!.props, { text, plain } = notesOf(last), notes = parseTeacherNotes(text);
    expect([plain, notes.problems]).toEqual([false, []]);
    expect([notes.text.progress.join("\n"), notes.text.homework.join("\n"), notes.codes]).toEqual([last.progress, last.homework, { attendance: "Y", dailyTestAssessment: "5" }]);
    expect(notes.replace.progress && notes.only.progress).toBe(true);
    for (const line of ["# 3 is hard", "[homework] x"]) { const x = notesOf({ progress: `- a\n${line}` }); expect([x.plain, x.text.includes(line)]).toEqual([true, true]); }
    expect(NOTES_HEAD.test("[progress]")).toBe(true); expect(notesOf({}).plain).toBe(true);
  });
  test("C7 the open work can be read without the store", () => {
    const w = openWork(t).find((x) => x.pupil === "vega-star")!;
    expect(w.sections.flatMap((x) => x.items).length).toBe(OPEN.length);
    expect([w.homework.length, w.papers.length - 1, w.books[0]!.unit.includes("어두운 별")]).toEqual([1, 1, true]);
  });
});

describe("C8 nothing is lost between the old store and the list of what it cannot hold", () => {
  test("C8 each row stands in one of the two", () => {
    const back = new InMemory(v6); writeOld(t, back, NOW);
    const types = Object.keys(v7.object_types), left = leftOver(t, types, wordsBack(t), null), rows = (x: InMemory, names: string[]): number => names.reduce((n, k) => n + x.all(k).length, 0);
    expect(rows(back, Object.keys(v6.object_types)) + left.rows.length).toBe(rows(t, types));
    expect(Object.values(left.counts).reduce((n, x) => n + x.all, 0)).toBe(left.rows.length);
  });
});

// ---- What was finished before stays so --------------------------------------------------------------------------
describe("C17 the next reading of the LMS opens nothing that he confirmed as finished", () => {
  /** All that the LMS has of the pupil, as the runner reads it, laid over a store that was just copied. */
  function readAgain(x: Sources): { before: InMemory; after: InMemory; made: Derived } {
    const made = derive(x, KEYS, TODAY), [before, after] = [new InMemory(v7), new InMemory(v7)];
    for (const m of [before, after]) write(m, made.steps, CLOCKED, NOW);
    const answers = Map.groupBy(x.cache.answers.filter((a) => a.pupil === VEGA), (a) => a.testing);
    const tests = x.cache.results.filter((r) => r.pupil === VEGA).map((r): TestRow => ({ ass_no: r.assNo, testing_no: r.testing, paper_no: r.paper, paper_title: r.title, taken_date: r.taken, score: r.score, item_count: r.items, correct_count: r.correct,
      items: (answers.get(r.testing) ?? []).map((a) => ({ ordinal: a.number, lectureKey: a.item, patNo: a.type, patName: a.typeName, type: a.form, difficulty: a.difficulty, result: a.right ? "O" : "X" })) }));
    const read = fromResults({ student: V, now: NOW, day: TODAY, name: "Vega 베가", editions: [...made.editions.values()], daysWithoutGap: false, tests }, { find: (type, key) => after.store.get(type, key), ask: (name, args) => after.fn(name, args) });
    for (const b of read.batches) expect(after.batch(b, NOW)).toMatchObject({ ok: true });
    expect(read.differs).toEqual([]);
    return { before, after, made };
  }
  const NO = "900000005020", isOpen = (x: InMemory, testing: string): number[] => open(x).filter((k) => k.startsWith(`${testing}:`)).map((k) => Number(k.split(":")[1]));
  /** Another test, of which he confirmed that `numbers` are finished. Its marks as in `invented/sources.ts`. */
  const also = (marks: string, numbers: number[]): Sources => {
    const r = { ...s.cache.results.find((x) => x.testing === TEST.written)!, testing: NO, assNo: "1001", paper: "900000006110", title: "[단원평가] 먼 별 - Vega 베가", taken: "2027-01-07", items: marks.length, correct: null, score: 50 }, words = "- 단원평가(#8ZZZZ) 오답 2·3번 풀이 완료";
    const answers = [...marks].map((m, i) => ({ pupil: VEGA, testing: NO, number: i + 1, item: `90000000900${i}`, type: "900000003001", typeName: "별의 수", form: m === "w" ? "des" : "obj", difficulty: 2, right: m !== "X", outer: "", points: null }));
    const at = (m: string): number[] => [...marks].flatMap((x, i) => (x === m ? [i + 1] : []));
    return { ...s, readings: [...READINGS, { place: "vega-star|2027-01-08|record|1", text: digest(words), provenance: "teacher_confirmed", means: [{ test: NO, facts: factsOf({ title: "[단원평가] 먼 별", day: "2027-01-07", points: 50, final: null, wrong: at("X"), written: at("w") }), numbers }] }], cache: { ...s.cache, results: [...s.cache.results, r], answers: [...s.cache.answers, ...answers], records: [...s.cache.records, { ...s.cache.records[0]!, day: "2027-01-08", progress: words, homework: "" }], paperOfCode: new Map([["8ZZZZ", "900000006110"]]) } };
  };
  test("C17 a finished wrong answer beside a written one that waits: closed by his word on the record, and read again nothing changes", () => {
    const { after } = readAgain(s), a = answer(TEST.dt, 2);
    expect(isOpen(after, TEST.dt)).toEqual([3, 4]); expect(after.all("sitting").find((o) => o.key === `lms:${TEST.dt}`)!.props).toEqual(sat(TEST.dt));
    expect(sat(TEST.dt)).toMatchObject({ items_wrong: 2, grading: "ungraded" }); expect(sat(TEST.dt)).not.toHaveProperty("wrong_unlisted");
    // No record says that he saw it solved again, so it is not `done`; the words of the record stand with it.
    expect(a).toMatchObject({ result: "wrong", state: "checked_on_paper", grading: "graded" });
    expect(of("lesson_decision").find((o) => o.key === a.decision.native_key)!.props).toMatchObject({ kind: "judge_item", choice: "checked_on_paper", teacher: { native_key: TEACHER }, device: "terminal", tapped_at: "2027-01-06T00:00:00Z", proposal_by: "nobody", seen: [{ what: "the record", value: "- 가우스 5-1-2, 4-2 어두운 별 DailyTest 기본 50점, 오답 2번 풀이 완료", key: `${V}|2027-01-06` }] });
    expect(of("item_verdict").map((o) => [o.props.attempt_item.native_key.slice(4), o.props.verdict, o.props.solved_again]).sort()).toEqual([[`${TEST.clear}|2`, "checked_on_paper", false], [`${TEST.clear}|3`, "checked_on_paper", false], [`${TEST.half}|1`, "checked_on_paper", false], [`${TEST.dt}|2`, "checked_on_paper", false]].sort());
  });
  test("C17 none of the tests of which a record speaks comes back, whatever the book", () => {
    const { before, after } = readAgain(s), came = open(after).filter((k) => !open(before).includes(k));
    expect(came).toEqual([]); expect(isOpen(after, TEST.clear)).toEqual([]);
  });
  test("C17 in a test that is none of his books only the number that he confirmed is closed, and a written one waits for his mark", () => {
    const { before, after, made } = readAgain(also("OXwwX", [2]));
    expect([isOpen(before, NO), isOpen(after, NO), made.refused]).toEqual([[3, 4, 5], [3, 4, 5], []]);
    expect(after.all("sitting").find((o) => o.key === `lms:${NO}`)!.props).toMatchObject({ items_wrong: 2, grading: "ungraded" });
    expect(after.fn("sql_unmarked_in_sitting", { sitting: { object_type: "sitting", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: `lms:${NO}` } })).toBe(2);
    expect(made.steps.flatMap((x) => x.actions).filter((a) => a.action_type === "judge_item").length).toBe(5);
  });
  test("C17 a pupil who left has the same open answers as before, and a reading after the return changes none", () => {
    const { before, after } = readAgain({ ...s, memory: { ...s.memory, objects: s.memory.objects.map((o) => (o.key === "vega-star" ? { ...o, props: { ...o.props, status: "archived" } } : o)) } });
    expect(open(before)).toEqual(OPEN); expect(open(after)).toEqual(OPEN);
  });
});

// ---- What the installation needs ---------------------------------------------------------------------------
/** A directory for one test, with a root of a host of its own in it. */
const host = (name: string): string => { const root = join(dir, name); for (const x of [...LIVE, "/var/lib/gang-a/install"]) mkdirSync(join(root, x), { recursive: true }); return root; };
const under = <T>(root: string, f: () => T): T => { process.env["GANG_A_ROOT"] = root; try { return f(); } finally { delete process.env["GANG_A_ROOT"]; } };
/** What the command prints. */
function said(f: () => number): { code: number; lines: string[] } {
  const lines: string[] = [], real = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((x: string) => { lines.push(...String(x).split("\n").filter(Boolean)); return true; }) as typeof process.stdout.write;
  try { return { code: f(), lines }; } finally { process.stdout.write = real; }
}
const here = !Engine.here(), LONG = 60_000, COMMIT = "1".repeat(40), WORD = ["--provenance=act-rq-900000000000000000000000000000ff", `--commit=${COMMIT}`];
const from = (): string[] => [`--from=${at.from}`, `--days=${at.days}`];

describe("C10 the live places are refused by name and through links, the place of the installation is not", () => {
  test("C10 each of the six, as source, output and list, in each command", () => {
    const root = host("c10");
    symlinkSync(join(root, "etc"), join(root, "to-etc")); symlinkSync(join(root, "var/lib/gang-a"), join(root, "to-gang-a")); symlinkSync(join(root, "nowhere"), join(root, "to-nowhere"));
    under(root, () => {
      for (const place of [...LIVE.map((x) => join(root, x)), join(root, "to-etc"), join(root, "to-gang-a/runner"), join(root, "to-gang-a/install/../service"), ...LIVE]) {
        for (const argv of [["make", ...from(), ...WORD], ["compare", ...from()], ["back"]]) expect([place, refusal(() => main(...argv, `--out=${place}/deep/er`))]).toEqual([place, "live_store_refused"]);
        for (const n of ["from", "days"]) for (const c of ["make", "compare"]) expect([place, n, refusal(() => main(c, ...from(), `--${n}=${place}`, `--out=${dir}/c10-out`, ...WORD))]).toEqual([place, n, "live_store_refused"]);
        expect(refusal(() => main("back", `--store=${place}`, `--out=${dir}/c10-out`))).toBe("live_store_refused");
        expect(refusal(() => main("back", `--out=${dir}/c10-out`, `--pupils=${place}/pupils.json`))).toBe("live_store_refused");
      }
      // Above a live place the rights of the directory would be changed, and a link to nowhere may lead anywhere tomorrow.
      expect(refusal(() => outside(join(root, "var/lib")))).toBe("live_store_refused"); expect(refusal(() => outside(join(root, "to-nowhere/x")))).toBe("link_broken");
      expect(outside(join(root, "to-gang-a/install/x"))).toBe(join(root, "to-gang-a/install/x"));
    });
    expect(readdirSync(join(root, "etc"))).toEqual([]);
    // The database of this host has the name that the engine asks for; its socket is no target.
    for (const x of ["/run/postgresql", "/var/run/postgresql", "/run"]) expect(refusal(() => throwAway(x))).toBe("live_store_refused");
  });
  test.skipIf(here)("C10 below /var/lib/gang-a/install a store is made, and C11 it names the word and the commit", () => {
    const root = host("c10-made"), out = join(root, "var/lib/gang-a/install/store-1");
    under(root, () => {
      expect(refusal(() => main("make", ...from(), `--out=${out}`))).toBe("provenance_missing");
      for (const half of [[WORD[0]!], [WORD[1]!], [WORD[0]!, "--commit=main"]]) expect(refusal(() => main("make", ...from(), `--out=${out}`, ...half))).toBe("provenance_missing");
      expect(existsSync(out)).toBe(false);
      expect(said(() => main("make", ...from(), `--out=${out}`, ...WORD)).code).toBe(0);
      expect(said(() => main("compare", ...from(), `--out=${out}`)).code).toBe(0);
      expect(refusal(() => main("make", ...from(), `--out=${out}`, WORD[1]!, "--provenance=another"))).toBe("provenance_differs");
    });
    expect(readdirSync(join(out, "sqlite")).filter((x) => /-(wal|shm|journal)$/.test(x))).toEqual([]);
    const db = new Database(join(out, "sqlite", "academy_memory.sqlite"));
    expect(db.query("SELECT version, source_commit, source_repository, request FROM schema_installs").all()).toEqual([{ version: 7, source_commit: COMMIT, source_repository: "park-kyungchan/academy-tools", request: "act-rq-900000000000000000000000000000ff" }]);
    // R56: for what has no place of its own the log says who and where; what the copy put together is not his.
    const by = (type: string): unknown => { const r = db.query("SELECT DISTINCT json_extract(actor,'$.agent') AS agent, json_extract(actor,'$.session') AS session FROM action_log WHERE action_type = ?").all(type); return r; };
    expect(by("open_reminder")).toEqual([{ agent: TEACHER, session: "terminal" }]); expect(by("prepare_counseling")).toEqual([{ agent: TEACHER, session: "terminal" }]); expect(by("read_sitting")).toEqual([{ agent: "gang-a.copy", session: "terminal" }]);
    db.close();
    // A store that another schema made is never written into.
    writeFileSync(join(out, "sqlite", "made.json"), JSON.stringify({ schema: "another", provenance: null }));
    under(root, () => expect(refusal(() => main("make", ...from(), `--out=${out}`, ...WORD))).toBe("store_of_other_schema"));
  }, LONG);
});

describe("C12 one list of old words and keys", () => {
  test("C12 it only grows, gives no word another key, and a cut while it is written leaves the old one", () => {
    const file = join(dir, "c12.json"), first = pupilKeys(s.memory, file), more = { ...s.memory, objects: [...s.memory.objects, { type: "student", key: "deneb-star", props: {} }] };
    expect(Object.keys(first).sort()).toEqual(["mira-star", "vega-star"]);
    const before = readFileSync(file, "utf8");
    expect(refusal(() => grow(file, { "deneb-star": "p-dddddddddd" }, () => { throw new Error("cut"); }))).toContain("cut");
    expect([readFileSync(file, "utf8"), existsSync(`${file}.new`)]).toEqual([before, true]);
    writeFileSync(`${file}.new`, "{ half");
    const next = pupilKeys(more, file);
    expect(next).toMatchObject(first); expect(Object.keys(readList(file)).length).toBe(3);
    expect(refusal(() => grow(file, { "vega-star": "p-eeeeeeeeee" }))).toBe("pupil_key_differs"); expect(refusal(() => grow(file, { "rigel-star": first["vega-star"]! }))).toBe("pupil_key_differs");
    expect(readList(file)).toEqual(next);
    writeWhole(file, "{ half"); expect(refusal(() => pupilKeys(s.memory, file))).toBe("pupil_keys_broken"); expect(readFileSync(file, "utf8")).toBe("{ half");
    expect(refusal(() => pupilsKnown(s.memory, join(dir, "no-list.json")))).toBe("pupil_without_key");
  });
  test.skipIf(here)("C12 two runs with two outputs and one list give the same keys", () => {
    const list = join(dir, "c12-both.json"), keys = [1, 2].map((n) => { const out = join(dir, `c12-${n}`); expect(said(() => main("make", ...from(), `--out=${out}`, `--pupils=${list}`)).code).toBe(0); expect(existsSync(join(out, "pupils.json"))).toBe(false); return new Engine(join(out, "sqlite")).all("student").map((o) => o.key); });
    expect(keys[0]).toEqual(keys[1]!); expect(keys[0]!.sort()).toEqual(Object.values(readList(list)).sort());
  }, LONG);
});

describe.skipIf(here)("C13 to C15 the way back from a store that others have written in", () => {
  const list = join(dir, "after.json"), store = join(dir, "after", "sqlite"), sum = (o: Record<string, number>): number => Object.values(o).reduce((n, x) => n + x, 0);
  const read = (out: string, name: string): Any => JSON.parse(readFileSync(join(out, "back", name), "utf8"));
  /** The store as the installation hands it over: a file alone, not in WAL mode. */
  const copyOf = (name: string, change?: (db: Database) => void): string => {
    const to = join(dir, name); mkdirSync(to); writeFileSync(join(to, "academy_memory.sqlite"), readFileSync(join(store, "academy_memory.sqlite")));
    const db = new Database(join(to, "academy_memory.sqlite")); change?.(db); db.query("PRAGMA journal_mode=DELETE").get(); db.close(); return to;
  };
  beforeAll(() => {
    said(() => main("make", ...from(), `--out=${join(dir, "after")}`, `--pupils=${list}`)); goOn(new Engine(store), readList(list)["vega-star"]!);
    const db = new Database(join(store, "academy_memory.sqlite")); db.query("PRAGMA wal_checkpoint(TRUNCATE)").get(); db.close();
  }, LONG);
  test("C13 ten presses and two notes later every row of the first store is there; new ones are counted by type", () => {
    for (const first of [[], [`--from=${at.from}`]]) {
      const given = copyOf(`c13-${first.length}`), was = readFileSync(join(given, "academy_memory.sqlite")), out = join(dir, `c13-out-${first.length}`), r = said(() => main("back", `--store=${given}`, `--out=${out}`, `--pupils=${list}`, ...first)), d = read(out, "differences.json");
      expect([r.code, d.differences]).toEqual([0, []]);
      expect(d.added).toMatchObject({ lesson_note: 1, student: 1, reminder: 1, lesson_record: 3, lesson_decision: 3, effect: 1, effect_gate: 1, lesson_step: 1 });
      expect(d.changed).toEqual({ attempt_item: 1, lesson_note: 1, section_state: 1 });
      // The given file is only read.
      expect(readFileSync(join(given, "academy_memory.sqlite")).equals(was)).toBe(true); expect(readdirSync(given)).toEqual(["academy_memory.sqlite"]);
    }
  }, LONG);
  test("C13 a row taken out, changed or put in by hand is named, whoever wrote it, and what can be written is written all the same", () => {
    const cases: [string, string, string, string, (db: Database) => void][] = [
      ["out", "missing", "reminder", "R-OPEN", (db) => db.run("DELETE FROM heads WHERE key = 'R-OPEN'")],
      ["later", "missing", "reminder", "n-tap-remind", (db) => db.run("DELETE FROM heads WHERE key = 'n-tap-remind'")],
      ["other", "changed", "reminder", "R-OPEN", (db) => db.run("UPDATE heads SET fields = json_set(fields, '$.text.value', 'x') WHERE key = 'R-OPEN'")],
      ["in", "extra", "reminder", "R-HAND", (db) => { db.run("PRAGMA foreign_keys = OFF"); db.run("INSERT INTO heads SELECT type, 'R-HAND', fields, revision, sequence + 100000, scope, retracted FROM heads WHERE key = 'R-OPEN'"); }],
    ];
    for (const [name, what, type, key, change] of cases) {
      const out = join(dir, `c13-out-${name}`), r = said(() => main("back", `--store=${copyOf(`c13-${name}`, change)}`, `--out=${out}`, `--pupils=${list}`));
      expect([name, r.code]).toEqual([name, 1]); expect(read(out, "differences.json").differences).toMatchObject([{ what, type, key }]);
      expect(r.lines.join(" ")).not.toContain(key); expect(read(out, "open-work.json").length).toBe(3);
    }
  }, LONG);
  test("C14 every record that is not on the LMS, what is on its way, his verdicts and the open work", () => {
    const out = join(dir, "c14"), r = said(() => main("back", `--store=${copyOf("c14-in")}`, `--out=${out}`, `--pupils=${list}`, "--since=2000-01-01T00:00:00Z"));
    expect([r.code, JSON.parse(r.lines.at(-1)!)]).toMatchObject([0, { records: 2, texts: 1, effects: 1, verdicts: 2, differences: 0 }]);
    // The day nine days ago too, and none that stands on the LMS.
    expect(readdirSync(join(out, "back", "notes")).sort()).toEqual(["vega-star-2027-01-02.notes", "vega-star-2027-01-08.notes", "vega-star-2027-01-11.txt"]);
    expect(readFileSync(join(out, "back", "notes", "vega-star-2027-01-11.txt"), "utf8")).toContain("# a heading by mistake\n- 4-2");
    expect(read(out, "effects.json")).toEqual([{ kind: "daily_record", pupil: "vega-star", day: "2027-01-08", state: "uncertain", pressed: PRESSED, thing: "" }]);
    expect(read(out, "verdicts.json")).toMatchObject([{ what: "section", verdict: "open" }, { what: "answer", verdict: "done", reason: REASON, corrected: false }]);
    expect(read(out, "open-work.json").map((x: Any) => x.pupil).sort()).toEqual(["mira-star", NEW_PUPIL, "vega-star"]); expect(existsSync(join(out, "back", "academy"))).toBe(false);
    expect(readList(list)[NEW_PUPIL]).toBe(NEW_PUPIL);
    for (const word of [V, "vega", "베가", NEW_PUPIL, VEGA]) expect(r.lines.join(" ")).not.toContain(word);
    // Later than all of them: none; and a second run takes the place of the first.
    expect(JSON.parse(said(() => main("back", `--store=${join(dir, "c14-in")}`, `--out=${out}`, `--pupils=${list}`, "--since=2099-01-01T00:00:00Z")).lines.at(-1)!).verdicts).toBe(0);
    expect(refusal(() => main("back", `--store=${store}`, `--out=${out}`, "--since=yesterday"))).toBe("option_wrong");
    mkdirSync(join(dir, "c14-his", "back"), { recursive: true }); expect(refusal(() => main("back", `--store=${store}`, `--out=${dir}/c14-his`))).toBe("not_mine_to_replace");
  }, LONG);
  test("C15 the store of version 6 is whole, alone, opens in the engine, and holds what came since; the rest is counted and listed", () => {
    const out = join(dir, "c15"), r = said(() => main("back", `--store=${copyOf("c15-in")}`, `--out=${out}`, `--pupils=${list}`, "--version-6")), academy = join(out, "back", "academy"), last = JSON.parse(r.lines.at(-1)!), left = read(out, "left.json");
    expect([r.code, existsSync(join(academy, "academy_memory.sqlite-wal")), existsSync(join(academy, "academy_memory.sqlite-shm"))]).toEqual([0, false, false]);
    const six = new Engine(academy);
    expect(six.all("student").map((o) => o.key).sort()).toEqual(["mira-star", NEW_PUPIL, "vega-star"]);
    expect(six.all("lesson_note").map((o) => o.props["text"])).toEqual(["Written anew.", "Came late."]); expect(six.all("observation").every((o) => o.props["tool"] !== TOOL)).toBe(true);
    expect([left.rows.length, sum(Object.fromEntries(Object.entries(left.counts as Record<string, Any>).map(([k, x]) => [k, x.all])))]).toEqual([last.left, last.left]);
    expect(left.counts.lesson_decision.since).toBe(3); expect(last.left_since).toBe(left.rows.filter((x: Any) => x.since).length); expect(left.rows.find((x: Any) => x.key === "s-tap-step")).toMatchObject({ pupil: "vega-star", since: true });
    // And a later copy of that store gives the pupils the keys they had.
    expect(pupilKeys(readMemory(join(academy, "academy_memory.sqlite")), list)).toEqual(readList(list));
  }, LONG);
});

test("C1 the sources are not changed by a reading", () => {
  const db = new Database(join(dir, "academy_memory.sqlite"), { readonly: true });
  expect((db.query("SELECT count(*) AS n FROM heads").get() as { n: number }).n).toBe(OLD.length);
  db.close(); expect(existsSync(join(dir, "academy_memory.sqlite-wal"))).toBe(false);
});
