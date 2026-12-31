/**
 * Tests for `daily_record` (Q22 to Q28 of jobs.md, plus contract R13 and R69).
 *
 * Real-day equality test (Q23): set `GANG_A_REAL_DAYS` to a directory containing JSON files (`*.json`), each with shape:
 *   {
 *     "name": string,
 *     "input": { "student": string, "lms": string, "day": "YYYY-MM-DD", "first_day": boolean },
 *     "facts": { "record": ..., "row": ..., "decided": [...], "day_told": [...], "reminders": [...], "proposal": ... },
 *     "expected": { "attendance": string, "dailyTest": string, "previousHomework"?: string, "progress": string, "homework": string, "lessonMemo": string, "differences"?: string[] }
 *   }
 * Without `GANG_A_REAL_DAYS` that test is skipped by name.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { answerKey, COPIED_DECISION, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { HOMEWORK, itemKey, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { BOUNDS } from "../../../contract/messages/api.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import type { Draft, JobKind } from "../../../contract/job/kind.ts";
import dailyRecord, { composeRecord, dueNoticesOf, type DayToldRow, type TestRow } from "../../../contract/job/kinds/daily-record.ts";
import { dashed, progressLine, TEXT_LIMIT, textWidth } from "../../../contract/rules.ts";
import face, { KEEP_AFTER_MS } from "../../jobs/daily-record.ts";
import { judged, Room } from "./daily-record-day.ts";
import { all, bench, text, until, wait } from "./open.ts";

const VEGA = PUPILS.vega.key;
const INPUT = { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false };
const NO_NUMBER_INPUT = { student: VEGA, lms: "", day: TODAY, first_day: true };
const SAVE = "does:save";
const baseRecord = (props: Record<string, unknown> = {}) => ({
  key: recordKey(VEGA, TODAY), revision: "r1",
  props: { progress: "Prime factors, step 2", homework: "- until 2027-01-18: step 2", attendance: "Y", ...props },
});
const emptyRow = { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] };
/** Rows written by hand carry what the function says beside the key: nothing, where a test does not ask for it. */
const told = <T extends object>(rows: readonly T[]) => rows.map((r) => ({ title: "", book: "", level: "", paper_no: "", ...r }));
/** What `sql_tests_of_day` says of the tests among such rows: the points are those of the LMS, none where he marked an answer wrong. */
const testsOf = (rows: readonly { what: string; key: string; text: string; state: string; n: number }[]) => rows.filter((r) => r.what === "daily_test" && ["marked", "ungraded", "no_day"].includes(r.state)).map((r) => ({
  key: r.key, kind: "daily_test", section: "", paper_no: "", day_known: Number(r.state !== "no_day"), ungraded: Number(r.state === "ungraded"), points: "", lms_points: r.text,
  marked_wrong: Number(r.state === "marked" && r.text === ""), items: r.n, wrong: 0, paper_only: 0,
}));
const composed = (day_told: DayToldRow[], proposal: ReturnType<typeof proposalWith>) =>
  composeRecord(INPUT, { record: baseRecord(), decided: [], day_told, tests: testsOf(day_told), proposal });
const proposalWith = (more: Record<string, unknown> = {}) => ({
  diff: [{ field: "progress", changed: false, before: "", after: "" }],
  suggestions: [{ field: "dailyTestAssessment", current: "-1", value: "0", rule: "no_dailytest_on_the_lesson_day_is_0", sources: [], needsTeacher: false }],
  ...more,
});

const open = async (gate: "locked" | "first" | "open" = "open") => {
  const b = await bench({ faces: [face], kinds: [dailyRecord] });
  if (gate !== "locked") b.page.jobs.open("daily_record", gate, VEGA);
  await wait();
  return { ...b, t: await b.tool(VEGA, { student: VEGA, day: TODAY }) };
};

