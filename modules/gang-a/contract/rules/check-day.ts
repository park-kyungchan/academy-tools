/**
 * R93 (jobs.md): which homework check counts for a lesson day's record (`previousHomeworkAssessment`),
 * or none. Pure: no store and no clock.
 */
import { hwGradeCode } from "./record.ts";

export interface CheckObject {
  key: string;
  homework?: string | undefined;
  state: string;
  grade?: string | undefined;
  tapped_at: string;
  device?: string | undefined;
  corrects?: string | undefined;
}

export interface DayAheadRow {
  day: string;
  what: string;
}

export interface HomeworkPastRef {
  key: string;
  due_on: string;
  copied: number;
}

export interface DayToldCheckRef {
  key: string;
  state: string;
  grade: string;
}

export interface CheckDayInput {
  /** Lesson day X whose record is being composed (`YYYY-MM-DD`). */
  day: string;
  /** First day of the pupil with this teacher (R23): never proposes a code. */
  first_day: boolean;
  /** Rows of `sql_days_ahead` with `today = addDays(day, -29)`, covering `[day - 28, day - 1]`. */
  days_before: readonly DayAheadRow[];
  /** Days with a record on the LMS (`state = 'on_lms'` from `sql_records_past` with `before_day = addDays(day, 29)`). */
  record_days: readonly string[];
  /** `previousLesson.date` from `dailyrecord.draft` (ISO timestamp or `YYYY-MM-DD`), or empty. */
  previous_lesson_date?: string | undefined;
  /** The homeworks due last from `sql_homework_past` (at most 2, newest due first). */
  homeworks: readonly HomeworkPastRef[];
  /** All `homework_check` objects read (by key), including `corrects` chain steps. */
  checks: Readonly<Record<string, CheckObject>>;
  /** Standing check key for each homework in `homeworks` (from `homework.check`). */
  standing_check_of?: Readonly<Record<string, string>> | undefined;
  /** Non-copied `check` rows returned by `sql_day_told` for `day`. */
  day_told_checks?: readonly DayToldCheckRef[] | undefined;
}

export type CheckDayWhy =
  | "first_day"
  | "none"
  | "root_unknown"
  | "too_old"
  | "copied"
  | "belongs_to_other_day"
  | "record_between"
  | "record_after"
  | "excused"
  | "no_grade";

