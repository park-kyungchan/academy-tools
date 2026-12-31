/**
 * Converts resolved decisions (R, F1b) into contract presses (`contract/messages/press.ts`), reading keys and revisions
 * from the board (and store as fallback) exactly as a page would, and sends them over HTTP to the in-process service (F3).
 * Also runs `dailyrecord draft` for T through the wall (F7).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "../contract/job/carry-out.ts";
import { notes as dailyRecordNotes, type ProposalAnswer } from "../contract/job/kinds/daily-record.ts";
import { UNBUILT } from "../contract/job/unbuilt.ts";
import { paperKey, recordKey, reminderKey, sectionStateKey } from "../contract/keys.ts";
import { type Board, type PressAnswer } from "../contract/messages/api.ts";
import { press as pressSchema, type Decided, type Press, type PressName } from "../contract/messages/press.ts";
import { addDays, checkOn, dashed } from "../contract/rules.ts";
import { freeDays, HOMEWORK_GRADES, partsOf, shareDone } from "../contract/rules/propose.ts";
import { ABSENT_REASONS, CORRECTIONS, DAY_LABELS, MARKED_WHYS, REMINDER_KINDS, STEP_KINDS, TEST_LEVELS, type JobKindId, type Verdict } from "../contract/vocabulary.ts";
import type { Files } from "../runner/files.ts";
import { recordFieldsFromDraft, type RecordFields } from "./compare.ts";
import { RehearsalRefusal, type Decision, type DecisionField, type DecisionListKind, type DecisionSource, type ResolvedPress } from "./decisions.ts";
import {
  applyHavrutaEnding,
  applyLineFix,
  applyRowEnding,
  asDoneCarryoverLine,
  createRecordPageSession,
  inspectDailyRecordView,
  matchCalendarNotice,
  normalizeHomeworkSentences,
  pressThroughView,
  recordWriteThroughView,
  wholePaleClinicLine,
} from "./through.ts";
import { ABSENT_LINE } from "../screen/jobs/model/daily-record.ts";

export interface PressInput {
  id: string;
  rIndex?: number;
  day: string;
  pupil: string;
  field: DecisionField;
  kind: string;
  value: unknown;
  source: DecisionSource;
  after_save: boolean;
  list?: DecisionListKind;
}

export interface PressResult {
  id: string;
  rIndex?: number;
  day: string;
  pupil: string;
  field: Decision["field"];
  kind: string;
  pressName?: PressName;
  jobId?: JobKindId;
  unbuilt: boolean;
  outcome: "kept" | "refused" | "question" | "aside" | "not_kept" | "no_press" | "outside";
  code?: string;
  revisions?: Record<string, string>;
  typedField?: "progress" | "homework" | "memo";
  source: Decision["source"];
  after_save: boolean;
  list: "first" | "second";
  value: unknown;
}

export interface DayContext {
  url: string;
  /** When set, requests go over this private Unix socket (no TCP, no proxy). */
  socket?: string;
  login: string;
  origin: string;
  day: string;
  pupilMap: Readonly<Record<string, string>>;
  teacher: string;
  now: () => Date;
  /** Optional observer receiving elapsed ms for each `viewJob` wait (settled, HTTP error, or timeout). */
  onViewWait?: (waitedMs: number) => void;
}

/** Which job owns each press kind used in rehearsal. Unbuilt status is read live from `contract/job/unbuilt.ts`. */
export const JOB_OF_PRESS: Readonly<Partial<Record<PressName, JobKindId>>> = {
  check_homework: "homework_check",
  uncheck_homework: "homework_check",
  not_here: "homework_check",
  set_homework: "next_time",
  choose_next: "next_time",
  keep_step: "lesson_steps",
  take_test: "lesson_steps",
  call_marked: "marks",
  mark_answers: "marks",
  mark_paper: "marks",
  judge_item: "homework_check",
  judge_section: "homework_check",
  write_record: "daily_record",
  approve_text: "daily_record",
  choose_clinic: "clinic",
};

/**
 * Exhaustive classification of every press in `contract/messages/press.ts` (F1d point 6, F1e point 2).
 * Names for each press its job view (`via: "view"`) or `direct` with the place in `screen/` that proves it,
 * or `not_in_record`. Adding a new press to `press.ts` breaks compilation and tests until classified here.
 */
export type PressRoute =
  | { via: "view"; job: JobKindId; screen: string }
  | { via: "direct"; screen: string }
  | { via: "not_in_record"; screen?: string };

export const PRESS_TRANSLATION: Readonly<Record<PressName, PressRoute>> = {
  // Presses sent through a job view (`POST /api/job/<kind>`):
  set_homework: { via: "view", job: "next_time", screen: "screen/jobs/model/next-time.ts:297" },
  check_homework: { via: "view", job: "homework_check", screen: "screen/jobs/homework-check.ts:119" },
  mark_paper: { via: "view", job: "marks", screen: "screen/jobs/marks.ts:440" },
  mark_answers: { via: "view", job: "marks", screen: "screen/jobs/marks.ts:454" },
  keep_step: { via: "view", job: "lesson_steps", screen: "screen/jobs/model/lesson-steps.ts:402" },
  choose_clinic: { via: "view", job: "clinic", screen: "screen/jobs/model/clinic.ts:701" },
  write_record: { via: "view", job: "daily_record", screen: "screen/jobs/model/daily-record.ts:705" },
  // Record/board presses without a view press (sent directly as the page sends them):
  judge_section: { via: "direct", screen: "screen/verdict.ts:98" },
  judge_item: { via: "direct", screen: "screen/verdict.ts:96" },
  uncheck_homework: { via: "direct", screen: "screen/jobs/homework-check.ts:168" },
  take_test: { via: "direct", screen: "screen/jobs/model/lesson-steps.ts:442" },
  call_marked: { via: "direct", screen: "none" },
  not_here: { via: "direct", screen: "screen/desk.ts:451" },
  remind: { via: "direct", screen: "screen/desk.ts:474" },
  // Presses that leave no line/code in a lesson record (or are effects/admin/setup):
  choose_next: { via: "not_in_record", screen: "screen/jobs/model/next-time.ts:334" },
  choose_exam_items: { via: "not_in_record" },
  adopt_standard: { via: "not_in_record" },
  retire_standard: { via: "not_in_record" },
  approve_text: { via: "not_in_record", screen: "screen/jobs/model/daily-record.ts:705" },
  request_effect: { via: "not_in_record" },
  see_stray: { via: "not_in_record", screen: "screen/desk.ts:881" },
  cancel: { via: "not_in_record", screen: "screen/views/going.ts:25" },
  still_yes: { via: "not_in_record" },
  his_word: { via: "not_in_record" },
  count_sheets: { via: "not_in_record" },
  note_stuck: { via: "not_in_record", screen: "screen/jobs/model/lesson-steps.ts:471" },
  close_stuck: { via: "not_in_record", screen: "screen/jobs/model/lesson-steps.ts:508" },
  keep_note: { via: "not_in_record" },
  keep_photo: { via: "not_in_record" },
  mark_read: { via: "not_in_record" },
  keep_counselling: { via: "not_in_record", screen: "screen/jobs/model/counselling.ts:408" },
  write_cism: { via: "not_in_record", screen: "screen/jobs/model/cism.ts:525" },
  move_book_report: { via: "not_in_record", screen: "screen/jobs/model/book-report.ts:295" },
  name_first: { via: "not_in_record" },
  open_kind: { via: "not_in_record" },
  see_restore: { via: "not_in_record", screen: "screen/desk.ts:883" },
  start_rule: { via: "not_in_record", screen: "screen/desk.ts:884" },
  record_outcome: { via: "not_in_record", screen: "screen/jobs/model/week-list.ts:76" },
  ask_stuck: { via: "not_in_record" },
  take_out: { via: "not_in_record", screen: "screen/jobs/model/clinic.ts:745" },
  leave_out: { via: "not_in_record", screen: "screen/desk.ts:405" },
  reminded: { via: "not_in_record", screen: "screen/desk.ts:477" },
  end_book: { via: "not_in_record", screen: "screen/jobs/model/book-report.ts:283" },
  check_book_report: { via: "not_in_record", screen: "screen/jobs/model/book-report.ts:271" },
  begin_exam: { via: "not_in_record", screen: "screen/jobs/model/exam-paper.ts:1103" },
  set_exam_slot: { via: "not_in_record", screen: "screen/jobs/model/exam-paper.ts:1004" },
  begin_book: { via: "not_in_record" },
  unbegin_book: { via: "not_in_record" },
  set_book_role: { via: "not_in_record" },
  keep_there: { via: "not_in_record", screen: "screen/jobs/model/cism.ts:490" },
  take_in: { via: "not_in_record" },
  join_class: { via: "not_in_record" },
  end_class: { via: "not_in_record" },
  stay_in_class: { via: "not_in_record" },
  set_exception: { via: "not_in_record" },
  end_exception: { via: "not_in_record" },
  set_day: { via: "direct", screen: "screen/class-days.ts:72" },
};

const HW_GRADE_BY_LABEL: ReadonlyMap<string, string> = new Map(HOMEWORK_GRADES.map(([code, label]) => [label, code]));
/** Maps either a record code ("0".."5") or a stamp label ("미숙제", "C", "B", "B+", "A", "A+") to the code the page sends. */
export function normalizeHomeworkGrade(raw: string): string | undefined {
  const t = raw.trim();
  if (/^[0-5]$/.test(t)) return t;
  return HW_GRADE_BY_LABEL.get(t);
}

/** Matches `FOLLOWS` in `screen/verdict.ts` so `expected` and `check_on` satisfy v7 schema requirements. */
const VERDICT_FOLLOWS: Readonly<Record<Verdict, readonly [string, number]>> = {
  done: ["first tries right later", 42],
  done_no_working: ["first tries right later", 42],
  checked_on_paper: ["first tries right later", 42],
  waived: ["not missed later", 42],
  assumed: ["checked at the next lesson", 7],
  open: ["solved again at the next lesson", 7],
};

/** Sources that refer to the saved LMS row (`before`) rather than tests/sections; dropped from A's draft proposal. */
const ROW_SOURCE_RE = /^(?:row|before|saved|record|lesson_record|existing|lms_row|previous_row|prior_record|current_row)(?:$|:|=|\.|\/)/i;
export const isRowSource = (source: string): boolean => {
  const t = source.trim();
  return t === "" || ROW_SOURCE_RE.test(t) || t.includes("lesson_record");
};

/**
 * Strips everything from `dailyrecord draft` that could carry the saved row (`diff`, `before`, `previousLesson`,
 * `proposedNotices`, and any `composed.progress` line without a non-row source). Counts dropped lines as `draft_line_of_the_row`.
 */
