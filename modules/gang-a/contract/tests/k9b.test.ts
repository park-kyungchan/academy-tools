/**
 * Order K9b contract tests:
 * - Point 14: pure `dayFacts(rows, day, ...)` in `contract/rules/record.ts`, shared by terminal notes and `daily-record.ts`.
 * - Point 15: corrections (오답풀이) told without a press for section, DailyTest, unit test, and clinic,
 *   same-day (`, 오답풀이까지 완료`) and earlier-day (`<title>, <unit> <what> 오답풀이 완료`).
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { StoreAction } from "../effect/store.ts";
import { HOMEWORK, NEXT_LESSON, PUPIL_LIST, PUPILS, TEACHER, TODAY, itemKey } from "../invented/class.ts";
import { play } from "../invented/play.ts";
import { composeRecord, type DayToldRow, type TestRow } from "../job/kinds/daily-record.ts";
import { answerKey, sectionStateKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { dayFacts, dayNotes, progressLine, type DoneToday } from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";
import type { MemoryStore } from "../store/memory.ts";

const AT = `${TODAY}T09:30:00Z`;
const EARLIER = "2027-01-06";
const EARLIER_AT = `${EARLIER}T09:30:00Z`;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: AT };
const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const core = (key: string, at = AT): Record<string, unknown> => ({
  this: ref("lesson_decision", key), teacher: ref("teacher", TEACHER), device: "pc", tapped_at: at,
  proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "done", blind: false, on_paper_first: false,
});
const check = { expected: "right later", check_on: "2027-02-22" };

let batchSeq = 0;
function keep(m: MemoryStore, ...actions: StoreAction[]): void {
  const r = m.batch({ request_id: `k9b-${++batchSeq}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, AT);
  expect(r.ok ? [] : [r.item, r.code, ...r.failed, r.field ?? ""]).toEqual([]);
}

const toldOf = (m: MemoryStore, student: string, day = TODAY): DayToldRow[] =>
  m.fn("sql_day_told", { student, day }) as DayToldRow[];
const testsOf = (m: MemoryStore, student: string, day = TODAY): TestRow[] =>
  m.fn("sql_tests_of_day", { student, day }) as TestRow[];

// ---- Point 14: One pure function from the day to its notes ----

test("K9b.14 dayFacts matches daily-record composeRecord for every pupil on the invented day (terminal vs screen)", () => {
  const store = memoryStore();
  expect(play(store).filter((s) => s.wrong.length)).toEqual([]);

  for (const p of PUPIL_LIST) {
    const rows = toldOf(store, p.key, TODAY);
    const tests = testsOf(store, p.key, TODAY);
    for (const first_day of [false, true]) {
      const terminalNotes = dayNotes(dayFacts(rows, TODAY, { first_day }));
      const screen = composeRecord(
        { student: p.key, lms: p.lms, day: TODAY, first_day },
        { record: null, decided: [], day_told: rows, tests, reminders: [], proposal: null },
      );
      expect({ pupil: p.key, first_day, notes: terminalNotes }).toEqual({ pupil: p.key, first_day, notes: screen.notes });
    }
  }
});

test("K9b.14 dayFacts handles homework, check grade, first_day, DailyTest points & code, blank_test, clinic, section", () => {
  const m = memoryStore();
  const V = PUPILS.vega.key;
  const ST = ref("student", V);
  keep(m,
    act("open_section", { this: ref("section_state", sectionStateKey(V, "ZZ01|12|1")), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
    act("judge_section", { ...core("d-14-sec"), ...check, section_state: ref("section_state", sectionStateKey(V, "ZZ01|12|1")), verdict: "done", since_on: TODAY }),
    act("set_homework", { ...core("d-14-hw"), ...check, homework: ref("homework", "h-14"), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: "2027-01-18까지\nStep 2, 1-8", units: [ref("book_unit", "ZZ01|12|2")], item_count: 8, free_days: 5 }),
    act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-14"), state: "checked", done_percent: 100, grade: "A", blind: false, ...WHO }),
    act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }),
    act("record_sitting", { this: ref("sitting", "own:dt-14"), student: ST, label: "DailyTest", kind: "daily_test", source: "paper", section: ref("book_unit", "ZZ01|11"), lms_paper_no: "940000000011", date_state: "known", taken_on: TODAY, read_at: AT, try_state: "first", items_total: 10, items_wrong: 1, grading: "graded", final_points: "90", ...WHO }),
    act("keep_step", { this: ref("lesson_step", "s-14-bt"), student: ST, unit: ref("book_unit", "ZZ01|11"), step: "blank_test", done: true, on_day: TODAY, ...WHO }),
  );
  const rows = toldOf(m, V, TODAY);
  const f = dayFacts(rows, TODAY, { first_day: false, draft_sources: ["own:dt-14"] });
  expect(f.daily_test).toBe("9");
  expect(f.previous_homework).toBe("4");
  expect(f.homework).toBe("- 2027-01-18까지\n- Step 2, 1-8");
  expect(f.done.map(progressLine)).toEqual([
    "Orrery 1-1, Prime factors DailyTest 기본 90점",
    "Orrery 1-1, Prime factors 개념백지테스트 완료",
    "Orrery 1-1, Common divisors Step 1 완료",
  ]);
  const fFirst = dayFacts(rows, TODAY, { first_day: true, draft_sources: ["own:dt-14"] });
  expect(fFirst.previous_homework).toBeUndefined();
  expect(dayNotes(fFirst)).not.toContain("previousHomeworkAssessment");
});

// ---- Point 15: Corrections (오답풀이) told without a press ----

const V = PUPILS.vega.key;
const ST_V = ref("student", V);

function recordSitting(
  m: MemoryStore,
  key: string,
  opts: {
    student?: string;
    kind: "section" | "daily_test" | "book_unit_test" | "lms_unit_test" | "clinic";
    source?: "lms" | "paper";
    section?: string;
    paper?: string;
    paperNo?: string;
    label: string;
    takenOn: string;
    total?: number;
    points?: string;
    lmsPoints?: string;
    wrongNums: number[];
    blankNums?: number[];
  },
): void {
  const st = ref("student", opts.student ?? V);
  const blankSet = new Set(opts.blankNums ?? []);
  const allWrong = [...opts.wrongNums, ...(opts.blankNums ?? [])];
  const src = opts.source ?? (key.startsWith("lms:") ? "lms" : "paper");
  const base = {
    this: ref("sitting", key), student: st, label: opts.label, kind: opts.kind,
    ...(opts.section ? { section: ref("book_unit", opts.section) } : {}),
    ...(opts.paper ? { paper: ref("paper", opts.paper) } : {}),
    ...(opts.paperNo ? { lms_paper_no: opts.paperNo } : {}),
    date_state: "known", taken_on: opts.takenOn, read_at: opts.takenOn === TODAY ? AT : EARLIER_AT,
    try_state: "first", items_total: opts.total ?? 10, items_wrong: allWrong.length, grading: "graded",
    ...(opts.points !== undefined ? { final_points: opts.points } : {}),
    ...(opts.lmsPoints !== undefined ? { lms_points: opts.lmsPoints } : {}),
  };
  keep(m,
    src === "lms" ? act("read_sitting", base) : act("record_sitting", { ...base, source: src, ...WHO }),
    ...allWrong.map((n) => act("record_answer", {
      this: ref("attempt_item", answerKey(key, n)), student: st, sitting: ref("sitting", key),
      ...(opts.section ? { section: ref("book_unit", opts.section) } : {}),
      number: n, label: String(n), result: blankSet.has(n) ? "blank" : "wrong",
      try_state: "first", help: "alone", grading: "graded", opened_on: opts.takenOn,
    })),
  );
}

function judgeItem(
  m: MemoryStore,
  decKey: string,
  sittingKey: string,
  num: number,
  verdict: "done" | "done_no_working" | "checked_on_paper" | "waived" | "assumed" | "open",
  opts: { at?: string; supersedes?: string; correction?: "typo" | "new_fact" | "changed_mind" } = {},
): void {
  keep(m, act("judge_item", {
    ...core(decKey, opts.at ?? AT), ...check, choice: verdict,
    attempt_item: ref("attempt_item", answerKey(sittingKey, num)),
    verdict,
    solved_again: verdict === "done" || verdict === "done_no_working",
    ...(opts.supersedes ? { supersedes: ref("lesson_decision", opts.supersedes), correction: opts.correction ?? "typo" } : {}),
  }));
}

function assertBothWays(m: MemoryStore, student: string, day = TODAY): { lines: string[]; notes: string } {
  const rows = toldOf(m, student, day);
  const tests = testsOf(m, student, day);
  const facts = dayFacts(rows, day, { first_day: false });
  const notes = dayNotes(facts);
  const lms = PUPIL_LIST.find((p) => p.key === student)!.lms;
  const screen = composeRecord(
    { student, lms, day, first_day: false },
    { record: null, decided: [], day_told: rows, tests, reminders: [], proposal: null },
  );
  expect(notes).toBe(screen.notes);
  return { lines: facts.done.map(progressLine), notes };
}

test("K9b.15 same-day: each of the four (section, DailyTest, unit test, clinic) ends with ', 오답풀이까지 완료' only when all wrong answers are settled with work", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }));

  // 1) Section: wrong #1 and blank #2, both settled today -> section done today.
  keep(m, act("open_section", { this: ref("section_state", sectionStateKey(V, "ZZ01|12|1")), student: ST_V, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }));
  recordSitting(m, "lms:920000000101", { kind: "section", section: "ZZ01|12|1", label: "Common divisors, step 1", takenOn: TODAY, wrongNums: [1], blankNums: [2] });
  judgeItem(m, "d-15-s1", "lms:920000000101", 1, "done");
  judgeItem(m, "d-15-s2", "lms:920000000101", 2, "done_no_working");
  keep(m, act("judge_section", { ...core("d-15-sec"), ...check, section_state: ref("section_state", sectionStateKey(V, "ZZ01|12|1")), verdict: "done", since_on: TODAY }));

  // 2) DailyTest: wrong #3 settled today (checked_on_paper).
  recordSitting(m, "own:dt-15", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: TODAY, points: "90", wrongNums: [3] });
  judgeItem(m, "d-15-dt1", "own:dt-15", 3, "checked_on_paper");

  // 3) Unit test (lms_unit_test): wrong #4 settled today (done).
  recordSitting(m, "lms:920000000103", { kind: "lms_unit_test", section: "ZZ01|12", label: "Common divisors unit test", takenOn: TODAY, lmsPoints: "85", wrongNums: [4] });
  judgeItem(m, "d-15-ut1", "lms:920000000103", 4, "done");

  // 4) Clinic: wrong #5 settled today (done).
  keep(m, act("choose_clinic", {
    ...core("d-15-cl-c"), ...check, paper: ref("paper", "c-15-cl"), student: ST_V, kind: "wrong_items",
    occasion: "book_or_lesson", title: "Prime clinic", sources: [], items: [11, 14, 17].map((n) => ref("item", itemKey(n))),
    types: [], dropped: [], made_on: TODAY, section: ref("book_unit", "ZZ01|11|1"),
  }));
  recordSitting(m, "own:cl-15", { kind: "clinic", paper: "c-15-cl", section: "ZZ01|11|1", label: "Prime clinic", takenOn: TODAY, total: 3, wrongNums: [5] });
  keep(m, act("move_paper", { this: ref("paper", "c-15-cl"), state: "marked" }));
  judgeItem(m, "d-15-cl1", "own:cl-15", 5, "done");

  const { lines } = assertBothWays(m, V, TODAY);
  expect(lines).toContain("Orrery 1-1, Common divisors Step 1 완료, 오답풀이까지 완료");
  expect(lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 90점, 오답풀이까지 완료");
  expect(lines).toContain("Orrery 1-1, Common divisors 단원평가 85점, 오답풀이까지 완료");
  expect(lines).toContain("Orrery 1-1, 오답클리닉 3문항 완료, 오답풀이까지 완료");
});

test("K9b.15 earlier-day: each of the four whose last open answer is settled today gets its own '<title>, <unit> <what> 오답풀이 완료' line", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }));

  // 1) Section from EARLIER: #1 done on EARLIER, #2 done TODAY -> last open settled TODAY.
  recordSitting(m, "lms:920000000201", { kind: "section", section: "ZZ01|21|1", label: "Linear eq step 1", takenOn: EARLIER, wrongNums: [1, 2] });
  judgeItem(m, "d-15e-s1", "lms:920000000201", 1, "done", { at: EARLIER_AT });
  judgeItem(m, "d-15e-s2", "lms:920000000201", 2, "done", { at: AT });

  // 2) DailyTest from EARLIER: #3 settled TODAY.
  recordSitting(m, "own:dt-15e", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: EARLIER, points: "80", wrongNums: [3] });
  judgeItem(m, "d-15e-dt", "own:dt-15e", 3, "done", { at: AT });

  // 3) Unit test (book_unit_test) from EARLIER: #4 settled TODAY.
  recordSitting(m, "own:ut-15e", { kind: "book_unit_test", section: "ZZ01|12", label: "Unit test", takenOn: EARLIER, points: "75", wrongNums: [4] });
  judgeItem(m, "d-15e-ut", "own:ut-15e", 4, "checked_on_paper", { at: AT });

  // 4) Clinic from EARLIER: #5 settled TODAY.
  keep(m, act("choose_clinic", {
    ...core("d-15e-cl-c", EARLIER_AT), ...check, paper: ref("paper", "c-15e-cl"), student: ST_V, kind: "similar_items",
    occasion: "weak_concept", title: "Similar clinic", sources: [], items: [11, 14].map((n) => ref("item", itemKey(n))),
    types: [], dropped: [], made_on: EARLIER, section: ref("book_unit", "ZZ01|12|2"),
  }));
  recordSitting(m, "own:cl-15e", { kind: "clinic", paper: "c-15e-cl", section: "ZZ01|12|2", label: "Similar clinic", takenOn: EARLIER, total: 2, wrongNums: [5] });
  keep(m, act("move_paper", { this: ref("paper", "c-15e-cl"), state: "marked" }));
  judgeItem(m, "d-15e-cl", "own:cl-15e", 5, "done", { at: AT });

  const { lines } = assertBothWays(m, V, TODAY);
  expect(lines).toContain("Orrery 1-1, Linear equations Step 1 오답풀이 완료");
  expect(lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 오답풀이 완료");
  expect(lines).toContain("Orrery 1-1, Common divisors 단원평가 오답풀이 완료");
  expect(lines).toContain("Orrery 1-1, Common divisors Step 2 유사클리닉 오답풀이 완료");
});

test("K9b.15 nothing wrong, one still open, and waived alone tell nothing about corrections", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" }));

  // Nothing wrong (100 points, 0 wrong).
  recordSitting(m, "own:dt-perfect", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: TODAY, points: "100", wrongNums: [] });

  // One still open (#1 done, #2 open).
  recordSitting(m, "own:dt-half", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000012", label: "DailyTest", takenOn: TODAY, points: "80", wrongNums: [1, 2] });
  judgeItem(m, "d-15n-1", "own:dt-half", 1, "done");

  // Waived alone on same-day unit test.
  recordSitting(m, "own:ut-waived", { kind: "book_unit_test", section: "ZZ01|12", label: "Unit test", takenOn: TODAY, points: "90", wrongNums: [1] });
  judgeItem(m, "d-15n-w1", "own:ut-waived", 1, "waived");

  // Earlier-day sitting: waived alone -> tells nothing.
  recordSitting(m, "lms:920000000301", { kind: "section", section: "ZZ01|21|2", label: "Linear eq step 2", takenOn: EARLIER, wrongNums: [1] });
  judgeItem(m, "d-15n-w2", "lms:920000000301", 1, "waived");

  // Earlier-day sitting: #1 done EARLIER, #2 waived TODAY -> no work done today -> tells nothing.
  recordSitting(m, "lms:920000000302", { kind: "lms_unit_test", section: "ZZ01|21", label: "Linear eq unit test", takenOn: EARLIER, lmsPoints: "80", wrongNums: [1, 2] });
  judgeItem(m, "d-15n-w3", "lms:920000000302", 1, "done", { at: EARLIER_AT });
  judgeItem(m, "d-15n-w4", "lms:920000000302", 2, "waived", { at: AT });

  const { lines } = assertBothWays(m, V, TODAY);
  expect(lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 100점");
  expect(lines).toContain("Orrery 1-1, Prime factors DailyTest 발전 80점");
  expect(lines).toContain("Orrery 1-1, Common divisors 단원평가 90점");
  expect(lines.some((l) => l.includes("오답풀이"))).toBe(false);
});

test("K9b.15 two books: settled in one book and open in the other stay separate and name each book", () => {
  const m = memoryStore();
  // Give Vega ZZ02 (Lantern 1-1) alongside ZZ01 (Orrery 1-1).
  keep(m, act("give_book", { this: ref("student_book", studentBookKey(V, "ZZ02")), student: ST_V, edition: ref("book_edition", "ZZ02"), role: "review", from_on: "2026-11-02" }));

  // Book 1 (Orrery 1-1, ZZ01|12|1): earlier sitting settled today.
  recordSitting(m, "lms:920000000401", { kind: "section", section: "ZZ01|12|1", label: "Step 1", takenOn: EARLIER, wrongNums: [1] });
  judgeItem(m, "d-15b-1", "lms:920000000401", 1, "done");

  // Book 2 (Lantern 1-1, ZZ02|10|1): earlier sitting still open.
  recordSitting(m, "lms:920000000402", { kind: "section", section: "ZZ02|10|1", label: "All of it", takenOn: EARLIER, wrongNums: [1] });

  const before = assertBothWays(m, V, TODAY);
  expect(before.lines).toEqual(["Orrery 1-1, Common divisors Step 1 오답풀이 완료"]);

  // Now settle Book 2 as well -> both books appear with their own titles.
  judgeItem(m, "d-15b-2", "lms:920000000402", 1, "done");
  const after = assertBothWays(m, V, TODAY);
  expect(after.lines).toContain("Orrery 1-1, Common divisors Step 1 오답풀이 완료");
  expect(after.lines).toContain("Lantern 1-1, Review All of it 오답풀이 완료");
});

test("K9b.15 an answer settled and then taken back removes 오답풀이 from both same-day and earlier-day lines", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }));

  // Same-day DailyTest + earlier-day unit test.
  recordSitting(m, "own:dt-tb", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: TODAY, points: "90", wrongNums: [1] });
  recordSitting(m, "own:ut-tb", { kind: "book_unit_test", section: "ZZ01|12", label: "Unit test", takenOn: EARLIER, points: "80", wrongNums: [2] });

  judgeItem(m, "d-15tb-1", "own:dt-tb", 1, "done");
  judgeItem(m, "d-15tb-2", "own:ut-tb", 2, "done");
  const settled = assertBothWays(m, V, TODAY);
  expect(settled.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 90점, 오답풀이까지 완료");
  expect(settled.lines).toContain("Orrery 1-1, Common divisors 단원평가 오답풀이 완료");

  // Take both back to open!
  judgeItem(m, "d-15tb-1b", "own:dt-tb", 1, "open", { supersedes: "d-15tb-1", correction: "typo" });
  judgeItem(m, "d-15tb-2b", "own:ut-tb", 2, "open", { supersedes: "d-15tb-2", correction: "changed_mind" });
  const undone = assertBothWays(m, V, TODAY);
  expect(undone.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 90점");
  expect(undone.lines.some((l) => l.includes("오답풀이"))).toBe(false);
});

test("K9b.15 two sittings of one paper: independent LMS attempts stay isolated, and LMS+own pair respects open answers", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" }));

  // A) Two LMS attempts of the SAME paper (940000000011):
  //    Attempt 1 (EARLIER): wrong #1 settled TODAY -> earlier-day 오답풀이 완료.
  //    Attempt 2 (TODAY, 80점): wrong #2 STILL OPEN -> today's line has NO 오답풀이까지 완료.
  recordSitting(m, "lms:920000000501", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: EARLIER, lmsPoints: "70", wrongNums: [1] });
  recordSitting(m, "lms:920000000502", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: TODAY, lmsPoints: "80", wrongNums: [2] });
  judgeItem(m, "d-15p-1", "lms:920000000501", 1, "done");

  // B) Two readings (lms + own) of ONE paper (940000000012) on TODAY:
  //    lms has wrong #3 still open; own overrides points to 70 with 0 wrong listed -> must NOT say 오답풀이까지 완료 until #3 is settled!
  recordSitting(m, "lms:920000000503", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000012", label: "DailyTest", takenOn: TODAY, lmsPoints: "90", wrongNums: [3] });
  recordSitting(m, "own:dt-503", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000012", label: "DailyTest", takenOn: TODAY, points: "70", wrongNums: [] });

  const first = assertBothWays(m, V, TODAY);
  expect(first.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 오답풀이 완료");
  expect(first.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 80점");
  expect(first.lines).toContain("Orrery 1-1, Prime factors DailyTest 발전 70점");
  expect(first.lines.some((l) => l.includes("오답풀이까지 완료"))).toBe(false);

  // Settle #3 on the LMS reading of paper 940000000012 -> now own's speaking line gets ', 오답풀이까지 완료'!
  judgeItem(m, "d-15p-3", "lms:920000000503", 3, "done");
  const second = assertBothWays(m, V, TODAY);
  expect(second.lines).toContain("Orrery 1-1, Prime factors DailyTest 발전 70점, 오답풀이까지 완료");
  expect(second.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 80점");
  expect(second.lines).toContain("Orrery 1-1, Prime factors DailyTest 기본 오답풀이 완료");
});

test("K9b.15 all correction progress lines pass edu-ops dailyrecord-rules parser and validator", async () => {
  const { parseTeacherNotes, validateTextField } = (await import(join(import.meta.dir, "../../../academy-workbench/tools/edu-ops/src/dailyrecord-rules.ts"))) as {
    parseTeacherNotes: (raw: string) => { text: Record<"progress" | "homework" | "lessonMemo", string[]>; problems: string[] };
    validateTextField: (field: string, text: string) => { rule: string; severity: string }[];
  };
  const sample: DoneToday[] = [
    { is: "section", title: "Orrery 1-1", unit: "Step 1", corrected: true },
    { is: "daily_test", title: "Orrery 1-1", unit: "Prime factors", level: "basic", points: 90, corrected: true },
    { is: "unit_test", title: "Orrery 1-1", unit: "Common divisors", points: 85, corrected: true },
    { is: "clinic", title: "Orrery 1-1", kind: "wrong_items", items: 3, corrected: true },
    { is: "corrections", title: "Orrery 1-1", unit: "Step 1", what: "" },
    { is: "corrections", title: "Orrery 1-1", unit: "Prime factors", what: "DailyTest 기본" },
    { is: "corrections", title: "Orrery 1-1", unit: "Common divisors", what: "단원평가" },
    { is: "corrections", title: "Orrery 1-1", unit: "Step 2", what: "유사클리닉" },
  ];
  const expected = [
    "- Orrery 1-1, Step 1 완료, 오답풀이까지 완료",
    "- Orrery 1-1, Prime factors DailyTest 기본 90점, 오답풀이까지 완료",
    "- Orrery 1-1, Common divisors 단원평가 85점, 오답풀이까지 완료",
    "- Orrery 1-1, 오답클리닉 3문항 완료, 오답풀이까지 완료",
    "- Orrery 1-1, Step 1 오답풀이 완료",
    "- Orrery 1-1, Prime factors DailyTest 기본 오답풀이 완료",
    "- Orrery 1-1, Common divisors 단원평가 오답풀이 완료",
    "- Orrery 1-1, Step 2 유사클리닉 오답풀이 완료",
  ];
  for (const [idx, d] of sample.entries()) {
    const raw = dayNotes({ daily_test: "", previous_homework: "4", first_day: false, homework: undefined, done: [d], draft_progress: [] });
    const parsed = parseTeacherNotes(raw);
    expect(parsed.problems).toEqual([]);
    expect(parsed.text.progress).toEqual([expected[idx]!]);
    const errors = validateTextField("progress", parsed.text.progress.join("\n")).filter((v) => v.severity === "error");
    expect(errors).toEqual([]);
  }
});

test("K9b.15 screen draft lines from edu-ops proposal also carry ', 오답풀이까지 완료' when covered sitting is settled", () => {
  const m = memoryStore();
  keep(m, act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }));
  recordSitting(m, "lms:920000000601", { kind: "daily_test", section: "ZZ01|11", paperNo: "940000000011", label: "DailyTest", takenOn: TODAY, lmsPoints: "90", wrongNums: [1] });
  const proposal = { composed: { progress: [{ text: "- Orrery 1-1, Prime factors DailyTest 기본 90점", sources: ["attempt:920000000601"] }] } };

  // Open wrong answer -> draft line has no 오답풀이.
  const openRes = composeRecord(
    { student: V, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    { record: null, decided: [], day_told: toldOf(m, V, TODAY), tests: testsOf(m, V, TODAY), reminders: [], proposal },
  );
  expect(openRes.proposalLines.find((l) => l.key === "progress")?.text).toBe("- Orrery 1-1, Prime factors DailyTest 기본 90점");

  // Settle wrong answer -> draft line gets ', 오답풀이까지 완료'.
  judgeItem(m, "d-15draft-1", "lms:920000000601", 1, "done");
  const settledRes = composeRecord(
    { student: V, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    { record: null, decided: [], day_told: toldOf(m, V, TODAY), tests: testsOf(m, V, TODAY), reminders: [], proposal },
  );
  expect(settledRes.proposalLines.find((l) => l.key === "progress")?.text).toBe("- Orrery 1-1, Prime factors DailyTest 기본 90점, 오답풀이까지 완료");
});
