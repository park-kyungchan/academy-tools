/** R95: evidence beside a homework check — pure rule, cases a to o and d2. */
import { expect, test } from "bun:test";
import { BYTES, bytesIn } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import { HOMEWORK, PUPILS } from "../invented/class.ts";
import { drawn } from "../job/drawn.ts";
import homeworkCheckKind from "../job/kinds/homework-check.ts";
import { storeRef as ref } from "../keys.ts";
import { BOUNDS } from "../messages/api.ts";
import { below, evidenceOf, evidenceSchema, type BookRow, type EvidenceReading } from "../rules/evidence.ts";
import type { StoredObject } from "../store/memory.ts";

const GIVEN = "2026-12-21";
const TODAY = "2026-12-28";
const AT = "2026-12-28T05:02:00Z";
const OLD_AT = "2026-12-26T05:02:00Z";
const U = "ZZ01|11";
const S1 = "ZZ01|11|1";
const S2 = "ZZ01|11|2";

const BOOK: readonly BookRow[] = [
  { key: U, parent: "ZZ01|10", title: "1. Factors", printed_no: "1" },
  { key: S1, parent: U, title: "1-1", printed_no: "1" },
  { key: S2, parent: U, title: "1-2", printed_no: "2" },
];
const READING: EvidenceReading = { student: PUPILS.vega.key, at: AT };

const hw = (units: string[] = [U], parts?: unknown[]) => ({
  key: HOMEWORK.vega,
  revision: "r1",
  props: {
    text: "Factors 1-1, 1-2",
    state: "given",
    given_on: GIVEN,
    due_on: TODAY,
    units: units.map((k) => ref("book_unit", k)),
    ...(parts ? { parts } : {}),
  },
});
const sit = (key: string, more: Record<string, unknown> = {}): StoredObject => ({
  key,
  revision: "r1",
  props: {
    student: ref("student", PUPILS.vega.key),
    label: "Section",
    kind: "section",
    source: "lms",
    date_state: "known",
    taken_on: "2026-12-23",
    read_at: AT,
    try_state: "first",
    items_total: 10,
    items_wrong: 0,
    grading: "graded",
    ...more,
  },
});
const ans = (sitting: string, number: number, result: string, grading = "graded", state = "open"): StoredObject => ({
  key: `${sitting}|${number}`,
  revision: "r1",
  props: { student: ref("student", PUPILS.vega.key), sitting: ref("sitting", sitting), number, label: String(number), result, grading, state },
});

const run = (o: { sittings?: StoredObject[]; answers?: StoredObject[]; units?: string[]; parts?: unknown[]; reading?: EvidenceReading | null; whole?: boolean; book?: readonly BookRow[] }) =>
  evidenceSchema.parse(evidenceOf({
    homework: hw(o.units ?? [U], o.parts),
    sittings: o.sittings ?? [],
    answers: o.answers ?? [],
    book: o.book ?? BOOK,
    reading: o.reading === undefined ? READING : o.reading,
    today: TODAY,
    whole: o.whole ?? true,
  }));

test("R95 a: section below U after given_on reports right, wrong numbers, and as_of", () => {
  const ev = run({
    sittings: [sit("lms:a1", { label: "1-2", section: ref("book_unit", S2), taken_on: "2026-12-23", items_total: 10, items_wrong: 2 })],
    answers: [ans("lms:a1", 7, "blank"), ans("lms:a1", 3, "wrong"), ans("lms:a1", 4, "right")],
  });
  expect(ev.as_of).toBe(AT);
  expect(ev.whole).toBe(true);
  expect(ev.given_on).toBe(GIVEN);
  expect(ev.units).toEqual([{ key: U, title: "1. Factors", sittings: ["lms:a1"], on_the_day: [] }]);
  expect(ev.sittings).toEqual([{
    key: "lms:a1", label: "1-2", kind: "section", source: "lms", section: { key: S2, title: "1-2" },
    day: "2026-12-23", total: 10, right: 8, wrong: [3, 7], unmarked: [], first: true,
  }]);
});