export function sanitizeProposal(rawData: unknown): { proposal: ProposalAnswer; droppedRowLines: number } {
  if (typeof rawData !== "object" || rawData === null) {
    return { proposal: { composed: { progress: [] }, suggestions: [] }, droppedRowLines: 0 };
  }
  const data = rawData as {
    composed?: { progress?: unknown };
    suggestions?: unknown;
  };
  let droppedRowLines = 0;
  const keptProgress: { text: string; sources: string[] }[] = [];
  const rawProgress = Array.isArray(data.composed?.progress) ? data.composed.progress : [];
  for (const entry of rawProgress) {
    if (typeof entry !== "object" || entry === null) {
      droppedRowLines++;
      continue;
    }
    const line = entry as { text?: unknown; sources?: unknown };
    const text = typeof line.text === "string" ? line.text : "";
    if (text.trim() === "" || text.trim() === "-") continue;
    const sources = Array.isArray(line.sources) ? line.sources : [];
    const valid = sources.length > 0 && sources.every((s): s is string => typeof s === "string" && !isRowSource(s));
    if (!valid) {
      droppedRowLines++;
      continue;
    }
    keptProgress.push({ text, sources });
  }
  const keptSuggestions: { field: string; sources: string[] }[] = [];
  const rawSuggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
  for (const entry of rawSuggestions) {
    if (typeof entry !== "object" || entry === null) continue;
    const s = entry as { field?: unknown; sources?: unknown };
    if (s.field !== "dailyTestAssessment") continue;
    const sources = Array.isArray(s.sources) ? s.sources : [];
    if (sources.some((x) => typeof x !== "string" || isRowSource(x))) continue;
    keptSuggestions.push({ field: "dailyTestAssessment", sources: sources as string[] });
  }
  return {
    proposal: {
      composed: { progress: keptProgress },
      suggestions: keptSuggestions,
    },
    droppedRowLines,
  };
}

const UNBUILT_SET = new Set<string>(UNBUILT);
const isJobUnbuilt = (jobId: JobKindId | undefined): boolean => jobId !== undefined && UNBUILT_SET.has(jobId);

const utcOf = (d: Date): string => `${d.toISOString().slice(0, 19)}Z`;
const asRecord = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const asStr = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const asStrArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const asInt = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isInteger(v) ? v : fallback);
const asOptionalNonNegInt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
const memoTextOf = (d: PressInput): string =>
  typeof d.value === "string" ? d.value : asStr(asRecord(d.value)["text"]) ?? asStr(asRecord(d.value)["line"]) ?? "";

/**
 * Fallback matching `sql_days_ahead` when the store function is not supplied directly:
 * derives closed days for `pupilKey` from `board.days` (pupil entry overrides global `student === ""`).
 */
function closedAheadFromBoard(board: Board, pupilKey: string): { day: string; what: string }[] {
  const byDay = new Map<string, { global?: string; pupil?: string }>();
  for (const d of board.days) {
    const cur = byDay.get(d.day) ?? {};
    if (d.student === "") cur.global = d.kind;
    else if (d.student === pupilKey) cur.pupil = d.kind;
    byDay.set(d.day, cur);
  }
  const out: { day: string; what: string }[] = [];
  for (const [day, entry] of byDay) {
    const isClosed =
      entry.pupil === "closed" ||
      (entry.global === "closed" && entry.pupil !== "as_usual" && entry.pupil !== "extra_lesson" && entry.pupil !== "moved_lesson");
    if (isClosed) out.push({ day, what: "closed" });
  }
  return out;
}

const defaultDecided = (choice: string, expected: string, check_on: string): Decided => ({
  proposal_by: "nobody",
  seen: [],
  options: [choice],
  blind: false,
  on_paper_first: false,
  expected,
  check_on,
});

function revisionFor(board: Board, revisions: ReadonlyMap<string, string>, type: string, key: string): string {
  const id = `${type}:${key}`;
  const held = revisions.get(id);
  if (held !== undefined) return held;
  if (type === "calendar_day") {
    const dayRow = board.days.find((d) => d.key === key);
    if (dayRow) return dayRow.revision;
    return "";
  }
  const partMap: Readonly<Record<string, Board["rows"][number]["part"]>> = {
    lesson_record: "record",
    homework: "homework",
    section_state: "section",
    attempt_item: "item",
    paper: "paper",
  };
  const part = partMap[type];
  if (part) {
    const row = board.rows.find((r) => r.part === part && r.key === key);
    if (row) return row.revision;
  }
  return "";
}

function findHomeworkRow(board: Board, pupilKey: string, day: string, explicitKey?: string): Board["rows"][number] | undefined {
  if (explicitKey) return board.rows.find((r) => r.part === "homework" && r.key === explicitKey);
  return (
    board.rows.find((r) => r.part === "homework" && r.student === pupilKey && r.day === day) ??
    board.rows.find((r) => r.part === "homework" && r.student === pupilKey)
  );
}

