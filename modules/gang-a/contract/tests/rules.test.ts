import { expect, test } from "bun:test";
import { join } from "node:path";
import { allDoneA, attendanceCode, clinicFromWrong, dailyTestCode, dashed, dayNotes, doneAllSolved, hasReservedSeen, hidingSeed, hideProposal, hideProposalForRule, HOMEWORK_START, homeworkSteps, lmsCount, mayPropose, metWord, namesResult, normalizeHomeworkUnits, occasionOf, partsOf, pointsOf, progressLine, ruleId, ruleOfRows, ruleRows, rulesToRegister, RULES, shareDone, stopFailing, toolsOut, withHisPoints, type DailyTest, type HomeworkBookSection, type NamedTest, type SourceRow } from "../rules.ts";
import { storeRef } from "../keys.ts";
import { PROPOSING_RULES } from "../vocabulary.ts";
import { recordContent } from "../store/content.ts";

// ---- The rules themselves ----
test("R47 the service registers what is missing, renews another version, and starts no stopped rule again", () => {
  expect(rulesToRegister(() => null).map((a) => [a.action_type, (a.parameters["this"] as { native_key: string }).native_key])).toEqual(PROPOSING_RULES.map((n) => ["register_rule", n]));
  const of = (version: string) => rulesToRegister((n) => (n === "all_done_a" ? { version } : { version: RULES[n as "all_done_a"].version })).map((a) => a.action_type);
  expect([of("0"), of(RULES.all_done_a.version)]).toEqual([["renew_rule"], []]);
  expect([mayPropose("all_done_a", { state: "in_use", version: "1" }), mayPropose("all_done_a", { state: "stopped", version: "1" }), mayPropose("all_done_a", { state: "in_use", version: "0" }), mayPropose("all_done_a", null)]).toEqual([true, false, false, false]);
  expect([stopFailing("all_done_a@1", 0), stopFailing(ruleId("all_done_a"), 2)?.parameters]).toEqual([null, { this: storeRef("proposing_rule", "all_done_a"), fault: "wrong_done" }]);
});
test("R33 every device and every reload draw the same, another object or another decision draws anew", () => {
  const seed = (object: string, decision?: string) => hidingSeed("done_all_solved@1", { object, decision });
  expect(seed("section_state:a")).toBe(seed("section_state:a"));
  expect(new Set([seed("a"), seed("a", "d-1"), seed("b"), hidingSeed("x@1", { object: "a" }), hidingSeed("done_all_solved@1", { pupil: "a", day: "2027-01-11" })]).size).toBe(5);
  const hidden = Array.from({ length: 4000 }, (_, i) => hideProposal(seed(`section_state:p|${i}`), false)).filter(Boolean).length;
  expect(Math.abs(hidden - 1000)).toBeLessThan(120);
});
test("K32.1 hideProposalForRule hides by rule name: homework_amount 1/4 by same seed, all_done_a always, done_all_solved and clinic_from_wrong never", () => {
  const seeds = Array.from({ length: 400 }, (_, i) => hidingSeed("homework_amount@2", { pupil: `p-${i}`, day: "2027-01-11" }));
  expect(seeds.map((s) => hideProposalForRule("homework_amount", s, false))).toEqual(seeds.map((s) => hideProposal(s, false)));
  expect(seeds.map((s) => hideProposalForRule("homework_amount@2", s, false))).toEqual(seeds.map((s) => hideProposal(s, false)));
  expect(seeds.every((s) => hideProposalForRule("all_done_a", s, false))).toBe(true);
  expect(seeds.every((s) => !hideProposalForRule("all_done_a", s, true))).toBe(true);
  expect(seeds.every((s) => !hideProposalForRule("done_all_solved", s, false))).toBe(true);
  expect(seeds.every((s) => !hideProposalForRule("clinic_from_wrong", s, false))).toBe(true);
  expect(seeds.every((s) => !hideProposalForRule("homework_amount", s, true))).toBe(true);
});
test("homework_amount@2 (homeworkSteps) table: rules a to h with chapters, tests and unknown counts", () => {
  const sec = (unit: string, small: string, chapter: string, items: number | null, state: "" | "done" | "waived" | "open" = "", test = false): HomeworkBookSection =>
    ({ unit, small, chapter, test, items, state });
  const book: HomeworkBookSection[] = [
    sec("c1|u1|1", "c1|u1", "c1", 6),
    sec("c1|u1|2", "c1|u1", "c1", 8),
    sec("c1|u2|1", "c1|u2", "c1", 10),
    sec("c1|u2|2", "c1|u2", "c1", null),
    sec("c1|u3|1", "c1|u3", "c1", 5),
    sec("c1|u3|2", "c1|u3", "c1", 7),
    sec("c1|t", "c1|u3", "c1", 12, "", true),
    sec("c2|u1|1", "c2|u1", "c2", 9),
    sec("c2|u1|2", "c2|u1", "c2", 9),
    sec("c2|t", "c2|u1", "c2", 15, "", true),
  ];
  const run = (patch: Partial<Parameters<typeof homeworkSteps>[0]>, settings = HOMEWORK_START) =>
    homeworkSteps({ book, at: "", past: [], days: 4, left_out: [], ...patch }, settings);

  // Empty book -> null
  expect(homeworkSteps({ book: [], at: "", past: [], days: 4, left_out: [] })).toBeNull();
  // Start of book, 4 days -> 2 small units; unknown item count omits item_count
  expect(run({})).toEqual({
    units: ["c1|u1", "c1|u2"],
    reason: "hw_next_units",
    pale: [],
    facts: { days: 4, small_units: 2, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // 2 days -> 1 small unit, known item count included
  expect(run({ days: 2 })).toEqual({
    units: ["c1|u1"],
    item_count: 14,
    reason: "hw_next_units",
    pale: [],
    facts: { days: 2, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // a. Excused: same again; said_today adds next two small units
  expect(run({ past: [{ units: ["c1|u1"], done_percent: -1, not_done: [], reason: "ill" }] })).toEqual({
    units: ["c1|u1"],
    item_count: 14,
    reason: "hw_same_again",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  expect(run({ past: [{ units: ["c1|u1"], done_percent: -1, not_done: [], reason: "said_today" }] })).toEqual({
    units: ["c1|u1", "c1|u2", "c1|u3"],
    reason: "hw_same_again",
    pale: [],
    facts: { days: 4, small_units: 3, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // b & g. Torn unit not finished comes first; half done (below 80%) caps n at 1, so only undone proposed
  expect(run({ past: [{ units: ["c1|u1", "c1|u2"], done_percent: 50, not_done: ["c1|u1|2"], reason: "" }] })).toEqual({
    units: ["c1|u1|2"],
    item_count: 8,
    reason: "hw_undone",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: 50, last_day: "", last_grade: "" },
  });
  // g. Torn unit with >= 80% done and 4 days (n=2): torn comes first + 1 new small unit
  expect(run({ past: [{ units: ["c1|u1|1", "c1|u1|2"], done_percent: 80, not_done: ["c1|u1|2"], reason: "" }] })).toEqual({
    units: ["c1|u1|2", "c1|u2"],
    reason: "hw_undone",
    pale: [],
    facts: { days: 4, small_units: 2, last_done_percent: 80, last_day: "", last_grade: "" },
  });
  // g. Below 80% done with nothing torn: n capped at 1, reason hw_less_after_undone
  expect(run({ past: [{ units: ["c1|u1"], done_percent: 70, not_done: [], reason: "" }] })).toEqual({
    units: ["c1|u2"],
    reason: "hw_less_after_undone",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: 70, last_day: "", last_grade: "" },
  });
  // c & d. Rest of small unit when one section passed (including earlier section passed implicitly)
  expect(run({ book: book.map((s) => (s.unit === "c1|u1|1" ? { ...s, state: "done" } : s)) })).toEqual({
    units: ["c1|u1|2"],
    item_count: 8,
    reason: "hw_rest_of_unit",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // c, e. A unit that he only set for this lesson and nobody has begun counts among the next
  expect(run({ at: "c1|u3", past: [{ units: ["c1|u1"], done_percent: 100, not_done: [], reason: "" }] })).toEqual({
    units: ["c1|u3"],
    item_count: 12,
    reason: "hw_next_units",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: 100, last_day: "", last_grade: "" },
  });
  // e. All of c1|u1 and c1|u2 passed -> c1|u3 next
  expect(run({ past: [{ units: ["c1|u1", "c1|u2"], done_percent: 100, not_done: [], reason: "" }] })).toEqual({
    units: ["c1|u3"],
    item_count: 12,
    reason: "hw_next_units",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: 100, last_day: "", last_grade: "" },
  });
  // f. No small unit left in chapter -> chapter test alone; after test -> next chapter
  const ch1Done = book.map((s) => (s.chapter === "c1" && !s.test ? { ...s, state: "done" as const } : s));
  expect(run({ book: ch1Done })).toEqual({
    units: ["c1|t"],
    item_count: 12,
    reason: "hw_chapter_test",
    pale: [],
    facts: { days: 4, small_units: 0, last_done_percent: null, last_day: "", last_grade: "" },
  });
  const ch1AllDone = book.map((s) => (s.chapter === "c1" ? { ...s, state: "waived" as const } : s));
  expect(run({ book: ch1AllDone })).toEqual({
    units: ["c2|u1"],
    item_count: 18,
    reason: "hw_next_units",
    pale: [],
    facts: { days: 4, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // h. left_out becomes pale; if nothing else left, it IS proposed
  expect(run({ left_out: ["c1|u1"] })).toEqual({
    units: ["c1|u2"],
    reason: "hw_next_units",
    pale: ["c1|u1"],
    facts: { days: 4, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  expect(run({ days: 2, left_out: ["c1|u1"] })).toEqual({
    units: ["c1|u1"],
    item_count: 14,
    reason: "hw_next_units",
    pale: [],
    facts: { days: 2, small_units: 1, last_done_percent: null, last_day: "", last_grade: "" },
  });
  // normalizeHomeworkUnits: small unit and all its sections compare equal
  expect(normalizeHomeworkUnits(["c1|u1"], book)).toEqual(normalizeHomeworkUnits(["c1|u1|1", "c1|u1|2"], book));
  expect(allDoneA()).toEqual({ all_done: true, grade: "4" });
});
test("Q6 ruleRows and ruleOfRows round-trip JSON, refuse unknown/cut, and flag reserved seen prefixes", () => {
  const at = "2027-01-11T09:00:00Z", rule = "homework_amount@2", value = { units: ["c1|u1"], item_count: 14 };
  const basis = JSON.stringify({ book: [], at: "", past: [], days: 4, left_out: [] });
  const rows = ruleRows(rule, value, basis, at);
  expect(rows.every((r) => r.value.length <= 600 && r.key === rule)).toBe(true);
  expect(ruleOfRows(rows)).toEqual({ rule, proposed: value, basis: JSON.parse(basis) });
  // Long basis that still fits chunks into multiple rows and round-trips exactly
  const medium = JSON.stringify({ pad: "x".repeat(1300) });
  const chunked = ruleRows(rule, value, medium, at);
  expect(chunked.filter((r) => r.what === "rule.basis").length).toBeGreaterThan(2);
  expect(ruleOfRows(chunked)).toEqual({ rule, proposed: value, basis: JSON.parse(medium) });
  // Too long -> rule.cut -> inverse is null
  const huge = JSON.stringify({ pad: "x".repeat(4000) });
  const cut = ruleRows(rule, value, huge, at);
  expect(cut.at(-1)?.what).toBe("rule.cut");
  expect(ruleOfRows(cut)).toBeNull();
  // Unknown basis -> inverse is null
  const unknown = ruleRows(rule, value, null, at);
  expect(unknown.find((r) => r.what === "rule.basis")?.value).toBe("unknown");
  expect(ruleOfRows(unknown)).toBeNull();
  // Reserved prefixes
  expect([hasReservedSeen([{ what: "rule.proposed" }]), hasReservedSeen([{ what: "text.added" }]), hasReservedSeen([{ what: "next_time.text" }])]).toEqual([true, true, false]);
});
test("Q23 his homework becomes tabs, his words unchanged", () => {
  // Until then: two pages, 12 items; the rest of the workbook, 3 items; read.
  expect(partsOf("- 2027-01-18까지: 개념책 12문항\n워크북 남은 3문항\n\n읽기")).toEqual({ due: "2027-01-18", parts: [{ text: "개념책 12문항", items: 12 }, { text: "워크북 남은 3문항", items: null }, { text: "읽기", items: null }] });
  expect([shareDone(4, 1), shareDone(0, 0), shareDone(1, 3)]).toEqual([75, 0, 0]);
});
test("done is lit only when each wrong answer is settled, none is unmarked and no clinic waits", () => {
  const w = (answers: Parameters<typeof doneAllSolved>[0]["answers"], more = {}) => doneAllSolved({ tests: 1, clinics_waiting: 0, answers, ...more });
  expect([w([]), w([], { tests: 0 }), w([], { clinics_waiting: 1 }), w([{ result: "wrong", state: "done", grading: "graded", copied: 0 }]), w([{ result: "wrong", state: "assumed", grading: "graded", copied: 0 }]), w([{ result: "unread", state: "open", grading: "ungraded", copied: 0 }]), w([{ result: "unread", state: "checked_on_paper", grading: "ungraded", copied: 0 }])]).toEqual([true, false, false, true, false, false, true]);
});
test("R68 done is not lit by a word out of an old record; an answer that he marked right needs none", () => {
  const w = (result: string, state: "checked_on_paper" | "waived", copied: number) => doneAllSolved({ tests: 1, clinics_waiting: 0, answers: [{ result, state, grading: "graded", copied }] });
  expect([w("wrong", "checked_on_paper", 1), w("wrong", "waived", 1), w("wrong", "checked_on_paper", 0), w("right", "checked_on_paper", 1)]).toEqual([false, false, true, true]);
});

// ---- Clinic ----
const source = (n: number, more: Partial<SourceRow> = {}): SourceRow => ({ sitting: "s", label: "", kind: "section", taken_on: "2027-01-11", section: "Z|1", answer: `s|${n}`, item: `i${n}`, item_type: "t", state: "open", copied: 0, number: n, ...more });
const found = (item: string, type = "t", difficulty = 2, met = false) => ({ item, type, difficulty, met });
test("a tray holds the wrong items or one new item of the type for each, and names what it could not fill", () => {
  const w = (kind: "wrong_items" | "similar_items", rows: SourceRow[], more = {}) => clinicFromWrong(kind, { rows, found: [found("met", "t", 2, true), found("hard", "t", 4), found("a"), found("b")], without_hardest: false, with_daily: [], ...more });
  expect(w("wrong_items", [source(1), source(2, { state: "done" }), source(3, { state: "assumed" }), source(4, { item: "i1" })]).items.map((x) => x.item)).toEqual(["i1", "i3"]);
  expect(w("similar_items", [source(1), source(2), source(3), source(4)])).toMatchObject({ items: [{ item: "hard", for: "s|1" }, { item: "a", for: "s|2" }, { item: "b", for: "s|3" }], without: [{ answer: "s|4", number: 4, type: "t" }] });
  expect(w("similar_items", [source(1)], { without_hardest: true }).items[0]!.item).toBe("a");
  expect([w("wrong_items", [source(1, { kind: "daily_test" })]).items, w("wrong_items", [source(1, { kind: "daily_test" })], { with_daily: ["s"] }).items.length]).toEqual([[], 1]);
  const many = (n: number) => w("wrong_items", Array.from({ length: n }, (_, i) => source(i, { section: i < 9 ? "Z|1" : "Z|2" }))).split.map((x) => x.length);
  expect([many(15), many(16)]).toEqual([[], [9, 7]]);
});
test("Q34 the occasion is lit from the source of the clinic", () => {
  expect([occasionOf("section", "wrong_items"), occasionOf("lms_unit_test", "similar_items"), occasionOf("exam", "similar_items"), occasionOf("weak_concept", "similar_items"), occasionOf("section", "retest"), occasionOf("constructor", "similar_items")]).toEqual(["book_or_lesson", "unit_test", "exam_common", "weak_concept", "retest_ahead", "spare_time"]);
});
test("the LMS picks by type: three wrong of one type are one item", () => { expect([lmsCount(["a", "a", "a", "b", ""]), lmsCount(["a", "b"], 2), lmsCount([])]).toEqual([2, 4, 0]); });
test("Q4 a new item is promised only where nothing but today is unread", () => {
  const w = (unread: string[] | string, sittingsWithoutItems = 0, count?: number) => metWord({ missing: { attempts: { daysNotRead: typeof unread === "string" ? unread : unread.map((d) => ({ from: d, to: d })), sittingsWithoutItems, ...(count === undefined ? {} : { notInLms: { count } }) } } }, "2027-01-11");
  expect([metWord({ missing: {} }, "2027-01-11"), w([]), w(["2027-01-11"]), w(["2027-01-08", "2027-01-11"]), w([], 2), w(["2027-01-11"], 1, 2), w("all")]).toEqual([{ word: "not_met" }, { word: "not_met" }, { word: "not_met_yesterday" }, { word: "not_known_days", n: 2 }, { word: "not_known_tests", n: 2 }, { word: "not_known_tests", n: 3 }, { word: "not_known_yet" }]);
});

// ---- The record ----
const named = (key: string, more: Partial<NamedTest> = {}): NamedTest => ({ key, daily: false, of_day: true, unmarked: false, names: [`Unit ${key.toUpperCase()}`], ...more });
test("R48 only the tests whose result the text tells must be marked", () => {
  const tests = [named("a", { unmarked: true }), named("b", { daily: true }), named("c", { unmarked: true, of_day: false }), named("d")], w = (texts: string[], daily_test?: string) => namesResult({ texts, daily_test }, tests);
  expect([w(["Unit A, step 1"]), w(["unit a: 90점"]), w(["DailyTest 80점"]), w(["Today 90%"]), w([], "9"), w([], ""), w([], "-1"), w(["Unit C 7/10, 70점"])]).toEqual([[], ["a"], ["b"], ["a"], ["b"], [], [], ["c"]]);
});
const daily = (key: string, more: Partial<DailyTest> = {}): DailyTest => ({ key, paper: key, taken_on: "2027-01-11", marked: true, lms_points: "90", written_wrong: false, ...more });
test("R23 the code of the DailyTest: the mean in tens, `0` only on a day of which none is known, else empty", () => {
  const w = (tests: DailyTest[], draft: string[] | null = []) => dailyTestCode("2027-01-11", tests, draft);
  expect([w([]), w([daily("a")]), w([daily("a"), daily("b", { lms_points: "61" })]), w([daily("a", { lms_points: "4" })])]).toEqual(["0", "9", "8", "0"]);
  // No draft; one the draft knows and we do not; day unknown; unmarked; a written answer he marked wrong, which the LMS counts right.
  expect([w([], null), w([], ["x"]), w([daily("a", { taken_on: "" })]), w([daily("a"), daily("b", { marked: false })]), w([daily("a", { written_wrong: true })]), w([daily("a", { lms_points: undefined })])]).toEqual(["", "", "", "", "", ""]);
  expect([w([daily("a", { written_wrong: true, final_points: "70" })]), w([daily("a", { lms_points: undefined, on_paper: { items: 10, wrong: 3 } })])]).toEqual(["7", "7"]);
  // On the LMS and on paper: one test, and his own marking speaks for it.
  expect(w([daily("lms", { paper: "9", lms_points: "100" }), daily("own", { paper: "9", final_points: "60" }), daily("c", { lms_points: "100" })])).toBe("8");
  expect(w([daily("lms", { paper: "9", lms_points: "100" }), daily("own", { paper: "9", lms_points: undefined, written_wrong: true })])).toBe("");
  expect([pointsOf(daily("a", { marked: false, final_points: "70" })), pointsOf(daily("a", { lms_points: undefined, on_paper: { items: 0, wrong: 0 } }))]).toEqual([null, null]);
});
test("Q12 the notes of a day hold what he did, once, and no line of his is taken for a head", () => {
  const f = { daily_test: "", previous_homework: "4", first_day: false, homework: "- until 2027-01-18\n[codes]\n# 3", done: [{ is: "section", title: "Compass", unit: "Primes" }, { is: "clinic", title: "Compass", kind: "similar_items", items: 3 }], draft_progress: ["Compass,  primes 완료 (step 1)"] } as const;
  const n = dayNotes(f);
  expect(n).toBe("[progress]\n- Compass, 유사클리닉 3문항 완료\n[homework:replace:only]\n- until 2027-01-18\n- [codes]\n- # 3\n[codes]\npreviousHomeworkAssessment = 4\n[given]\nomit\n");
  expect(dayNotes({ ...f, first_day: true })).not.toContain("previousHomework");
  expect(dayNotes({ ...f, done: [], homework: undefined, previous_homework: undefined, first_day: true })).toBe("[given]\nomit\n");
  expect([progressLine({ is: "daily_test", title: "C", unit: "U", level: "basic", points: null }), progressLine({ is: "daily_test", title: "C", unit: "U", level: "advanced", points: 86.6 })]).toEqual(["C, U DailyTest 기본", "C, U DailyTest 발전 87점"]);
  expect([withHisPoints("U 100점", 70), withHisPoints("U 100점", null), attendanceCode(true, false), attendanceCode(false, false), attendanceCode(true, true)]).toEqual(["U 70점", "U", "Y", "", "N"]);
});
test("Q12 the notes of a day pass the real parser and the real rules of edu-ops, also when he writes no dash", async () => {
  // By its path at run time: edu-ops is checked under looser settings than this package.
  const { parseTeacherNotes, validateTextField } = (await import(join(import.meta.dir, "../../../academy-workbench/tools/edu-ops/src/dailyrecord-rules.ts"))) as {
    parseTeacherNotes: (raw: string) => { text: Record<"progress" | "homework" | "lessonMemo", string[]>; problems: string[] }; validateTextField: (field: string, text: string) => { rule: string; severity: string }[];
  };
  const errors = (field: "progress" | "homework" | "lessonMemo", text: string) => validateTextField(field, text).filter((v) => v.severity === "error").map((v) => v.rule);
  expect([errors("progress", "no dash"), errors("homework", "- a\n\n- b")]).toEqual([["line_prefix_missing"], ["blank_line"]]);
  const done = [
    { is: "section", title: "Compass", unit: "Primes" }, { is: "blank_test", title: "Compass", unit: "Powers" }, { is: "clinic", title: "Compass", kind: "wrong_items", items: 3 },
    { is: "clinic", title: "Compass", kind: "similar_items", items: 4 }, { is: "clinic", title: "Compass", kind: "retest", items: 5 },
    { is: "daily_test", title: "Compass", unit: "Roots", level: "basic", points: 90 }, { is: "daily_test", title: "Compass", unit: "Signs", level: "advanced", points: null },
  ] as const;
  for (const homework of ["Compass, Primes 풀이", "- Compass, Primes 풀이", "-Compass, Primes 풀이\r\n\n  Compass, Powers 풀이  \n-", "[codes]\n# Compass"]) for (const d of done) {
    const n = parseTeacherNotes(dayNotes({ daily_test: "", previous_homework: "4", first_day: false, homework, done: [d], draft_progress: [] }));
    expect({ homework, is: d.is, problems: n.problems, progress: errors("progress", n.text.progress.join("\n")), own: errors("homework", n.text.homework.join("\n")) }).toEqual({ homework, is: d.is, problems: [], progress: [], own: [] });
  }
  // What he types into the record itself takes the same way, and a second time changes nothing.
  const typed = recordContent({ progress: "Compass, Primes 완료", homework: "", lesson_memo: "• Works well\n\n -3 was hard" });
  expect(typed).toEqual({ progress: "- Compass, Primes 완료", homework: "", lessonMemo: "- Works well\n- -3 was hard" });
  expect([errors("progress", typed["progress"]!), errors("lessonMemo", typed["lessonMemo"]!), dashed(typed["lessonMemo"]!)]).toEqual([[], [], typed["lessonMemo"]!]);
});
test("Q12 a tool hangs out for each thing left, on any day, and goes with the deed", () => {
  const row = (part: string, key: string, state = "", day = "2027-01-11") => ({ part, key, state, kind: "", day }), base = { today: "2027-01-11", rows: [], unfinished: [], steps_open: 0, no_homework: false };
  const w = (more: Partial<Parameters<typeof toolsOut>[0]>, drive?: Set<string>) => toolsOut({ ...base, ...more }, drive).map((t) => `${t.job} ${t.object}`.trim());
  expect(w({})).toEqual(["next_time", "daily_record"]);
  expect(w({ no_homework: true, steps_open: 1, rows: [row("record", "r", "on_lms")] })).toEqual(["lesson_steps"]);
  expect(w({ rows: [row("homework", "h"), row("homework", "h2", "", "2027-01-18"), row("record", "r", "on_lms"), row("record", "old", "draft", "2027-01-04"), row("paper", "a", "chosen"), row("paper", "b", "on_lms"), row("paper", "c", "printed")] })).toEqual(["homework_check homework:h", "daily_record lesson_record:old", "clinic paper:a", "print paper:b", "marks paper:c"]);
  expect(w({ no_homework: true, rows: [row("record", "r", "on_lms"), row("paper", "b", "on_lms")], unfinished: [{ what: "report", object: "o", day: "2027-01-04" }] }, new Set(["b"]))).toEqual(["marks paper:b", "study_report o"]);
});