test("R95 b: unmarked written answer is excluded from right and listed apart", () => {
  const ev = run({
    sittings: [sit("lms:b1", { label: "1-1", section: ref("book_unit", S1), items_total: 5, items_wrong: 1, grading: "ungraded" })],
    answers: [ans("lms:b1", 2, "wrong", "graded"), ans("lms:b1", 4, "unread", "ungraded")],
  });
  expect(ev.sittings[0]).toMatchObject({ total: 5, right: 3, wrong: [2], unmarked: [4] });
  expect(ev.sittings[0]?.wrong_unlisted).toBeUndefined();
});

test("R95 c: unnamed wrong answers set wrong_unlisted and reduce right", () => {
  const ev = run({
    sittings: [sit("lms:c1", { section: ref("book_unit", S1), items_total: 10, items_wrong: 3 })],
    answers: [ans("lms:c1", 5, "wrong")],
  });
  expect(ev.sittings[0]).toMatchObject({ total: 10, right: 7, wrong: [5], wrong_unlisted: 2, unmarked: [] });
});

test("R95 d: empty window keeps older sitting day as before", () => {
  const ev = run({
    sittings: [sit("lms:d1", { section: ref("book_unit", S1), taken_on: "2026-12-18", items_total: 8, items_wrong: 1 })],
  });
  expect(ev.as_of).toBe(AT);
  expect(ev.units).toEqual([{ key: U, title: "1. Factors", sittings: [], before: "2026-12-18", on_the_day: [] }]);
  expect(ev.sittings).toEqual([]);
});

test("R95 d2: sitting on given_on stands in on_the_day and not in unit.sittings", () => {
  const ev = run({
    sittings: [sit("lms:d2", { section: ref("book_unit", S1), taken_on: GIVEN, items_total: 6, items_wrong: 0 })],
  });
  expect(ev.units).toEqual([{ key: U, title: "1. Factors", sittings: [], on_the_day: ["lms:d2"] }]);
  expect(ev.sittings.map((s) => ({ key: s.key, day: s.day, right: s.right, total: s.total }))).toEqual([
    { key: "lms:d2", day: GIVEN, right: 6, total: 6 },
  ]);
});

test("R95 e: sitting matched only by words stays out of unit U", () => {
  const ev = run({
    sittings: [sit("lms:e1", { label: "DailyTest Factors", kind: "daily_test", taken_on: "2026-12-24", items_total: 4, items_wrong: 0 })],
  });
  expect(ev.units[0]?.sittings).toEqual([]);
  expect(ev.sittings.map((s) => [s.key, s.label, s.section])).toEqual([["lms:e1", "DailyTest Factors", undefined]]);
});

test("R95 f: repeated section keeps both ordered by day then key with first flag only on first", () => {
  const ev = run({
    sittings: [
      sit("lms:f2", { section: ref("book_unit", S1), taken_on: "2026-12-26", try_state: "later", items_total: 10, items_wrong: 1 }),
      sit("lms:f1", { section: ref("book_unit", S1), taken_on: "2026-12-22", try_state: "first", items_total: 10, items_wrong: 3 }),
    ],
  });
  expect(ev.units[0]?.sittings).toEqual(["lms:f1", "lms:f2"]);
  expect(ev.sittings.map((s) => ({ key: s.key, day: s.day, first: s.first }))).toEqual([
    { key: "lms:f1", day: "2026-12-22", first: true },
    { key: "lms:f2", day: "2026-12-26", first: false },
  ]);
});

