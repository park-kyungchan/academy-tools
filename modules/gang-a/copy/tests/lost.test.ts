/**
 * C25 to C29: what he is asked about a book, why a test is missing, and how no answer of his is lost or overruled between two copies
 * (`specs/gang-a/copy.md`, B7, B20, B22, B28, B29).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chapterIn, unitsIn } from "../books.ts";
import { compareNew } from "../compare.ts";
import { CLOCKED, type Sources } from "../derive.ts";
import { books, READINGS, TEST, TODAY, writeAll } from "../invented/sources.ts";
import type { Question, Reading } from "../questions.ts";
import { main as command } from "../run.ts";
import { Engine, write } from "../store.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import type { Edition } from "../../contract/store/books.ts";
import { BOOK, items, NO_PLACE, NOW, readAgain, SECTION, sourcesIn, stands, V, walk, type Walk } from "./walk.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
const dir = mkdtempSync(join(tmpdir(), "gang-a-lost-")), none = !Engine.here(), LONG = 60_000;
let s: Sources;
beforeAll(() => { s = sourcesIn(dir).s; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const main = (...argv: string[]): number => command(argv, { books: books(), today: TODAY });
const quietly = (f: () => number): number => { const real = process.stdout.write; process.stdout.write = (() => true) as typeof process.stdout.write; try { return f(); } finally { process.stdout.write = real; } };
const refusal = (f: () => unknown): string => { try { quietly(() => { f(); return 0; }); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };
const T = (i: number): string => `90000000510${i}`, line = (...lines: string[]): string[] => lines.map((l) => `- ${BOOK}, ${l}`), json = (file: string): Any => JSON.parse(readFileSync(file, "utf8"));
const asked = (w: Walk): Question[] => stands(walk(s, w)).d.questions.filter((q) => q.of !== "note");
const tests = (q: Question | undefined): string[] => (q?.candidates ?? []).map((c) => ("test" in c ? c.test : c.clinic));
const HALF = { title: "[유형다지기] [가우스] 4-1 밝은 별 - Vega 베가", assNo: "1002", paper: "900000006002", marks: "OXOO" }, OPEN = { ...SECTION, marks: "OXOO" };

describe("C25 a book of which nothing was said", () => {
  const w: Walk = { silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }, { ...HALF, taken: "2026-12-08", marks: "OXwO" }], lines: line("4-2 유형다지기") };
  const place = "vega-star|ZZ05|book", said = (x: Sources, means: Reading["means"], text = stands(x).d.books.find((b) => b.place === place)!.text): Sources => ({ ...x, readings: [{ place, text, means, provenance: "teacher_confirmed" }] });
  test("C25 stands once in the list, with its pupil, the last day it was named and what is open of it, and is not on the board", () => {
    const x = stands(walk(s, w));
    // The other book of the invented class was never named, and nothing of it is open.
    expect(x.d.books).toMatchObject([{ place, pupil: "vega-star", name: "Vega 베가", day: "2026-12-10", registered: "2026-12-01", open: 3, written: 1, tests: [{ test: T(0), wrong: [2, 3] }, { test: T(1), wrong: [2], written: [3] }] }, { place: "vega-star|ZZ06|book", day: "", open: 0, tests: [] }]);
    expect(x.t.all("student_book")).toEqual([]);
  });
  test("C25 `finished` closes its wrong answers and sections as copied decisions and ends the book; a written answer and its section wait all the same", () => {
    const x = stands(said(walk(s, w), "finished"));
    expect([x.state(0, 2), x.state(0, 3), x.state(1, 2), x.state(1, 3), x.sat(1).grading, x.d.refused]).toEqual(["checked_on_paper", "checked_on_paper", "checked_on_paper", "open", "ungraded", []]);
    expect(x.t.all("section_state").map((o) => [o.key, o.props["state"]]).sort()).toEqual([[`${V}|ZZ05|11|3`, "open"], [`${V}|ZZ05|12|3`, "checked_on_paper"]]);
    expect(x.t.all("student_book").map((o) => [o.key, o.props["state"], o.props["until_on"]])).toEqual([[`${V}|ZZ05`, "finished", "2026-12-10"]]);
    expect(x.t.all("lesson_decision").map((o) => [o.key.startsWith("d-copy-"), o.props["kind"], o.props["copied_day"]]).sort()).toEqual([[true, "judge_item", "2026-12-10"], [true, "judge_item", "2026-12-10"], [true, "judge_item", "2026-12-10"], [true, "judge_section", "2026-12-10"]]);
    expect(x.d.books.map((b) => b.place)).toEqual(["vega-star|ZZ06|book"]); expect(readAgain(x, walk(s, w))).toEqual([]);
  });
  test("C25 `open` puts it on the board and closes nothing, whatever comes later", () => {
    const x = stands(said(walk(s, w), "open", "another digest"));
    expect([x.verdicts, x.state(0, 2), x.t.all("student_book").map((o) => o.props["state"]), x.d.refused]).toEqual([0, "open", ["in_use"], []]);
  });
  test("C25 `finished` is refused as soon as anything of the book is another, or a record names it again, and it means nothing to a sentence", () => {
    const text = stands(walk(s, w)).d.books[0]!.text, why = (x: Sources, means: Reading["means"] = "finished"): Any => { const y = stands(said(x, means, text)); return [y.verdicts, y.t.all("student_book").filter((o) => o.props["state"] === "finished").length, y.d.refused.map((r) => r.why)]; };
    expect(why(walk(s, { ...w, tests: [{ ...w.tests![0], marks: "XXXO" }, w.tests![1]!] }))).toEqual([0, 0, ["book_changed"]]);
    expect(why(walk(s, { ...w, silent: "2026-12-11" }))).toEqual([0, 0, ["book_changed"]]);
    expect(why(walk(s, { ...w, silent: "2027-01-08" }))).toEqual([0, 0, ["book_in_use"]]);
    expect(why(walk(s, w), "nothing")).toEqual([0, 0, ["form"]]);
    const from = walk(s, { tests: [OPEN], lines: line("4-2 유형다지기 오답 완료") }), q = stands(from).d.questions[0]!, x = stands({ ...from, readings: [{ place: q.place, text: q.text, means: "finished", provenance: "teacher_confirmed" }] });
    expect([x.verdicts, x.d.refused.map((r) => r.why), x.d.questions.length]).toEqual([0, ["not_a_book"], 1]);
  });
  test.skipIf(none)("C25 on the engine the same: a finished book with its answers and a section, and nothing beside it", () => {
    const x = said(walk(s, w), "finished"), d = stands(x).d, engine = Engine.open(join(dir, "book-store"), V7_PATH); write(engine, d.steps, CLOCKED, NOW);
    expect(compareNew(d.steps, engine, Object.keys(json(V7_PATH).object_types)).differences).toEqual([]);
    expect(write(engine, d.steps, CLOCKED, NOW)).toMatchObject({ steps: 0, drift: [] });
  }, LONG);
});

describe("C26 the list holds what a name can mean", () => {
  test("C26 a chapter without a kind means each of its tests, and one with a kind only those", () => {
    const all = [OPEN, HALF, { title: "[DT/ZT] 1-4-2 어두운 별 - Vega 베가", assNo: "1005", marks: "OXOO" }, { title: "[대단원총괄평가] [가우스] 4단원 별의 밝기 - Vega 베가", assNo: "1001", paper: "900000006009", marks: "OXOO" }, { ...NO_PLACE, marks: "OXOO" }];
    expect(tests(asked({ tests: all, lines: line("4단원 오답풀이 완료") })[0])).toEqual([0, 1, 2, 3, 4].map(T));
    expect(tests(asked({ tests: all, lines: line("4단원 대단원총괄평가 오답풀이 완료") })[0])).toEqual([T(3)]);
  });
  test("C26 `4-1~2` names both units, `3-5~4-2` runs over the end of a chapter, and a count of items behind a wave is no unit", () => {
    expect(tests(asked({ tests: [HALF, OPEN], lines: line("4-1~2 오답풀이 완료") })[0])).toEqual([T(0), T(1)]);
    const unit = (code: string): Any => ({ key: code, parent: code[0], level: "small", title: code === "4-2" ? "각" : `t${code}`, chapter: code[0], code }), codes = ["3-4", "3-5", "3-6", "4-1", "4-2", "4-3", "5-1", "5-2"];
    const e = (middle: boolean): Edition => ({ code: "Z", id: { brand: "가우스", middle, grade: 1, term: 2, volume: null }, units: [...["3", "4", "5"].map((c) => ({ ...unit(c), level: "large", code: c, title: `chapter ${c}` })), ...codes.map(unit)] }) as Any;
    const read = (text: string, wide = false, middle = true): string => unitsIn(text, e(middle), wide).map((u) => u.code).join(" ");
    expect([read("3-5~4-2 오답"), read("4-1~3 오답"), read("3-4∼6 오답"), read("4-1~3번 오답"), read("4-1 ~ 12쪽"), read("4-2")]).toEqual(["3-5 3-6 4-1 4-2", "4-1 4-2 4-3", "3-4 3-5 3-6", "4-1", "4-1", "4-2"]);
    // Only the list is wide: a subunit without its chapter, by its title where one fits, and each reading of three numbers.
    expect([read("소단원2.각 오답", true), read("소단원2. 별 오답", true), read("소단원2.각 오답"), read("2-5-1, 2-5-2 오답", true), read("2-5-1", false, false)]).toEqual(["4-2", "4-2 5-2", "", "5-1 5-2", "5-1"]);
    const chapters = (text: string): string => chapterIn(text, e(true)).map((u) => u.code).join(" ");
    expect([chapters("3·4·5단원 대단원총괄평가"), chapters("3ㆍ5단원"), chapters("3~5단원"), chapters("3, 4단원"), chapters("3-4단원"), chapters("3-5, 4단원"), chapters("4-2 단원평가")]).toEqual(["3 4 5", "3 5", "3 4 5", "3 4", "4", "4", ""]);
    // The word stands behind each end of the range: "1단원~3단원" is units 1 to 3.
    expect([chapters("3단원~5단원"), chapters("3단원 ∼ 5단원 오답"), chapters("3단원-5단원"), chapters("2-3단원~2-5단원"), chapters("3단원부터 5단원까지"), chapters("3단원, 5단원"), read("3-5단원~4-2단원")]).toEqual(["3 4 5", "3 4 5", "3 4 5", "3 4 5", "3 4 5", "3 5", "3-5 3-6 4-1 4-2"]);
  });
  test("C26 a book that was registered after that day is searched too", () => {
    const from = walk(s, { tests: [OPEN], lines: line("4-2 유형다지기 오답 완료") }), late = { ...from, cache: { ...from.cache, courses: new Map([...from.cache.courses].map(([k, cs]) => [k, cs.map((c) => ({ ...c, registered: "2027-01-09" }))])) } };
    expect(tests(stands(late).d.questions[0])).toEqual([T(0)]);
  });
  test("C26 `끝냄` and `끝남` are asked, a memo is read, and each line that is not asked is counted by its reason", () => {
    const x = stands(walk(s, { tests: [OPEN], lines: line("4-2 유형다지기 오답 끝냄", "4-2 유형다지기 오답 끝남", "4-2 유형다지기 완료", "4-2 유형다지기 풀이"), memo: "4-2 유형다지기 오답 다 풂\n4-2 유형다지기는 완료했음" }));
    expect(x.d.questions.map((q) => [q.place, q.of])).toEqual([["vega-star|2027-01-08|memo|1", "memo"], ["vega-star|2027-01-08|memo|2", "memo"], ["vega-star|2027-01-08|record|1", "record"], ["vega-star|2027-01-08|record|2", "record"]]);
    const counted = (word: string): number => [...x.d.notes].filter(([k]) => k.includes(word)).reduce((n, [, m]) => n + m, 0);
    // The two lines of the invented note speak of finished work too: one names 4-1, the other nothing.
    expect([counted("no word for finished"), counted("neither of wrong answers"), counted("could close nothing open")]).toEqual([1, 1, 2]);
  });
});

describe("C27 why a test that he named is no candidate", () => {
  const why = (w: Walk): string[] => asked(w)[0]!.named.map((x) => `${x.what}${x.day ? ` (${x.day})` : ""}: ${x.why}`);
  test("C27 nothing open, already closed, not in the cache, and no test of this unit; the candidates themselves are not named again", () => {
    expect(why({ tests: [OPEN], lines: line("4-2 유형다지기 오답 완료") })).toEqual([]);
    expect(why({ tests: [OPEN, { ...SECTION, taken: "2027-01-04", marks: "OOOO" }], lines: line("4-2 유형다지기 오답 완료") })).toEqual(["[유형다지기] [가우스] 4-2 어두운 별 (2027-01-04): nothing open"]);
    expect(why({ tests: [OPEN], lines: line("4-1·4-2 유형다지기 오답 완료") })).toEqual(["4-1 밝은 별 유형다지기: no test of this unit"]);
    expect(why({ tests: [OPEN], lines: line("4-2 유형다지기, DailyTest 오답 완료") })).toEqual(["4-2 어두운 별 DailyTest: no test of this unit"]);
    expect(why({ tests: [OPEN], lines: line("4-2 유형다지기 오답, 단원평가 #YYY7K 오답 완료") })).toContain("#YYY7K: not in the cache");
    expect(why({ tests: [OPEN], lines: line("4-2 유형다지기 오답, 학력인증평가 오답 완료") })).toEqual(["학력인증평가: not in the cache"]);
    expect(why({ tests: [OPEN], lines: line("4-2, 4단원 대단원총괄평가 오답 완료") })).toEqual(["4 별의 밝기 대단원총괄평가: no test of this unit"]);
  });
  test("C27 of three clinic papers one is there, and one that is closed says so", () => {
    const sheet = { items: items(3, "similar_of_wrong_item"), sources: [T(0)] };
    expect(why({ tests: [OPEN], papers: [sheet], lines: line("4-2 유사클리닉 3장 완료") })).toEqual(["유사클리닉 3장: not in the cache"]);
    const from = walk(s, { tests: [OPEN], papers: [sheet], lines: line("4-2 유사클리닉 1장 완료", "4-2 유형다지기 오답, 유사클리닉 완료") }), first = stands(from).d.questions.find((q) => q.place.endsWith("record|1"))!, c = first.candidates[0] as Any;
    const x = stands({ ...from, readings: [{ place: first.place, text: first.text, provenance: "teacher_confirmed", means: [{ clinic: c.clinic, facts: c.facts }] }] });
    expect(x.d.questions.filter((q) => q.of === "record").map((q) => [tests(q), q.named])).toEqual([[[T(0)], [{ what: "Clinic 0", day: "2027-01-06", why: "already closed" }]]]);
  });
});

describe("C28 `nothing` and `open` hold while he could choose from the same", () => {
  const lines = line("4-2 유형다지기 오답 완료", "4-2 오답 완료"), w: Walk = { tests: [OPEN], lines }, more: Walk = { tests: [OPEN, { ...NO_PLACE, marks: "OXOO" }], lines };
  const at = (x: Sources, n: number): Question => stands(x).d.questions.find((q) => q.place.endsWith(`record|${n}`))!;
  test("C28 a test that is new to the cache brings the sentence back; without what he was shown the answer does not count", () => {
    for (const means of ["nothing", "open"] as const) {
      const q = at(walk(s, w), 2), said: Reading = { place: q.place, text: q.text, shown: q.shown, means, provenance: "teacher_confirmed" }, x = stands({ ...walk(s, w), readings: [said] }), y = stands({ ...walk(s, more), readings: [said] });
      expect([x.d.questions.filter((z) => z.of === "record").length, x.d.refused, x.d.readings]).toEqual([1, [], 1]);
      expect([y.d.questions.some((z) => z.place === q.place), y.d.refused, y.d.readings]).toEqual([true, [{ place: q.place, why: "candidates_changed" }], 0]);
      const { shown: _, ...bare } = said; expect(stands({ ...walk(s, w), readings: [bare] }).d.refused.map((r) => r.why)).toEqual(["candidates_changed"]);
    }
  });
  test("C28 his answer to another sentence, which closes one of them, brings it back to nobody", () => {
    const from = walk(s, more), q = at(from, 2), first = at(from, 1), c = first.candidates.find((x) => "test" in x && x.test === T(0)) as Any;
    const x = stands({ ...from, readings: [{ place: q.place, text: q.text, shown: q.shown, means: "nothing", provenance: "teacher_confirmed" }, { place: first.place, text: first.text, means: [{ test: c.test, facts: c.facts, numbers: [2] }], provenance: "teacher_confirmed" }] });
    expect([x.state(0, 2), x.state(1, 2), x.d.refused, x.d.questions.filter((z) => z.of === "record")]).toEqual(["checked_on_paper", "open", [], []]);
  });
});

describe("C29 no answer of his is overruled or lost between two copies", () => {
  test("C29 an entry whose answer he judged anew on the screen is refused, until he has answered with that before him", () => {
    const from = walk(s, { tests: [{ ...SECTION, marks: "OXXO" }], lines: line("4-2 유형다지기 오답 완료") }), answer = (x: Sources): Reading => { const q = stands(x).d.questions.find((z) => z.of === "record")!, c = q.candidates[0] as Any; return { place: q.place, text: q.text, means: [{ test: c.test, facts: c.facts, numbers: [2, 3] }], provenance: "teacher_confirmed" }; };
    const later = { ...from, corrected: new Map([[`lms:${T(0)}|2`, { by: "", pressed: "" }]]) }, x = stands({ ...later, readings: [answer(from)] });
    expect([x.state(0, 2), x.state(0, 3), x.d.refused.map((r) => r.why), x.d.questions.find((q) => q.of === "record")!.candidates]).toMatchObject(["open", "open", ["corrected_since"], [{ reopened: [2] }]]);
    expect(stands({ ...later, readings: [answer(later)] }).state(0, 2)).toBe("checked_on_paper");
    // An old key-only entry (unknown time) never fits an entry that names a known press and time, nor vice versa.
    const named = { ...from, corrected: new Map([[`lms:${T(0)}|2`, { by: "d-tap-1", pressed: NOW }]]) };
    expect(stands({ ...named, readings: [answer(later)] }).d.refused.map((r) => r.why)).toEqual(["corrected_since"]);
    expect(stands({ ...later, readings: [answer(named)] }).d.refused.map((r) => r.why)).toEqual(["corrected_since"]);
  });
  test.skipIf(none)("C29 there, corrected on the screen, back to version 6 and there again: what he opened stays open, and without the list nothing is made", () => {
    const own = join(dir, "round"); mkdirSync(own); const there = writeAll(own), list = `--pupils=${join(dir, "round-list", "pupils.json")}`, one = join(dir, "round-1"), days = `--days=${there.days}`, key = `lms:${TEST.clear}|2`;
    expect(quietly(() => main("make", `--from=${there.from}`, days, `--out=${one}`, list))).toBe(0);
    const store = new Engine(join(one, "sqlite")), was = store.all("attempt_item").find((o) => o.key === key)!, ref = (type: string, k: string): Any => ({ ...(was.props["decision"] as Any), object_type: type, native_key: k });
    expect(was.props["state"]).toBe("checked_on_paper");
    expect(store.batch({ request_id: "tap-corrects-1", actions: [{ request_id: "1", action_type: "judge_item", parameters: { this: ref("lesson_decision", "d-tap-corrects-1"), teacher: ref("teacher", "t-1"), device: "pc", tapped_at: NOW, proposal_by: "nobody", seen: [], options: [], blind: false, on_paper_first: false, expected: "x", check_on: "2027-01-13", choice: "open", supersedes: was.props["decision"], correction: "changed_mind", attempt_item: ref("attempt_item", key), verdict: "open", solved_again: false } }] })).toMatchObject({ ok: true });
    expect(quietly(() => main("back", "--version-6", `--out=${one}`, list))).toBe(0);
    expect(json(join(one, "back", "corrected.json"))).toMatchObject([{ kind: "judge_item", about: key, by: "d-tap-corrects-1" }]); expect(json(join(dir, "round-list", "corrected.json"))).toEqual([{ about: key, by: "d-tap-corrects-1", pressed: NOW }]);
    writeFileSync(join(own, "academy_memory.sqlite"), readFileSync(join(one, "back", "academy", "academy_memory.sqlite")));
    expect(refusal(() => main("make", `--from=${own}`, days, `--out=${join(dir, "round-none")}`))).toBe("corrections_missing"); expect(existsSync(join(dir, "round-none", "sqlite"))).toBe(false);
    expect(quietly(() => main("make", `--from=${own}`, days, `--out=${join(dir, "round-2")}`, list))).toBe(0);
    expect(new Engine(join(dir, "round-2", "sqlite")).all("attempt_item").filter((o) => o.key.startsWith(`lms:${TEST.clear}|`)).map((o) => o.props["state"])).toEqual(["open", "open"]);
    expect(readFileSync(join(dir, "round-2", "report-sqlite.md"), "utf8")).toContain(`- ${READINGS[0]!.place}: corrected_since`);
  }, LONG);
  const T1 = "2027-01-11T01:00:00Z", T2 = "2027-01-12T01:00:00Z";
  const pressItem = (store: Engine, id: string, wasRef: Any, tappedAt: string, itemKey: string, verdict = "open"): void => {
    const ref = (type: string, k: string): Any => ({ ...wasRef, object_type: type, native_key: k });
    expect(store.batch({ request_id: id, actions: [{ request_id: "1", action_type: "judge_item", parameters: { this: ref("lesson_decision", `d-${id}`), teacher: ref("teacher", "t-1"), device: "pc", tapped_at: tappedAt, proposal_by: "nobody", seen: [], options: [], blind: false, on_paper_first: false, expected: "x", check_on: "2027-01-13", choice: verdict, supersedes: wasRef, correction: "changed_mind", attempt_item: ref("attempt_item", itemKey), verdict, solved_again: verdict === "done" } }] })).toMatchObject({ ok: true });
  };
  test.skipIf(none)("C29b answer round twice: reopened is shown, closed again, then refused with corrected_since", () => {
    // 1. Answer: copy 1 closes -> tap 1 opens -> copy 2 asks with reopened & closes -> tap 2 opens -> copy 3 refuses with corrected_since.
    const own = join(dir, "twice"); mkdirSync(own); const there = writeAll(own), listFile = join(dir, "twice-list", "pupils.json"), list = `--pupils=${listFile}`, days = `--days=${there.days}`, key = `lms:${TEST.clear}|2`;
    const [o1, o2, o3] = ["twice-1", "twice-2", "twice-3"].map((n) => join(dir, n)) as [string, string, string];
    expect(quietly(() => main("make", `--from=${there.from}`, days, `--out=${o1}`, list))).toBe(0);
    const s1 = new Engine(join(o1, "sqlite")), was1 = s1.all("attempt_item").find((o) => o.key === key)!;
    expect(was1.props["state"]).toBe("checked_on_paper");
    pressItem(s1, "tap-twice-1", was1.props["decision"], T1, key);
    expect(quietly(() => main("back", "--version-6", `--out=${o1}`, list))).toBe(0);
    writeFileSync(join(own, "academy_memory.sqlite"), readFileSync(join(o1, "back", "academy", "academy_memory.sqlite")));
    expect(quietly(() => main("questions", `--from=${own}`, days, `--out=${o2}`, list))).toBe(0);
    const q2 = (json(join(o2, "questions.json")).questions as Question[]).find((q) => q.place === READINGS[0]!.place)!;
    const c2 = q2.candidates.find((c) => "test" in c && c.test === TEST.clear) as Any;
    expect(c2.reopened).toEqual([2]);
    // Answer again with the first correction before him, closing both wrong answers.
    const r2 = READINGS.map((r, i) => (i === 0 ? { ...r, means: [{ test: c2.test, facts: c2.facts, numbers: [2, 3] }] } : r));
    writeFileSync(join(own, "readings.json"), JSON.stringify(r2));
    expect(quietly(() => main("make", `--from=${own}`, days, `--out=${o2}`, list))).toBe(0);
    const s2 = new Engine(join(o2, "sqlite")), was2 = s2.all("attempt_item").find((o) => o.key === key)!;
    expect(was2.props["state"]).toBe("checked_on_paper");
    // Open it a SECOND time on the screen.
    pressItem(s2, "tap-twice-2", was2.props["decision"], T2, key);
    expect(quietly(() => main("back", "--version-6", `--out=${o2}`, list))).toBe(0);
    writeFileSync(join(own, "academy_memory.sqlite"), readFileSync(join(o2, "back", "academy", "academy_memory.sqlite")));
    expect(quietly(() => main("make", `--from=${own}`, days, `--out=${o3}`, list))).toBe(0);
    expect(new Engine(join(o3, "sqlite")).all("attempt_item").filter((o) => o.key.startsWith(`lms:${TEST.clear}|`)).map((o) => o.props["state"])).toEqual(["open", "open"]);
    expect(readFileSync(join(o3, "report-sqlite.md"), "utf8")).toContain(`- ${READINGS[0]!.place}: corrected_since`);
  }, LONG);
  test.skipIf(none)("C29b section and book closed by `finished`: round twice", () => {
    // 2. Section & book closed by `finished`: round twice.
    const bOwn = join(dir, "book-twice"); mkdirSync(bOwn); const bThere = writeAll(bOwn);
    const bListFile = join(dir, "book-twice-list", "pupils.json"), bList = `--pupils=${bListFile}`, bDays = `--days=${bThere.days}`;
    const bFrom = walk(s, { silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }], lines: line("4-2 유형다지기") });
    const bPlace = "vega-star|ZZ05|book";
    const db = new (require("bun:sqlite").Database)(join(bOwn, "edu-ops-cache.sqlite"));
    db.run("DELETE FROM object_assessment_result"); db.run("DELETE FROM object_attempt_item"); db.run("DELETE FROM object_lesson_record");
    db.query("INSERT INTO object_assessment_result VALUES (?,?,?,?,?,?,?,?,?,NULL,?)").run(bFrom.cache.results[0]!.pupil, "1002", T(0), SECTION.paper, SECTION.title, "2026-12-09", 50, 4, null, "2027-01-10T09:00:00Z");
    [..."OXXO"].forEach((m, i) => db.query("INSERT INTO object_attempt_item VALUES (?,?,?,?,'900000003001','별의 수','obj',2,?,'',2.5)").run(bFrom.cache.results[0]!.pupil, T(0), i + 1, `90000000750${i}`, m));
    db.query("INSERT INTO object_lesson_record VALUES (?,'2026-12-10','Y',?,'','','5','-1',0,'2027-01-10T09:00:00Z')").run(bFrom.cache.results[0]!.pupil, `- ${BOOK}, 4-2 유형다지기`);
    db.close();
    const mdb = new (require("bun:sqlite").Database)(join(bOwn, "academy_memory.sqlite"));
    mdb.run("UPDATE heads SET fields = json_set(fields, '$.status.value', 'retired') WHERE type = 'textbook_binding'");
    mdb.close();
    const [b1, b2, b3] = ["book-twice-1", "book-twice-2", "book-twice-3"].map((n) => join(dir, n)) as [string, string, string];
    writeFileSync(join(bOwn, "readings.json"), "[]");
    expect(quietly(() => main("questions", `--from=${bOwn}`, bDays, `--out=${b1}`, bList))).toBe(0);
    const bq1 = (json(join(b1, "questions.json")).books as Any[]).find((b) => b.place === bPlace)!;
    writeFileSync(join(bOwn, "readings.json"), JSON.stringify([{ place: bPlace, text: bq1.text, means: "finished", provenance: "teacher_confirmed" }]));
    expect(quietly(() => main("make", `--from=${bOwn}`, bDays, `--out=${b1}`, bList))).toBe(0);
    const bs1 = new Engine(join(b1, "sqlite")), sec1 = bs1.all("section_state").find((o) => o.key.endsWith("|ZZ05|12|3"))!;
    expect(sec1.props["state"]).toBe("checked_on_paper");
    const pressSec = (store: Engine, id: string, sec: Any, tappedAt: string): void => {
      const ref = (type: string, k: string): Any => ({ ...sec.props["decision"], object_type: type, native_key: k });
      expect(store.batch({ request_id: id, actions: [{ request_id: "1", action_type: "judge_section", parameters: { this: ref("lesson_decision", `d-${id}`), teacher: ref("teacher", "t-1"), device: "pc", tapped_at: tappedAt, proposal_by: "nobody", seen: [], options: [], blind: false, on_paper_first: false, expected: "x", check_on: "2027-01-13", choice: "open", supersedes: sec.props["decision"], correction: "changed_mind", section_state: ref("section_state", sec.key), verdict: "open", since_on: "2027-01-11" } }] })).toMatchObject({ ok: true });
    };
    pressSec(bs1, "sec-open-1", sec1, T1);
    expect(quietly(() => main("back", "--version-6", `--out=${b1}`, bList))).toBe(0);
    writeFileSync(join(bOwn, "academy_memory.sqlite"), readFileSync(join(b1, "back", "academy", "academy_memory.sqlite")));
    expect(quietly(() => main("questions", `--from=${bOwn}`, bDays, `--out=${b2}`, bList))).toBe(0);
    const bq2 = (json(join(b2, "questions.json")).books as Any[]).find((b) => b.place === bPlace)!;
    writeFileSync(join(bOwn, "readings.json"), JSON.stringify([{ place: bPlace, text: bq2.text, means: "finished", provenance: "teacher_confirmed" }]));
    expect(quietly(() => main("make", `--from=${bOwn}`, bDays, `--out=${b2}`, bList))).toBe(0);
    const bs2 = new Engine(join(b2, "sqlite")), sec2 = bs2.all("section_state").find((o) => o.key.endsWith("|ZZ05|12|3"))!;
    expect(sec2.props["state"]).toBe("checked_on_paper");
    pressSec(bs2, "sec-open-2", sec2, T2);
    expect(quietly(() => main("back", "--version-6", `--out=${b2}`, bList))).toBe(0);
    writeFileSync(join(bOwn, "academy_memory.sqlite"), readFileSync(join(b2, "back", "academy", "academy_memory.sqlite")));
    expect(quietly(() => main("make", `--from=${bOwn}`, bDays, `--out=${b3}`, bList))).toBe(0);
    const bs3 = new Engine(join(b3, "sqlite"));
    expect(bs3.all("section_state").find((o) => o.key.endsWith("|ZZ05|12|3"))?.props["state"]).toBe("open");
    expect(bs3.all("student_book").filter((o) => o.key.endsWith("|ZZ05"))).toEqual([]);
    expect(readFileSync(join(b3, "report-sqlite.md"), "utf8")).toContain(`- ${bPlace}: corrected_since`);
  }, LONG);
  test.skipIf(none)("C29b mark_answer that reopens a copied-closed answer is kept in corrected.json", () => {
    // 3. mark_answer right then wrong on a copied-closed answer (no `supersedes`): must be in corrected.json and keep it open.
    const mOwn = join(dir, "marked"); mkdirSync(mOwn); const mThere = writeAll(mOwn), key = `lms:${TEST.clear}|2`;
    const mListFile = join(dir, "marked-list", "pupils.json"), mList = `--pupils=${mListFile}`, mOut = join(dir, "marked-1"), mOut2 = join(dir, "marked-2");
    expect(quietly(() => main("make", `--from=${mThere.from}`, `--days=${mThere.days}`, `--out=${mOut}`, mList))).toBe(0);
    const ms1 = new Engine(join(mOut, "sqlite")), mItem = ms1.all("attempt_item").find((o) => o.key === key)!, mRef = (type: string, k: string): Any => ({ ...(mItem.props["decision"] as Any), object_type: type, native_key: k });
    expect(ms1.batch({ request_id: "mark-r", actions: [{ request_id: "1", action_type: "mark_answer", parameters: { this: mRef("attempt_item", key), mark: mRef("answer_mark", "m-mark-r.1"), result: "right", correction: "changed_mind", teacher: mRef("teacher", "t-1"), device: "pc", tapped_at: T1 } }] })).toMatchObject({ ok: true });
    expect(ms1.batch({ request_id: "mark-w", actions: [{ request_id: "1", action_type: "mark_answer", parameters: { this: mRef("attempt_item", key), mark: mRef("answer_mark", "m-mark-w.1"), result: "wrong", corrects: mRef("answer_mark", "m-mark-r.1"), correction: "changed_mind", teacher: mRef("teacher", "t-1"), device: "pc", tapped_at: T2 } }] })).toMatchObject({ ok: true });
    expect(ms1.all("attempt_item").find((o) => o.key === key)?.props["state"]).toBe("open");
    expect(quietly(() => main("back", "--version-6", `--out=${mOut}`, mList))).toBe(0);
    expect(json(join(mOut, "back", "corrected.json"))).toMatchObject([{ kind: "mark_answer", about: key, by: "m-mark-w.1", pressed: T2 }]);
    writeFileSync(join(mOwn, "academy_memory.sqlite"), readFileSync(join(mOut, "back", "academy", "academy_memory.sqlite")));
    expect(quietly(() => main("make", `--from=${mOwn}`, `--days=${mThere.days}`, `--out=${mOut2}`, mList))).toBe(0);
    expect(new Engine(join(mOut2, "sqlite")).all("attempt_item").filter((o) => o.key.startsWith(`lms:${TEST.clear}|`)).map((o) => o.props["state"])).toEqual(["open", "open"]);
    expect(readFileSync(join(mOut2, "report-sqlite.md"), "utf8")).toContain(`- ${READINGS[0]!.place}: corrected_since`);
  }, LONG);
  test.skipIf(none)("C29b in-store supersedes chain keeps the latest correction in corrected.json", () => {
    // 4. In-store supersedes chain (d-copy -> d-tap-1 done -> d-tap-2 open): latest must be in corrected.json.
    const chOwn = join(dir, "chain"); mkdirSync(chOwn); const chThere = writeAll(chOwn), chOut = join(dir, "chain-1"), chList = `--pupils=${join(dir, "chain-list", "pupils.json")}`, key = `lms:${TEST.clear}|2`;
    expect(quietly(() => main("make", `--from=${chThere.from}`, `--days=${chThere.days}`, `--out=${chOut}`, chList))).toBe(0);
    const chs = new Engine(join(chOut, "sqlite")), chItem = chs.all("attempt_item").find((o) => o.key === key)!;
    pressItem(chs, "chain-1", chItem.props["decision"], T1, key, "done");
    const chAfter = chs.all("attempt_item").find((o) => o.key === key)!;
    pressItem(chs, "chain-2", chAfter.props["decision"], T2, key, "open");
    expect(quietly(() => main("back", "--version-6", `--out=${chOut}`, chList))).toBe(0);
    expect(json(join(chOut, "back", "corrected.json"))).toMatchObject([{ kind: "judge_item", about: key, by: "d-chain-2", pressed: T2 }]);
  }, LONG);
  test.skipIf(none)("C29b mark_unsolved on a closed wrong answer is no reopening", () => {
    const uOwn = join(dir, "unsolved"); mkdirSync(uOwn); const uThere = writeAll(uOwn), uOut = join(dir, "unsolved-1"), uList = `--pupils=${join(dir, "unsolved-list", "pupils.json")}`, key = `lms:${TEST.clear}|2`;
    expect(quietly(() => main("make", `--from=${uThere.from}`, `--days=${uThere.days}`, `--out=${uOut}`, uList))).toBe(0);
    const us = new Engine(join(uOut, "sqlite")), uItem = us.all("attempt_item").find((o) => o.key === key)!, uRef = (type: string, k: string): Any => ({ ...(uItem.props["decision"] as Any), object_type: type, native_key: k });
    expect(uItem.props["state"]).toBe("checked_on_paper");
    expect(us.batch({ request_id: "mark-u", actions: [{ request_id: "1", action_type: "mark_unsolved", parameters: { this: uRef("attempt_item", key), mark: uRef("answer_mark", "m-mark-u.1"), unsolved: true, correction: "typo", teacher: uRef("teacher", "t-1"), device: "pc", tapped_at: T1 } }] })).toMatchObject({ ok: true });
    expect(us.all("attempt_item").find((o) => o.key === key)?.props["state"]).toBe("checked_on_paper");
    expect(quietly(() => main("back", "--version-6", `--out=${uOut}`, uList))).toBe(0);
    expect(json(join(uOut, "back", "corrected.json"))).toEqual([]);
  }, LONG);
  test("C29 answers taken through another output are not passed over: this one refuses before it writes, a new one begins with them", () => {
    const own = join(dir, "two"); mkdirSync(own); const there = writeAll(own), given = join(own, "readings.json"), [A, B, C] = ["two-a", "two-b", "two-c"].map((n) => join(dir, n)) as [string, string, string], page = join(dir, "two-page.json");
    const run = (out: string, ...answers: Any[]): number => { writeFileSync(page, JSON.stringify({ provenance: "teacher_confirmed", answers })); return quietly(() => main("questions", `--from=${there.from}`, `--days=${there.days}`, `--out=${out}`, `--pupils=${join(dir, "two-list.json")}`, ...(answers.length ? [`--answers=${page}`] : []))); }, bare = (r: Reading): Any => { const { provenance: _, ...x } = r; return x; };
    writeFileSync(given, JSON.stringify(READINGS.slice(0, 1)));
    expect(run(A, bare(READINGS[1]!))).toBe(0); expect(run(B, bare(READINGS[3]!))).toBe(0);
    // What B took is laid beside the sources; A never had it.
    writeFileSync(given, readFileSync(join(B, "readings.json"))); const before = readFileSync(join(A, "readings.json"), "utf8");
    expect([refusal(() => run(A)), refusal(() => run(A, bare(READINGS[2]!))), readFileSync(join(A, "readings.json"), "utf8") === before]).toEqual(["answers_elsewhere", "answers_elsewhere", true]);
    expect(run(C, bare(READINGS[2]!))).toBe(0); expect(json(join(C, "readings.json")).map((r: Reading) => r.place)).toEqual([0, 3, 2].map((i) => READINGS[i]!.place));
    // An answer that he gave anew here is newer than the one beside the sources, and one that could not be taken does not bring the older back.
    const other = { ...bare(READINGS[3]!), means: "open", shown: json(join(A, "questions.json")).questions.find((q: Question) => q.place === READINGS[3]!.place).shown };
    expect(run(B, other)).toBe(0); expect(json(join(B, "readings.json")).find((r: Reading) => r.place === other.place).instead.length).toBe(1);
    expect(run(B, { ...other, text: "other words" })).toBe(1); expect(run(B)).toBe(0); expect(json(join(B, "questions.json")).questions.map((q: Question) => q.place)).toContain(other.place);
  });
  test("C29 homework of an earlier lesson that is still due stands for his hand", () => {
    const from = walk(s, { homework: "" }), x = stands({ ...from, cache: { ...from.cache, records: [{ ...from.cache.records[0]!, day: "2027-01-06", homework: "- 2027-01-13까지\n- 유형다지기 5문항" }, ...from.cache.records] } });
    expect(x.d.homework).toMatchObject([{ day: "2027-01-06", why: "of_an_earlier_lesson" }]);
  });
});
