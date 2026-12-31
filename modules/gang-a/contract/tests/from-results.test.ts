/** What a reading of the LMS becomes (R57), against a store in small that only keeps what it is given. */
import { expect, test } from "bun:test";
import { keyOf } from "../store/making.ts";
import type { Edition } from "../store/books.ts";
import { fromResults, placeOf, testKind, testLabel, type ItemRow, type Known, type Reading, type TestRow } from "../store/from-results.ts";

type Props = Record<string, unknown>;
const NOW = "2027-01-11T09:00:00Z", V = "p-a";
function small() {
  const has = new Map<string, Props>(), of = (type: string): [string, Props][] => [...has].filter(([k]) => k.startsWith(`${type}:`)).map(([k, p]) => [k.slice(type.length + 1), p]);
  const known: Known = {
    find: (t, k) => { const props = has.get(`${t}:${k}`); return props ? { key: k, revision: "r", props } : null; },
    ask: (fn, a) => fn === "sql_answers_of_sitting" ? of("attempt_item").filter(([, p]) => keyOf(p["sitting"]) === a["sitting"]).map(([key, p]) => ({ key, number: p["number"], result: p["result"], grading: p["grading"] }))
      : fn === "sql_board" ? of("paper").filter(([, p]) => p["state"] !== "marked" && p["state"] !== "waived").map(([key]) => ({ part: "paper", key }))
      : fn === "sql_sittings_by_number" ? of("sitting").filter(([, p]) => (p["lms_paper_no"] ?? has.get(`paper:${keyOf(p["paper"])}`)?.["lms_paper_no"]) === a["lms_paper_no"]).map(([key, p]) => ({ key, taken_on: p["taken_on"] ?? "" })) : [],
  };
  /** Keeps the first `n` batches, as a reading that is broken off after them. */
  const read = (r: Partial<Reading>, n = Infinity) => {
    const m = fromResults({ student: V, now: NOW, day: "2027-01-11", tests: [], editions: [], daysWithoutGap: true, ...r }, known);
    for (const a of m.batches.slice(0, n).flatMap((b) => b.actions)) { const t = a.parameters["this"] as { object_type: string; native_key: string }, id = `${t.object_type}:${t.native_key}`; has.set(id, { ...has.get(id), ...a.parameters, ...(a.action_type === "complete_sitting" ? { wrong_unlisted: 0 } : {}) }); }
    return { ...m, said: m.batches.flatMap((b) => b.actions.map((a) => `${a.action_type} ${(a.parameters["this"] as { native_key: string }).native_key}`)) };
  };
  return { has, read, get: (id: string) => has.get(id) };
}
const item = (ordinal: number, result: string, more: Partial<ItemRow> = {}): ItemRow => ({ ordinal, lectureKey: `80${ordinal}`, patNo: "70", patName: "A type", type: "obj", difficulty: 2, maxScore: 10, result, ...more });
const row = (testing_no: string, more: Partial<TestRow> = {}): TestRow => ({ ass_no: "1005", testing_no, paper_no: `9${testing_no}`, paper_title: "[DailyTest] 1-1. Numbers - Vega", taken_date: "2027-01-11", item_count: 3, correct_count: 2, score: 67, items: [item(1, "O"), item(2, "X"), item(3, "O")], ...more });
const book: Edition = { code: "ZZ41", courseKey: "900000001041", label: "Compass", name: "Compass", id: { middle: true, term: 1 } as never, workbook: false, revision: "v1", curriculum: "", skipped: 0,
  units: [{ key: "ZZ41|1", parent: "", level: "large", title: "Numbers", no: "1", position: 1, chapter: "1", code: "1" }, { key: "ZZ41|1-1", parent: "ZZ41|1", level: "small", title: "Primes", no: "1", position: 2, chapter: "1", code: "1-1" }, { key: "ZZ41|1-1|1", parent: "ZZ41|1-1", level: "section", title: "Step 1", no: "1", position: 3, chapter: "1", code: "1-1", paper: "555" }] };