test("R95 g: undated sitting uses Seoul day of read_at, omits day, and sorts last", () => {
  const ev = run({
    sittings: [
      sit("lms:g1", { section: ref("book_unit", S2), date_state: "unknown", taken_on: undefined, read_at: "2026-12-23T16:00:00Z" }),
      sit("lms:g2", { section: ref("book_unit", S1), date_state: "known", taken_on: "2026-12-25" }),
    ],
  });
  expect(ev.sittings.map((s) => ({ key: s.key, day: s.day, read_on: s.read_on }))).toEqual([
    { key: "lms:g2", day: "2026-12-25", read_on: undefined },
    { key: "lms:g1", day: undefined, read_on: "2026-12-24" },
  ]);
  expect(ev.units[0]?.sittings).toEqual(["lms:g2", "lms:g1"]);
});

test("R95 h: homework naming no unit leaves units empty and keeps sittings list", () => {
  const ev = run({
    units: [],
    sittings: [sit("lms:h1", { section: ref("book_unit", S1), taken_on: "2026-12-23" })],
  });
  expect(ev.units).toEqual([]);
  expect(ev.sittings.map((s) => s.key)).toEqual(["lms:h1"]);
});

test("R95 i: never read gives null as_of; failed newer reading keeps older as_of and code", () => {
  const never = run({ reading: null });
  expect([never.as_of, never.failed, never.copy]).toEqual([null, undefined, undefined]);
  const failed = run({ reading: { student: PUPILS.vega.key, at: OLD_AT, code: "read_failed" } });
  expect([failed.as_of, failed.failed, failed.copy]).toEqual([OLD_AT, "read_failed", undefined]);
});

test("R95 j: copy flag is emitted only when reading.copy is true", () => {
  const fromCopy = run({ reading: { student: PUPILS.vega.key, at: AT, copy: true } });
  const notCopy = run({ reading: { student: PUPILS.vega.key, at: AT, copy: false } });
  expect(fromCopy.copy).toBe(true);
  expect("copy" in notCopy).toBe(false);
});

test("R95 k: whole false is preserved when search had a continuation", () => {
  const ev = run({ whole: false, sittings: [sit("lms:k1", { section: ref("book_unit", S1) })] });
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBeUndefined();
});

test("R95 l: draft of homework_check is byte for byte identical with and without evidence", () => {
  const cases = [
    run({ sittings: [sit("lms:a1", { section: ref("book_unit", S2), items_total: 10, items_wrong: 2 })], answers: [ans("lms:a1", 3, "wrong"), ans("lms:a1", 7, "blank")] }),
    run({ sittings: [sit("lms:b1", { section: ref("book_unit", S1), items_total: 5, items_wrong: 1 })], answers: [ans("lms:b1", 2, "wrong"), ans("lms:b1", 4, "unread", "ungraded")] }),
    run({ sittings: [sit("lms:c1", { section: ref("book_unit", S1), items_total: 10, items_wrong: 3 })], answers: [ans("lms:c1", 5, "wrong")] }),
    run({ sittings: [sit("lms:d1", { section: ref("book_unit", S1), taken_on: "2026-12-18" })] }),
    run({ sittings: [sit("lms:d2", { section: ref("book_unit", S1), taken_on: GIVEN })] }),
    run({ sittings: [sit("lms:e1", { label: "Factors", kind: "daily_test" })] }),
    run({ sittings: [sit("lms:f1", { section: ref("book_unit", S1), try_state: "first" }), sit("lms:f2", { section: ref("book_unit", S1), try_state: "later" })] }),
    run({ sittings: [sit("lms:g1", { section: ref("book_unit", S2), date_state: "unknown", taken_on: undefined, read_at: "2026-12-23T16:00:00Z" })] }),
    run({ units: [] }),
    run({ reading: null }),
    run({ reading: { student: PUPILS.vega.key, at: AT, copy: true } }),
    run({ reading: { student: PUPILS.vega.key, at: AT, part: true } }),
    run({ whole: false }),
    run({ sittings: [sit("lms:u1", { section: ref("book_unit", S1), try_state: "unknown" })] }),
    run({ parts: [{ line: 0, on: "sitting", key: "lms:p1", how: "solve" }], sittings: [sit("lms:p1", { section: undefined })] }),
  ];
  const input = { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: TODAY };
  const baseFacts = { homework: hw([U]), board: [], book: [...BOOK] };
  const edits = { torn: [0], grade: "3" };
  const without = homeworkCheckKind.derive(input, baseFacts, edits);
  const withoutBytes = canonical(without);
  const withoutDigest = drawn(homeworkCheckKind, input, baseFacts, edits).digest;
  const withoutPress = canonical(homeworkCheckKind.press(input, without, baseFacts));
  for (const ev of cases) {
    const withFacts = { ...baseFacts, evidence: ev };
    const withDraft = homeworkCheckKind.derive(input, withFacts, edits);
    expect(canonical(withDraft)).toBe(withoutBytes);
    expect(drawn(homeworkCheckKind, input, withFacts, edits).digest).toBe(withoutDigest);
    expect(canonical(homeworkCheckKind.press(input, withDraft, withFacts))).toBe(withoutPress);
  }
});

