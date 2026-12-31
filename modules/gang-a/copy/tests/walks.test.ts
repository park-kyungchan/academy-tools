/**
 * C18: no old sentence closes anything by code (`specs/gang-a/copy.md`, B7). Each is a walk of the readers who attacked this command, and
 * each of them closed something once; and the smaller things they found beside them (B18, B20, B24).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sources } from "../derive.ts";
import { BOOK, DT, items, NO_PLACE, readAgain, SECTION, sourcesIn, stands, V, walk, type Walk } from "./walk.ts";

const dir = mkdtempSync(join(tmpdir(), "gang-a-walks-"));
let s: Sources;
beforeAll(() => { s = sourcesIn(dir).s; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("C18 no sentence closes anything by code", () => {
  const one = { ...SECTION, marks: "XXXO" }, clinic = { sources: ["900000005100"], items: items(10, "similar_of_wrong_item") };
  const cases: [string, Walk][] = [
    ["not done yet", { tests: [one], lines: ["4-2 유형다지기 오답 수정은 아직 미완료"] }],
    ["a clinic not done", { tests: [one], papers: [clinic], lines: ["4-2 유사클리닉 10문항 미완료"] }],
    ["all but number 3", { tests: [one], lines: ["4-2 유형다지기 오답 3번 빼고 완료"] }],
    ["two of three", { tests: [one], lines: ["4-2 유형다지기 오답 3개 중 2개 완료"] }],
    ["points that the LMS counts otherwise", { tests: [{ ...DT, score: 75, marks: "OXwO" }, { ...SECTION, score: 50, marks: "OXXO" }], lines: ["4-2 DailyTest 기본 50점, 오답클리닉 완료"] }],
    ["another test of the unit has no place", { tests: [one, { ...NO_PLACE, marks: "OXOO" }], lines: ["4-2 오답클리닉 완료"] }],
    ["one test and plain words", { tests: [one], lines: ["4-2 유형다지기 오답풀이 완료"] }],
    ["one clinic and plain words", { tests: [one], papers: [clinic], lines: ["4-2 유사클리닉 10문항 완료"] }],
    ["the book is finished", { tests: [one], lines: ["교재 마무리 완료"] }],
    // Each of the walks above had a binding and no final score, and the holes were where those are otherwise.
    ["a book of which nothing was said for a month", { silent: "2026-12-10", tests: [{ ...one, taken: "2026-12-09" }], lines: ["4-2 유형다지기 오답풀이 완료"] }],
    ["his final score is under that of the LMS", { final: { 0: 25 }, tests: [{ ...one, score: 50 }], lines: ["4-2 유형다지기 오답풀이 완료"] }],
    ["his final score is that of the LMS", { final: { 0: 25 }, tests: [{ ...one, score: 25 }], lines: ["4-2 유형다지기 오답풀이 완료"] }],
    ["silence and a final score", { silent: "2026-12-10", final: { 0: 25 }, tests: [{ ...one, score: 50, taken: "2026-12-09" }], lines: ["4-2 유형다지기 오답풀이 완료"] }],
  ];
  for (const [name, w] of cases) test(`C18 ${name}: every wrong answer stays open and every clinic stays out`, () => {
    const x = stands(walk(s, { ...w, lines: w.lines!.map((l) => `- ${BOOK}, ${l}`) })), marks = w.tests!.map((t) => t.marks!);
    expect(marks.flatMap((m, i) => [...m].flatMap((c, n) => (c === "X" ? [x.state(i, n + 1)] : [])))).toEqual(marks.flatMap((m) => [...m].filter((c) => c === "X").map(() => "open")));
    expect([x.verdicts, x.papers()]).toEqual([0, (w.papers ?? []).map((_, i) => `Clinic ${i}: printed`)]);
  });
});

describe("C18 a final score says nothing of an answer that nobody read", () => {
  test("C18 a test with his final score and without its answers stays ungraded, and the next reading brings all that are wrong", () => {
    const x = stands(walk(s, { final: { 0: 40 }, tests: [{ ...SECTION, marks: null, score: 50, items: 4, correct: 2 }] }));
    expect(x.sat(0)).toMatchObject({ grading: "ungraded", items_wrong: 2, wrong_unlisted: 2, final_points: "40" });
    expect(readAgain(x, walk(s, { tests: [{ ...SECTION, marks: "OXXO", correct: 2 }] }))).toEqual(["0|2:open", "0|3:open"]);
  });
  test("C18 a final score under that of the LMS leaves each written answer waiting, and the sentence shows it; the same score marks them", () => {
    const at = (final: number): Walk => ({ final: { 0: final }, tests: [{ ...SECTION, score: 90, marks: "OXwO" }], lines: [`- ${BOOK}, 4-2 유형다지기 오답 완료`] }), low = stands(walk(s, at(80))), same = stands(walk(s, at(90)));
    expect([low.state(0, 2), low.state(0, 3), low.sat(0).grading, low.d.questions[0]!.candidates]).toMatchObject(["open", "open", "ungraded", [{ wrong: [2], written: [3] }]]);
    expect([same.state(0, 2), same.state(0, 3), same.sat(0).grading, same.d.questions[0]!.candidates]).toMatchObject(["open", "not here", "graded", [{ wrong: [2], written: [] }]]);
  });
  test("C18 a test of which only some answers were read stays ungraded with the rest counted, and the next reading brings it", () => {
    const from = walk(s, { tests: [{ ...SECTION, marks: "OX", items: 4, correct: 2 }] }), x = stands(from);
    expect([x.state(0, 2), x.sat(0)]).toMatchObject(["open", { grading: "ungraded", items_wrong: 2, wrong_unlisted: 1 }]);
    expect(readAgain(x, walk(s, { tests: [{ ...SECTION, marks: "OXXO", correct: 2 }] }))).toEqual(["0|3:open"]);
  });
});

describe("C18 silence finishes no book, and an answer closed finishes no section", () => {
  const month = (o: Partial<Walk> = {}): Walk => ({ silent: "2026-12-10", tests: [{ ...SECTION, taken: "2026-12-09", marks: "OXXO" }], lines: [`- ${BOOK}, 4-2 유형다지기 오답 완료`], ...o });
  test("C18 a book on the list of the LMS keeps its answers open after a month without a word, and its sentences are asked", () => {
    const x = stands(walk(s, month()));
    expect([x.state(0, 2), x.state(0, 3), x.d.questions.map((q) => q.candidates.map((c) => c.closes))]).toEqual(["open", "open", [[2]]]);
  });
  test("C18 a section whose answers he all confirmed stands open, for finishing it is his press", () => {
    const from = walk(s, { tests: [{ ...SECTION, marks: "OXXO" }], lines: [`- ${BOOK}, 4-2 유형다지기 오답 완료`] }), q = stands(from).d.questions[0]!, c = q.candidates[0]! as { test: string; facts: string };
    const x = stands({ ...from, readings: [{ place: q.place, text: q.text, provenance: "teacher_confirmed", means: [{ test: c.test, facts: c.facts, numbers: [2, 3] }] }] });
    expect([x.state(0, 2), x.state(0, 3), x.t.all("section_state").map((o) => [o.key, o.props["state"]])]).toEqual(["checked_on_paper", "checked_on_paper", [[`${V}|ZZ05|12|3`, "open"]]]);
  });
});

describe("C18 what the readers found beside the sentences", () => {
  test("C18 a test without a place enters its wrong answers open and without a section, as the runner does", () => {
    const x = stands(walk(s, { tests: [{ title: "[클리닉] 별 - Vega 베가", assNo: "1001", marks: "OXXO" }] })), a = x.t.store.get("attempt_item", "lms:900000005100|2")?.props;
    expect([x.state(0, 2), x.state(0, 3), x.sat(0).grading]).toEqual(["open", "open", "graded"]);
    expect(a).not.toHaveProperty("section"); expect(x.sat(0)).not.toHaveProperty("wrong_unlisted");
  });
  test("C18 a pupil without a record is enrolled on the same day, whenever the command runs", () => {
    const bare = { ...s, cache: { ...s.cache, records: [] } }, days = (today: string): unknown[] => stands(bare, today).t.all("enrollment").map((o) => [o.key, o.props["from_on"]]);
    expect(days("2027-01-11")).toEqual([[`${V}|t-1|2027-01-02`, "2027-01-02"]]); expect(days("2027-01-12")).toEqual(days("2027-01-11"));
  });
  test("C18 a printed sheet of the same number counts, also when nothing says why it was given", () => {
    const own = { title: "[클리닉] 별 유사문항 - Vega 베가", assNo: "1001", paper: "900000006109", taken: "2027-01-07", marks: "OOOO" }, sheet = { paperNo: "900000006109" };
    expect(stands(walk(s, { tests: [own], papers: [sheet, { ...sheet, items: items(3, "principle", 5) }] })).papers()).toEqual(["Clinic 0: printed"]);
    expect(stands(walk(s, { tests: [own], papers: [sheet] })).papers()).toEqual(["Clinic 0: marked"]);
  });
  test("C18 a test of a day not known marks no clinic by its number, for it may be from before the sheet", () => {
    const own = { title: "[클리닉] 별 유사문항 - Vega 베가", assNo: "1001", paper: "900000006109", taken: "2027-01-10", marks: "OOOO" };
    expect(stands(walk(s, { tests: [own], papers: [{ paperNo: "900000006109" }] })).papers()).toEqual(["Clinic 0: printed"]);
  });
  test("C18 a pupil of version 6 without a number of the LMS is counted", () => {
    const none = { ...s, memory: { ...s.memory, objects: s.memory.objects.map((o) => (o.key === "mira-star" ? { ...o, props: Object.fromEntries(Object.entries(o.props).filter(([k]) => k !== "student_id")) } : o)) } };
    expect([...stands(none).d.left].filter(([k]) => k.includes("without a number of the LMS")).map(([, n]) => n)).toEqual([1]); expect([...stands(s).d.left.keys()].some((k) => k.includes("without a number of the LMS"))).toBe(false);
  });
});