test("R57 the second reading of the same answer keeps nothing", () => {
  const s = small(), r = { tests: [row("1"), row("2", { items: [item(1, "O"), item(2, "O", { type: "des" }), item(3, "X")] })], editions: [book] };
  expect(s.read(r).batches.length).toBeGreaterThan(2);
  expect(s.read(r)).toMatchObject({ batches: [], differs: [], left: [] });
});
test("R57 a reading broken off after any batch is completed by the next one, each batch with one name", () => {
  const r = { tests: [row("1"), row("2")], editions: [book] }, whole = small(), all = whole.read(r);
  expect(new Set(all.batches.map((b) => b.request_id)).size).toBe(all.batches.length);
  for (let n = 0; n < all.batches.length; n++) {
    const s = small();
    s.read(r, n); s.read(r);
    expect({ n, has: [...s.has.keys()].sort() }).toEqual({ n, has: [...whole.has.keys()].sort() });
  }
});
test("R57 a written answer is right on the LMS until he marks it, so here it waits; an X was marked by somebody", () => {
  const s = small();
  s.read({ tests: [row("1", { correct_count: 2, items: [item(1, "O"), item(2, "O", { type: "des" }), item(3, "X", { type: "des" })] })] });
  expect(s.get("sitting:lms:1")).toMatchObject({ grading: "ungraded", items_total: 3, items_wrong: 1 });
  expect([s.get("attempt_item:lms:1|2"), s.get("attempt_item:lms:1|3"), s.get("attempt_item:lms:1|1")]).toMatchObject([{ result: "unread", grading: "ungraded" }, { result: "wrong", grading: "graded" }, undefined as never]);
});
test("R57 his own mark is never written over: the difference is told and kept", () => {
  const s = small(), r = { tests: [row("1")] };
  s.read(r);
  s.has.set("attempt_item:lms:1|2", { ...s.get("attempt_item:lms:1|2"), result: "right" });
  s.has.set("sitting:lms:1", { ...s.get("sitting:lms:1"), items_wrong: 0 });
  expect(s.read(r)).toMatchObject({ batches: [], differs: [{ sitting: "lms:1", numbers: [2] }] });
});
test("R57 a test whose items were not read stays ungraded and gets its answers when they are there", () => {
  const s = small();
  expect(s.read({ tests: [row("1", { items: [] })] }).left).toEqual([{ test: "lms:1", why: "items_not_read" }]);
  // Its wrong ones are counted and not listed, so nothing says that the store knows them.
  expect(s.get("sitting:lms:1")).toMatchObject({ grading: "ungraded", items_wrong: 1, wrong_unlisted: 1 });
  expect(s.read({ tests: [row("1", { items: [] })] })).toMatchObject({ batches: [], left: [{ why: "items_not_read" }] });
  expect(s.read({ tests: [row("1")] }).said.filter((x) => !x.startsWith("record_"))).toEqual(["read_answer lms:1|2", "complete_sitting lms:1"]);
  expect(s.get("sitting:lms:1")).toMatchObject({ grading: "graded", items_wrong: 1, wrong_unlisted: 0 });
  expect(s.read({ tests: [row("1")] })).toMatchObject({ batches: [], differs: [], left: [] });
  expect(small().read({ tests: [row("3", { items: [], correct_count: null, score: null, item_count: 5 })] })).toMatchObject({ batches: [], left: [{ test: "lms:3", why: "no_result_yet" }] });
  // As edu-ops sends one that was worked while its items did not come.
  expect(small().read({ tests: [row("3", { items: [], correct_count: null, score: 67, item_count: 5, wrong_ordinals: null })] })).toMatchObject({ batches: [], left: [{ test: "lms:3", why: "items_not_read" }] });
});
test("R57 completed by the next reading a test counts by its answers: one that waits stays ungraded, one without a wrong answer is graded, and its paper with it", () => {
  const go = (items: ItemRow[], more: Partial<TestRow> = {}) => { const s = small(); s.has.set("paper:c", { state: "printed", lms_paper_no: "91" }); s.read({ tests: [row("1", { items: [], ...more })] }); s.read({ tests: [row("1", { items, ...more })] }); return [s.get("sitting:lms:1")!["grading"], s.get("sitting:lms:1")!["items_wrong"], s.get("paper:c")!["state"]]; };
  expect(go([item(1, "O"), item(2, "X"), item(3, "O", { type: "des" })])).toEqual(["ungraded", 1, "printed"]);
  expect(go([item(1, "O"), item(2, "O"), item(3, "O")], { correct_count: 3 })).toEqual(["graded", 0, "marked"]);
  // Somebody marked one more there since the first reading: what the answers say counts.
  expect(go([item(1, "X"), item(2, "X"), item(3, "O")])).toEqual(["graded", 2, "marked"]);
});
test("R57 a reading broken off while it completes a test is ended by the next one", () => {
  const many = Array.from({ length: 70 }, (_, i) => item(i + 1, "X")), first = row("1", { items: [], item_count: 70, correct_count: 0 }), whole = small();
  whole.read({ tests: [first] });
  const batches = whole.read({ tests: [row("1", { items: many })] }).batches.length;
  expect(batches).toBeGreaterThan(2);
  for (let n = 0; n < batches; n++) { const s = small(); s.read({ tests: [first] }); s.read({ tests: [row("1", { items: many })] }, n); s.read({ tests: [row("1", { items: many })] }); expect({ n, ...s.get("sitting:lms:1") }).toMatchObject({ n, grading: "graded", items_wrong: 70, wrong_unlisted: 0 }); }
});
test("R57 a graded test that counts wrong ones nobody listed differs only by more than those", () => {
  const go = (wrong_unlisted: number) => { const s = small(); s.has.set("sitting:lms:1", { grading: "graded", items_wrong: 1, wrong_unlisted, items_total: 3 }); if (!wrong_unlisted) s.has.set("attempt_item:lms:1|3", { sitting: { object_type: "sitting", native_key: "lms:1" }, number: 3, result: "wrong", grading: "graded" }); return s.read({ tests: [row("1")] }).differs; };
  expect([go(1), go(0)]).toEqual([[], [{ sitting: "lms:1", numbers: [2, 3] }]]);
});
test("R57 a first try only when every day is read, a later one when the paper was worked before", () => {
  const tries = (gap: boolean) => { const s = small(); s.read({ daysWithoutGap: !gap, tests: [row("2", { paper_no: "77" }), row("1", { paper_no: "77", taken_date: "2027-01-04" }), row("3", { paper_no: null })] }); return ["1", "2", "3"].map((k) => s.get(`sitting:lms:${k}`)!["try_state"]); };
  expect([tries(false), tries(true)]).toEqual([["first", "later", "unknown"], ["unknown", "later", "unknown"]]);
  // The same paper on a day nobody knows: neither first nor later.
  const s = small(); s.read({ tests: [row("1", { paper_no: "77", taken_date: null })] }); s.read({ tests: [row("2", { paper_no: "77" })] });
  expect(s.get("sitting:lms:2")!["try_state"]).toBe("unknown");
});
test("R57 a paper that waits is found by its number and marked only when nothing of it is unmarked", () => {
  const w = (items: ItemRow[]) => { const s = small(); s.has.set("paper:c", { state: "printed", lms_paper_no: "91" }); s.read({ tests: [row("1", { items })] }); return [keyOf(s.get("sitting:lms:1")!["paper"]), s.get("paper:c")!["state"]]; };
  expect([w([item(1, "X")]), w([item(1, "O", { type: "des" })])]).toEqual([["c", "marked"], ["c", "printed"]]);
});
test("R57 a section is known by the number of its paper and opens its state once; its day has no year and stays unknown", () => {
  const s = small(), m = s.read({ editions: [book], sections: [{ testingNo: "8", paperNo: "555", sourceTitle: "Step 1", correctCount: 2, itemCount: 3, items: [item(1, "X")] }, { testingNo: "9", paperNo: "555", sourceTitle: "Step 1", correctCount: 3, itemCount: 3, items: [item(1, "O")] }] });
  expect(m.said.filter((x) => x.startsWith("open_section"))).toEqual([`open_section ${V}|ZZ41|1-1|1`]);
  expect(s.get("sitting:lms:8")).toMatchObject({ kind: "section", date_state: "unknown", section: { native_key: "ZZ41|1-1|1" } });
  expect(s.get("sitting:lms:8")!["taken_on"]).toBeUndefined();
  // Named in both answers it is one test.
  expect(small().read({ tests: [row("8")], sections: [{ testingNo: "8", paperNo: "555", sourceTitle: "x", itemCount: 1, correctCount: 1 }] }).said.filter((x) => x.startsWith("read_sitting"))).toEqual(["read_sitting lms:8"]);
});
test("R57 the kind and the unit of a test come from its title; two places are none", () => {
  const kind = (ass_no: string, paper_title: string) => testKind({ ass_no, paper_title });
  expect([kind("1002", "x"), kind("1005", "[DailyTest] 1. A"), kind("1005", "[DailyTest] 1. A 대단원 총괄"), kind("1000", "x"), kind("1", "[강아워크북평가] x"), kind("1", "[단원평가] x"), kind("1", "[대단원 TEST] x"), kind("1", "constructor")])
    .toEqual(["section", "daily_test", "lms_unit_test", "certification", "workbook_test", "lms_unit_test", "book_unit_test", "other"]);
  const t = row("1", { paper_title: "[DailyTest] 1-1. Primes - Vega", paper_no: "4" });
  expect([testLabel(t.paper_title, "Vega"), testLabel("A - B - Other")]).toEqual(["[DailyTest] 1-1. Primes", "A - B"]);
  expect(placeOf(t, "[DailyTest] 1-1. Primes", [book])).toMatchObject({ edition: "ZZ41", section: "ZZ41|1-1" });
  expect([placeOf(t, "[DailyTest] 1-1. Primes", [book, { ...book, code: "ZZ42" }]), placeOf(t, "[DailyTest] 1-2. Primes", [book])]).toEqual([null, null]);
});
