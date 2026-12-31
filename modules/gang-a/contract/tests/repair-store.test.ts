/** Targeted regression tests for repairs in store/books.ts, store/from-results.ts, and store/papers.ts. */
import { expect, test } from "bun:test";
import { approvalDigest } from "../effect/approval.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { storeRef as ref } from "../keys.ts";
import type { Drawn, PressContext } from "../messages/context.ts";
import { press as pressSchema } from "../messages/press.ts";
import { bookActions, bookKey, Books, type Edition } from "../store/books.ts";
import { fromPress } from "../store/from-press.ts";
import { fromResults, type ItemRow, type Known, type Reading, type TestRow } from "../store/from-results.ts";
import { keyOf } from "../store/making.ts";
import type { StoredObject } from "../store/memory.ts";
import { sheetOf, wholeSheets } from "../store/papers.ts";
import type { EffectKind } from "../vocabulary.ts";

type Props = Record<string, unknown>;
const NOW = "2027-01-11T09:00:00Z";
const V = "p-testa";

function small() {
  const has = new Map<string, Props>();
  const of = (type: string): [string, Props][] =>
    [...has].filter(([k]) => k.startsWith(`${type}:`)).map(([k, p]) => [k.slice(type.length + 1), p]);
  const known: Known = {
    find: (t, k) => {
      const props = has.get(`${t}:${k}`);
      return props ? { key: k, revision: "r", props } : null;
    },
    ask: (fn, a) => {
      if (fn === "sql_answers_of_sitting") {
        return of("attempt_item")
          .filter(([, p]) => keyOf(p["sitting"]) === a["sitting"])
          .map(([key, p]) => ({ key, number: p["number"], result: p["result"], grading: p["grading"] }));
      }
      if (fn === "sql_board") {
        return of("paper")
          .filter(([, p]) => p["state"] !== "marked" && p["state"] !== "waived")
          .map(([key]) => ({ part: "paper", key }));
      }
      if (fn === "sql_sittings_by_number") {
        return of("sitting")
          .filter(([, p]) => (p["lms_paper_no"] ?? has.get(`paper:${keyOf(p["paper"])}`)?.["lms_paper_no"]) === a["lms_paper_no"])
          .map(([key, p]) => ({ key, taken_on: p["taken_on"] ?? "" }));
      }
      return [];
    },
  };
  const read = (r: Partial<Reading>, n = Infinity) => {
    const m = fromResults({ student: V, now: NOW, day: "2027-01-11", tests: [], editions: [], daysWithoutGap: true, ...r }, known);
    for (const a of m.batches.slice(0, n).flatMap((b) => b.actions)) {
      const t = a.parameters["this"] as { object_type: string; native_key: string };
      const id = `${t.object_type}:${t.native_key}`;
      if (has.has(id) && (a.action_type === "record_book" || a.action_type === "record_edition" || a.action_type === "record_unit")) {
        throw new Error(`exists_already: ${id}`);
      }
      has.set(id, {
        ...has.get(id),
        ...a.parameters,
        ...(a.action_type === "complete_sitting" ? { wrong_unlisted: 0 } : {}),
      });
    }
    return {
      ...m,
      said: m.batches.flatMap((b) =>
        b.actions.map((a) => `${a.action_type} ${(a.parameters["this"] as { native_key: string }).native_key}`),
      ),
    };
  };
  return { has, read, get: (id: string) => has.get(id) };
}

const item = (ordinal: number, result: string, more: Partial<ItemRow> = {}): ItemRow => ({
  ordinal,
  lectureKey: `80${ordinal}`,
  patNo: "70",
  patName: "Pattern A",
  type: "obj",
  difficulty: 2,
  maxScore: 10,
  result,
  ...more,
});

const testRow = (testing_no: string, items: ItemRow[], more: Partial<TestRow> = {}): TestRow => ({
  ass_no: "1005",
  testing_no,
  paper_no: `9${testing_no}`,
  paper_title: "[DailyTest] 1-1. Primes - Nova",
  taken_date: "2027-01-11",
  item_count: items.length,
  correct_count: items.filter((i) => i.result === "O").length,
  score: 50,
  items,
  ...more,
});

