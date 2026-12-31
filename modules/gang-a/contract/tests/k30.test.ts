/**
 * K30 contract tests (Items 2, 3, 4, 6):
 * - Item 2: sql_homework_results reads next lesson_record.previous_homework when no homework_check stands;
 *   pressed check goes before it; absent, no_grade, and no_next_lesson give cause and no result.
 * - Item 3: withHomeworkResults feeds record-graded homeworks into propose.ts `past` without guessing done_percent.
 * - Item 4: agrees & withoutUnknownCount handle `item_count_known` taken unchanged.
 * - Item 6: a later chapter test counts for a section when its items belong to that section through the item's own unit.
 * Invented pupils only.
 */
import { describe, expect, test } from "bun:test";
import { itemKey, PUPILS, SEED_TIME, TEACHER } from "../invented/class.ts";
import { composeRecord } from "../job/kinds/daily-record.ts";
import { isCopied, isFromRecord, isFromRecordHomework, recordKey, sectionStateKey, storeRef as ref } from "../keys.ts";
import { canonical } from "../canonical.ts";
import { ruleOfRows, ruleRows, withoutUnknownCount } from "../rules/kept.ts";
import { HOMEWORK_WEAK_GRADE, homeworkInputFrom, homeworkSteps, withHomeworkResults, type HomeworkInput, type HomeworkResultRow, type PastHomework } from "../rules/propose.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { agrees } from "../store/from-press.ts";

const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME } as const;
const dec = (key: string, more: Record<string, unknown> = {}) => ({
  this: ref("lesson_decision", key),
  proposal_by: "nobody",
  seen: [],
  options: ["ok"],
  choice: "ok",
  expected: "ok",
  check_on: "2027-01-20",
  blind: false,
  on_paper_first: false,
  ...WHO,
  ...more,
});

function writeRecord(s: ReturnType<typeof memoryStore>, pupil: string, day: string, props: Record<string, unknown>): void {
  const key = recordKey(pupil, day);
  const r = s.batch({
    request_id: `rec-${pupil}-${day}`,
    actions: [
      { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", key), student: ref("student", pupil), lesson_on: day, version: 1, written_at: SEED_TIME, ...props } },
      { request_id: "2", action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } },
    ],
  }, SEED_TIME);
  expect(r.ok).toBe(true);
}

function giveHw(s: ReturnType<typeof memoryStore>, id: string, pupil: string, givenOn: string, dueOn: string, units: string[], device = "read_back"): void {
  const r = s.batch({
    request_id: `hw-${id}`,
    actions: [{
      request_id: "1",
      action_type: "set_homework",
      parameters: {
        ...dec(`d-${id}`, { device, tapped_at: `${givenOn}T00:00:00Z` }),
        homework: ref("homework", id),
        student: ref("student", pupil),
        given_on: givenOn,
        due_on: dueOn,
        text: `- ${dueOn}까지\n- Work ${id}`,
        units: units.map((u) => ref("book_unit", u)),
        item_count: 6,
        free_days: 2,
      },
    }],
  }, SEED_TIME);
  expect(r.ok).toBe(true);
}