test("Q22 glance shows three fields, one line of three code keys, evidence and last record (side by side on PC, further page on phone)", async () => {
  const pc = await open();
  expect(pc.t.says()).toContain("Prime factors, step 2");
  expect(pc.t.says()).toContain("Attendance");
  expect(pc.t.says()).toContain("DailyTest Choose");
  expect(pc.t.says()).toContain("Homework Choose");
  // Clicking a code key opens its choices.
  expect(pc.t.press("code:dailyTestAssessment")).toBe("");
  expect(pc.t.says()).toContain("No DailyTest");
  expect(pc.t.says()).toContain("Leave empty");
  pc.desk.close();

  const bPhone = await bench({ faces: [face], kinds: [dailyRecord], size: "phone" });
  bPhone.page.jobs.open("daily_record", "open", VEGA);
  await wait();
  const phone = await bPhone.tool(VEGA, { student: VEGA, day: TODAY });
  expect(phone.says()).toContain("Prime factors, step 2");
  expect(phone.says()).toContain("Attendance");
  // Phone keeps the same controls and fields.
  expect(phone.press("code:attendance")).toBe("");
  expect(phone.says()).toContain("Present");
  bPhone.desk.close();
});

test("Q23 pure R23 table: attendance, homework, check grade, first day, sections, clinics, blank test, notices, and [given] omit", () => {
  const day_told = told([
    { what: "verdict", key: "v1", unit: "ZZ01|11|1", title: "Prime factors", text: "Prime factors", state: "done", n: 0, copied: 0 },
    { what: "verdict", key: "v2", unit: "ZZ01|11|2", title: "GCD", text: "GCD", state: "assumed", n: 0, copied: 0 },
    { what: "homework", key: "h1", unit: "", text: "2027-01-18까지\nPrime factors 10문항", state: "given", n: 10, copied: 0 },
    { what: "check", key: "c1", unit: "", text: "A", state: "checked", n: 100, copied: 0 },
    { what: "clinic", key: "cl1", unit: "ZZ01|11|1", book: "Compass", text: "wrong_items", state: "marked", n: 5, copied: 0 },
    { what: "clinic", key: "cl2", unit: "", text: "similar_items", state: "printed", n: 4, copied: 0 },
    { what: "step", key: "st1", unit: "ZZ01|11", title: "Roots", text: "blank_test", state: "done", n: 0, copied: 0 },
    { what: "step", key: "st2", unit: "ZZ01|12", title: "Powers", text: "preview", state: "not_done", n: 0, copied: 0 },
  ]);
  const reminders = [
    { key: "rem-1", revision: "r1", student: VEGA, text: "Bring ruler next lesson", kind: "parent_notice", due: TODAY, lesson_date: TODAY },
    { key: "rem-2", revision: "r1", student: VEGA, text: "Private note", kind: "follow_up", due: TODAY, lesson_date: TODAY },
  ];
  const c = composeRecord(INPUT, { record: baseRecord(), decided: [], day_told, reminders, proposal: proposalWith() });
  expect(c.attendance).toBe("Y");
  expect(c.dailyTest).toBe("0");
  expect(c.previousHomework).toBe("4");
  expect(c.homework).toBe("- 2027-01-18까지\n- Prime factors 10문항");
  expect(c.progressLines).toContain("Prime factors 완료");
  expect(c.progressLines).toContain("Compass, 오답클리닉 5문항 완료");
  expect(c.progressLines.some((l) => l.includes("개념백지테스트 완료"))).toBe(true);
  // Unmarked clinic is pale, never 완료.
  expect(c.unmarkedClinics).toEqual([{ key: "cl2", text: "유사클리닉 4문항 풀이" }]);
  expect(c.unmarkedClinics[0]!.text).not.toContain("완료");
  // Assumed & not_done live in evidence only, never in progress lines.
  expect(c.progressLines.some((l) => l.includes("GCD") || l.includes("preview"))).toBe(false);
  expect(c.evidence.map((e) => e.key)).toEqual(expect.arrayContaining(["v2", "st2"]));
  // Only parent_notice goes to pale notices & memoryFile.
  expect(c.notices).toEqual([{ key: "rem-1", revision: "r1", text: "Bring ruler next lesson" }]);
  expect(dueNoticesOf(INPUT, reminders).map((n) => n.id)).toEqual(["rem-1"]);
  // Notes always carry [given] omit.
  expect(c.notes).toContain("[given]\nomit\n");
  // First day never has a homework check grade.
  const firstDay = composeRecord({ ...INPUT, first_day: true }, { record: baseRecord(), decided: [], day_told, reminders: [], proposal: proposalWith() });
  expect(firstDay.previousHomework).toBeUndefined();
  expect(firstDay.notes).not.toContain("previousHomeworkAssessment");
});