/** Converts one resolved decision (from R) to the press that the screen would send, using the contract. */
export function decisionToPress(
  d: PressInput,
  o: {
    pupilKey: string;
    board: Board;
    revisions: ReadonlyMap<string, string>;
    tap: string;
    at: string;
    daysAhead?: readonly { day: string; what: string }[];
    extra?: Record<string, unknown>;
  },
):
  | { kind: "press"; press: Press; pressName: PressName; jobId?: JobKindId; unbuilt: boolean; typedField?: "progress" | "homework" | "memo" }
  | { kind: "with"; target: string }
  | { kind: "no_press"; reason: string }
  | { kind: "missing"; code: string } {
  const base = { tap: o.tap, at: o.at, device: "pc" as const };
  const make = (
    raw: Record<string, unknown>,
    typedField?: "progress" | "homework" | "memo",
  ): { kind: "press"; press: Press; pressName: PressName; jobId?: JobKindId; unbuilt: boolean; typedField?: "progress" | "homework" | "memo" } | { kind: "missing"; code: string } => {
    const parsed = pressSchema.safeParse(raw);
    if (!parsed.success) return { kind: "missing", code: "input_invalid" };
    const pressName = parsed.data.do;
    const jobId = JOB_OF_PRESS[pressName];
    return {
      kind: "press",
      press: parsed.data,
      pressName,
      ...(jobId !== undefined ? { jobId } : {}),
      unbuilt: isJobUnbuilt(jobId),
      ...(typedField !== undefined ? { typedField } : {}),
    };
  };

  switch (d.kind) {
    case "attendance": {
      const val = typeof d.value === "string" ? d.value.trim() : asStr(asRecord(d.value)["attendance"]) ?? "";
      if (val === "N") {
        const obj = asRecord(d.value);
        const reasonRaw = asStr(obj["reason"]) ?? "other";
        const reason = (ABSENT_REASONS as readonly string[]).includes(reasonRaw) ? reasonRaw : "other";
        const recKey = recordKey(o.pupilKey, d.day);
        const hwKey = asStr(obj["homework"]) ?? findHomeworkRow(o.board, o.pupilKey, d.day)?.key;
        const saw: Record<string, string> = { [`lesson_record:${recKey}`]: revisionFor(o.board, o.revisions, "lesson_record", recKey) };
        if (hwKey) saw[`homework:${hwKey}`] = revisionFor(o.board, o.revisions, "homework", hwKey);
        return make({ ...base, do: "not_here", student: o.pupilKey, day: d.day, here: false, reason, ...(hwKey ? { homework: hwKey } : {}), saw });
      }
      const recKey = recordKey(o.pupilKey, d.day);
      const saw = { [`lesson_record:${recKey}`]: revisionFor(o.board, o.revisions, "lesson_record", recKey) };
      return make({ ...base, do: "write_record", student: o.pupilKey, day: d.day, text: { attendance: val }, saw });
    }
    case "not_here": {
      const obj = asRecord(d.value);
      const here = obj["here"] === true;
      const reasonRaw = asStr(obj["reason"]);
      const reason = reasonRaw && (ABSENT_REASONS as readonly string[]).includes(reasonRaw) ? reasonRaw : here ? undefined : "other";
      const recKey = recordKey(o.pupilKey, d.day);
      const hwKey = asStr(obj["homework"]) ?? findHomeworkRow(o.board, o.pupilKey, d.day)?.key;
      const saw: Record<string, string> = { [`lesson_record:${recKey}`]: revisionFor(o.board, o.revisions, "lesson_record", recKey) };
      if (hwKey) saw[`homework:${hwKey}`] = revisionFor(o.board, o.revisions, "homework", hwKey);
      return make({ ...base, do: "not_here", student: o.pupilKey, day: d.day, here, ...(reason ? { reason } : {}), ...(hwKey ? { homework: hwKey } : {}), saw });
    }
    case "with": {
      const target = asStr(asRecord(d.value)["of"]);
      if (!target) return { kind: "missing", code: "with_target_missing" };
      return { kind: "with", target };
    }
    case "homework_check": {
      const obj = asRecord(d.value);
      const explicitHw = asStr(obj["homework"]);
      const hwRow = findHomeworkRow(o.board, o.pupilKey, d.day, explicitHw);
      if (!hwRow) return { kind: "missing", code: "homework_missing" };
      const hwKey = hwRow.key;
      const rawGrade = typeof obj["grade"] === "string" ? obj["grade"] : typeof d.value === "string" ? d.value : undefined;
      const grade = rawGrade !== undefined ? normalizeHomeworkGrade(rawGrade) : undefined;
      if (rawGrade !== undefined && grade === undefined) return { kind: "missing", code: "grade_invalid" };
      const tabs = partsOf(hwRow.label).parts.map((p) => p.text);
      const hasAllDone = typeof obj["all_done"] === "boolean";
      const hasNotDone = Array.isArray(obj["not_done"]);
      const hasDonePct = typeof obj["done_percent"] === "number" && Number.isInteger(obj["done_percent"]);
      let allDone: boolean;
      let notDone: string[];
      let donePercent: number;
      if (!hasAllDone && !hasNotDone && !hasDonePct && grade !== undefined) {
        // Exact page behavior (`screen/jobs/homework-check.ts`): tapping a grade with no torn tabs.
        if (grade === "0") {
          allDone = false;
          notDone = tabs;
          donePercent = 0;
        } else {
          allDone = true;
          notDone = [];
          donePercent = shareDone(tabs.length, 0);
        }
      } else {
        notDone = asStrArr(obj["not_done"]);
        allDone = hasAllDone ? (obj["all_done"] as boolean) : notDone.length === 0 && grade !== "0";
        donePercent = hasDonePct
          ? (obj["done_percent"] as number)
          : allDone
            ? shareDone(tabs.length, 0)
            : grade === "0"
              ? 0
              : shareDone(tabs.length, notDone.length);
      }
      const corrRaw = asStr(obj["correction"]);
      const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw)
        ? corrRaw
        : hwRow.state !== "given"
          ? "new_fact"
          : undefined;
      const saw = { [`homework:${hwKey}`]: revisionFor(o.board, o.revisions, "homework", hwKey) };
      return make({
        ...base,
        do: "check_homework",
        homework: hwKey,
        all_done: allDone,
        not_done: allDone ? [] : notDone,
        done_percent: donePercent,
        ...(grade !== undefined ? { grade } : {}),
        ...(correction !== undefined ? { correction } : {}),
        blind: false,
        saw,
      });
    }
    case "uncheck_homework": {
      const obj = asRecord(d.value);
      const explicitHw = asStr(obj["homework"]);
      const hwRow = findHomeworkRow(o.board, o.pupilKey, d.day, explicitHw);
      if (!hwRow) return { kind: "missing", code: "homework_missing" };
      const saw = { [`homework:${hwRow.key}`]: revisionFor(o.board, o.revisions, "homework", hwRow.key) };
      return make({ ...base, do: "uncheck_homework", homework: hwRow.key, saw });
    }
    case "homework_given": {
      const obj = asRecord(d.value);
      const dueOn = asStr(obj["due_on"]);
      const text = asStr(obj["text"]);
      if (!dueOn || !text) return { kind: "missing", code: "input_invalid" };
      const units = asStrArr(obj["units"]);
      const itemCount = asOptionalNonNegInt(obj["item_count"]);
      const itemCountKnown = asOptionalNonNegInt(obj["item_count_known"]);
      const rawFreeDays = asOptionalNonNegInt(obj["free_days"]);
      const computedFreeDays = rawFreeDays !== undefined
        ? rawFreeDays
        : Math.max(0, freeDays(o.daysAhead ?? closedAheadFromBoard(o.board, o.pupilKey), d.day, dueOn));
      return make({
        ...base,
        do: "set_homework",
        student: o.pupilKey,
        given_on: d.day,
        due_on: dueOn,
        text,
        units,
        ...(itemCount !== undefined ? { item_count: itemCount } : {}),
        ...(itemCountKnown !== undefined ? { item_count_known: itemCountKnown } : {}),
        free_days: computedFreeDays,
        decided: defaultDecided(
          itemCount !== undefined ? `${itemCount} items until ${dueOn}` : `until ${dueOn}`,
          "all done",
          checkOn("set_homework", d.day, dueOn),
        ),
        saw: {},
      });
    }
    case "mark_paper":
    case "mark_answers":
    case "daily_test_points": {
      const obj = asRecord(d.value);
      const paper = asStr(obj["paper"]);
      const papers = asStrArr(obj["papers"]);
      const wantsPaper = d.kind === "mark_paper" || (d.kind === "daily_test_points" && (Boolean(paper) || papers.length > 0));
      if (wantsPaper) {
        const list = papers.length > 0 ? papers : paper ? [paper] : [];
        if (list.length === 0) return { kind: "missing", code: "paper_missing" };
        const itemsTotal = asInt(obj["items_total"], 1);
        const wrong = Array.isArray(obj["wrong"]) ? obj["wrong"] : [];
        const corrRaw = asStr(obj["correction"]);
        const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw) ? corrRaw : undefined;
        return make({
          ...base,
          do: "mark_paper",
          papers: list,
          student: o.pupilKey,
          on: d.day,
          items_total: itemsTotal,
          wrong,
          ...(correction !== undefined ? { correction } : {}),
          saw: {},
        });
      }
      const sitting = asStr(obj["sitting"]);
      if (!sitting) return { kind: "missing", code: "sitting_missing" };
      const answers = Array.isArray(obj["answers"]) ? obj["answers"] : [];
      if (answers.length === 0) return { kind: "missing", code: "answers_unmarked" };
      const finalPoints = obj["final_points"] !== undefined ? String(obj["final_points"]) : undefined;
      const corrRaw = asStr(obj["correction"]);
      const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw) ? corrRaw : undefined;
      const saw: Record<string, string> = { [`sitting:${sitting}`]: revisionFor(o.board, o.revisions, "sitting", sitting) };
      for (const a of answers) {
        const itemKey = asStr(asRecord(a)["attempt_item"]);
        if (itemKey) saw[`attempt_item:${itemKey}`] = revisionFor(o.board, o.revisions, "attempt_item", itemKey);
      }
      return make({
        ...base,
        do: "mark_answers",
        sitting,
        answers,
        ...(finalPoints !== undefined ? { final_points: finalPoints } : {}),
        ...(correction !== undefined ? { correction } : {}),
        saw,
      });
    }
    case "judge_item": {
      const obj = asRecord(d.value);
      const itemKey = asStr(obj["attempt_item"]);
      if (!itemKey) return { kind: "missing", code: "attempt_item_missing" };
      const verdict = (asStr(obj["verdict"]) ?? "done") as Verdict;
      const follows = VERDICT_FOLLOWS[verdict] ?? VERDICT_FOLLOWS.done;
      const solvedAgain = typeof obj["solved_again"] === "boolean"
        ? obj["solved_again"]
        : verdict === "done" || verdict === "done_no_working";
      const saw: Record<string, string> = { [`attempt_item:${itemKey}`]: revisionFor(o.board, o.revisions, "attempt_item", itemKey) };
      return make({
        ...base,
        do: "judge_item",
        attempt_item: itemKey,
        verdict,
        solved_again: solvedAgain,
        decided: defaultDecided(verdict, follows[0], addDays(d.day, follows[1])),
        saw,
      });
    }
    case "take_test": {
      const obj = asRecord(d.value);
      const unit = asStr(obj["unit"]);
      const levelRaw = asStr(obj["level"]);
      const number = asStr(obj["number"]);
      const title = asStr(obj["title"]);
      if (!unit || !number || !title || !levelRaw || !(TEST_LEVELS as readonly string[]).includes(levelRaw)) {
        return { kind: "missing", code: "input_invalid" };
      }
      return make({
        ...base,
        do: "take_test",
        student: o.pupilKey,
        unit,
        level: levelRaw,
        number,
        title,
        on: d.day,
        ...(obj["replaces_no"] === true ? { replaces_no: true } : {}),
        saw: {},
      });
    }
    case "call_marked": {
      const obj = asRecord(d.value);
      const paper = asStr(obj["paper"]);
      const whyRaw = asStr(obj["why"]) ?? "old_record";
      if (!paper || !(MARKED_WHYS as readonly string[]).includes(whyRaw)) {
        return { kind: "missing", code: "input_invalid" };
      }
      const saw = { [`paper:${paper}`]: revisionFor(o.board, o.revisions, "paper", paper) };
      return make({ ...base, do: "call_marked", paper, why: whyRaw, saw });
    }
    case "section_done": {
      const obj = asRecord(d.value);
      const sectionUnit = asStr(obj["section"]);
      const secState = asStr(obj["section_state"]) ?? (sectionUnit ? sectionStateKey(o.pupilKey, sectionUnit) : undefined);
      if (!secState) return { kind: "missing", code: "section_state_missing" };
      const verdict = (asStr(obj["verdict"]) ?? "done") as Verdict;
      const follows = VERDICT_FOLLOWS[verdict] ?? VERDICT_FOLLOWS.done;
      const withItems = asStrArr(obj["with_items"]);
      const saw: Record<string, string> = { [`section_state:${secState}`]: revisionFor(o.board, o.revisions, "section_state", secState) };
      for (const item of withItems) saw[`attempt_item:${item}`] = revisionFor(o.board, o.revisions, "attempt_item", item);
      return make({
        ...base,
        do: "judge_section",
        section_state: secState,
        verdict,
        on: d.day,
        with_items: withItems,
        decided: defaultDecided(verdict, follows[0], addDays(d.day, follows[1])),
        saw,
      });
    }
    case "keep_step":
    case "blank_test_done":
    case "preview_done": {
      const obj = asRecord(d.value);
      const unit = asStr(obj["unit"]);
      if (!unit) return { kind: "missing", code: "unit_missing" };
      const stepRaw = d.kind === "blank_test_done" ? "blank_test" : d.kind === "preview_done" ? "preview" : asStr(obj["step"]);
      if (!stepRaw || !(STEP_KINDS as readonly string[]).includes(stepRaw)) return { kind: "missing", code: "input_invalid" };
      const done = obj["done"] !== false;
      const takesBack = asStr(obj["takes_back"]);
      return make({
        ...base,
        do: "keep_step",
        student: o.pupilKey,
        unit,
        step: stepRaw,
        done,
        on: d.day,
        ...(takesBack ? { takes_back: takesBack } : {}),
        saw: {},
      });
    }
    case "memo": {
      const text = memoTextOf(d);
      const recKey = recordKey(o.pupilKey, d.day);
      const saw = { [`lesson_record:${recKey}`]: revisionFor(o.board, o.revisions, "lesson_record", recKey) };
      return make({ ...base, do: "write_record", student: o.pupilKey, day: d.day, text: { lesson_memo: text }, saw }, "memo");
    }
    case "reminder": {
      const obj = asRecord(d.value);
      const text = typeof d.value === "string" ? d.value : asStr(obj["text"]);
      if (!text) return { kind: "missing", code: "text_empty" };
      const kindRaw = asStr(obj["kind"]) ?? "follow_up";
      const kind = (REMINDER_KINDS as readonly string[]).includes(kindRaw) ? kindRaw : "follow_up";
      const due = asStr(obj["due"]) ?? asStr(obj["due_on"]);
      if (!due) return { kind: "missing", code: "due_missing" };
      return make({ ...base, do: "remind", student: o.pupilKey, text, kind, due, saw: {} });
    }
    case "choose_clinic":
    case "clinic_chosen": {
      const obj = asRecord(d.value);
      const title = asStr(obj["title"]);
      const kind = asStr(obj["clinic_kind"]) ?? asStr(obj["kind"]) ?? "similar_items";
      const occasion = asStr(obj["occasion"]) ?? "book_or_lesson";
      if (!title) return { kind: "missing", code: "input_invalid" };
      return make({
        ...base,
        do: "choose_clinic",
        student: o.pupilKey,
        kind,
        occasion,
        title,
        sources: asStrArr(obj["sources"]),
        ...(asStr(obj["section"]) ? { section: asStr(obj["section"]) } : {}),
        items: asStrArr(obj["items"]),
        types: asStrArr(obj["types"]),
        dropped: asStrArr(obj["dropped"]),
        on: d.day,
        decided: defaultDecided(kind, "clinic done", checkOn("choose_clinic", d.day, d.day)),
        saw: {},
      });
    }
    // F5: progress or homework satisfied only by typed text (`write_record`) is explicitly `no_press`.
    case "progress_text":
    case "homework_text":
      return { kind: "no_press", reason: "typed_text_not_a_press" };
    default:
      return { kind: "no_press", reason: `no_contract_press_for:${d.kind}` };
  }
}

const headersFor = (ctx: DayContext): Record<string, string> => ({
  "tailscale-user-login": ctx.login,
  origin: ctx.origin,
  "content-type": "application/json",
});

const fetchInit = (ctx: DayContext, init: RequestInit): RequestInit =>
  (ctx.socket ? { ...init, unix: ctx.socket } : init) as RequestInit;