describe("K30.2 sql_homework_results", () => {
  test("reads next record grade, prefers pressed check, and reports exact causes for absent, no_grade, and no_next_lesson", () => {
    const s = memoryStore();
    const mira = PUPILS.mira.key;

    // 1. Homework with next record carrying grade "4" -> source: "record", grade: "4", from_day: next lesson.
    giveHw(s, "h-rec-grade", mira, "2026-12-01", "2026-12-03", ["ZZ01|11|1"]);
    writeRecord(s, mira, "2026-12-03", { attendance: "Y", previous_homework: "4" });

    // 2. Homework with pressed check AND next record carrying a different grade -> pressed check wins.
    giveHw(s, "h-rec-checked", mira, "2026-12-05", "2026-12-07", ["ZZ01|11|2"]);
    writeRecord(s, mira, "2026-12-07", { attendance: "Y", previous_homework: "1" });
    expect(s.batch({
      request_id: "chk-1",
      actions: [{
        request_id: "1",
        action_type: "check_homework",
        parameters: {
          this: ref("homework", "h-rec-checked"),
          check: ref("homework_check", "q-rec-checked"),
          state: "checked",
          done_percent: 100,
          not_done: [],
          grade: "5",
          blind: false,
          ...WHO,
          tapped_at: "2026-12-07T09:00:00Z",
        },
      }],
    }, SEED_TIME).ok).toBe(true);

    // 3. Next lesson absent -> no grade, cause "absent".
    giveHw(s, "h-rec-absent", mira, "2026-12-08", "2026-12-10", ["ZZ01|12|1"]);
    writeRecord(s, mira, "2026-12-10", { attendance: "N", previous_homework: "4" });

    // 4. Next lesson present but no grade ("-1") -> no grade, cause "no_grade".
    giveHw(s, "h-rec-nograde", mira, "2026-12-11", "2026-12-13", ["ZZ01|12|2"]);
    writeRecord(s, mira, "2026-12-13", { attendance: "Y", previous_homework: "-1" });

    // 5. No next lesson after given_on -> no grade, cause "no_next_lesson".
    giveHw(s, "h-rec-nonext", mira, "2026-12-20", "2026-12-22", ["ZZ01|21|1"]);

    const rows = s.fn("sql_homework_results", { student: mira }) as HomeworkResultRow[];
    const byId = new Map(rows.map((r) => [r.homework, r]));

    expect(byId.get("h-rec-grade")).toMatchObject({ source: "record", grade: "4", from_day: "2026-12-03", next_day: "2026-12-03", cause: "" });
    expect(byId.get("h-rec-checked")).toMatchObject({ source: "check", grade: "5", from_day: "2026-12-07", done_percent: "100", cause: "" });
    expect(byId.get("h-rec-absent")).toMatchObject({ source: "", grade: "", from_day: "", next_day: "2026-12-10", cause: "absent" });
    expect(byId.get("h-rec-nograde")).toMatchObject({ source: "", grade: "", from_day: "", next_day: "2026-12-13", cause: "no_grade" });
    expect(byId.get("h-rec-nonext")).toMatchObject({ source: "", grade: "", from_day: "", next_day: "", cause: "no_next_lesson" });
  });
});

describe("K30.3 next proposal starts from newest terminal homework", () => {
  test("withHomeworkResults puts record-graded terminal homework before older checked homework without guessing done_percent", () => {
    const book = [
      { key: "ZZ01|10", parent: "", level: "large", title: "Whole numbers", position: 1 },
      { key: "ZZ01|11", parent: "ZZ01|10", level: "small", title: "Prime factors", position: 2 },
      { key: "ZZ01|11|1", parent: "ZZ01|11", level: "section", title: "Step 1", position: 3 },
      { key: "ZZ01|11|2", parent: "ZZ01|11", level: "section", title: "Step 2", position: 4 },
      { key: "ZZ01|12", parent: "ZZ01|10", level: "small", title: "Common divisors", position: 5 },
      { key: "ZZ01|12|1", parent: "ZZ01|12", level: "section", title: "Step 1", position: 6 },
      { key: "ZZ01|12|2", parent: "ZZ01|12", level: "section", title: "Step 2", position: 7 },
    ];
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "", items: "6" },
      { section: "ZZ01|11|2", parent: "ZZ01|11", state: "", items: "6" },
      { section: "ZZ01|12|1", parent: "ZZ01|12", state: "", items: "6" },
      { section: "ZZ01|12|2", parent: "ZZ01|12", state: "", items: "6" },
    ];
    const olderChecked: PastHomework = {
      key: "h-old",
      given_on: "2027-01-02",
      due_on: "2027-01-04",
      item_count: 6,
      free_days: 1,
      done_percent: 100,
      copied: 0,
      absent_reason: "",
      units: JSON.stringify([ref("book_unit", "ZZ01|11|1")]),
      not_done: "[]",
    };
    const newerRecord: HomeworkResultRow = {
      homework: "h-fr-new",
      given_on: "2027-01-06",
      due_on: "2027-01-08",
      text: "Common divisors step 1",
      item_count: 6,
      free_days: 1,
      units: JSON.stringify([ref("book_unit", "ZZ01|12|1")]),
      parts: "[]",
      copied: 0,
      seen: "[]",
      source: "record",
      grade: "4",
      from_day: "2027-01-08",
      next_day: "2027-01-08",
      cause: "",
      done_percent: "",
      state: "given",
    };

    // Without merging newerRecord, proposal starts from olderChecked (ZZ01|11|2).
    const withoutNew = homeworkInputFrom({ book, sections, at: "", past: [olderChecked], today: "2027-01-09", due: "2027-01-11" })!;
    expect(homeworkSteps(withoutNew)?.units).toEqual(["ZZ01|11|2"]);

    // With merging newerRecord, proposal starts from newerRecord (ZZ01|12|2) and does not guess last_done_percent.
    const merged = withHomeworkResults([olderChecked], [newerRecord]);
    expect(merged[0]!.key).toBe("h-fr-new");
    expect(merged[0]!.done_percent).toBeNull();
    const withNew = homeworkInputFrom({ book, sections, at: "", past: merged, today: "2027-01-09", due: "2027-01-11" })!;
    const prop = homeworkSteps(withNew)!;
    expect(prop.units).toEqual(["ZZ01|12|2"]);
    expect(prop.reason).toBe("hw_rest_of_unit");
    expect(prop.facts.last_done_percent).toBeNull();

    // Grade "0" (not done) must not mark ZZ01|12|1 as passed.
    const undoneMerged = withHomeworkResults([olderChecked], [{ ...newerRecord, grade: "0" }]);
    const undoneInput = homeworkInputFrom({ book, sections, at: "", past: undoneMerged, today: "2027-01-09", due: "2027-01-11" })!;
    expect(homeworkSteps(undoneInput)?.units).toEqual(["ZZ01|11|2"]);
  });
});