test("Q23 DailyTest code stays empty on LMS 100 with written wrong, no-day, unmarked, missing from draft, or mixed unknown", () => {
  // LMS says 100, written answer marked wrong (text === "") -> empty, never 10 or 0.
  const writtenWrong = composed(told([{ what: "daily_test", key: "dt1", unit: "U1", text: "", state: "marked", n: 10, copied: 0 }]), proposalWith({ suggestions: [{ field: "dailyTestAssessment", value: "10", sources: ["dt1"] }] }));
  expect(writtenWrong.dailyTest).toBe("");
  expect(writtenWrong.progressLines.some((l) => l.includes("100점"))).toBe(false);

  // DailyTest without a day -> empty, never 0.
  const noDay = composed(told([{ what: "daily_test", key: "dt2", unit: "U2", text: "90", state: "no_day", n: 10, copied: 0 }]), proposalWith({ suggestions: [{ field: "dailyTestAssessment", value: "0", sources: [] }] }));
  expect(noDay.dailyTest).toBe("");

  // DailyTest given today and not marked -> empty, never 0.
  const unmarked = composed(told([{ what: "daily_test", key: "dt3", unit: "U3", text: "", state: "printed", n: 10, copied: 0 }]), proposalWith());
  expect(unmarked.dailyTest).toBe("");

  // 기본 100 and 발전 marked wrong without points -> empty, never 10.
  const mixed = composed(told([
      { what: "daily_test", key: "dt4", unit: "U4", text: "100", state: "marked", n: 10, copied: 0 },
      { what: "daily_test", key: "dt5", unit: "U4", text: "", state: "marked", n: 10, copied: 0 },
    ]), proposalWith({ suggestions: [{ field: "dailyTestAssessment", value: "10", sources: ["dt4", "dt5"] }] }));
  expect(mixed.dailyTest).toBe("");

  // A DailyTest that only the draft knows -> empty, never 0 and no mean without it.
  const onlyDraft = composed(told([{ what: "daily_test", key: "dt6", unit: "U6", text: "90", state: "marked", n: 10, copied: 0 }]), proposalWith({ suggestions: [{ field: "dailyTestAssessment", value: "9", sources: ["dt6", "dt-only-draft"] }] }));
  expect(onlyDraft.dailyTest).toBe("");

  // Two DailyTests of one day -> mean in tens; no paper named twice.
  const two = composed(told([
      { what: "daily_test", key: "dt7", unit: "U7", text: "100", state: "marked", n: 10, copied: 0 },
      { what: "daily_test", key: "dt8", unit: "U8", title: "U8", text: "60", state: "marked", n: 10, copied: 0 },
      { what: "daily_test", key: "dt8", unit: "U8", title: "U8", text: "60", state: "marked", n: 10, copied: 0 },
    ]), proposalWith({ suggestions: [{ field: "dailyTestAssessment", value: "8", sources: ["dt7", "dt8"] }] }));
  expect(two.dailyTest).toBe("8");
  expect(two.progressLines.filter((l) => l.includes("U8"))).toHaveLength(1);

  // DailyTest handed in after the list behind the draft was read: stale "0" is cleared, never saved.
  const stale = draftOf(dailyRecord, INPUT, {
    record: baseRecord({ daily_test: "0" }),
    row: emptyRow, decided: [],
    day_told: told([{ what: "daily_test", key: "dt-late", unit: "U9", text: "", state: "ungraded", n: 10, copied: 0 }]),
    tests: testsOf([{ what: "daily_test", key: "dt-late", text: "", state: "ungraded", n: 10 }]),
    proposal: proposalWith(),
  }, {}) as Draft<{ dailyTestAssessment?: string }>;
  expect(stale.content.dailyTestAssessment).toBeUndefined();
});

test("Q23 no proposal yet: dailyTest code stays empty", () => {
  const c = composeRecord(INPUT, { record: baseRecord(), decided: [], day_told: [], proposal: null });
  expect(c.dailyTest).toBe("");
});