const sampleBook = (code: string, revision: string): Edition => ({
  code,
  courseKey: `90000000${code}`,
  label: `Compass E5-1 ${revision}`,
  name: "Compass E5-1",
  id: { brand: "Compass", middle: false, grade: 5, term: 1, volume: null },
  workbook: false,
  revision,
  curriculum: "",
  skipped: 0,
  units: [
    { key: `${code}|1`, parent: "", level: "large", title: "Numbers", no: "1", position: 1, chapter: "1", code: "1" },
    { key: `${code}|1-1`, parent: `${code}|1`, level: "small", title: "Primes", no: "1", position: 2, chapter: "1", code: "1-1" },
    { key: `${code}|1-1|1`, parent: `${code}|1-1`, level: "section", title: "STEP1", no: "1", position: 3, chapter: "1", code: "1-1", paper: `7${code}` },
  ],
});

interface World {
  has?: Record<string, Props>;
  ask?: Record<string, unknown | ((a: Props) => unknown)>;
}

const context = (w: World = {}): PressContext => ({
  teacher: "t-1",
  now: NOW,
  find: (t, k) => {
    const props = w.has?.[`${t}:${k}`];
    return props ? { key: k, revision: `r-${k}`, props } : null;
  },
  ask: (fn, a) => {
    const x = w.ask?.[fn];
    return typeof x === "function" ? (x as (args: Props) => unknown)(a as Props) : (x ?? []);
  },
  was: () => null,
  ruleOf: (k) => EFFECT_RULES[k as EffectKind],
  shown: () => null,
  there: () => null,
  draft: (p) => (p.do === "approve_text" || p.do === "request_effect" ? { digest: p.digest, stops: [], decisions: [], sittings: [], job: p.kind as Drawn["job"], pages: 1 } : null),
});

const obj = (key: string, props: Props): StoredObject => ({ key, revision: `r-${key}`, props });

test("R57 chapter-only books produce a large chapter unit without middle unit or crash", () => {
  const lms = {
    records: [
      {
        bookCode: "ZZ90",
        courseKeys: ["900000009090"],
        units: [
          {
            major: { no: "1", title: "Synthetic Fractions", code: "1" },
            middle: null,
            minor: null,
            bunitKey: 9101,
            sunitKey: 9201,
            sections: [
              { order: 1, name: "Intro", stepType: 1, status: "management" },
              { order: 2, name: "STEP1", stepType: 4, status: "paper_observed", paperNo: "930000000001" },
            ],
          },
        ],
      },
    ],
  };
  const pinned = {
    records: [
      {
        book: "Synthetic Book",
        cover: { code: "ZZ90" },
        units: [{ codes: { lms: { code: "1" } }, page: 12 }],
      },
    ],
  };
  const books = new Books(lms, pinned);
  const byCourse = books.ofCourse({ courseKey: "900000009090", name: "Synthetic Course" });
  const byPaper = books.ofPaper("930000000001");
  expect(byCourse).not.toBeNull();
  expect(byPaper).not.toBeNull();
  expect(byCourse!.units).toEqual([
    { key: "ZZ90|9101", parent: "", level: "large", title: "Synthetic Fractions", no: "1", position: 1, page: 12, chapter: "1", code: "1" },
    { key: "ZZ90|9101|2", parent: "ZZ90|9101", level: "section", title: "STEP1", no: "2", position: 2, chapter: "1", code: "1", section: "STEP1", paper: "930000000001" },
  ]);
  expect(byPaper!.units).toEqual(byCourse!.units);
  const actions = bookActions(byCourse!, () => false);
  expect(actions.filter((a) => a.action_type === "record_unit").map((a) => [a.parameters["level"], (a.parameters["parent"] as { native_key: string } | undefined)?.native_key])).toEqual([
    ["large", undefined],
    ["section", "ZZ90|9101"],
  ]);
});