describe("K30.4 item_count_known comparison and lookup", () => {
  const book = [
    { unit: "ZZ01|12|1", small: "ZZ01|12", test: false },
    { unit: "ZZ01|12|2", small: "ZZ01|12", test: false },
  ];

  test("value with item_count_known taken unchanged agrees, and withoutUnknownCount strips it for basis lookup", () => {
    expect(agrees({ units: ["ZZ01|12"], item_count_known: 0 }, { units: ["ZZ01|12"], item_count_known: 0 }, { rule: "homework_amount@2", book })).toBe(true);
    expect(agrees({ units: ["ZZ01|12|1", "ZZ01|12|2"], item_count_known: 8 }, { units: ["ZZ01|12"], item_count_known: 8 }, { rule: "homework_amount@2", book })).toBe(true);
    expect(agrees({ units: ["ZZ01|12"], item_count_known: 8 }, { units: ["ZZ01|12"], item_count: 8 }, { rule: "homework_amount@2", book })).toBe(true);
    expect(agrees({ units: ["ZZ01|12"], item_count: 8 }, { units: ["ZZ01|12"], item_count_known: 8 }, { rule: "homework_amount@2", book })).toBe(true);
    expect(agrees({ units: ["ZZ01|12"], item_count_known: 5 }, { units: ["ZZ01|12"], item_count_known: 8 }, { rule: "homework_amount@2", book })).toBe(false);

    expect(withoutUnknownCount("homework_amount@2", { units: ["ZZ01|12"], item_count_known: 0 })).toEqual({ units: ["ZZ01|12"] });
    expect(withoutUnknownCount("homework_amount@2", { units: ["ZZ01|12"], item_count: 8, item_count_known: 8 })).toEqual({ units: ["ZZ01|12"], item_count: 8, item_count_known: 8 });
    expect(withoutUnknownCount("clinic_from_wrong@1", { items: ["1"], item_count_known: 0 })).toEqual({ items: ["1"], item_count_known: 0 });
  });
});