const realDir = process.env["GANG_A_REAL_DAYS"];
(realDir ? test : test.skip)("Q23 equality with edu-ops on three real days (GANG_A_REAL_DAYS)", () => {
  const files = readdirSync(realDir!).filter((f) => f.endsWith(".json")).sort();
  expect(files.length).toBeGreaterThanOrEqual(3);
  for (const file of files) {
    const rec = JSON.parse(readFileSync(join(realDir!, file), "utf8")) as {
      name: string;
      input: typeof INPUT;
      facts: Record<string, unknown>;
      expected: { attendance: string; dailyTest: string; previousHomework?: string };
    };
    const c = composeRecord(rec.input, rec.facts as never);
    expect({ file: rec.name, attendance: c.attendance, dailyTest: c.dailyTest, previousHomework: c.previousHomework }).toEqual({
      file: rec.name,
      attendance: rec.expected.attendance,
      dailyTest: rec.expected.dailyTest,
      previousHomework: rec.expected.previousHomework,
    });
  }
});

test("Q24 proposal arriving later never overwrites a field he already typed", async () => {
  const d = draftOf(dailyRecord, INPUT, {
    record: baseRecord({ progress: "" }),
    row: emptyRow, decided: [],
    day_told: told([{ what: "verdict", key: "v1", unit: "ZZ01|11|1", title: "Prime factors", text: "Prime factors", state: "done", n: 0, copied: 0 }]),
    proposal: proposalWith({ diff: [{ field: "progress", changed: true, before: "", after: "- Prime factors 완료" }] }),
  }, { progress: "My own line", touched: ["progress"] }) as Draft<{ progress: string }>;
  expect(d.content.progress).toBe("- My own line");
  const view = dailyRecord.view(d as Draft<never>, "pc");
  expect(view.pages.flatMap((p) => p.blocks).some((b) => b.word === "daily_record.proposal_lines")).toBe(true);
});

test("Q25 Save is 1 press when nothing changed; typing is kept by write_record after 1 s of rest", async () => {
  expect(KEEP_AFTER_MS).toBe(1000);
  const b = await open();
  b.t.look();
  expect(b.t.press(SAVE)).toBe("");
  await until(() => b.sent.some((p) => p.do === "approve_text"));
  expect(b.sent.map((p) => p.do)).toEqual(["approve_text"]);
  b.desk.close();
});

test("Q25 service draft never asks proposal again when re-deriving on Save", async () => {
  const room = await new Room().open(...judged("a", "ZZ01|12|1"));
  try {
    const t = await room.tool(), views = room.h.service.jobs.views, find = views.find.bind(views);
    let derived = 0;
    // `Jobs.draft`, the service's second derivation behind his press, begins by finding the view that he was shown.
    views.find = (p) => { const v = find(p); if (v) derived++; return v; };
    expect(room.drafted()).toBe(1);
    expect(room.save(t)).toBe("");
    await until(() => room.sent.some((p) => p.do === "approve_text"), "the approval", 8000);
    await until(() => room.record()?.["state"] === "approved", "taken");
    expect([derived > 0, room.drafted()]).toEqual([true, 1]);
  } finally { await room.close(); }
}, 30_000);

test("Q26 width counts as the LMS does (textWidth), and over 400 stops with text_too_long", () => {
  const korean = "가".repeat(201); // 402 wide, only 201 letters
  expect(textWidth(korean)).toBe(402);
  const d = draftOf(dailyRecord, INPUT, { record: baseRecord({ progress: korean }), row: emptyRow, decided: [] }, {});
  expect(d.stops).toContain("text_too_long");
  const ok = draftOf(dailyRecord, INPUT, { record: baseRecord({ progress: "가".repeat(199) }), row: emptyRow, decided: [] }, {});
  expect(ok.stops).not.toContain("text_too_long");
  expect(TEXT_LIMIT).toBe(400);
});