test("R57 multi-batch reading broken off after batch 1 recovers the last unmarked written answer", () => {
  const s = small();
  s.has.set("paper:p1", { state: "printed", lms_paper_no: "91" });
  const items = [
    ...Array.from({ length: 62 }, (_, i) => item(i + 1, "X")),
    item(63, "O", { type: "des" }),
    item(64, "O", { type: "des" }),
  ];
  // Preload items and type so batch 1 holds read_sitting + first 63 answers.
  s.has.set("item_type:70", {});
  for (const i of items) s.has.set(`item:${i.lectureKey}`, {});
  const r = { tests: [testRow("1", items)] };
  const first = s.read(r, 1);
  expect(first.batches.length).toBeGreaterThan(1);
  expect(first.batches[0]!.actions[0]!.action_type).toBe("read_sitting");
  expect(first.batches[0]!.actions.length).toBe(64);
  expect(s.get("attempt_item:lms:1|63")).toMatchObject({ result: "unread", grading: "ungraded" });
  expect(s.get("attempt_item:lms:1|64")).toBeUndefined();
  expect(s.get("sitting:lms:1")).toMatchObject({ grading: "ungraded", items_wrong: 62 });

  const second = s.read(r);
  expect(second.said).toEqual(["read_answer lms:1|64", "complete_sitting lms:1"]);
  expect(s.get("attempt_item:lms:1|64")).toMatchObject({ result: "unread", grading: "ungraded" });
  expect(s.get("sitting:lms:1")).toMatchObject({ grading: "ungraded", items_wrong: 62 });
  expect(s.get("paper:p1")!["state"]).toBe("printed");
  expect(s.read(r)).toMatchObject({ batches: [], differs: [], left: [] });
});

test("R57 multi-batch graded sitting broken off after batch 1 recovers open_section and move_paper", () => {
  const book = sampleBook("ZZ81", "v1");
  for (const wrongCount of [63, 64]) {
    const s = small();
    const items = Array.from({ length: wrongCount }, (_, i) => item(i + 1, "X"));
    const r = { tests: [testRow("1", items, { paper_no: "7ZZ81" })], editions: [book] };
    // Preload book, items, and type so batch 1 holds read_sitting + first 63 answers.
    s.read({ editions: [book] });
    s.has.set("item_type:70", {});
    for (const i of items) s.has.set(`item:${i.lectureKey}`, {});
    s.has.set("paper:p1", { state: "printed", lms_paper_no: "7ZZ81" });
    const first = s.read(r, 1);
    expect(first.batches.length).toBeGreaterThan(1);
    expect(first.batches[0]!.actions[0]!.action_type).toBe("read_sitting");
    expect(first.batches[0]!.actions.length).toBe(64);
    expect(s.get(`section_state:${V}|ZZ81|1-1|1`)).toBeUndefined();
    expect(s.get("paper:p1")!["state"]).toBe("printed");

    const retry = s.read(r);
    expect(retry.said).toContain(`open_section ${V}|ZZ81|1-1|1`);
    expect(retry.said).toContain("move_paper p1");
    expect(s.get(`section_state:${V}|ZZ81|1-1|1`)).toBeDefined();
    expect(s.get("paper:p1")!["state"]).toBe("marked");
    expect(s.read(r)).toMatchObject({ batches: [], differs: [], left: [] });
  }
});

test("R57 two editions of one book in one reading record the book once", () => {
  const v1 = sampleBook("ZZ82", "v1");
  const v2 = sampleBook("ZZ83", "v2");
  expect(bookKey(v1)).toBe(bookKey(v2));

  const s = small();
  const res = s.read({ editions: [v1, v2] });
  expect(res.said.filter((x) => x.startsWith("record_book "))).toEqual([`record_book ${bookKey(v1)}`]);
  expect(res.said.filter((x) => x.startsWith("record_edition "))).toEqual(["record_edition ZZ82", "record_edition ZZ83"]);

  // Duplicate edition in the same reading also records book, edition, and units once.
  const s2 = small();
  const dup = s2.read({ editions: [v1, v1] });
  expect(dup.said.filter((x) => x.startsWith("record_book "))).toEqual([`record_book ${bookKey(v1)}`]);
  expect(dup.said.filter((x) => x.startsWith("record_edition "))).toEqual(["record_edition ZZ82"]);
});