test("R95 below stops at cycles and matches homework.parts by key", () => {
  const cycle = new Map([["a", { parent: "b" }], ["b", { parent: "a" }]]);
  expect(below("a", U, cycle)).toBe(false);
  expect(below("a", "b", cycle)).toBe(true);
  const ev = run({
    parts: [
      { line: 0, on: "sitting", key: "lms:p1", how: "solve" },
      { line: 1, on: "paper", key: "paper:p2", how: "solve" },
      { line: 2, on: "sitting", key: "lms:old", how: "solve" },
    ],
    sittings: [
      sit("lms:p1", { label: "Named by part", section: undefined }),
      sit("lms:p2", { label: "Named by paper", section: undefined, paper: ref("paper", "paper:p2") }),
      sit("lms:old", { label: "Before window", section: undefined, taken_on: "2026-12-18" }),
    ],
  });
  expect(ev.units[0]?.sittings).toEqual([]);
  expect(ev.named).toEqual(["lms:p1", "lms:p2"]);
  expect("named" in run({ sittings: [sit("lms:none", { section: ref("book_unit", S1) })] })).toBe(false);
});

test("R95 A: overlong evidence keeps newest dated sittings, drops undated first, sets whole false, and cleans unit and named lists", () => {
  const days = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
  const sittings = [
    ...Array.from({ length: 10 }, (_, i) => sit(`lms:u${i}`, { section: ref("book_unit", S1), date_state: "unknown", taken_on: undefined, read_at: "2026-12-23T16:00:00Z" })),
    ...Array.from({ length: 120 }, (_, i) => sit(`lms:d${String(i).padStart(3, "0")}`, { section: ref("book_unit", S1), taken_on: days[Math.floor(i / 20)]! })),
  ];
  const ev = run({
    parts: [{ line: 0, on: "sitting", key: "lms:u0", how: "solve" }, { line: 1, on: "sitting", key: "lms:d119", how: "solve" }],
    sittings,
  });
  expect(bytesIn(canonical({ evidence: ev }))).toBeLessThanOrEqual(BOUNDS.beside);
  expect(ev.whole).toBe(false);
  expect(ev.sittings.length).toBeGreaterThan(0);
  expect(ev.sittings.length).toBeLessThan(120);
  expect(ev.sittings.every((s) => s.day !== undefined)).toBe(true);
  const kept = new Set(ev.sittings.map((s) => s.key));
  expect(kept.has("lms:d119")).toBe(true);
  expect(kept.has("lms:u0")).toBe(false);
  expect(ev.named).toEqual(["lms:d119"]);
  for (const k of ev.units[0]!.sittings) expect(kept.has(k)).toBe(true);
  for (const k of ev.units[0]!.on_the_day) expect(kept.has(k)).toBe(true);
});