test("Q27 refusals: text_empty, first_day_has_no_homework_grade, record_of_other_teacher, dailyrecord_rules_failed, score_not_marked (only when named)", () => {
  const empty = draftOf(dailyRecord, INPUT, { record: baseRecord({ progress: "", homework: "", lesson_memo: "" }), row: emptyRow, decided: [] }, {});
  expect(empty.stops).toEqual(["text_empty"]);

  const first = draftOf(dailyRecord, { ...INPUT, first_day: true }, { record: baseRecord({ previous_homework: "4" }), row: emptyRow, decided: [] }, {});
  expect(first.stops).toContain("first_day_has_no_homework_grade");

  const other = draftOf(dailyRecord, INPUT, { record: baseRecord(), row: { records: [{ lessonDate: TODAY, recordStatus: "prior_teacher_scope_forbidden", fields: [] }] }, decided: [] }, {});
  expect(other.stops).toContain("record_of_other_teacher");

  const ruleBad = draftOf(dailyRecord, INPUT, { record: baseRecord(), row: emptyRow, decided: [], check: { errors: 1, violations: [{ rule: "line_prefix_missing", severity: "error", field: "progress", line: 1 }] } }, {});
  expect(ruleBad.stops).toContain("dailyrecord_rules_failed");

  // Unmarked test NOT named in text stops no record.
  const dtUnmarked = told([{ what: "daily_test", key: "dt-u", unit: "ZZ01|11", title: "Fractions", text: "", state: "ungraded", n: 10, copied: 0 }]);
  const quiet = draftOf(dailyRecord, INPUT, { record: baseRecord({ progress: "Reviewed algebra" }), row: emptyRow, decided: [], day_told: dtUnmarked }, {});
  expect(quiet.stops).not.toContain("score_not_marked");

  // Unmarked test NAMED with a score stops the record.
  const loud = draftOf(dailyRecord, INPUT, { record: baseRecord({ progress: "Fractions DailyTest 80점" }), row: emptyRow, decided: [], day_told: dtUnmarked }, {});
  expect(loud.stops).toContain("score_not_marked");

  // Assumed decision stops with text_not_proven until marked not_told.
  const assumed = [{ key: "d-1", kind: "judge_section", choice: "assumed", proven: 0 }];
  expect(draftOf(dailyRecord, INPUT, { record: baseRecord(), row: emptyRow, decided: assumed }, {}).stops).toContain("text_not_proven");
  expect(draftOf(dailyRecord, INPUT, { record: baseRecord(), row: emptyRow, decided: assumed }, { not_told: ["d-1"] }).stops).not.toContain("text_not_proven");
});

describe("contract R13 and R69", () => {
  test("R13 pupil without an LMS number asks the LMS nothing and waits for the class list", () => {
    const reads = dailyRecord.reads(NO_NUMBER_INPUT, "/d", {});
    // The one reading of edu-ops left is the writing rules over our own file (R27).
    expect(reads.filter((r) => r.from === "op").map((r) => r.name)).toEqual(["check"]);
    const d = draftOf(dailyRecord, NO_NUMBER_INPUT, { record: baseRecord(), decided: [] }, {});
    expect(d.base).toBe("");
    expect(d.stops).toEqual([]);
  });

  test("R69 dashed puts '- ' before every line that lacks it without changing words or double-dashing", () => {
    const once = dashed("Prime factors\n- GCD done\n\n• LCM next");
    expect(once).toBe("- Prime factors\n- GCD done\n- LCM next");
    expect(dashed(once)).toBe(once);
  });
});