/** Waits until `/api/health` reports `store: "here"` (or throws `service_not_ready` on timeout). */
export async function waitForStoreHere(ctx: DayContext, readyTimeoutMs = 30_000): Promise<void> {
  const readyDeadline = Date.now() + readyTimeoutMs;
  while (Date.now() < readyDeadline) {
    try {
      const hr = await fetch(`${ctx.url}/api/health`, fetchInit(ctx, { headers: headersFor(ctx) }));
      if (hr.ok) {
        const h = (await hr.json()) as { store?: string };
        if (h.store === "here") return;
      }
    } catch {
      // retry until readyDeadline
    }
    await Bun.sleep(200);
  }
  throw new RehearsalRefusal("service_not_ready");
}

export async function fetchBoard(
  ctx: DayContext,
  part: 1 | 2,
  o: { skipWait?: boolean; readyTimeoutMs?: number } = {},
): Promise<Board> {
  const timeoutMs = o.readyTimeoutMs ?? 30_000;
  if (!o.skipWait) await waitForStoreHere(ctx, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const res = await fetch(`${ctx.url}/api/board?day=${encodeURIComponent(ctx.day)}&part=${part}`, fetchInit(ctx, { headers: headersFor(ctx) }));
    if (res.ok) return (await res.json()) as Board;
    if (res.status === 503 && Date.now() < deadline) {
      await Bun.sleep(200);
      continue;
    }
    throw new RehearsalRefusal(`board_fetch_http_${res.status}`);
  }
}

export async function sendPressHttp(ctx: DayContext, p: Press): Promise<PressAnswer> {
  const res = await fetch(`${ctx.url}/api/press`, fetchInit(ctx, {
    method: "POST",
    headers: headersFor(ctx),
    body: JSON.stringify(p),
  }));
  try {
    const body = (await res.json()) as Partial<PressAnswer> | null;
    if (body && typeof body === "object" && typeof body.is === "string") {
      return body as PressAnswer;
    }
  } catch {
    // non-JSON refusal body below
  }
  return { is: "refused", tap: p.tap, code: `press_http_${res.status}` };
}

function mergeBoardRevisions(board: Board, target: Map<string, string>): void {
  const partMap: Readonly<Record<string, string>> = {
    record: "lesson_record",
    homework: "homework",
    section: "section_state",
    item: "attempt_item",
    paper: "paper",
  };
  for (const r of board.rows) {
    const type = partMap[r.part];
    if (type) target.set(`${type}:${r.key}`, r.revision);
  }
  for (const d of board.days) {
    target.set(`calendar_day:${d.key}`, d.revision);
  }
}

/**
 * F7: asks `edu-ops dailyrecord draft` through the wall with the notes written by `contract/job/kinds/daily-record.ts`
 * `notes()` from A, writing both notes and plan through `Files` (when provided) so another-user `edu-ops` can read them,
 * and removing the directory at the end. Never applies the plan and never sets `askedDraft`.
 */
export async function draftRecordT(
  wallRun: Run,
  o: { pupil: string; day: string; A: RecordFields; dir: string; files?: Files },
): Promise<{ ok: true; fields: RecordFields; notesPath: string; planPath: string } | { ok: false; code: string; notesPath: string; planPath: string }> {
  const workDir = o.files ? o.files.dir("draft-t") : o.dir;
  if (!o.files) mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const notesPath = join(workDir, "notes.txt");
  const planPath = join(workDir, "plan.json");
  const attendance = o.A.attendance === "Y" || o.A.attendance === "L" || o.A.attendance === "N"
    ? o.A.attendance
    : undefined;
  const notesText = dailyRecordNotes({
    progress: o.A.progress,
    homework: o.A.homework,
    lessonMemo: o.A.lessonMemo,
    ...(attendance !== undefined ? { attendance } : {}),
    ...(o.A.dailyTestAssessment !== "" ? { dailyTestAssessment: o.A.dailyTestAssessment } : {}),
    ...(o.A.previousHomeworkAssessment !== "" ? { previousHomeworkAssessment: o.A.previousHomeworkAssessment } : {}),
  });
  try {
    if (o.files) o.files.write(notesPath, notesText);
    else writeFileSync(notesPath, notesText, { mode: 0o600 });
    const ans = await wallRun(
      "edu-ops",
      ["dailyrecord", "draft", o.pupil, `--date=${o.day}`, `--teacher-notes=${notesPath}`, `--out=${planPath}`],
      180,
    );
    const parsed = recordFieldsFromDraft(ans.stdout, ans.exit);
    if (!parsed.ok) return { ok: false, code: parsed.code, notesPath, planPath };
    return { ok: true, fields: parsed.fields, notesPath, planPath };
  } finally {
    if (o.files) o.files.remove(workDir);
  }
}

/**
 * F4 / F1d point 4: asks `edu-ops dailyrecord draft` WITHOUT `--out` (the way of `contract/job/kinds/daily-record.ts`)
 * through the wall, writing notes/memory through `Files` (when provided) so another-user `edu-ops` can read them,
 * and sanitizes the response so nothing of the saved row (`diff`, `before`, unsourced/row-sourced lines) can reach A.
 * Removes the temporary directory at the end. Counts dropped lines as `draft_line_of_the_row`.
 */
export async function draftProposalA(
  wallRun: Run,
  o: { pupil: string; day: string; notes: string; memoryJson?: string | null; dir: string; files?: Files },
): Promise<
  | { ok: true; proposal: ProposalAnswer; droppedRowLines: number }
  | { ok: false; code: string; droppedRowLines: number }
> {
  const workDir = o.files ? o.files.dir("draft-a") : o.dir;
  if (!o.files) mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const notesPath = join(workDir, "notes.txt");
  let memPath: string | undefined;
  try {
    if (o.files) o.files.write(notesPath, o.notes);
    else writeFileSync(notesPath, o.notes, { mode: 0o600 });
    if (o.memoryJson) {
      memPath = join(workDir, "memory.json");
      if (o.files) o.files.write(memPath, o.memoryJson);
      else writeFileSync(memPath, o.memoryJson, { mode: 0o600 });
    }
    const ans = await wallRun(
      "edu-ops",
      [
        "dailyrecord",
        "draft",
        o.pupil,
        `--date=${o.day}`,
        `--teacher-notes=${notesPath}`,
        ...(memPath ? [`--memory-due=${memPath}`] : []),
      ],
      180,
    );
    if (ans.exit !== 0) {
      try {
        const env = JSON.parse(ans.stdout) as { reasonCode?: string };
        return { ok: false, code: env.reasonCode ?? "draft_failed", droppedRowLines: 0 };
      } catch {
        return { ok: false, code: "draft_unreadable", droppedRowLines: 0 };
      }
    }
    try {
      const env = JSON.parse(ans.stdout) as { ok?: unknown; reasonCode?: unknown; data?: unknown };
      if (env.ok !== true) {
        return { ok: false, code: typeof env.reasonCode === "string" ? env.reasonCode : "draft_refused", droppedRowLines: 0 };
      }
      const { proposal, droppedRowLines } = sanitizeProposal(env.data);
      return { ok: true, proposal, droppedRowLines };
    } catch {
      return { ok: false, code: "draft_unreadable", droppedRowLines: 0 };
    }
  } finally {
    if (o.files) o.files.remove(workDir);
  }
}