test("R95 C: overlong labels, kinds, sources, and titles are cut to schema byte bounds", () => {
  const ev = run({
    book: [
      { key: U, parent: "ZZ01|10", title: "나".repeat(350), printed_no: "1" },
      { key: S1, parent: U, title: "다".repeat(350), printed_no: "1" },
    ],
    sittings: [sit("lms:c-cut", { label: "가".repeat(350), kind: "x".repeat(50), source: "y".repeat(50), section: ref("book_unit", S1) })],
  });
  expect(bytesIn(ev.units[0]!.title)).toBeLessThanOrEqual(BYTES.title);
  expect(bytesIn(ev.sittings[0]!.label)).toBeLessThanOrEqual(BYTES.title);
  expect(bytesIn(ev.sittings[0]!.section!.title)).toBeLessThanOrEqual(BYTES.title);
  expect(bytesIn(ev.sittings[0]!.kind)).toBeLessThanOrEqual(BYTES.code);
  expect(bytesIn(ev.sittings[0]!.source)).toBeLessThanOrEqual(BYTES.code);
});

test("R95 m: a line that he took from the book is tied by the key it keeps, though `units` does not name it", () => {
  const ev = run({
    units: [], parts: [{ line: 1, on: "book_unit", key: U, how: "solve" }],
    sittings: [sit("lms:m1", { section: ref("book_unit", S2) }), sit("lms:m2", { section: ref("book_unit", "ZZ01|12|1") })],
  });
  expect(ev.units.map((u) => [u.key, u.sittings])).toEqual([[U, ["lms:m1"]]]);
  expect(ev.sittings).toHaveLength(2);
});

test("R95 n: a unit of his second book, of which the read book holds nothing, still finds its sections and no neighbour's", () => {
  const ev = run({
    units: ["ZZ02|21"], sittings: [sit("lms:n1", { section: ref("book_unit", "ZZ02|21|3") }), sit("lms:n2", { section: ref("book_unit", "ZZ02|210|3") })],
  });
  expect(ev.units.map((u) => [u.key, u.sittings])).toEqual([["ZZ02|21", ["lms:n1"]]]);
});

test("R95 o: an answer that was looked at on paper and never read is neither right nor his open work", () => {
  const ev = run({ sittings: [sit("lms:o1", { section: ref("book_unit", S1), items_total: 5, items_wrong: 0 })], answers: [ans("lms:o1", 2, "unread", "graded", "checked_on_paper")] });
  expect(ev.sittings.map((s) => [s.right, s.wrong, s.unmarked])).toEqual([[4, [], []]]);
});

test("R95 p: reading.part true marks evidence whole false without failed", () => {
  const ev = run({ reading: { student: PUPILS.vega.key, at: AT, part: true } });
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBeUndefined();
  expect("copy" in ev).toBe(false);
  const noGivenDay = evidenceOf({
    homework: { key: HOMEWORK.vega, revision: "r1", props: { text: "Factors", state: "given", due_on: TODAY } },
    sittings: [], answers: [], book: BOOK, reading: { student: PUPILS.vega.key, at: AT, part: true }, today: TODAY, whole: true,
  });
  expect(noGivenDay.whole).toBe(false);
});

test("R95 q: sitting first carries true for first, false for later, and null when unknown or absent", () => {
  const ev = run({
    sittings: [
      sit("lms:q1", { section: ref("book_unit", S1), taken_on: "2026-12-22", try_state: "first" }),
      sit("lms:q2", { section: ref("book_unit", S1), taken_on: "2026-12-23", try_state: "later" }),
      sit("lms:q3", { section: ref("book_unit", S1), taken_on: "2026-12-24", try_state: "unknown" }),
      sit("lms:q4", { section: ref("book_unit", S1), taken_on: "2026-12-25", try_state: undefined }),
    ],
  });
  expect(ev.sittings.map((s) => [s.key, s.first])).toEqual([["lms:q1", true], ["lms:q2", false], ["lms:q3", null], ["lms:q4", null]]);
});
