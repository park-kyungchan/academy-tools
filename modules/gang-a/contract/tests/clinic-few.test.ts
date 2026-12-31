/** A new clinic begins with few items (his, 2026-12-26: "처음부터 적게 골라둬", choose few from the start). */
import { expect, test } from "bun:test";
import { ITEM_TYPES, ITEMS, PUPILS, TODAY } from "../invented/class.ts";
import clinic from "../job/kinds/clinic.ts";
import { firstTests, SPLIT_ABOVE, type SourceRow } from "../rules.ts";

type Rows = readonly SourceRow[];
/** A test of that day with n wrong answers. */
const wrong = (sitting: string, taken_on: string, n: number, more: object = {}): Rows[number][] => Array.from({ length: n }, (_, i) => ({
  sitting, label: sitting, kind: "section", taken_on, section: "ZZ01|11|1", answer: `a-${sitting}-${i}`, item: `${ITEMS[0]!.key}-${sitting}-${i}`, item_type: ITEM_TYPES[0].key,
  state: "open", copied: 0, number: i + 1, source: "lms", items_total: 40, items_wrong: n, grading: "graded", result: "wrong", item_label: "", type_label: "", difficulty: "2",
  form: "obj", section_title: "Step 1", course: "900000001001", book: "900000002001", ...more,
}) as unknown as Rows[number]);
const view = (sources: Rows, edits: object = {}) => clinic.derive({ student: PUPILS.mira.key, lms: PUPILS.mira.lms, day: TODAY }, clinic.facts.parse({ sources }), edits as never).content as unknown as { selected_sources: string[]; items: { key: string }[]; sources: { sitting: string; selected: boolean }[] };

test.each([
  ["nothing wrong", [], []],
  ["all of it fits on one paper", [["a", "2027-01-02", 7], ["b", "2027-01-05", 8]], ["a", "b"]],
  ["one more would not", [["a", "2027-01-02", 8], ["b", "2027-01-05", 8]], ["b"]],
  ["the newest alone is more than a paper: it is chosen, and he is offered to split it", [["a", "2027-01-02", 1], ["b", "2027-01-05", 16]], ["b"]],
  ["a small older one behind one that does not fit stays out: no hole in the days", [["a", "2027-01-02", 1], ["b", "2027-01-05", 14], ["c", "2027-01-06", 5]], ["c"]],
  ["a test whose day nobody knows comes last", [["a", "", 5], ["b", "2027-01-05", 12]], ["b"]],
] as const)("%s", (_, tests, chosen) => {
  const rows = tests.flatMap(([s, day, n]) => wrong(s, day, n));
  expect([...firstTests(rows)].sort()).toEqual([...chosen]);
  expect([...firstTests(rows.toReversed())].sort()).toEqual([...chosen]);
});

test("a pupil with 165 wrong items in 58 tests: one paper is chosen, and every test stands there to be added", () => {
  const rows = Array.from({ length: 58 }, (_, i) => wrong(`t${String(i).padStart(2, "0")}`, `2026-${i < 30 ? "11" : "12"}-${String((i % 30) + 1).padStart(2, "0")}`, i < 49 ? 3 : 2)).flat(), v = view(rows);
  expect(rows.length).toBe(165);
  expect([v.sources.length, v.items.length <= SPLIT_ABOVE, v.items.length]).toEqual([58, true, 14]);
  expect(v.selected_sources).toContain("t57");
});

test("what he leaves out calls no older test in, and his own list stands as he made it", () => {
  const rows = [...wrong("old", "2026-12-01", 10), ...wrong("mid", "2027-01-02", 6), ...wrong("new", "2027-01-05", 6)];
  expect(view(rows).selected_sources.sort()).toEqual(["mid", "new"]);
  expect(view(rows, { excluded_sources: ["new"] }).selected_sources).toEqual(["mid"]);
  expect(view(rows, { sources: ["mid", "new", "old"] }).items.length).toBe(22);
});

test("a test that has a clinic already counts for nothing in the new one", () => {
  const rows = [...wrong("daily", "2027-01-06", 9, { kind: "daily_test" }), ...wrong("new", "2027-01-05", 9), ...wrong("old", "2026-12-01", 6)];
  expect(view(rows).selected_sources.sort()).toEqual(["new", "old"]);
});