test("R65 grade-level exam is a sheet of its own and can be printed and uploaded again", () => {
  const examProps: Props = { kind: "exam", state: "printed", title: "Midterm", grade: "E5", items: [ref("item", "1")], first_no: 1 };
  const clinicProps: Props = { kind: "similar_items", state: "printed", title: "Clinic", student: ref("student", V), items: [ref("item", "2")], first_no: 1 };
  const w: World = { has: { "paper:ex": examProps, "paper:c1": clinicProps } };
  const c = context(w);

  expect(sheetOf(c, obj("ex", examProps))).toEqual(["ex"]);
  expect(() => wholeSheets(c, ["ex"])).not.toThrow();
  for (const papers of [["ex", "c1"], ["c1", "ex"]]) expect(() => wholeSheets(c, papers)).not.toThrow();

  for (const kind of ["print", "drive"] as const) {
    const raw: Props = {
      tap: `tap-${kind}`,
      at: "2027-01-11T08:59:00Z",
      device: "pc",
      saw: {},
      do: "request_effect",
      kind,
      subject: "class:E5",
      thing: "ex",
      papers: ["ex"],
      day: "2027-01-11",
      recipient: kind === "print" ? "printer:x" : "folder:f",
      content: {},
      base: "",
      sheets_total: 1,
      pages_shown: 1,
    };
    const p = pressSchema.parse({ digest: approvalDigest(raw as never), ...raw });
    const made = fromPress(p, c);
    expect(made.ok).toBe(true);
  }
});

test("R60 a paper with first_no above 1 whose sheet is unknown refuses with sheet_incomplete", () => {
  const aProps: Props = { kind: "similar_items", state: "marked", title: "A", student: ref("student", V), items: [1, 2, 3, 4, 5].map((n) => ref("item", String(n))), first_no: 1 };
  const bProps: Props = { kind: "similar_items", state: "marked", title: "B", student: ref("student", V), items: [6, 7].map((n) => ref("item", String(n))), first_no: 6 };
  const cProps: Props = { kind: "similar_items", state: "printed", title: "C", student: ref("student", V), items: [ref("item", "8")], first_no: 1 };
  const c0 = context({ has: { "paper:a": aProps, "paper:b": bProps, "paper:c": cProps }, ask: { sql_board: [], sql_sheet_of_paper: [] } });
  expect(sheetOf(c0, obj("b", bProps))).toEqual([]);
  for (const papers of [["b"], ["a", "b"]]) expect(() => wholeSheets(c0, papers)).toThrow("sheet_incomplete");
  // Found by the paper itself, although something else went out for the pupil since.
  const c1 = context({ has: { "paper:a": aProps, "paper:b": bProps, "paper:c": cProps, "effect:e-old": { papers: [ref("paper", "a"), ref("paper", "b")] } }, ask: { sql_board: [], sql_sheet_of_paper: (a: Props) => (a["paper"] === "c" ? [] : [{ key: "e-old" }]) } });
  expect(sheetOf(c1, obj("b", bProps))).toEqual(["a", "b"]);
  for (const papers of [["a"], ["b"]]) expect(() => wholeSheets(c1, papers)).toThrow("sheet_incomplete");
  expect(() => wholeSheets(c1, ["a", "b"])).not.toThrow();
  // When first_no is 1 and no sheet record is returned, single-paper fallback stays.
  const c = context({ has: { "paper:a": aProps }, ask: { sql_board: [], sql_sheet_of_paper: [] } });
  expect(sheetOf(c, obj("a", aProps))).toEqual(["a"]);
  expect(() => wholeSheets(c, ["a"])).not.toThrow();
});