export interface CheckDayResult {
  check: {
    key: string;
    state: string;
    grade: string;
    root_day: string;
    from: "own" | "ahead";
  } | null;
  why: CheckDayWhy | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SEOUL_OFFSET_MS = 9 * 3_600_000;
const shiftDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Seoul calendar day (`YYYY-MM-DD`) of a UTC ISO timestamp, or "" when unparseable. */
export function seoulDayOf(tappedAt: string): string {
  const ms = Date.parse(tappedAt);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Walk `corrects` back to the first check of the chain. A check following a `given` row
 * (homework taken back) is a first check again. Missing links or cycles return null (unknown).
 */
export function rootCheckOf(startKey: string, checks: Readonly<Record<string, CheckObject>>): CheckObject | null {
  let cur: CheckObject | undefined = checks[startKey];
  const seen = new Set<string>();
  while (cur) {
    if (seen.has(cur.key)) return null;
    seen.add(cur.key);
    if (!cur.corrects) return cur;
    const prev: CheckObject | undefined = checks[cur.corrects];
    if (!prev) return null;
    if (prev.state === "given") return cur;
    cur = prev;
  }
  return null;
}

interface Candidate {
  standing: CheckObject;
  rootDay: string;
  from: "own" | "ahead";
  grade: string;
  tappedMs: number;
}

const asDay = (raw: string | undefined): string => {
  const s = (raw ?? "").slice(0, 10);
  return DAY_RE.test(s) ? s : "";
};

const tapMsOf = (tappedAt: string): number => {
  const ms = Date.parse(tappedAt);
  return Number.isFinite(ms) ? ms : -Infinity;
};

/**
 * Decide which homework check counts for `input.day` under R93.
 */
export function checkForDay(input: CheckDayInput): CheckDayResult {
  if (input.first_day) return { check: null, why: "first_day" };

  const target = input.day;
  const minDay = shiftDays(target, -28);

  // Days with a record on the LMS: our store plus `previousLesson.date` from the draft.
  const allRecordDays = new Set<string>();
  for (const d of input.record_days) {
    const clean = asDay(d);
    if (clean) allRecordDays.add(clean);
  }
  const prevLessonDay = asDay(input.previous_lesson_date);
  if (prevLessonDay) allRecordDays.add(prevLessonDay);

  const hasRecordAfter = [...allRecordDays].some((d) => d > target);

  // A lesson day is a day on which the pupil comes by class/calendar (`sql_days_ahead`), or one with a record on the LMS.
  const lessonDaysBefore = new Set<string>();
  for (const row of input.days_before) {
    if (row.what === "lesson" && DAY_RE.test(row.day) && row.day < target) {
      lessonDaysBefore.add(row.day);
    }
  }
  for (const d of allRecordDays) {
    if (d < target) lessonDaysBefore.add(d);
  }

  const copiedByHw = new Map<string, boolean>();
  for (const hw of input.homeworks) copiedByHw.set(hw.key, hw.copied !== 0);

  // Gather candidate check keys from the two newest homeworks and from `day_told` (for case h).
  const candidateKeys = new Map<string, { hwCopied: boolean; fallback?: DayToldCheckRef | undefined }>();
  for (const hw of input.homeworks.slice(0, 2)) {
    const ck = input.standing_check_of?.[hw.key];
    if (ck) candidateKeys.set(ck, { hwCopied: hw.copied !== 0 });
  }
  for (const r of input.day_told_checks ?? []) {
    if (!candidateKeys.has(r.key)) {
      candidateKeys.set(r.key, { hwCopied: false, fallback: r });
    }
  }

  const own: Candidate[] = [];
  const ahead: Candidate[] = [];
  let sawReason: CheckDayWhy | null = null;
  let sawOwnUnknown = false;
  let sawAheadUnknown = false;

  for (const [key, meta] of candidateKeys) {
    const standing = input.checks[key];
    if (!standing) {
      if (meta.fallback) sawOwnUnknown = true;
      else sawAheadUnknown = true;
      sawReason ??= "root_unknown";
      continue;
    }
    if (standing.state === "given") continue;

    const root = rootCheckOf(key, input.checks);
    if (!root) {
      if (meta.fallback || seoulDayOf(standing.tapped_at) === target) sawOwnUnknown = true;
      else sawAheadUnknown = true;
      sawReason ??= "root_unknown";
      continue;
    }

    const hwCopied = meta.hwCopied || (standing.homework ? copiedByHw.get(standing.homework) === true : false);
    if (hwCopied && (standing.device === "terminal" || root.device === "terminal")) {
      sawReason ??= "copied";
      continue;
    }

    const rootDay = seoulDayOf(root.tapped_at);
    if (!rootDay) {
      if (meta.fallback || seoulDayOf(standing.tapped_at) === target) sawOwnUnknown = true;
      else sawAheadUnknown = true;
      sawReason ??= "root_unknown";
      continue;
    }

    const rawGrade = standing.grade ?? meta.fallback?.grade ?? "";
    const grade = hwGradeCode(rawGrade) ?? "";
    const tappedMs = tapMsOf(standing.tapped_at);

    if (rootDay === target) {
      own.push({ standing, rootDay, from: "own", grade, tappedMs });
      continue;
    }

    if (rootDay > target) {
      sawReason ??= "belongs_to_other_day";
      continue;
    }

    if (rootDay < minDay) {
      sawReason ??= "too_old";
      continue;
    }
    // Tapped on a lesson day before target: belongs to that lesson day, never carried over (cases h, i, l).
    if (lessonDaysBefore.has(rootDay)) {
      sawReason ??= "belongs_to_other_day";
      continue;
    }
    // A record written late takes only the checks of its own day (case f).
    if (hasRecordAfter) {
      sawReason ??= "record_after";
      continue;
    }
    // No record of a day from D up to the day before target may be on the LMS (cases e, o, p).
    let blocked = false;
    for (const d of allRecordDays) {
      if (d >= rootDay && d < target) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      sawReason ??= "record_between";
      continue;
    }

    ahead.push({ standing, rootDay, from: "ahead", grade, tappedMs });
  }

  // Never let an older check take the place of one whose root could not be read.
  if (sawOwnUnknown) return { check: null, why: "root_unknown" };
  if (own.length === 0 && sawAheadUnknown) return { check: null, why: "root_unknown" };

  // One of the day itself goes first; else the one tapped last.
  const byLatest = (a: Candidate, b: Candidate): number =>
    b.tappedMs !== a.tappedMs ? b.tappedMs - a.tappedMs : b.standing.key.localeCompare(a.standing.key);

  const pool = own.length > 0 ? own : ahead;
  if (pool.length === 0) return { check: null, why: sawReason ?? "none" };

  const winner = [...pool].sort(byLatest)[0]!;
  if (winner.standing.state === "excused") return { check: null, why: "excused" };
  if (winner.grade === "") return { check: null, why: "no_grade" };

  return {
    check: {
      key: winner.standing.key,
      state: winner.standing.state,
      grade: winner.grade,
      root_day: winner.rootDay,
      from: winner.from,
    },
    why: null,
  };
}