// ---- On real rows: a store with the invented class, its own functions, and nothing written by hand ----------
const AT = `${TODAY}T09:30:00Z`;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: AT };
const ST = ref("student", VEGA);
const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const core = (key: string): Record<string, unknown> => ({ this: ref("lesson_decision", key), ...WHO, proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "done", blind: false, on_paper_first: false });
const check = { expected: "right later", check_on: "2027-02-22" };
let batches = 0;
function keep(m: MemoryStore, ...actions: StoreAction[]): void {
  const r = m.batch({ request_id: `dr-${++batches}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, AT);
  expect(r.ok ? [] : [r.item, r.code, ...r.failed, r.field ?? ""]).toEqual([]);
}
const dayOf = (m: MemoryStore): DayToldRow[] => m.fn("sql_day_told", { student: VEGA, day: TODAY }) as DayToldRow[];
const sitting = (key: string, label: string, unit: string | null, more: Record<string, unknown>): Record<string, unknown> => ({
  this: ref("sitting", key), student: ST, label, kind: "daily_test", ...(unit ? { section: ref("book_unit", unit) } : {}), date_state: "known", taken_on: TODAY, read_at: AT, try_state: "first", items_total: 10, items_wrong: 0, grading: "graded", ...more,
});
const onPaper = (key: string, label: string, unit: string | null, more: Record<string, unknown>): StoreAction => act("record_sitting", { ...sitting(key, label, unit, more), source: "paper", ...WHO });
const fromLms = (key: string, unit: string, points: string, no: string, more: Record<string, unknown> = {}): StoreAction => act("read_sitting", sitting(key, "DailyTest", unit, { lms_points: points, lms_paper_no: no, ...more }));
const clinicOf = (tag: string, kind: string, ns: number[], section: string): StoreAction => act("choose_clinic", {
  ...core(`d-t-${tag}`), ...check, paper: ref("paper", `c-t-${tag}`), student: ST, kind, occasion: "weak_concept", title: "Clinic", sources: [], items: ns.map((n) => ref("item", itemKey(n))), types: [], dropped: [], made_on: TODAY, section: ref("book_unit", section),
});
const papers = act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" });
const basic = onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", items_wrong: 1, final_points: "90" });
const advanced = fromLms("lms:920000000002", "ZZ01|11", "80", "940000000012", { items_wrong: 2 });
const waiting = act("register_paper", { this: ref("paper", "c-t-dt"), title: "DailyTest", student: ST, section: ref("book_unit", "ZZ01|12"), level: "advanced", lms_paper_no: "940000000021", made_on: TODAY, ...WHO });
const step = (tag: string, unit: string, kind: string, done: boolean): StoreAction => act("keep_step", { this: ref("lesson_step", `s-t-${tag}`), student: ST, unit: ref("book_unit", unit), step: kind, done, on_day: TODAY, ...WHO });

function lessonDay(): MemoryStore {
  const m = memoryStore();
  keep(m, act("open_section", { this: ref("section_state", "s-t"), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
    act("judge_section", { ...core("d-t-done"), ...check, section_state: ref("section_state", "s-t"), verdict: "done", since_on: TODAY }));
  keep(m, act("set_homework", { ...core("d-t-hw"), ...check, homework: ref("homework", "h-t"), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: "2027-01-18까지\nStep 2, 1-8", units: [ref("book_unit", "ZZ01|12|2")], item_count: 8, free_days: 5 }),
    act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-t"), state: "checked", done_percent: 100, grade: "A", blind: false, ...WHO }));
  keep(m, clinicOf("a", "wrong_items", [11, 14, 17, 20, 23], "ZZ01|11|1"),
    onPaper("own:clinic", "Clinic", null, { kind: "clinic", items_total: 5, paper: ref("paper", "c-t-a") }),
    act("move_paper", { this: ref("paper", "c-t-a"), state: "marked" }),
    clinicOf("b", "similar_items", [2, 5, 8, 12], "ZZ01|12|2"));
  keep(m, papers, basic, advanced,
    fromLms("lms:920000000003", "ZZ01|12", "70", "940000000099", { items_wrong: 3 }),
    // The LMS says 100, and he marked a written answer of it wrong.
    fromLms("lms:920000000004", "ZZ01|21", "100", "940000000098"),
    act("mark_new_answer", { this: ref("attempt_item", answerKey("lms:920000000004", 4)), student: ST, sitting: ref("sitting", "lms:920000000004"), number: 4, label: "4", result: "wrong", was: "right", try_state: "first", help: "alone", opened_on: TODAY, mark: ref("answer_mark", "m-t.1"), correction: "typo", ...WHO }),
    fromLms("lms:920000000005", "ZZ01|20", "60", "940000000097", { date_state: "unknown", taken_on: undefined }),
    onPaper("own:dt-quiz", "Winter quiz", null, { items_wrong: 4, final_points: "60" }),
    waiting);
  // A paper is given when it goes out.
  keep(m, act("move_paper", { this: ref("paper", "c-t-b"), state: "printed" }), act("move_paper", { this: ref("paper", "c-t-dt"), state: "printed" }));
  keep(m, step("bt", "ZZ01|11", "blank_test", true), step("pv", "ZZ01|12", "preview", false));
  return m;
}
const factsOf = (m: MemoryStore, after?: { text: string; sources: string[] }[]) => ({
  record: null, decided: [], day_told: dayOf(m), tests: m.fn("sql_tests_of_day", { student: VEGA, day: TODAY }) as TestRow[], reminders: [],
  proposal: after === undefined ? null : { composed: { progress: after } },
});
const KEYS = /ZZ0\d|own:|lms:\d|p-invented|c-t-|s-t-|h-t|q-t/;

test("Q23 on the rows of the function: every line of R23 written out from book, title and level", () => {
  const c = composeRecord(INPUT, factsOf(lessonDay()));
  expect([c.attendance, c.dailyTest, c.previousHomework]).toEqual(["Y", "", "4"]);
  expect(c.homework).toBe("- 2027-01-18까지\n- Step 2, 1-8");
  expect(c.progressLines).toEqual([
    "Orrery 1-1, 오답클리닉 5문항 완료",
    "Orrery 1-1, Prime factors DailyTest 발전 80점",
    "Orrery 1-1, Common divisors DailyTest 70점",
    "Orrery 1-1, Prime factors DailyTest 기본 90점",
    "Winter quiz DailyTest 60점",
    "Orrery 1-1, Prime factors 개념백지테스트 완료",
    "Orrery 1-1, Common divisors Step 1 완료",
  ]);
  expect(c.unmarkedClinics.map((l) => l.text)).toEqual([
    "Orrery 1-1, Linear equations DailyTest, 미채점",
    "Orrery 1-1, 유사클리닉 4문항 풀이",
    "Orrery 1-1, Common divisors DailyTest 발전, 미채점",
  ]);
  expect(c.evidence.map((e) => [e.state, e.text])).toEqual([["no_day", "Orrery 1-1, Letters and equations DailyTest"], ["preview_not_done", "Orrery 1-1, Common divisors"]]);
  expect(c.notes).toContain("[progress]\n- Orrery 1-1, 오답클리닉 5문항 완료\n");
  expect([c.notes, ...[...c.progressLines, ...c.unmarkedClinics.map((l) => l.text), ...c.evidence.map((e) => e.text)]].filter((x) => KEYS.test(x))).toEqual([]);
});

test("Q23 on the rows of the function: the code is the mean of the two of one day", () => {
  const m = memoryStore();
  keep(m, papers, basic, advanced);
  const proposal = { suggestions: [{ field: "dailyTestAssessment", value: "9", sources: ["own:dt-basic", "lms:920000000002"] }] };
  expect(composeRecord(INPUT, { ...factsOf(m), proposal }).dailyTest).toBe("9");
});

test("Q23 a level or a book that nobody knows is left out", () => {
  expect(progressLine({ is: "daily_test", title: "", unit: "Prime factors", points: null })).toBe("Prime factors DailyTest");
  expect(progressLine({ is: "daily_test", title: "Orrery 1-1", unit: "Prime factors", level: "", points: 70 })).toBe("Orrery 1-1, Prime factors DailyTest 70점");
  expect(progressLine({ is: "clinic", title: "", kind: "retest", items: 3 })).toBe("재시험클리닉 3문항 완료");
});

test("Q23 attendance is Y only by a press of his: no reading, no paper, no reminder, no old record", () => {
  const m = memoryStore();
  keep(m, advanced, waiting, act("open_reminder", { reminder: ref("reminder", "n-t"), student: ST, text: "Bring the second book", due: TODAY, kind: "parent_notice" }));
  const reminders = m.fn("sql_reminders_due", { students: [VEGA], day: TODAY }) as never;
  expect(composeRecord(INPUT, { ...factsOf(m), reminders }).attendance).toBe("");
  keep(m, act("judge_item", { ...core(`${COPIED_DECISION}t`), ...check, device: "terminal", copied_day: TODAY, attempt_item: ref("attempt_item", answerKey(SITTINGS.vega_after, 2)), verdict: "checked_on_paper", solved_again: false }));
  expect(dayOf(m).filter((r) => r.what === "item").map((r) => r.copied)).toEqual([1]);
  expect(composeRecord(INPUT, factsOf(m)).attendance).toBe("");
  keep(m, step("bt", "ZZ01|11", "blank_test", true));
  expect(composeRecord(INPUT, factsOf(m)).attendance).toBe("Y");
});

test("Q23 a line of the draft covers by its sources, never by its words", () => {
  const m = lessonDay(), ours = [
    "Orrery 1-1, 오답클리닉 5문항 완료",
    "Orrery 1-1, Prime factors DailyTest 발전 80점",
    "Orrery 1-1, Common divisors DailyTest 70점",
    "Orrery 1-1, Prime factors DailyTest 기본 90점",
    "Winter quiz DailyTest 60점",
    "Orrery 1-1, Prime factors 개념백지테스트 완료",
    "Orrery 1-1, Common divisors Step 1 완료",
  ];
  // The very words of ours, resting on nothing that we know: every line of ours is added all the same.
  const same = composeRecord(INPUT, factsOf(m, ours.map((line) => ({ text: `- ${line}`, sources: [] }))));
  expect(same.progressLines).toEqual(ours);
  // Other words that rest on a test: our line of that test is not said a second time.
  const other = composeRecord(INPUT, factsOf(m, [{ text: "- Sieve work", sources: ["attempt:920000000003"] }]));
  expect(other.progressLines).toEqual([
    "Orrery 1-1, 오답클리닉 5문항 완료",
    "Orrery 1-1, Prime factors DailyTest 발전 80점",
    "Orrery 1-1, Prime factors DailyTest 기본 90점",
    "Winter quiz DailyTest 60점",
    "Orrery 1-1, Prime factors 개념백지테스트 완료",
    "Orrery 1-1, Common divisors Step 1 완료",
  ]);
});

test("R4 what stands beside the draft stays on a draft that is too long", () => {
  const facts = { ...factsOf(lessonDay()), record: baseRecord({ progress: "가".repeat(BOUNDS.content) }), row: emptyRow };
  const d = draftOf(dailyRecord, INPUT, facts, {});
  expect(d.stops).toContain("content_too_long");
  const words = dailyRecord.view(d as Draft<never>, "pc").pages.flatMap((p) => p.blocks).map((b) => b.word);
  expect(words).toContain("daily_record.pale_clinics");
  expect(words).toContain("daily_record.evidence.preview_not_done");
});

test("a row of the decisions without its plate and title does not make the page empty", () => {
  const d = draftOf(dailyRecord, INPUT, dailyRecord.facts.parse({ record: baseRecord(), row: emptyRow, decided: [{ key: "d-1", kind: "judge_section", choice: "assumed", proven: 0 }] }), {});
  expect((d as Draft<{ progress: string }>).content.progress).toBe("- Prime factors, step 2");
  expect(d.stops).toEqual(["text_not_proven"]);
});

test("R11 no code, key or field name on the screen, in either language", async () => {
  const facts = {
    record: baseRecord({ progress: "- 지난 진도", homework: "- 지난 숙제", attendance: "Y" }),
    row: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [{ field: "progress", value: "- 학원 글" }, { field: "attendance", value: "N" }] }] },
    decided: [{ key: "d-t-done", kind: "judge_section", choice: "done", proven: 1, object: "section_state:p-invented|ZZ01|12|1", label: "Step 1" }, { key: "d-t-next", kind: "choose_next", choice: "ZZ01|21", proven: 1, object: "", label: "" }],
    day_told: dayOf(lessonDay()), reminders: [],
    proposal: { previousLesson: { date: "2027-01-06", attendance: "N", progress: "- 지난 수업" } },
    check: { errors: 1, violations: [{ rule: "line_prefix_missing", severity: "error", field: "progress", line: 1, message: "line 1 lacks its prefix" }] },
  };
  const kind: JobKind = { ...dailyRecord, fixtures: { ...dailyRecord.fixtures, ok: { ...dailyRecord.fixtures.ok, facts } } };
  for (const language of ["en", "ko"] as const) {
    const b = await bench({ faces: [face], kinds: [kind] });
    b.desk.settings.language = language;
    b.page.jobs.open("daily_record", "open", VEGA);
    await wait();
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    // The marks of today lie on a leaf below, which he pulls out.
    expect(t.says()).not.toContain(language === "en" ? "Preview not done" : "예습 안 함");
    expect(t.press("leaf:today")).toBe("");
    const sheet = text(all(t.drawn()).filter((n) => ["sheet dr-sheet", "sheet dr-leaf"].includes(String(n.props.class))));
    expect(sheet).toContain("지난 진도");
    expect(sheet).toContain(language === "en" ? "Breaks a writing rule: progress" : "작성 규칙에 어긋남: 진도");
    expect(sheet).toContain(language === "en" ? "Preview not done" : "예습 안 함");
    expect(sheet.match(/\((?:open|not_done|no_day|Y|L|N|0|4)\)|dailyrecord_rules|line_prefix|lacks its prefix|\bL\d\b|judge_section|choose_next|_not_done|no_day|"progress"|lessonMemo|Assessment/g)).toBeNull();
    expect(sheet.match(KEYS)).toBeNull();
    if (language === "ko") expect(sheet.match(/\b(?:progress|homework|attendance|Present|Absent)\b/g)).toBeNull();
    b.desk.close();
  }
});