describe("K30.6 chapter test counts for its own section only", () => {
  const markDone = (s: ReturnType<typeof memoryStore>, pupil: string, n: number, sec: string, on = "2026-12-21"): void => {
    const sk = sectionStateKey(pupil, sec);
    expect(s.batch({
      request_id: `k30-sec-${n}`,
      actions: [
        { request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", sk), student: ref("student", pupil), section: ref("book_unit", sec), since_on: "2026-12-20" } },
        { request_id: "2", action_type: "judge_section", parameters: { ...dec(`d-k30-done-${n}`, { choice: "done" }), section_state: ref("section_state", sk), verdict: "done", since_on: on } },
      ],
    }, SEED_TIME).ok).toBe(true);
  };

  const addItem = (s: ReturnType<typeof memoryStore>, key: string, unit: string): void => {
    expect(s.batch({
      request_id: `k30-item-${key}`,
      actions: [{ request_id: "1", action_type: "record_item", parameters: { this: ref("item", key), label: `Item ${key}`, unit: ref("book_unit", unit), written: false } }],
    }, SEED_TIME).ok).toBe(true);
  };

  // Of most tests the LMS names the wrong answers only. Counted by themselves they would be wrong ten times in ten, so such a test says nothing of one section.
  for (const total of [4, 5]) test(total === 4 ? "counts only answers whose item belongs to that section by its own unit, not the whole test or sibling sections" : "a test with one answer that is not listed counts for no section", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;
    markDone(s, deneb, 1, "ZZ01|11|1");
    markDone(s, deneb, 2, "ZZ01|12|1");

    // Items whose OWN unit is the section itself.
    addItem(s, "910000030101", "ZZ01|11|1");
    addItem(s, "910000030102", "ZZ01|11|1");
    addItem(s, "910000030103", "ZZ01|12|1");
    addItem(s, "910000030104", "ZZ01|12|1");

    // Chapter test on ZZ01|10: 4 answers listed, 3 wrong (1 in 11|1, 2 in 12|1), plus 1 right in 11|1.
    const chapSit = "lms:910000030001";
    expect(s.batch({
      request_id: "k30-chap-test",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", chapSit), student: ref("student", deneb), label: "Chapter 1 test", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-05", read_at: SEED_TIME, try_state: "first", items_total: total, items_wrong: 3, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|1`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030101"), section: ref("book_unit", "ZZ01|10"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "3", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|2`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030102"), section: ref("book_unit", "ZZ01|10"), number: 2, label: "2", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "4", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|3`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030103"), section: ref("book_unit", "ZZ01|10"), number: 3, label: "3", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "5", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|4`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030104"), section: ref("book_unit", "ZZ01|10"), number: 4, label: "4", result: "blank", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    const tries = s.fn("sql_tries_after_done", { student: deneb }) as { section: string; items: number; wrong: number }[];
    if (total === 5) { expect(tries).toEqual([]); return; }
    // ZZ01|11|1 gets only its 2 answers (1 wrong, 1 right), not the 4 items and 3 wrong of the test.
    expect(tries.filter((r) => r.section === "ZZ01|11|1")).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 2, wrong: 1 })]);
    // ZZ01|12|1 gets only its 2 wrong/blank answers.
    expect(tries.filter((r) => r.section === "ZZ01|12|1")).toEqual([expect.objectContaining({ section: "ZZ01|12|1", items: 2, wrong: 2 })]);

    const due = s.fn("sql_tries_of_due", { students: [deneb], since: "2026-12-01" }) as { section: string; items: number; wrong: number; own_items: number; own_wrong: number }[];
    // Deneb has seeded SITTINGS.deneb (10 items, 0 wrong) plus this 4-item, 3-wrong chapter test.
    expect(due.filter((r) => r.section === "ZZ01|11|1")).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 2, wrong: 1, own_items: 14, own_wrong: 3 })]);
    expect(due.filter((r) => r.section === "ZZ01|12|1")).toEqual([expect.objectContaining({ section: "ZZ01|12|1", items: 2, wrong: 2, own_items: 14, own_wrong: 3 })]);
  });

  test("other section all wrong does not touch this section; small-unit item counts for its section, large-unit item does not", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;
    markDone(s, deneb, 11, "ZZ01|11|1");
    markDone(s, deneb, 12, "ZZ01|12|1");

    // All answers in ZZ01|12|1 are wrong; one item has only small unit ZZ01|11 (u.parent) and one has chapter ZZ01|10.
    addItem(s, "910000030201", "ZZ01|12|1");
    addItem(s, "910000030202", "ZZ01|12|1");
    addItem(s, "910000030203", "ZZ01|10");

    const chapSit = "lms:910000030002";
    expect(s.batch({
      request_id: "k30-chap-other",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", chapSit), student: ref("student", deneb), label: "Chapter 1 test 2", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-05", read_at: SEED_TIME, try_state: "first", items_total: 4, items_wrong: 4, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|1`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030201"), section: ref("book_unit", "ZZ01|10"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "3", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|2`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030202"), section: ref("book_unit", "ZZ01|10"), number: 2, label: "2", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        // itemKey(1) has unit ZZ01|11 (u.parent of ZZ01|11|1).
        { request_id: "4", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|3`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", itemKey(1)), section: ref("book_unit", "ZZ01|10"), number: 3, label: "3", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        // Chapter-level item ZZ01|10.
        { request_id: "5", action_type: "read_answer", parameters: { this: ref("attempt_item", `${chapSit}|4`), student: ref("student", deneb), sitting: ref("sitting", chapSit), item: ref("item", "910000030203"), section: ref("book_unit", "ZZ01|10"), number: 4, label: "4", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    const tries = s.fn("sql_tries_after_done", { student: deneb }) as { section: string; items: number; wrong: number }[];
    // ZZ01|11|1 gets itemKey(1) (small unit ZZ01|11 = u.parent), NOT 910000030203 (large unit ZZ01|10).
    expect(tries.filter((r) => r.section === "ZZ01|11|1")).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 1, wrong: 1 })]);
    expect(tries.filter((r) => r.section === "ZZ01|12|1")).toEqual([expect.objectContaining({ section: "ZZ01|12|1", items: 2, wrong: 2 })]);
  });

  test("K37: test on large unit and exam on nothing count answers by small unit only; middle-unit item counts nowhere; absent section gets nothing", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;
    // Mark three sections done across three small units (ZZ01|11, ZZ01|12, ZZ01|21).
    markDone(s, deneb, 31, "ZZ01|11|1");
    markDone(s, deneb, 32, "ZZ01|12|1");
    markDone(s, deneb, 33, "ZZ01|21|1");

    // Add a middle-level unit (section < small < middle < large) and an item naming it.
    expect(s.batch({
      request_id: "k37-middle-unit",
      actions: [
        { request_id: "1", action_type: "record_unit", parameters: { this: ref("book_unit", "ZZ01|10|m1"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|10"), level: "middle", title: "Middle 1", printed_no: "1", position: 99 } },
        { request_id: "2", action_type: "record_item", parameters: { this: ref("item", "910000037001"), label: "Middle item", unit: ref("book_unit", "ZZ01|10|m1"), written: false } },
      ],
    }, SEED_TIME).ok).toBe(true);

    // Real-data shape: items name small units (itemKey(1) -> ZZ01|11, itemKey(2) -> ZZ01|12, 910000037001 -> middle).
    // 1. Test hanging on large unit ZZ01|10.
    const largeSit = "lms:910000037010";
    expect(s.batch({
      request_id: "k37-large-test",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", largeSit), student: ref("student", deneb), label: "Large unit test", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-05", read_at: SEED_TIME, try_state: "first", items_total: 4, items_wrong: 2, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${largeSit}|1`), student: ref("student", deneb), sitting: ref("sitting", largeSit), item: ref("item", itemKey(1)), number: 1, label: "1", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "3", action_type: "read_answer", parameters: { this: ref("attempt_item", `${largeSit}|2`), student: ref("student", deneb), sitting: ref("sitting", largeSit), item: ref("item", itemKey(4)), number: 2, label: "2", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "4", action_type: "read_answer", parameters: { this: ref("attempt_item", `${largeSit}|3`), student: ref("student", deneb), sitting: ref("sitting", largeSit), item: ref("item", itemKey(2)), number: 3, label: "3", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
        { request_id: "5", action_type: "read_answer", parameters: { this: ref("attempt_item", `${largeSit}|4`), student: ref("student", deneb), sitting: ref("sitting", largeSit), item: ref("item", "910000037001"), number: 4, label: "4", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    // 2. Exam hanging on nothing (no section on sitting).
    const examSit = "lms:910000037020";
    expect(s.batch({
      request_id: "k37-exam-none",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", examSit), student: ref("student", deneb), label: "Exam on nothing", kind: "exam", date_state: "known", taken_on: "2027-01-06", read_at: SEED_TIME, try_state: "first", items_total: 4, items_wrong: 2, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${examSit}|1`), student: ref("student", deneb), sitting: ref("sitting", examSit), item: ref("item", itemKey(1)), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        { request_id: "3", action_type: "read_answer", parameters: { this: ref("attempt_item", `${examSit}|2`), student: ref("student", deneb), sitting: ref("sitting", examSit), item: ref("item", itemKey(2)), number: 2, label: "2", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        { request_id: "4", action_type: "read_answer", parameters: { this: ref("attempt_item", `${examSit}|3`), student: ref("student", deneb), sitting: ref("sitting", examSit), item: ref("item", itemKey(5)), number: 3, label: "3", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        { request_id: "5", action_type: "read_answer", parameters: { this: ref("attempt_item", `${examSit}|4`), student: ref("student", deneb), sitting: ref("sitting", examSit), item: ref("item", "910000037001"), number: 4, label: "4", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    // Note: itemKey(1), itemKey(4) -> ZZ01|11; itemKey(2), itemKey(5) -> ZZ01|12; 910000037001 -> middle.
    // ZZ01|11|1: largeSit (2 items, 1 wrong) + examSit (1 item, 1 wrong) = 3 items, 2 wrong.
    // ZZ01|12|1: largeSit (1 item, 1 wrong) + examSit (2 items, 0 wrong) = 3 items, 1 wrong.
    // ZZ01|21|1: absent from both -> no row.
    const tries = s.fn("sql_tries_after_done", { student: deneb }) as { section: string; items: number; wrong: number }[];
    expect(tries.filter((r) => r.section === "ZZ01|11|1")).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 3, wrong: 2 })]);
    expect(tries.filter((r) => r.section === "ZZ01|12|1")).toEqual([expect.objectContaining({ section: "ZZ01|12|1", items: 3, wrong: 1 })]);
    expect(tries.filter((r) => r.section === "ZZ01|21|1")).toEqual([]);

    const due = s.fn("sql_tries_of_due", { students: [deneb], since: "2026-12-01" }) as { section: string; items: number; wrong: number; own_items: number; own_wrong: number }[];
    // Deneb seeded sitting (10, 0) + largeSit (4, 2) + examSit (4, 2) = 18 items, 4 wrong total.
    expect(due.filter((r) => r.section === "ZZ01|11|1")).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 3, wrong: 2, own_items: 18, own_wrong: 4 })]);
    expect(due.filter((r) => r.section === "ZZ01|12|1")).toEqual([expect.objectContaining({ section: "ZZ01|12|1", items: 3, wrong: 1, own_items: 18, own_wrong: 4 })]);
    expect(due.filter((r) => r.section === "ZZ01|21|1")).toEqual([]);
  });

  test("K37: direct sitting on section keeps its whole count even with wrong_unlisted > 0", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;
    markDone(s, deneb, 41, "ZZ01|11|1");
    expect(s.batch({
      request_id: "k37-direct-unlisted",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", "lms:910000037040"), student: ref("student", deneb), label: "Direct unlisted", kind: "section", section: ref("book_unit", "ZZ01|11|1"), date_state: "known", taken_on: "2027-01-05", read_at: SEED_TIME, try_state: "first", items_total: 6, items_wrong: 2, wrong_unlisted: 2, grading: "graded" } },
      ],
    }, SEED_TIME).ok).toBe(true);
    const tries = s.fn("sql_tries_after_done", { student: deneb }) as { section: string; items: number; wrong: number }[];
    expect(tries).toEqual([expect.objectContaining({ section: "ZZ01|11|1", items: 6, wrong: 2 })]);
  });

  test("chapter sitting with wrong_unlisted > 0, wrong answer without item, or unlisted wrong answers does not count at all", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;
    markDone(s, deneb, 21, "ZZ01|11|1");
    addItem(s, "910000030301", "ZZ01|11|1");

    // 1. wrong_unlisted > 0
    const sUnlisted = "lms:910000030003";
    expect(s.batch({
      request_id: "k30-chap-unlisted",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", sUnlisted), student: ref("student", deneb), label: "Unlisted", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-05", read_at: SEED_TIME, try_state: "first", items_total: 5, items_wrong: 2, wrong_unlisted: 1, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${sUnlisted}|1`), student: ref("student", deneb), sitting: ref("sitting", sUnlisted), item: ref("item", "910000030301"), section: ref("book_unit", "ZZ01|10"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-05" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    // 2. Wrong answer without an item
    const sNoItem = "lms:910000030004";
    expect(s.batch({
      request_id: "k30-chap-noitem",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", sNoItem), student: ref("student", deneb), label: "No item", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-06", read_at: SEED_TIME, try_state: "first", items_total: 5, items_wrong: 2, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${sNoItem}|1`), student: ref("student", deneb), sitting: ref("sitting", sNoItem), item: ref("item", "910000030301"), section: ref("book_unit", "ZZ01|10"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        { request_id: "3", action_type: "read_answer", parameters: { this: ref("attempt_item", `${sNoItem}|2`), student: ref("student", deneb), sitting: ref("sitting", sNoItem), section: ref("book_unit", "ZZ01|10"), number: 2, label: "2", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    // 3. items_wrong > listed wrong answers (even with wrong_unlisted omitted/0)
    const sTooFew = "lms:910000030005";
    expect(s.batch({
      request_id: "k30-chap-toofew",
      actions: [
        { request_id: "1", action_type: "read_sitting", parameters: { this: ref("sitting", sTooFew), student: ref("student", deneb), label: "Too few", kind: "lms_unit_test", section: ref("book_unit", "ZZ01|10"), date_state: "known", taken_on: "2027-01-07", read_at: SEED_TIME, try_state: "first", items_total: 5, items_wrong: 2, grading: "graded" } },
        { request_id: "2", action_type: "read_answer", parameters: { this: ref("attempt_item", `${sTooFew}|1`), student: ref("student", deneb), sitting: ref("sitting", sTooFew), item: ref("item", "910000030301"), section: ref("book_unit", "ZZ01|10"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-07" } },
      ],
    }, SEED_TIME).ok).toBe(true);

    expect(s.fn("sql_tries_after_done", { student: deneb })).toEqual([]);
    expect(s.fn("sql_tries_of_due", { students: [deneb], since: "2026-12-01" })).toEqual([]);
  });
});

describe("K30b.2 weak grade from record caps new small units at 1 and round-trips through kept basis", () => {
  const book = [
    { unit: "ZZ01|11|1", small: "ZZ01|11", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
    { unit: "ZZ01|11|2", small: "ZZ01|11", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
    { unit: "ZZ01|12|1", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
    { unit: "ZZ01|12|2", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
    { unit: "ZZ01|13|1", small: "ZZ01|13", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
    { unit: "ZZ01|13|2", small: "ZZ01|13", chapter: "ZZ01|10", test: false, items: 6, state: "" as const },
  ];

  test("grade below HOMEWORK_WEAK_GRADE (4) gives 1 new unit, grade 4 gives 2, pressed check uses grade when present, basis round-trips", () => {
    expect(HOMEWORK_WEAK_GRADE).toBe(4);

    const weakInput: HomeworkInput = {
      book,
      at: "ZZ01|12",
      past: [{ units: ["ZZ01|11"], done_percent: null, not_done: [], reason: "", grade: "2" }],
      days: 4,
      left_out: [],
    };
    const weak = homeworkSteps(weakInput)!;
    expect(weak.units).toEqual(["ZZ01|12"]);
    expect(weak.reason).toBe("hw_less_after_undone");
    expect(weak.facts.small_units).toBe(1);
    expect(weak.facts.last_done_percent).toBeNull();

    const strong = homeworkSteps({
      ...weakInput,
      past: [{ units: ["ZZ01|11"], done_percent: null, not_done: [], reason: "", grade: "4" }],
    })!;
    expect(strong.units).toEqual(["ZZ01|12", "ZZ01|13"]);
    expect(strong.reason).toBe("hw_next_units");
    expect(strong.facts.small_units).toBe(2);

    // Grade "0" passes no section.
    const zero = homeworkSteps({
      ...weakInput,
      at: "",
      past: [{ units: ["ZZ01|11"], done_percent: null, not_done: [], reason: "", grade: "0" }],
    })!;
    expect(zero.units).toEqual(["ZZ01|11"]);

    // K42: pressed check with a grade (0..5) is judged by grade alone, not percent.
    const pressedWeakGrade = homeworkSteps({
      ...weakInput,
      past: [{ units: ["ZZ01|11"], done_percent: 100, not_done: [], reason: "", grade: "2" }],
    })!;
    expect(pressedWeakGrade.units).toEqual(["ZZ01|12"]);
    expect(pressedWeakGrade.reason).toBe("hw_less_after_undone");

    const pressedGoodGrade = homeworkSteps({
      ...weakInput,
      past: [{ units: ["ZZ01|11"], done_percent: 70, not_done: [], reason: "", grade: "5" }],
    })!;
    expect(pressedGoodGrade.units).toEqual(["ZZ01|12", "ZZ01|13"]);
    expect(pressedGoodGrade.reason).toBe("hw_next_units");

    // Kept basis round-trips with done_percent: null and grade intact.
    const rows = ruleRows("homework_amount@2", { units: weak.units, item_count: weak.item_count }, canonical(weakInput), SEED_TIME);
    const opened = ruleOfRows(rows)!;
    expect(opened).not.toBeNull();
    const basis = opened.basis as HomeworkInput;
    expect(basis.past[0]).toEqual({ units: ["ZZ01|11"], done_percent: null, not_done: [], reason: "", grade: "2" });
    expect(homeworkSteps(basis)).toEqual(weak);
  });
});

describe("K30b.4 read-back decision/homework is not a press for attendance", () => {
  test("isFromRecord/isFromRecordHomework classify d-fr-/h-fr- keys without changing isCopied", () => {
    expect(isFromRecord("d-fr-abc12345")).toBe(true);
    expect(isFromRecord("d-tap-abc12345")).toBe(false);
    expect(isFromRecord("d-copy-abc12345")).toBe(false);
    expect(isFromRecordHomework("h-fr-abc12345")).toBe(true);
    expect(isFromRecordHomework("h-tap-abc12345")).toBe(false);
    expect(isCopied("d-fr-abc12345")).toBe(false);
    expect(isCopied("d-copy-abc12345")).toBe(true);
  });

  test("pupil with only a read-back homework on that day has no attendance filled in by composeRecord", () => {
    const day = "2027-01-11";
    const input = { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day, first_day: false };
    const frHwRow = {
      what: "homework",
      key: "h-fr-abc12345",
      unit: "",
      text: "Step 1",
      state: "given",
      n: 6,
      copied: 0,
      title: "",
      book: "",
      level: "",
      paper_no: "",
    };
    const frDecidedRow = {
      key: "d-fr-abc12345",
      kind: "set_homework",
      choice: "6 items",
      proven: 1,
      decided_at: `${day}T00:00:00Z`,
      object: "homework:h-fr-abc12345",
      label: "Step 1",
    };

    const onlyFr = composeRecord(input, { record: null, decided: [frDecidedRow], day_told: [frHwRow] });
    expect(onlyFr.attendance).toBe("");

    const withOwnDec = composeRecord(input, {
      record: null,
      decided: [frDecidedRow, { ...frDecidedRow, key: "d-tap-own12345", object: "" }],
      day_told: [frHwRow],
    });
    expect(withOwnDec.attendance).toBe("Y");

    const withOwnHw = composeRecord(input, {
      record: null,
      decided: [frDecidedRow],
      day_told: [{ ...frHwRow, key: "h-tap-own12345" }],
    });
    expect(withOwnHw.attendance).toBe("Y");
  });
});