/** Replays every resolved press of one day over HTTP through the in-process service. */
export async function replayDayDecisions(
  ctx: DayContext,
  items: readonly (PressInput | ResolvedPress)[],
  o: {
    tapPrefix?: string;
    listOf?: (d: PressInput) => "first" | "second";
    getRevisions?: (keys: readonly string[]) => Promise<Record<string, string>>;
    getDaysAhead?: (pupilKey: string, day: string) => Promise<readonly { day: string; what: string }[]>;
    getSittingItems?: (sitting: string) => Promise<readonly { key: string; result: string; grading: string; state?: string }[]>;
    firstDayFor?: (pupilLms: string, day: string) => boolean;
    extraFor?: (d: PressInput) => Record<string, unknown>;
    /** Wait for initial store health check (`store === "here"`) before pressing. */
    readyTimeoutMs?: number;
  } = {},
): Promise<{ results: PressResult[]; typedFields: Map<string, Set<string>>; unbuiltJobs: Set<string>; askedDraft: boolean }> {
  await waitForStoreHere(ctx, o.readyTimeoutMs ?? 30_000);
  const [b1, b2] = await Promise.all([
    fetchBoard(ctx, 1, { skipWait: true, ...(o.readyTimeoutMs !== undefined ? { readyTimeoutMs: o.readyTimeoutMs } : {}) }),
    fetchBoard(ctx, 2, { skipWait: true, ...(o.readyTimeoutMs !== undefined ? { readyTimeoutMs: o.readyTimeoutMs } : {}) }),
  ]);
  const merged: Board = { ...b1, rows: [...b1.rows, ...b2.rows] };
  const revisions = new Map<string, string>();
  mergeBoardRevisions(merged, revisions);

  const prefix = o.tapPrefix ?? "tap-reh";
  const results: PressResult[] = [];
  const typedFields = new Map<string, Set<string>>();
  const unbuiltJobs = new Set<string>();
  const deferredWith: { d: PressInput | ResolvedPress; target: string; list: "first" | "second" }[] = [];
  const listOf = (d: PressInput): "first" | "second" =>
    o.listOf ? o.listOf(d) : d.list ?? (d.source === "from_record" ? "second" : "first");
  // Order within a day (F1e point 3, F1h rules 1-4, F1i): calendar days & notices first, then the rest, the record last.
  const isSetDay = (d: PressInput): boolean => d.kind === "set_day";
  const isNotice = (d: PressInput): boolean => d.kind === "class_notice";
  const isRecord = (d: PressInput): boolean =>
    d.kind === "memo" || d.kind === "take_notice" || d.kind === "take_line" || d.kind === "line_fix" || d.kind === "line_ending";
  const setDayItems = items.filter(isSetDay);
  const noticeItems = items.filter(isNotice);
  const restItems = items.filter((d) => !isSetDay(d) && !isNotice(d) && !isRecord(d));
  const recordItems = items.filter(isRecord);
  const ordered = [...setDayItems, ...noticeItems, ...restItems, ...recordItems];

  const firstListAttendance = new Set<string>();
  for (const d of items) {
    if (!ctx.pupilMap[d.pupil]) continue;
    if ((d.kind === "attendance" || d.kind === "not_here") && listOf(d) === "first") {
      firstListAttendance.add(`${d.day}|${d.pupil}`);
    }
  }

  // F1j Rule 4: merge first-list and second-list `homework_given` for the same homework of the same pupil and day
  // (first list's values win; second adds what is missing).
  const mergeHomeworkGivenValues = (firstVal: unknown, secondVal: unknown): Record<string, unknown> => {
    const firstRec = asRecord(firstVal);
    const secondRec = asRecord(secondVal);
    const out: Record<string, unknown> = { ...secondRec };
    for (const [k, v] of Object.entries(firstRec)) {
      if (v === undefined) continue;
      if (
        k === "how" &&
        typeof v === "object" && v !== null && !Array.isArray(v) &&
        typeof secondRec["how"] === "object" && secondRec["how"] !== null && !Array.isArray(secondRec["how"])
      ) {
        out[k] = { ...(secondRec["how"] as Record<string, unknown>), ...(v as Record<string, unknown>) };
      } else {
        out[k] = v;
      }
    }
    return out;
  };
  const hwGroupKey = (d: PressInput): string => `${d.day}|${d.pupil}|${asStr(asRecord(d.value)["homework"]) ?? ""}`;
  interface HwGroup {
    primary: PressInput | ResolvedPress;
    mergedValue: unknown;
    members: (PressInput | ResolvedPress)[];
    sentences: (PressInput | ResolvedPress)[];
    sent: boolean;
  }
  const hwGroupsByKey = new Map<string, HwGroup>();
  const hwGroupsByPupilDay = new Map<string, HwGroup[]>();
  const foldedHwMembers = new Set<PressInput | ResolvedPress>();
  for (const d of restItems) {
    if (d.kind !== "homework_given" || !ctx.pupilMap[d.pupil]) continue;
    const gKey = hwGroupKey(d);
    const existing = hwGroupsByKey.get(gKey);
    const dList = listOf(d);
    if (!existing) {
      const g: HwGroup = { primary: d, mergedValue: d.value, members: [d], sentences: [], sent: false };
      hwGroupsByKey.set(gKey, g);
      const pdKey = `${d.day}|${d.pupil}`;
      const list = hwGroupsByPupilDay.get(pdKey) ?? [];
      list.push(g);
      hwGroupsByPupilDay.set(pdKey, list);
      continue;
    }
    const primaryList = listOf(existing.primary);
    if (primaryList === dList) continue;
    existing.members.push(d);
    if (primaryList === "first" && dList === "second") {
      foldedHwMembers.add(d);
      existing.mergedValue = mergeHomeworkGivenValues(existing.mergedValue, d.value);
    } else if (primaryList === "second" && dList === "first") {
      foldedHwMembers.add(existing.primary);
      existing.mergedValue = mergeHomeworkGivenValues(d.value, existing.mergedValue);
      existing.primary = d;
    }
  }
  // F1j Rule 1: `homework_text` of a pupil and day that also has a `homework_given` (in either list) goes into that press.
  const foldedHwTexts = new Set<PressInput | ResolvedPress>();
  for (const d of restItems) {
    if (d.kind !== "homework_text" || !ctx.pupilMap[d.pupil]) continue;
    const groups = hwGroupsByPupilDay.get(`${d.day}|${d.pupil}`);
    if (!groups || groups.length === 0) continue;
    groups[groups.length - 1]!.sentences.push(d);
    foldedHwTexts.add(d);
  }
  const hwPrimaryGroup = new Map<PressInput | ResolvedPress, HwGroup>();
  for (const g of hwGroupsByKey.values()) hwPrimaryGroup.set(g.primary, g);

  // Group record items per (day, pupil) so ONE write_record carries all of them in order:
  // offered lines, take_line, line_fix, line_ending, memo and notices.
  const recordRank = (k: string): number =>
    k === "take_line" ? 0 : k === "line_fix" ? 1 : k === "line_ending" ? 2 : 3;
  const recordGroups = new Map<string, { items: (PressInput | ResolvedPress)[]; sent: boolean }>();
  for (const d of recordItems) {
    if (!ctx.pupilMap[d.pupil]) continue;
    const gKey = `${d.day}|${d.pupil}`;
    const g = recordGroups.get(gKey) ?? { items: [], sent: false };
    g.items.push(d);
    recordGroups.set(gKey, g);
  }
  for (const g of recordGroups.values()) {
    g.items.sort((a, b) => recordRank(a.kind) - recordRank(b.kind));
  }

  // Maps `class_notice` decision id -> notice text + either whole-class reminder key or per-pupil reminder keys.
  const classNotices = new Map<string, { text: string; dueOn: string; classKey?: string; byPupil: Map<string, string> }>();
  const VIEW_KINDS = new Set([
    "homework_given",
    "homework_check",
    "mark_paper",
    "mark_answers",
    "daily_test_points",
    "keep_step",
    "blank_test_done",
    "preview_done",
    "choose_clinic",
    "clinic_chosen",
  ]);
  const daysAheadCache = new Map<string, readonly { day: string; what: string }[]>();
  let seq = 0;

  for (const d of ordered) {
    const list = listOf(d);
    const rIdxPart = d.rIndex !== undefined ? { rIndex: d.rIndex } : {};

    // Phase 1a: `set_day` — calendar day before record and homework (`screen/class-days.ts:72`, `screen/jobs/model/next-time.ts:360`).
    if (d.kind === "set_day") {
      const obj = asRecord(d.value);
      const targetDay = asStr(obj["day"]);
      const calKind = asStr(obj["kind"]);
      const validKinds = new Set(["closed", "exam", "extra_lesson", "as_usual"]);
      if (!targetDay || !calKind || !validKinds.has(calKind)) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      const targetLms = asStr(obj["pupil"]) ?? (d.pupil !== "class" ? d.pupil : undefined);
      let pk: string | undefined;
      if (targetLms) {
        pk = ctx.pupilMap[targetLms];
        if (!pk) {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "student_missing", source: d.source, after_save: d.after_save, list, value: d.value });
          continue;
        }
        // `exam` is only offered on the whole-class calendar (`screen/class-days.ts:9`).
        if (calKind === "exam") {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
          continue;
        }
      }
      const label = asStr(obj["label"]) ?? DAY_LABELS[calKind as keyof typeof DAY_LABELS];
      const calKey = `${targetDay}|${pk ?? "all"}`;
      if (o.getRevisions && !revisions.has(`calendar_day:${calKey}`)) {
        const fetched = await o.getRevisions([`calendar_day:${calKey}`]);
        for (const [k, v] of Object.entries(fetched)) revisions.set(k, v);
      }
      const saw = { [`calendar_day:${calKey}`]: revisionFor(merged, revisions, "calendar_day", calKey) };
      const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
      const parsed = pressSchema.safeParse({
        tap,
        at: utcOf(ctx.now()),
        device: "pc",
        do: "set_day",
        day: targetDay,
        kind: calKind,
        label,
        ...(pk ? { student: pk } : {}),
        saw,
      });
      if (!parsed.success) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      const ans = await sendPressHttp(ctx, parsed.data);
      if (ans.is === "kept") {
        for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
        daysAheadCache.clear();
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "set_day", unbuilt: false, outcome: "kept", revisions: ans.revisions, source: d.source, after_save: d.after_save, list, value: d.value });
      } else {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "set_day", unbuilt: false, outcome: ans.is, code: "code" in ans ? ans.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value });
      }
      continue;
    }

    // Phase 1b: `class_notice` — whole-class uses ONE `remind` without `student` and with `until_on` (`screen/views/remind.ts:30`, `screen/desk.ts:521`).
    // When meant for a subset (`pupils` non-empty), send one `remind` per listed pupil.
    if (d.kind === "class_notice") {
      const obj = asRecord(d.value);
      const text = asStr(obj["text"]);
      const dueOn = asStr(obj["due_on"]) ?? asStr(obj["due"]);
      const explicitUntil = asStr(obj["until_on"]);
      const pupilsRaw = asStrArr(obj["pupils"]);
      if (!text) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "text_empty", source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      if (!dueOn) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "due_missing", source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      if (pupilsRaw.length === 0) {
        const untilOn = explicitUntil ?? addDays(dueOn, 14);
        const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
        const parsed = pressSchema.safeParse({
          tap,
          at: utcOf(ctx.now()),
          device: "pc",
          do: "remind",
          text,
          kind: "parent_notice",
          due: dueOn,
          until_on: untilOn,
          saw: {},
        });
        if (!parsed.success) {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
          continue;
        }
        const ans = await sendPressHttp(ctx, parsed.data);
        if (ans.is === "kept") {
          const classKey = reminderKey(tap);
          for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
          classNotices.set(d.id, { text, dueOn, classKey, byPupil: new Map() });
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "remind", unbuilt: false, outcome: "kept", revisions: ans.revisions, source: d.source, after_save: d.after_save, list, value: d.value });
        } else {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "remind", unbuilt: false, outcome: ans.is, code: "code" in ans ? ans.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value });
        }
        continue;
      }
      const byPupil = new Map<string, string>();
      let firstFail: PressResult | null = null;
      const mergedRevs: Record<string, string> = {};
      for (const lms of pupilsRaw) {
        const pk = ctx.pupilMap[lms];
        if (!pk) {
          firstFail ??= { id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "student_missing", source: d.source, after_save: d.after_save, list, value: d.value };
          continue;
        }
        const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
        const parsed = pressSchema.safeParse({
          tap,
          at: utcOf(ctx.now()),
          device: "pc",
          do: "remind",
          student: pk,
          text,
          kind: "parent_notice",
          due: dueOn,
          ...(explicitUntil ? { until_on: explicitUntil } : {}),
          saw: {},
        });
        if (!parsed.success) {
          firstFail ??= { id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value };
          continue;
        }
        const ans = await sendPressHttp(ctx, parsed.data);
        if (ans.is === "kept") {
          byPupil.set(lms, reminderKey(tap));
          for (const [k, v] of Object.entries(ans.revisions)) {
            revisions.set(k, v);
            mergedRevs[k] = v;
          }
        } else {
          firstFail ??= { id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "remind", unbuilt: false, outcome: ans.is, code: "code" in ans ? ans.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value };
        }
      }
      classNotices.set(d.id, { text, dueOn, byPupil });
      if (firstFail) results.push(firstFail);
      else results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: "remind", unbuilt: false, outcome: "kept", revisions: mergedRevs, source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }

    const pupilKey = ctx.pupilMap[d.pupil];
    if (!pupilKey) {
      results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "student_missing", source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }
    const pdKey = `${d.day}|${d.pupil}`;
    if ((d.kind === "attendance" || d.kind === "not_here") && list === "second" && firstListAttendance.has(pdKey)) {
      results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "second_overlaps_first", source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }

    // Phase 3: record last (`memo` + `take_notice` + `take_line`), one `POST /api/job/daily_record` + one `write_record` per pupil and day.
    if (isRecord(d)) {
      const group = recordGroups.get(pdKey)!;
      if (group.sent) continue;
      group.sent = true;

      const needsViewInspect = group.items.some(
        (it) => it.kind === "take_notice" || it.kind === "take_line" || it.kind === "line_fix" || it.kind === "line_ending",
      );
      const offered = needsViewInspect
        ? await inspectDailyRecordView(ctx, { pupilKey, lms: d.pupil, day: d.day, ...(o.firstDayFor?.(d.pupil, d.day) ? { firstDay: true } : {}) })
        : null;
      if (offered && !offered.ok) {
        for (const it of group.items) {
          results.push({
            id: it.id,
            ...(it.rIndex !== undefined ? { rIndex: it.rIndex } : {}),
            day: it.day,
            pupil: it.pupil,
            field: it.field,
            kind: it.kind,
            unbuilt: false,
            outcome: "refused",
            code: offered.code,
            source: it.source,
            after_save: it.after_save,
            list: listOf(it),
            value: it.value,
          });
        }
        continue;
      }

      const session = offered && offered.ok
        ? createRecordPageSession(offered.view, { pupilKey, day: d.day })
        : null;
      const memoParts: string[] = [];
      const takenNotices: string[] = [];
      const noticeLines: Record<string, string[]> = {};
      const takenClinics: string[] = [];
      const resolvedValues = new Map<PressInput | ResolvedPress, unknown>();
      const missingItems: { item: PressInput | ResolvedPress; code: string }[] = [];
      let hasMemo = false;
      let hasAbsentLine = false;
      let memoStruckByFix = false;

      const lineCandidates = offered && offered.ok
        ? [
          ...offered.carryover.map((l) => ({ kind: "carryover" as const, key: l.key, text: l.text })),
          ...offered.clinics.map((l) => ({ kind: "clinic" as const, key: l.key, text: l.text })),
          ...offered.maybe.map((l) => ({ kind: "maybe" as const, key: l.key, text: l.text })),
        ]
        : [];

      const appendSessionLine = (field: "progress" | "homework" | "lessonMemo", line: string, extraEdits: Record<string, unknown> = {}): void => {
        if (!session) return;
        const now = session.textOf(field);
        const curLines = dashed(now).split("\n").filter(Boolean);
        const addLines = dashed(line).split("\n").filter(Boolean);
        const nextLines = [...curLines];
        for (const l of addLines) if (!nextLines.includes(l)) nextLines.push(l);
        const next = nextLines.join("\n");
        const touched = new Set<string>((session.edits()["touched"] as string[] | undefined) ?? []);
        touched.add(field);
        const givenBack = ((session.edits()["given_back"] as string[] | undefined) ?? []).filter((f) => f !== field);
        session.edits()[field] = next;
        session.edits()["touched"] = [...touched];
        session.edits()["given_back"] = givenBack;
        Object.assign(session.edits(), extraEdits);
      };

      for (const item of group.items) {
        if (item.kind === "memo") {
          const t = memoTextOf(item);
          if (t.length > 0) {
            memoParts.push(t);
            hasMemo = true;
          }
          resolvedValues.set(item, item.value);
        } else if (item.kind === "take_notice") {
          const obj = asRecord(item.value);
          const calDay = asStr(obj["calendar"]);
          if (calDay) {
            const matches = offered && offered.ok ? matchCalendarNotice(offered.notices, calDay) : [];
            if (matches.length !== 1) {
              missingItems.push({ item, code: "notice_not_offered" });
              continue;
            }
            const hit = matches[0]!;
            const lines = dashed(hit.text).split("\n").filter(Boolean);
            memoParts.push(hit.text);
            takenNotices.push(hit.key);
            noticeLines[hit.key] = lines;
            resolvedValues.set(item, hit.text);
            continue;
          }
          const noticeId = asStr(obj["notice"]);
          const info = noticeId ? classNotices.get(noticeId) : undefined;
          if (info?.classKey) {
            const hit = offered && offered.ok ? offered.notices.find((n) => n.key === info.classKey) : undefined;
            if (!hit) {
              missingItems.push({ item, code: "notice_not_offered" });
              continue;
            }
            const lines = dashed(hit.text).split("\n").filter(Boolean);
            memoParts.push(hit.text);
            takenNotices.push(hit.key);
            noticeLines[hit.key] = lines;
            resolvedValues.set(item, hit.text);
          } else if (info) {
            const remKey = info.byPupil.get(item.pupil);
            if (!remKey) {
              missingItems.push({ item, code: "notice_missing" });
              continue;
            }
            const lines = dashed(info.text).split("\n").filter(Boolean);
            memoParts.push(info.text);
            takenNotices.push(remKey);
            noticeLines[remKey] = lines;
            resolvedValues.set(item, info.text);
          } else if (noticeId && offered && offered.ok) {
            const hit = offered.notices.find((n) => n.key === noticeId);
            if (!hit) {
              missingItems.push({ item, code: "notice_not_offered" });
              continue;
            }
            const lines = dashed(hit.text).split("\n").filter(Boolean);
            memoParts.push(hit.text);
            takenNotices.push(hit.key);
            noticeLines[hit.key] = lines;
            resolvedValues.set(item, hit.text);
          } else {
            missingItems.push({ item, code: "notice_not_offered" });
          }
        } else if (item.kind === "take_line") {
          // `take_line`: takes an offered carryover, clinic, maybe, or absent line without marking it typed.
          const obj = asRecord(item.value);
          const lineKey = asStr(obj["key"]);
          const lineKind = asStr(obj["kind"]);
          const asDone = obj["as_done"] === true;
          if (lineKind === "absent") {
            if (asDone) {
              missingItems.push({ item, code: "input_invalid" });
              continue;
            }
            if (!offered || !offered.ok || offered.attendance !== "N") {
              missingItems.push({ item, code: "line_not_offered" });
              continue;
            }
            memoParts.push(ABSENT_LINE);
            hasAbsentLine = true;
            resolvedValues.set(item, ABSENT_LINE);
            continue;
          }
          const matches = lineKey
            ? lineCandidates.filter((c) => c.key === lineKey)
            : lineKind
              ? lineCandidates.filter((c) => c.kind === lineKind)
              : [];
          if (matches.length !== 1) {
            missingItems.push({ item, code: "line_not_offered" });
            continue;
          }
          const hit = matches[0]!;
          if (asDone && hit.kind !== "carryover") {
            missingItems.push({ item, code: "input_invalid" });
            continue;
          }
          if (hit.kind === "carryover") {
            const lineText = asDone ? asDoneCarryoverLine(hit.text) : hit.text;
            appendSessionLine("progress", lineText);
            resolvedValues.set(item, lineText);
          } else if (hit.kind === "clinic") {
            const lineText = wholePaleClinicLine(hit.text);
            takenClinics.push(hit.key);
            appendSessionLine("homework", lineText, { taken_clinics: [...takenClinics] });
            resolvedValues.set(item, lineText);
          } else {
            appendSessionLine("progress", hit.text);
            resolvedValues.set(item, hit.text);
          }
        } else if (item.kind === "line_fix") {
          const obj = asRecord(item.value);
          const fix = asStr(obj["fix"]);
          const line = asStr(obj["line"]);
          if (!offered || !offered.ok || !session || (fix !== "clear_hw_grade" && fix !== "take_line" && fix !== "leave_out")) {
            missingItems.push({ item, code: "fix_not_offered" });
            continue;
          }
          const memoBefore = session.textOf("lessonMemo");
          const applied = applyLineFix(session, offered.view, fix, line);
          if (!applied.ok) {
            missingItems.push({ item, code: applied.code });
            continue;
          }
          if (session.textOf("lessonMemo") !== memoBefore) memoStruckByFix = true;
          resolvedValues.set(item, applied.matched);
        } else if (item.kind === "line_ending") {
          const obj = asRecord(item.value);
          const ending = asStr(obj["ending"]);
          if (!session) {
            missingItems.push({ item, code: "ending_not_offered" });
            continue;
          }
          if (ending === "havruta") {
            const rawCount = obj["count"];
            const count = typeof rawCount === "number" && Number.isInteger(rawCount) && rawCount >= 0 ? rawCount : 0;
            const applied = applyHavrutaEnding(session, count);
            if (!applied.ok) {
              missingItems.push({ item, code: applied.code });
              continue;
            }
            resolvedValues.set(item, applied.line);
          } else if (ending === "wrong" || ending === "ongoing") {
            const line = asStr(obj["line"]);
            if (!line) {
              missingItems.push({ item, code: "ending_not_offered" });
              continue;
            }
            const applied = applyRowEnding(session, ending, line);
            if (!applied.ok) {
              missingItems.push({ item, code: applied.code });
              continue;
            }
            resolvedValues.set(item, applied.line);
          } else {
            missingItems.push({ item, code: "ending_not_offered" });
          }
        }
      }

      for (const mn of missingItems) {
        const it = mn.item;
        results.push({
          id: it.id,
          ...(it.rIndex !== undefined ? { rIndex: it.rIndex } : {}),
          day: it.day,
          pupil: it.pupil,
          field: it.field,
          kind: it.kind,
          unbuilt: false,
          outcome: "refused",
          code: mn.code,
          source: it.source,
          after_save: it.after_save,
          list: listOf(it),
          value: it.value,
        });
      }

      const validItems = group.items.filter((it) => resolvedValues.has(it));
      if (validItems.length === 0) continue;

      const appendUniqueLines = (base: string, additions: readonly string[]): string => {
        const out = dashed(base).split("\n").filter(Boolean);
        for (const raw of additions) {
          for (const line of dashed(raw).split("\n").filter(Boolean)) {
            if (!out.includes(line)) out.push(line);
          }
        }
        return out.join("\n");
      };

      const sEdits = session ? session.edits() : {};
      const sTouched = new Set<string>((sEdits["touched"] as string[] | undefined) ?? []);
      const sGivenBack = (sEdits["given_back"] as string[] | undefined) ?? [];

      const hasProgressWrite = sTouched.has("progress");
      const hasHomeworkWrite = sTouched.has("homework");
      const hasDailyTestWrite = sTouched.has("dailyTestAssessment");
      const hasPrevHwWrite = sTouched.has("previousHomeworkAssessment");
      const hasMemoWrite = memoParts.length > 0 || takenNotices.length > 0 || hasAbsentLine || memoStruckByFix || (!hasProgressWrite && !hasHomeworkWrite && !hasDailyTestWrite && !hasPrevHwWrite);

      const progressText = hasProgressWrite ? dashed(String(sEdits["progress"] ?? "")) : undefined;
      const homeworkText = hasHomeworkWrite ? dashed(String(sEdits["homework"] ?? "")) : undefined;
      const dailyTestCode = hasDailyTestWrite ? String(sEdits["dailyTestAssessment"] ?? "") : undefined;
      const previousHomeworkCode = hasPrevHwWrite ? String(sEdits["previousHomeworkAssessment"] ?? "") : undefined;
      const memoBase = session ? session.textOf("lessonMemo") : (offered && offered.ok ? offered.lessonMemo : "");
      const memoText = hasMemoWrite
        ? (hasMemo && !memoStruckByFix
          ? memoParts.filter((t) => t.length > 0).join("\n")
          : memoParts.length > 0
            ? appendUniqueLines(memoBase, memoParts)
            : memoBase)
        : undefined;

      const touchedList = [...new Set([
        ...sTouched,
        ...(hasMemoWrite ? ["lessonMemo"] : []),
      ])];
      const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
      const viaView = await recordWriteThroughView(ctx, {
        pupilKey,
        lms: d.pupil,
        day: d.day,
        ...(o.firstDayFor?.(d.pupil, d.day) ? { firstDay: true } : {}),
        ...(progressText !== undefined ? { progressText } : {}),
        ...(homeworkText !== undefined ? { homeworkText } : {}),
        ...(memoText !== undefined ? { memoText } : {}),
        ...(dailyTestCode !== undefined ? { dailyTestCode } : {}),
        ...(previousHomeworkCode !== undefined ? { previousHomeworkCode } : {}),
        ...(takenNotices.length > 0 ? { takenNotices, noticeLines } : {}),
        ...(takenClinics.length > 0 ? { takenClinics } : {}),
        ...(sGivenBack.length > 0 ? { givenBack: sGivenBack } : {}),
        touched: touchedList,
        tap,
        at: utcOf(ctx.now()),
      });
      if (viaView.kind !== "press") {
        for (const item of validItems) {
          results.push({
            id: item.id,
            ...(item.rIndex !== undefined ? { rIndex: item.rIndex } : {}),
            day: item.day,
            pupil: item.pupil,
            field: item.field,
            kind: item.kind,
            unbuilt: false,
            outcome: "refused",
            code: viaView.kind === "missing" ? viaView.code : "no_press",
            source: item.source,
            after_save: item.after_save,
            list: listOf(item),
            value: resolvedValues.get(item),
          });
        }
        continue;
      }
      const unbuilt = isJobUnbuilt(viaView.jobId);
      if (unbuilt) unbuiltJobs.add(viaView.jobId);
      const ans = await sendPressHttp(ctx, viaView.press);
      if (ans.is === "kept") {
        for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
      }
      for (const item of validItems) {
        if (ans.is === "kept") {
          if (item.kind === "memo" && hasMemo) {
            const set = typedFields.get(item.pupil) ?? new Set<string>();
            set.add("memo");
            typedFields.set(item.pupil, set);
          }
          results.push({
            id: item.id,
            ...(item.rIndex !== undefined ? { rIndex: item.rIndex } : {}),
            day: item.day,
            pupil: item.pupil,
            field: item.field,
            kind: item.kind,
            pressName: viaView.pressName,
            jobId: viaView.jobId,
            unbuilt,
            outcome: "kept",
            revisions: ans.revisions,
            ...(item.kind === "memo" ? { typedField: "memo" as const } : {}),
            source: item.source,
            after_save: item.after_save,
            list: listOf(item),
            value: resolvedValues.get(item),
          });
        } else {
          results.push({
            id: item.id,
            ...(item.rIndex !== undefined ? { rIndex: item.rIndex } : {}),
            day: item.day,
            pupil: item.pupil,
            field: item.field,
            kind: item.kind,
            pressName: viaView.pressName,
            jobId: viaView.jobId,
            unbuilt,
            outcome: ans.is,
            code: "code" in ans ? ans.code : "not_kept",
            source: item.source,
            after_save: item.after_save,
            list: listOf(item),
            value: resolvedValues.get(item),
          });
        }
      }
      continue;
    }
    // Handle `with` (carried by another D's press — no second press sent).
    if (d.kind === "with") {
      const target = asStr(asRecord(d.value)["of"]);
      if (!target) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "with_target_missing", source: d.source, after_save: d.after_save, list, value: d.value });
      } else {
        deferredWith.push({ d, target, list });
      }
      continue;
    }
    // Handle `judge_item` for all wrong answers of one sitting with one word.
    if (d.kind === "judge_item" && !asStr(asRecord(d.value)["attempt_item"]) && asStr(asRecord(d.value)["sitting"])) {
      const obj = asRecord(d.value);
      const sit = asStr(obj["sitting"])!;
      const verdict = (asStr(obj["verdict"]) ?? "done") as Verdict;
      const rows = o.getSittingItems
        ? await o.getSittingItems(sit)
        : merged.rows
          .filter((r) => r.part === "item" && r.key.startsWith(`${sit}|`))
          .map((r) => ({ key: r.key, result: "wrong", grading: r.state === "ungraded" ? "ungraded" : "graded", state: r.state }));
      const wrongKeys = rows
        .filter((x) => x.result === "wrong" || x.result === "blank" || x.result === "unread")
        .map((x) => x.key);
      if (wrongKeys.length === 0) {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: "sitting_no_wrong_items", source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      if (o.getRevisions) {
        const missing = wrongKeys.map((k) => `attempt_item:${k}`).filter((id) => !revisions.has(id));
        if (missing.length > 0) {
          for (const [k, v] of Object.entries(await o.getRevisions(missing))) revisions.set(k, v);
        }
      }
      let firstFail: PressResult | null = null;
      let lastPressName: PressName = "judge_item";
      let lastJobId: JobKindId | undefined = "homework_check";
      let anyUnbuilt = false;
      const mergedRevs: Record<string, string> = {};
      for (const itemKey of wrongKeys) {
        const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
        const mappedItem = decisionToPress(
          { ...d, value: { ...obj, attempt_item: itemKey, verdict } },
          { pupilKey, board: merged, revisions, tap, at: utcOf(ctx.now()) },
        );
        if (mappedItem.kind !== "press") {
          firstFail ??= { id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: mappedItem.kind === "no_press" ? "no_press" : "refused", code: mappedItem.kind === "no_press" ? mappedItem.reason : mappedItem.kind === "missing" ? mappedItem.code : "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value };
          break;
        }
        lastPressName = mappedItem.pressName;
        lastJobId = mappedItem.jobId;
        if (mappedItem.unbuilt) { anyUnbuilt = true; if (mappedItem.jobId) unbuiltJobs.add(mappedItem.jobId); }
        const ansItem = await sendPressHttp(ctx, mappedItem.press);
        if (ansItem.is === "kept") {
          for (const [k, v] of Object.entries(ansItem.revisions)) { revisions.set(k, v); mergedRevs[k] = v; }
        } else {
          firstFail ??= { id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: mappedItem.pressName, ...(mappedItem.jobId !== undefined ? { jobId: mappedItem.jobId } : {}), unbuilt: mappedItem.unbuilt, outcome: ansItem.is, code: "code" in ansItem ? ansItem.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value };
          break;
        }
      }
      if (firstFail) results.push(firstFail);
      else results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: lastPressName, ...(lastJobId !== undefined ? { jobId: lastJobId } : {}), unbuilt: anyUnbuilt, outcome: "kept", revisions: mergedRevs, source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }
    // Phase 2 (view-backed kinds): ask the service for the view (`POST /api/job/<kind>`) and send its press!
    if (foldedHwTexts.has(d) || foldedHwMembers.has(d)) continue;
    if (d.kind === "homework_given" && hwPrimaryGroup.has(d)) {
      const group = hwPrimaryGroup.get(d)!;
      if (group.sent) continue;
      group.sent = true;
      const rawSentences = group.sentences.map((s) => memoTextOf(s)).filter((s) => s.length > 0);
      const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
      const mergedInput: PressInput = { ...group.primary, value: group.mergedValue };
      const viaView = await pressThroughView(ctx, mergedInput, {
        pupilKey,
        board: merged,
        tap,
        at: utcOf(ctx.now()),
        ...(rawSentences.length > 0 ? { homeworkSentences: rawSentences } : {}),
      });
      const pushMemberOutcome = (
        member: PressInput | ResolvedPress,
        o: { outcome: PressResult["outcome"]; code?: string; pressName?: PressName; jobId?: JobKindId; unbuilt: boolean; revisions?: Record<string, string>; typedField?: "homework"; value: unknown },
      ): void => {
        results.push({
          id: member.id,
          ...(member.rIndex !== undefined ? { rIndex: member.rIndex } : {}),
          day: member.day,
          pupil: member.pupil,
          field: member.field,
          kind: member.kind,
          ...(o.pressName !== undefined ? { pressName: o.pressName } : {}),
          ...(o.jobId !== undefined ? { jobId: o.jobId } : {}),
          unbuilt: o.unbuilt,
          outcome: o.outcome,
          ...(o.code !== undefined ? { code: o.code } : {}),
          ...(o.revisions !== undefined ? { revisions: o.revisions } : {}),
          ...(o.typedField !== undefined ? { typedField: o.typedField } : {}),
          source: member.source,
          after_save: member.after_save,
          list: listOf(member),
          value: o.value,
        });
      };
      const sentenceValueOf = (s: PressInput | ResolvedPress): unknown => {
        const lines = normalizeHomeworkSentences([memoTextOf(s)]).map((l) => `- ${l}`);
        return lines.length > 0 ? lines.join("\n") : s.value;
      };
      if (viaView.kind === "missing") {
        const unbuilt = isJobUnbuilt(viaView.jobId);
        for (const m of group.members) {
          pushMemberOutcome(m, { outcome: "refused", code: viaView.code, jobId: viaView.jobId, unbuilt, value: m.value });
        }
        for (const s of group.sentences) {
          pushMemberOutcome(s, { outcome: "refused", code: viaView.code, jobId: viaView.jobId, unbuilt, value: sentenceValueOf(s) });
        }
        continue;
      }
      if (viaView.kind === "press") {
        const unbuilt = isJobUnbuilt(viaView.jobId);
        if (unbuilt) unbuiltJobs.add(viaView.jobId);
        const ans = await sendPressHttp(ctx, viaView.press);
        if (ans.is === "kept") {
          for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
          const mergedObj = asRecord(group.mergedValue);
          const pressedVal = viaView.pressedText !== undefined ? { ...mergedObj, text: viaView.pressedText } : group.mergedValue;
          for (const m of group.members) {
            pushMemberOutcome(m, { outcome: "kept", pressName: viaView.pressName, jobId: viaView.jobId, unbuilt, revisions: ans.revisions, value: pressedVal });
          }
          for (const s of group.sentences) {
            pushMemberOutcome(s, { outcome: "kept", pressName: viaView.pressName, jobId: viaView.jobId, unbuilt, revisions: ans.revisions, typedField: "homework", value: sentenceValueOf(s) });
          }
        } else {
          const code = "code" in ans ? ans.code : "not_kept";
          for (const m of group.members) {
            pushMemberOutcome(m, { outcome: ans.is, code, pressName: viaView.pressName, jobId: viaView.jobId, unbuilt, value: m.value });
          }
          for (const s of group.sentences) {
            pushMemberOutcome(s, { outcome: ans.is, code, pressName: viaView.pressName, jobId: viaView.jobId, unbuilt, value: sentenceValueOf(s) });
          }
        }
        continue;
      }
    }
    if (VIEW_KINDS.has(d.kind)) {
      const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
      const viaView = await pressThroughView(ctx, d, { pupilKey, board: merged, tap, at: utcOf(ctx.now()) });
      if (viaView.kind === "missing") {
        results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, jobId: viaView.jobId, unbuilt: isJobUnbuilt(viaView.jobId), outcome: "refused", code: viaView.code, source: d.source, after_save: d.after_save, list, value: d.value });
        continue;
      }
      if (viaView.kind === "press") {
        const unbuilt = isJobUnbuilt(viaView.jobId);
        if (unbuilt) unbuiltJobs.add(viaView.jobId);
        const ans = await sendPressHttp(ctx, viaView.press);
        if (ans.is === "kept") {
          for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
          // Optional chained mark on `choose_clinic` / `clinic_chosen` via the `marks` view (no effect!).
          const markObj = (d.kind === "choose_clinic" || d.kind === "clinic_chosen") && viaView.press.do === "choose_clinic"
            ? asRecord(asRecord(d.value)["mark"])
            : null;
          if (markObj && Object.keys(markObj).length > 0) {
            const chosenPaper = paperKey(viaView.press.tap);
            const markTap = `${prefix}-${String(++seq).padStart(4, "0")}`;
            const markView = await pressThroughView(
              ctx,
              { ...d, kind: "mark_paper", value: { ...markObj, papers: [chosenPaper] } },
              { pupilKey, board: merged, tap: markTap, at: utcOf(ctx.now()) },
            );
            if (markView.kind !== "press") {
              results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: viaView.pressName, jobId: viaView.jobId, unbuilt, outcome: "refused", code: markView.kind === "missing" ? markView.code : "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
              continue;
            }
            const markAns = await sendPressHttp(ctx, markView.press);
            if (markAns.is === "kept") {
              for (const [k, v] of Object.entries(markAns.revisions)) revisions.set(k, v);
            } else {
              results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: markView.pressName, jobId: markView.jobId, unbuilt: isJobUnbuilt(markView.jobId), outcome: markAns.is, code: "code" in markAns ? markAns.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value });
              continue;
            }
          }
          results.push({
            id: d.id,
            ...rIdxPart,
            day: d.day,
            pupil: d.pupil,
            field: d.field,
            kind: d.kind,
            pressName: viaView.pressName,
            jobId: viaView.jobId,
            unbuilt,
            outcome: "kept",
            revisions: ans.revisions,
            source: d.source,
            after_save: d.after_save,
            list,
            value: d.value,
          });
        } else {
          results.push({
            id: d.id,
            ...rIdxPart,
            day: d.day,
            pupil: d.pupil,
            field: d.field,
            kind: d.kind,
            pressName: viaView.pressName,
            jobId: viaView.jobId,
            unbuilt,
            outcome: ans.is,
            code: "code" in ans ? ans.code : "not_kept",
            source: d.source,
            after_save: d.after_save,
            list,
            value: d.value,
          });
        }
        continue;
      }
    }
    // Load any missing object revisions (e.g. sitting, attempt_item, paper) via caller-supplied hook.
    if (o.getRevisions && (d.kind === "daily_test_points" || d.kind === "mark_answers" || d.kind === "judge_item" || d.kind === "call_marked")) {
      const obj = asRecord(d.value);
      const sit = asStr(obj["sitting"]);
      const singleItem = asStr(obj["attempt_item"]);
      const paper = asStr(obj["paper"]);
      const need: string[] = [];
      if (sit && !revisions.has(`sitting:${sit}`)) need.push(`sitting:${sit}`);
      if (singleItem && !revisions.has(`attempt_item:${singleItem}`)) need.push(`attempt_item:${singleItem}`);
      if (paper && !revisions.has(`paper:${paper}`)) need.push(`paper:${paper}`);
      if (Array.isArray(obj["answers"])) {
        for (const a of obj["answers"]) {
          const item = asStr(asRecord(a)["attempt_item"]);
          if (item && !revisions.has(`attempt_item:${item}`)) need.push(`attempt_item:${item}`);
        }
      }
      if (need.length > 0) {
        const fetched = await o.getRevisions(need);
        for (const [k, v] of Object.entries(fetched)) revisions.set(k, v);
      }
    }
    let daysAhead: readonly { day: string; what: string }[] | undefined;
    if (o.getDaysAhead && d.kind === "homework_given" && asOptionalNonNegInt(asRecord(d.value)["free_days"]) === undefined) {
      const cacheKey = `${pupilKey}|${d.day}`;
      daysAhead = daysAheadCache.get(cacheKey);
      if (!daysAhead) {
        daysAhead = await o.getDaysAhead(pupilKey, d.day);
        daysAheadCache.set(cacheKey, daysAhead);
      }
    }
    const tap = `${prefix}-${String(++seq).padStart(4, "0")}`;
    const mapped = decisionToPress(d, {
      pupilKey,
      board: merged,
      revisions,
      tap,
      at: utcOf(ctx.now()),
      ...(daysAhead !== undefined ? { daysAhead } : {}),
      ...(o.extraFor ? { extra: o.extraFor(d) } : {}),
    });
    if (mapped.kind === "with") {
      deferredWith.push({ d, target: mapped.target, list });
      continue;
    }
    if (mapped.kind === "no_press") {
      results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "no_press", code: mapped.reason, source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }
    if (mapped.kind === "missing") {
      results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, unbuilt: false, outcome: "refused", code: mapped.code, source: d.source, after_save: d.after_save, list, value: d.value });
      continue;
    }
    if (mapped.unbuilt && mapped.jobId) unbuiltJobs.add(mapped.jobId);
    const ans = await sendPressHttp(ctx, mapped.press);
    if (ans.is === "kept") {
      for (const [k, v] of Object.entries(ans.revisions)) revisions.set(k, v);
      // Optional chained mark on `choose_clinic` / `clinic_chosen` ("a clinic chosen and marked").
      const markObj = (d.kind === "choose_clinic" || d.kind === "clinic_chosen") && mapped.press.do === "choose_clinic"
        ? asRecord(asRecord(d.value)["mark"])
        : null;
      if (markObj && Object.keys(markObj).length > 0) {
        const chosenPaper = paperKey(mapped.press.tap);
        const markTap = `${prefix}-${String(++seq).padStart(4, "0")}`;
        const markMapped = decisionToPress(
          { ...d, kind: "mark_paper", value: { ...markObj, papers: [chosenPaper] } },
          { pupilKey, board: merged, revisions, tap: markTap, at: utcOf(ctx.now()) },
        );
        if (markMapped.kind !== "press") {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: mapped.pressName, ...(mapped.jobId !== undefined ? { jobId: mapped.jobId } : {}), unbuilt: mapped.unbuilt, outcome: "refused", code: markMapped.kind === "missing" ? markMapped.code : "input_invalid", source: d.source, after_save: d.after_save, list, value: d.value });
          continue;
        }
        const markAns = await sendPressHttp(ctx, markMapped.press);
        if (markAns.is === "kept") {
          for (const [k, v] of Object.entries(markAns.revisions)) revisions.set(k, v);
        } else {
          results.push({ id: d.id, ...rIdxPart, day: d.day, pupil: d.pupil, field: d.field, kind: d.kind, pressName: markMapped.pressName, ...(markMapped.jobId !== undefined ? { jobId: markMapped.jobId } : {}), unbuilt: markMapped.unbuilt, outcome: markAns.is, code: "code" in markAns ? markAns.code : "not_kept", source: d.source, after_save: d.after_save, list, value: d.value });
          continue;
        }
      }
      if (mapped.typedField) {
        const set = typedFields.get(d.pupil) ?? new Set<string>();
        set.add(mapped.typedField);
        typedFields.set(d.pupil, set);
      }
      results.push({
        id: d.id,
        ...rIdxPart,
        day: d.day,
        pupil: d.pupil,
        field: d.field,
        kind: d.kind,
        pressName: mapped.pressName,
        ...(mapped.jobId !== undefined ? { jobId: mapped.jobId } : {}),
        unbuilt: mapped.unbuilt,
        outcome: "kept",
        revisions: ans.revisions,
        ...(mapped.typedField !== undefined ? { typedField: mapped.typedField } : {}),
        source: d.source,
        after_save: d.after_save,
        list,
        value: d.value,
      });
    } else {
      results.push({
        id: d.id,
        ...rIdxPart,
        day: d.day,
        pupil: d.pupil,
        field: d.field,
        kind: d.kind,
        pressName: mapped.pressName,
        ...(mapped.jobId !== undefined ? { jobId: mapped.jobId } : {}),
        unbuilt: mapped.unbuilt,
        outcome: ans.is,
        code: "code" in ans ? ans.code : "not_kept",
        source: d.source,
        after_save: d.after_save,
        list,
        value: d.value,
      });
    }
  }

  // Resolve deferred `with` entries by following their target decision's outcome (zero duplicate presses).
  const withTargetMap = new Map(deferredWith.map((w) => [w.d.id, w.target]));
  for (const w of deferredWith) {
    const rIdxPart = w.d.rIndex !== undefined ? { rIndex: w.d.rIndex } : {};
    const seen = new Set<string>([w.d.id]);
    let cur = w.target;
    let cycle = false;
    while (withTargetMap.has(cur)) {
      if (seen.has(cur)) { cycle = true; break; }
      seen.add(cur);
      cur = withTargetMap.get(cur)!;
    }
    if (cycle) {
      results.push({ id: w.d.id, ...rIdxPart, day: w.d.day, pupil: w.d.pupil, field: w.d.field, kind: w.d.kind, unbuilt: false, outcome: "refused", code: "with_cycle", source: w.d.source, after_save: w.d.after_save, list: w.list, value: w.d.value });
      continue;
    }
    const targetResults = results.filter((r) => r.id === cur && r.kind !== "reminder");
    if (targetResults.length === 0) {
      results.push({ id: w.d.id, ...rIdxPart, day: w.d.day, pupil: w.d.pupil, field: w.d.field, kind: w.d.kind, unbuilt: false, outcome: "refused", code: "with_target_missing", source: w.d.source, after_save: w.d.after_save, list: w.list, value: w.d.value });
      continue;
    }
    const bad = targetResults.find((r) => r.outcome !== "kept");
    if (bad) {
      results.push({ id: w.d.id, ...rIdxPart, day: w.d.day, pupil: w.d.pupil, field: w.d.field, kind: w.d.kind, unbuilt: bad.unbuilt, outcome: bad.outcome, ...(bad.code !== undefined ? { code: bad.code } : {}), source: w.d.source, after_save: w.d.after_save, list: w.list, value: w.d.value });
    } else {
      results.push({ id: w.d.id, ...rIdxPart, day: w.d.day, pupil: w.d.pupil, field: w.d.field, kind: w.d.kind, unbuilt: false, outcome: "kept", source: w.d.source, after_save: w.d.after_save, list: w.list, value: w.d.value });
    }
  }

  return { results, typedFields, unbuiltJobs, askedDraft: false };
}
