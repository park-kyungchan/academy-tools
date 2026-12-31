/** The record of one pupil for one day: his text, onto the LMS, or waiting until the LMS has a row for that day. */
import { z } from "zod";
import { canonical } from "../../canonical.ts";
import { ownFields, recordContent } from "../../store/content.ts";
import { dayReason, RECORD_OWN } from "../../vocabulary.ts";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { isCopied, isFromRecord, isFromRecordHomework, recordKey } from "../../keys.ts";
import { addDays, attendanceCode, checkForDay, CLINIC_LABELS, codeIsSet, dashed, dayFacts, dayNotes, dayWork, DONE_VERDICTS, isClinicKind, namesResult, progressLine, TEXT_LIMIT, textWidth, withHisPoints, type CheckObject, type DailyTest, type DayTestIndex, type DoneToday, type NamedTest } from "../../rules.ts";
import { WORDS } from "../../words.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import type { Outcome } from "../../ops/table.ts";
import type { ViewBlock } from "../../messages/api.ts";
import { isReadFailed, job, type Facts as Read, type Fixture, type Seen, type Sending } from "../kind.ts";
import { behind, compare, dataOf, decidedBetween, decidedRows, decisionList, inLine, main, notTold, objectOf, planned, pupilDay, RECORD_FIELDS, rowAnswer, rowOf, show, text, toWhom, type RecordField } from "../parts.ts";

export const TEXTS = ["progress", "homework", "lessonMemo"] as const;
export type RecordTextField = (typeof TEXTS)[number];

const content = z.strictObject({
  progress: z.string(), homework: z.string(), lessonMemo: z.string(), attendance: z.enum(["Y", "L", "N", ""]).optional(),
  dailyTestAssessment: z.string().regex(/^([0-9]|10)$/).optional(), previousHomeworkAssessment: z.string().regex(/^([0-5])$/).optional(),
});
type Content = z.infer<typeof content>;

/** One row returned by `sql_day_told`. */
export const dayToldRow = z.object({
  what: z.string(), key: z.string(), /** The KEY of the unit: never part of a text. */ unit: z.string(), text: z.string(), state: z.string(), /** As text; "" where nobody knows. */ n: z.coerce.number(), copied: z.number().default(0),
  /** Of the unit; without one, what the test or paper is called. */ title: z.string(), book: z.string(), /** "basic", "advanced", or "" when nobody knows. */ level: z.string(), paper_no: z.string().default(""),
  unit_title: z.string().optional(), wrong: z.string().optional(), old: z.string().optional(), corrected: z.string().optional(),
});
export type DayToldRow = z.infer<typeof dayToldRow>;

/** One row returned by `sql_tests_of_day`: every test of the day, with what its points rest on. */
export const testRow = z.object({
  key: z.string(), kind: z.string(), section: z.string(), paper_no: z.string(), day_known: z.number(), ungraded: z.number(),
  points: z.string(), lms_points: z.string(), marked_wrong: z.number(), items: z.number(), wrong: z.number(), paper_only: z.number(),
});
export type TestRow = z.infer<typeof testRow>;

/** One row returned by `sql_reminders_due`. */
export const reminderRow = z.object({
  key: z.string(), revision: z.string(), student: z.string(), text: z.string(), kind: z.string(), due: z.string(), until_on: z.string().optional(), lesson_date: z.string(),
});
export type ReminderRow = z.infer<typeof reminderRow>;

/** One row returned by `sql_calendar_days`. */
export const calendarRow = z.object({
  key: z.string(), revision: z.string(), day: z.string(), kind: z.string(), label: z.string(), student: z.string(),
});
export type CalendarRow = z.infer<typeof calendarRow>;

/** One row returned by `sql_records_past`. */
export const pastRecordRow = z.object({
  key: z.string(), lesson_on: z.string(), progress: z.string(), lesson_memo: z.string(), told_notices: z.string(),
});
export type PastRecordRow = z.infer<typeof pastRecordRow>;

const proposalSuggestion = z.looseObject({
  field: z.string(), current: z.string().nullish(), value: z.string().nullish(), rule: z.string().nullish(),
  sources: z.array(z.string()).default([]), needsTeacher: z.boolean().optional(),
});
const ruleViolation = z.looseObject({
  rule: z.string(), severity: z.string().optional(), field: z.string().optional(), line: z.number().optional(), message: z.string().optional(),
});
const previousLesson = z.looseObject({
  date: z.string().optional(), progress: z.string().optional(), homework: z.string().optional(), lessonMemo: z.string().optional(), attendance: z.string().optional(),
});
/** What `dailyrecord.draft` returns when asked for the day's proposal (R23, R24). */
export const proposalAnswer = z.looseObject({
  /** The lines the draft writes from the LMS, each with what it rests on (`attempt:<testing number>`). */
  composed: z.looseObject({ progress: z.array(z.looseObject({ text: z.string(), sources: z.array(z.string()).default([]) })).default([]) }).optional(),
  diff: z.array(z.looseObject({ field: z.string(), changed: z.boolean().optional(), before: z.string().nullish(), after: z.string().nullish() })).optional(),
  suggestions: z.array(proposalSuggestion).optional(),
  previousLesson: previousLesson.nullish(),
  proposedNotices: z.array(z.union([z.string(), z.looseObject({ id: z.string().optional(), text: z.string() })])).optional(),
  refusals: z.array(z.unknown()).optional(),
  validators: z.looseObject({ errors: z.number().optional(), warnings: z.number().optional(), violations: z.array(ruleViolation).optional() }).optional(),
  refused: z.string().optional(),
});
export type ProposalAnswer = z.infer<typeof proposalAnswer>;

/** What `dailyrecord.check` returns locally without the LMS (R27). */
export const checkAnswer = z.looseObject({
  errors: z.number().optional(), warnings: z.number().optional(), violations: z.array(ruleViolation).optional(), refused: z.string().optional(),
});

/** `lms` empty: a pupil whom the LMS does not know yet. There is no row to read, so the draft comes from the store alone (R13). */
const input = pupilDay.extend({ lms: z.union([pupilDay.shape.lms, z.literal("")]), first_day: z.boolean() });
const recordShape = { progress: z.string().optional(), homework: z.string().optional(), lesson_memo: z.string().optional(), attendance: z.string().optional(), daily_test: z.string().optional(), previous_homework: z.string().optional(), own_fields: z.array(z.string()).optional(), told_notices: z.string().optional() };
/** One row returned by `sql_days_ahead` (with `today = day - 29`, covering the 28 days before `day`). */
export const dayAheadRow = z.object({ day: z.string(), what: z.string() });
/** One row returned by `sql_homework_past` (only the fields R93 needs). */
export const homeworkPastRow = z.object({ key: z.string(), due_on: z.string(), copied: z.number() });
const refField = z.union([z.string(), z.looseObject({ native_key: z.string() })]).optional();
const homeworkObject = objectOf({ check: refField });
const homeworkCheckObject = objectOf({
  homework: refField,
  state: z.string(),
  grade: z.string().optional(),
  tapped_at: z.string(),
  device: z.string().optional(),
  corrects: refField,
});
/** A row without the plate and the title of a guess is still a row: the view stands, and only that is missing. */
const decidedHere = z.array(decidedRows.element.extend({ object: z.string().default(""), label: z.string().default("") }));
/** One code standing on the LMS now and what this save does to it (`codes_on_lms`). */
const codeOnLms = z.object({ field: z.enum(["dailyTestAssessment", "previousHomeworkAssessment"]), on_lms: z.string(), this_save: z.enum(["stays", "writes"]), text: z.string() });
type CodeOnLms = z.infer<typeof codeOnLms>;
const besideAnswer = z.object({ carryover_day: z.string().optional(), codes_on_lms: z.array(codeOnLms).optional() });
const readFailed = z.strictObject({ failed: z.literal(true) });
const mayFail = <T extends z.ZodType>(s: T) => z.union([s, readFailed]).optional();
const facts = z.object({
  record: objectOf(recordShape), /** Refused: the LMS says why it shows no row. */ row: z.union([rowAnswer, z.looseObject({ refused: z.string() })]).optional(), decided: decidedHere,
  day_told: z.array(dayToldRow).optional(), tests: z.array(testRow).optional(), reminders: z.array(reminderRow).optional(),
  calendar: z.array(calendarRow).optional(), records_past: z.array(pastRecordRow).optional(),
  records_after: mayFail(z.array(pastRecordRow)),
  days_before: mayFail(z.array(dayAheadRow)), hw_past: mayFail(z.array(homeworkPastRow)),
  hw_0: mayFail(homeworkObject),
  hwc_0_0: mayFail(homeworkCheckObject),
  hwc_0_1: mayFail(homeworkCheckObject),
  hwc_0_2: mayFail(homeworkCheckObject),
  hw_1: mayFail(homeworkObject),
  hwc_1_0: mayFail(homeworkCheckObject),
  hwc_1_1: mayFail(homeworkCheckObject),
  hwc_1_2: mayFail(homeworkCheckObject),
  own_0: mayFail(homeworkCheckObject),
  own_1: mayFail(homeworkCheckObject),
  own_2: mayFail(homeworkCheckObject),
  proposal: proposalAnswer.nullable().optional(), check: checkAnswer.nullable().optional(),
});
const edits = content.partial().extend({
  /** "" or "-1": he emptied the field; the content leaves it out and the LMS keeps what it has. */
  dailyTestAssessment: z.string().regex(/^(|-1|[0-9]|10)$/).optional(), previousHomeworkAssessment: z.string().regex(/^(|-1|[0-5])$/).optional(),
  not_told: notTold.optional(),
  /** Keys of due parent notices he took into the memo: named in `sees` so readback closes them (R62). */
  taken_notices: z.array(z.string()).max(50).optional(),
  /** Keys of unmarked clinic lines he took below the homework (R23). */
  taken_clinics: z.array(z.string()).max(50).optional(),
  /** By notice key, the lines of the memo that stand for it: once one of them is changed or gone, the key is taken back (the page does this). */
  notice_lines: z.record(z.string(), z.array(z.string()).max(50)).optional(),
  /** Fields that he typed, chose or emptied on this page: they are his before the store says so (R24, R25). */
  touched: z.array(z.enum(RECORD_FIELDS)).optional(),
  /** Fields that he gave back to the draft: they are not his, whatever the store says still. */
  given_back: z.array(z.enum(RECORD_FIELDS)).optional(),
});
type Input = z.infer<typeof input>; type Facts = z.infer<typeof facts>; type Edits = z.infer<typeof edits>;

const plainText = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s.,·~]/g, "");
const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

const KO_WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"] as const;
const dayWithWeekday = (day: string): string => `${KO_WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}(${day})`;
/** Final consonant code (0 = none, 8 = ㄹ, other = consonant) of the last Hangul syllable before any trailing parenthetical. */
function lastJong(word: string): number {
  const bare = word.trim().replace(/\([^)]*\)\s*$/, "").trim();
  for (let i = bare.length - 1; i >= 0; i--) {
    const code = bare.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28;
    if (code >= 0x30 && code <= 0x39) return [1, 8, 0, 1, 0, 0, 1, 8, 8, 0][code - 0x30]!;
  }
  return 0;
}
export const eunNeun = (word: string): "은" | "는" => (lastJong(word) === 0 ? "는" : "은");
export const euroRo = (word: string): "으로" | "로" => { const j = lastJong(word); return j === 0 || j === 8 ? "로" : "으로"; };
const iGa = (word: string): "이" | "가" => (lastJong(word) === 0 ? "가" : "이");

function daysBetween(a: string, b: string): string[] {
  const out: string[] = [];
  for (let d = a, n = 0; d <= b && n < 35; d = addDays(d, 1), n++) out.push(d);
  return out;
}
/** Extracts ISO dates and date ranges mentioned in a Korean memo or notice text. */
function extractDays(text: string): Set<string> {
  const out = new Set<string>();
  const rangeRe = /(\d{4}-\d{2}-\d{2})[^0-9]{0,20}(?:부터|~|-)[^0-9]{0,20}(\d{4}-\d{2}-\d{2})/g;
  for (const m of text.matchAll(rangeRe)) for (const d of daysBetween(m[1]!, m[2]!)) out.add(d);
  for (const m of text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) out.add(m[1]!);
  return out;
}
/** Whether a notice text names a calendar day `YYYY-MM-DD` (either ISO or Korean M월 D일 / M/D). */
function textNamesDay(text: string, day: string): boolean {
  if (extractDays(text).has(day)) return true;
  const [, mm = "", dd = ""] = day.split("-");
  const m = Number(mm), d = Number(dd);
  if (!m || !d) return false;
  return new RegExp(`(?<!\\d)0?${m}\\s*(?:월\\s*0?${d}\\s*일|/\\s*0?${d})(?!\\d)`).test(text);
}
/** Notices and calendar days already told by this pupil's earlier saved records (`state = 'on_lms'`). */
function toldEarlier(recordsPast: readonly PastRecordRow[] = [], beforeDay?: string): { keys: Set<string>; days: Set<string>; texts: Set<string> } {
  const keys = new Set<string>(), days = new Set<string>(), texts = new Set<string>();
  for (const r of recordsPast) {
    if (beforeDay !== undefined && r.lesson_on >= beforeDay) continue;
    const map = toldBefore(r.told_notices);
    for (const [k, lines] of Object.entries(map)) {
      keys.add(k);
      const cal = /^cal:[^:]+:(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(k);
      if (cal) for (const d of daysBetween(cal[1]!, cal[2] ?? cal[1]!)) days.add(d);
      for (const l of lines) { texts.add(plainText(l)); for (const d of extractDays(l)) days.add(d); }
    }
    for (const d of extractDays(r.lesson_memo)) days.add(d);
  }
  return { keys, days, texts };
}

const CALENDAR_NOTICE_KINDS = new Set(["closed", "exam", "extra_lesson", "moved_lesson"]);

const CARRYOVER_RE = /(?:진행\s*중\.?$|까지\s*진행\.?$|이월)/;
/** Extracts book, work kind, DailyTest level, and section stem of a progress line so today's lines suppress matching carryovers. */
function workOfLine(raw: string): { book: string; kind: string; level: string; section: string } {
  const line = raw.replace(/^\s*-\s*/, "").trim();
  const comma = line.indexOf(",");
  const book = comma >= 0 ? plainText(line.slice(0, comma)) : "";
  const rest = comma >= 0 ? line.slice(comma + 1).trim() : line;
  let kind = "section", level = "";
  if (/DailyTest|데일리테스트/i.test(rest)) {
    kind = "daily_test";
    if (/기본/.test(rest) && !/발전/.test(rest)) level = "basic";
    else if (/발전/.test(rest) && !/기본/.test(rest)) level = "advanced";
  } else if (/오답클리닉/.test(rest)) kind = "wrong_clinic";
  else if (/유사클리닉/.test(rest)) kind = "similar_clinic";
  else if (/재시험클리닉/.test(rest)) kind = "retest_clinic";
  else if (/클리닉/.test(rest)) kind = "clinic";
  else if (/개념백지테스트|백지테스트/.test(rest)) kind = "blank_test";
  else if (/단원평가/.test(rest)) kind = "unit_test";
  const cut = rest
    .split(/(?:^|\s+)(?:DailyTest|데일리테스트|개념백지테스트|백지테스트|오답클리닉|유사클리닉|재시험클리닉|클리닉|단원평가)/i)[0]!
    .replace(/(?:,?\s*\d+\s*(?:쪽|p|번|문항))*\s*(?:까지\s*진행|진행\s*중|진행중|오답풀이까지\s*완료|풀이\s*완료|완료|풀이|이월(?:\s*예정)?|\d+(?:\.\d+)?\s*점|미채점).*$/i, "")
    .trim();
  return { book, kind, level, section: plainText(cut) };
}
/** Whether two progress lines speak of the same section or test (K24). */
export function tellsSameWork(aRaw: string, bRaw: string): boolean {
  const a = workOfLine(aRaw), b = workOfLine(bRaw);
  if (a.book !== "" && b.book !== "" && a.book !== b.book) return false;
  // A line of today names its unit before the section; one that was typed, or saved before that, may name the section alone.
  if (a.kind === "section") return b.kind === "section" && a.section !== "" && b.section !== "" && (a.section.endsWith(b.section) || b.section.endsWith(a.section));
  const sameKind = a.kind === b.kind || ((a.kind === "clinic" || b.kind === "clinic") && a.kind.endsWith("clinic") && b.kind.endsWith("clinic"));
  if (!sameKind) return false;
  if (a.kind === "daily_test" && a.level !== "" && b.level !== "" && a.level !== b.level) return false;
  return a.section === b.section || a.section === "" || b.section === "";
}
/** Lines of the last saved record that were under way or carried over, minus any whose section or test today's lines tell already (K24). */
export function carryoverLinesOf(lastProgress: string, todayLines: readonly string[]): Line[] {
  if (!lastProgress.trim()) return [];
  const out: Line[] = [];
  const seen = new Set<string>();
  for (const raw of lastProgress.split(/\r?\n/)) {
    const line = dashed(raw);
    if (!line || !CARRYOVER_RE.test(line)) continue;
    const norm = plainText(line);
    if (seen.has(norm)) continue;
    if (todayLines.some((t) => tellsSameWork(line, t))) continue;
    seen.add(norm);
    out.push({ key: `carry:${out.length}`, text: line });
  }
  return out;
}
const MONTHLY_EXAM_RE = /월말 ?평가/;
const EXAM_ONLY_RE = /^(?:(?:0?[1-9]|1[0-2])\s*월\s*)?월말 ?평가(?:\s*\(선행\))?(?:,\s*수학)?(?:\s+(?:응시|진행|실시|완료))?(?:\s+\d+(?:\.\d+)?\s*점)?\.?$/;
/** Whether a record's progress has any line of work: a non-empty line that does not speak of the monthly exam alone. */
function hasWorkLine(progress: string): boolean {
  for (const raw of progress.split(/\r?\n/)) {
    const line = dashed(raw).replace(/^\s*-\s*/, "").trim();
    if (line && !EXAM_ONLY_RE.test(line)) return true;
  }
  return false;
}
/** Pale calendar notices for days within 14 days ahead that concern this pupil (K24). */
export function calendarNoticesOf(
  student: string,
  day: string,
  calendar: readonly CalendarRow[] = [],
  earlier: { keys: ReadonlySet<string>; days: ReadonlySet<string> } = { keys: new Set(), days: new Set() },
  classNoticeTexts: readonly string[] = [],
): { key: string; revision: string; text: string }[] {
  if (!isDay(day) || calendar.length === 0) return [];
  const horizon = addDays(day, 14);
  // Pupil-specific entry overrides class-wide entry on the same day (`as_usual` cancels class `closed`).
  const byDay = new Map<string, CalendarRow>();
  for (const c of calendar) {
    if (!isDay(c.day) || c.day < day) continue;
    if (c.student !== "" && c.student !== student) continue;
    const prev = byDay.get(c.day);
    if (!prev || (prev.student === "" && c.student === student)) byDay.set(c.day, c);
  }
  const active = [...byDay.values()]
    .filter((c) => CALENDAR_NOTICE_KINDS.has(c.kind) && !(c.kind === "exam" && c.day === day))
    .sort((a, b) => a.day.localeCompare(b.day));
  // Group consecutive days of the same kind and compatible label into one run.
  const runs: { kind: string; label: string; days: string[] }[] = [];
  for (const c of active) {
    const label = dayReason(c.label);
    const last = runs.at(-1);
    const sameLabel = last && (last.label === label || last.label === "" || label === "");
    if (last && last.kind === c.kind && sameLabel && addDays(last.days.at(-1)!, 1) === c.day) {
      last.days.push(c.day);
      if (last.label === "" && label !== "") last.label = label;
    } else {
      runs.push({ kind: c.kind, label, days: [c.day] });
    }
  }
  const out: { key: string; revision: string; text: string }[] = [];
  for (const run of runs) {
    const first = run.days[0]!, last = run.days.at(-1)!;
    if (first > horizon) continue;
    const key = `cal:${run.kind}:${first === last ? first : `${first}..${last}`}`;
    // The day of the exam stands in each of his records until the day before it; what else was told once is not offered again.
    if (run.kind !== "exam" && (earlier.keys.has(key) || run.days.some((d) => earlier.days.has(d)))) continue;
    if (classNoticeTexts.some((t) => run.days.some((d) => textNamesDay(t, d)))) continue;
    const multi = run.days.length > 1;
    const span = multi ? `${dayWithWeekday(first)}부터 ${dayWithWeekday(last)}까지` : dayWithWeekday(first);
    let body = "";
    const label = run.label;
    if (run.kind === "closed") {
      const reason = label ? ` ${label}${euroRo(label)}` : "";
      body = multi ? `${span}${reason} 휴원합니다.` : `${span}${eunNeun(span)}${reason} 휴원합니다.`;
    } else if (run.kind === "exam") {
      const name = label || "월말평가";
      body = multi ? `${span} ${name}${iGa(name)} 진행될 예정입니다.` : `${span}에 ${name}${iGa(name)} 진행될 예정입니다.`;
    } else if (run.kind === "extra_lesson") {
      const reason = label ? (label.includes("보강") ? `${label} ` : `${label}${euroRo(label)} 보강 `) : "보강 ";
      body = `${span} ${reason}예정입니다.`;
    } else if (run.kind === "moved_lesson") {
      const reason = label ? `${label}${euroRo(label)} ` : "";
      body = `${span} ${reason}수업 이동 예정입니다.`;
    }
    if (body) out.push({ key, revision: "", text: body });
  }
  return out;
}

/** Open `parent_notice` reminders due for this pupil or his class, shaped for `dailyrecord.draft --memory-due` (`memoryFile`). */
export function dueNoticesOf(i: Pick<Input, "student" | "day">, reminders: readonly ReminderRow[] = [], recordsPast: readonly PastRecordRow[] = []): { id: string; kind: "parent_notice"; scope: "student" | "class"; due: string; lesson_date: string; text: string; status: "open" }[] {
  const earlier = toldEarlier(recordsPast, i.day);
  return reminders
    .filter((r) => r.kind === "parent_notice" && (r.student === i.student || r.student === "") && !(r.student === "" && earlier.keys.has(r.key)) && /\S/.test(r.text) && isDay(r.due))
    .map((r) => ({ id: r.key, kind: "parent_notice" as const, scope: r.student === "" ? "class" as const : "student" as const, due: r.due, lesson_date: isDay(r.lesson_date) ? r.lesson_date : i.day, text: r.text, status: "open" as const }));
}

type Line = { key: string; text: string };
/** A fact beside the text. `state` picks its heading in the table of words; `text` holds names only, no code and no key. */
export type Evidence = Line & { mark: "open" | "warn"; state: string };

export interface ComposedRecord {
  attendance: string;
  dailyTest: string;
  previousHomework: string | undefined;
  homework: string | undefined;
  done: DoneToday[];
  /** Progress lines from our store for what no source of a line of the draft covers. */
  progressLines: string[];
  /** Lines of ours about a test, a clinic or a section while the draft names an attempt that we do not hold: offered, never put in. */
  maybeTold: Line[];
  /** Pale lines of clinics and DailyTests given today and not marked: one press takes one, never 완료 (R23). */
  unmarkedClinics: Line[];
  /** Pale lines from the pupil's last saved record that were under way or carried over (K24). */
  carryover: Line[];
  /** The lesson day of the record that they come from, ours or that of the LMS; "" when there are none. */
  carryoverDay: string;
  /** Pale parent notices (R84): one press takes one, none goes in by itself. */
  notices: { key: string; revision: string; text: string }[];
  /** Open, assumed, waived, not-done, unmarked and copied facts shown beside the text, never in it. */
  evidence: Evidence[];
  /** The draft's lines with his points, then ours; the homework, the memo and the codes to fill in. */
  proposalLines: Line[];
  /** The tests the draft's `dailyTestAssessment` suggestion named, by their key here; null while there is no draft yet. */
  draftSources: string[] | null;
  dailyTests: DailyTest[];
  namedTests: NamedTest[];
  /** A line of the progress that tells a score of these tests, as their sources say. */
  scoreLines: { line: string; tests: string[] }[];
  /** Notes file for `dailyrecord.draft`, always ending with `[given]\nomit`. */
  notes: string;
  lastRecord: string;
  /** Attendance of the last record, for its heading: a code never stands in a text. */
  lastAttendance: string;
}

/** The rows that only a press of his makes. A test read from the LMS, a paper that lies there and a reminder are none (R16). */
const PRESS_ROWS = new Set(["verdict", "item", "homework", "check", "step"]);
const joined = (parts: readonly string[], by: string): string => parts.filter((p) => p !== "").join(by);
/** `attempt:<testing number>`, in a code suggestion with `=<score>`: our key of that test. Any other source is left as it is. */
const testKey = (source: string): string => { const m = /^attempt:(\d+)(?:=.*)?$/.exec(source); return m ? `lms:${m[1]}` : source; };
const levelOf = (r: DayToldRow): "basic" | "advanced" | "" => (r.level === "basic" || r.level === "advanced" ? r.level : "");
const linesOf = (text: string): string[] => dashed(text).split("\n").filter(Boolean);
/** What he said the memo tells, as it was kept with the record; nothing where it cannot be read. */
function toldBefore(json: unknown): Record<string, string[]> {
  if (typeof json !== "string") return {};
  try { return z.record(z.string(), z.array(z.string())).parse(JSON.parse(json)); } catch { return {}; }
}
const SCORE_AT_END = /\s*\d+(?:\.\d+)?\s*점$/;
const HALF_DT_LINE = /(?:DailyTest|데일리테스트)(?:\s+(?:기본|발전)(?:·(?:기본|발전))*)?\s*$/i;
const dtLevelKo = (level: string): string => (level === "basic" ? "기본" : level === "advanced" ? "발전" : "");
const wholeUnmarkedDt = (book: string, unit: string, level: string): string => `${joined([book, joined([unit, "DailyTest", dtLevelKo(level)], " ")], ", ")}, 미채점`;

/**
 * A line of the draft with the points that he can stand for. Its scores belong to the tests in its sources; a line of which we know no
 * source stands as it is.
 */
function withPoints(line: { text: string; sources: readonly string[] }, t: DayTestIndex, levels: ReadonlyMap<string, string>): { line: string; tests: string[] } {
  const keys = line.sources.map(testKey), known = keys.flatMap((k) => t.byKey.get(k) ?? []), all = known.length === keys.length;
  if (known.length === 0) return { line: HALF_DT_LINE.test(line.text) ? "" : line.text, tests: [] };
  const told = new Set<string>();
  const say = (test: TestRow | undefined): number | null => {
    const p = test ? t.points(test) : null;
    if (test && p !== null) told.add(test.key).add(t.spokenBy(test).speaks.key);
    return p;
  };
  const dt = /DailyTest ([^,]*)/.exec(line.text);
  if (dt) {
    const words = dt[1]!.split("·").map((piece) => piece.replace(SCORE_AT_END, "").trim()), daily = known.filter((x) => x.kind === "daily_test");
    // The test part is built anew. A piece takes the test whose level it names; a paper taken twice has two pieces and two tests of one
    // level, each told once. Only where no test of the line has a level does the order decide, and only when there is one DailyTest
    // among the sources for each piece.
    const levelled = daily.some((x) => levels.get(x.key));
    // Where no test has a level, the draft calls each of them basic: the same word twice says that it does not know, and a parent is not told a guess.
    const guessed = !levelled && new Set(words).size < words.length;
    const made = words.map((word, i) => {
      const level = word === "기본" ? "basic" : word === "발전" ? "advanced" : word;
      const meant = daily.filter((x) => levels.get(x.key) === level);
      const nth = words.slice(0, i).filter((w) => w === word).length, same = words.filter((w) => w === word).length;
      const test = levelled ? (meant.length === same ? meant[nth] : undefined) : all && daily.length === words.length ? daily[i] : undefined;
      const p = say(test);
      return p === null ? "" : joined([guessed ? "" : word, `${Math.round(p)}점`], " ");
    });
    // Pieces without points are omitted: a DailyTest never leaves a half line in the composed text.
    const pieces = made.filter((m) => m.endsWith("점"));
    if (pieces.length === 0) {
      const prefix = line.text.slice(0, dt.index).replace(/,\s*$/, "").trim();
      const kept = /(?:완료|풀이|테스트|클리닉)/.test(prefix) && !HALF_DT_LINE.test(prefix) ? prefix : "";
      return { line: kept, tests: [...told] };
    }
    return { line: line.text.replace(dt[0], () => joined(["DailyTest", pieces.join("·")], " ")), tests: [...told] };
  }
  if (!SCORE_AT_END.test(line.text)) return { line: HALF_DT_LINE.test(line.text) ? "" : line.text, tests: [] };
  const each = new Set(known.map(say));
  const next = withHisPoints(line.text, all && each.size === 1 ? [...each][0]! : null);
  return { line: HALF_DT_LINE.test(next) ? "" : next, tests: [...told] };
}

type CheckDayFacts = {
  day_told?: readonly DayToldRow[] | undefined;
  records_past?: readonly PastRecordRow[] | undefined;
  records_after?: readonly PastRecordRow[] | { failed: true } | undefined;
  proposal?: ProposalAnswer | null | undefined;
  days_before?: readonly z.infer<typeof dayAheadRow>[] | { failed: true } | undefined;
  hw_past?: readonly z.infer<typeof homeworkPastRow>[] | { failed: true } | undefined;
  hw_0?: z.infer<typeof homeworkObject> | { failed: true } | undefined;
  hwc_0_0?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  hwc_0_1?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  hwc_0_2?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  hw_1?: z.infer<typeof homeworkObject> | { failed: true } | undefined;
  hwc_1_0?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  hwc_1_1?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  hwc_1_2?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  own_0?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  own_1?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
  own_2?: z.infer<typeof homeworkCheckObject> | { failed: true } | undefined;
};
const HW_CHECK_FACTS = ["hwc_0_0", "hwc_0_1", "hwc_0_2", "hwc_1_0", "hwc_1_1", "hwc_1_2"] as const;
const CHECK_FACT_NAMES = [...HW_CHECK_FACTS, "own_0", "own_1", "own_2"] as const;
const HW_FACT_NAMES = ["hw_0", "hw_1"] as const;
const R93_FACT_NAMES = ["records_after", "days_before", "hw_past", ...HW_FACT_NAMES, ...CHECK_FACT_NAMES] as const;

const refNativeKey = (v: unknown): string | null => {
  if (typeof v === "string" && v !== "") return v;
  if (typeof v === "object" && v !== null && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string") {
    const k = (v as { native_key: string }).native_key;
    return k !== "" ? k : null;
  }
  return null;
};
const objProps = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && "props" in v && typeof (v as { props: unknown }).props === "object" && (v as { props: unknown }).props !== null
    ? (v as { props: Record<string, unknown> }).props
    : null;
const objKey = (v: unknown): string | null =>
  typeof v === "object" && v !== null && "key" in v && typeof (v as { key: unknown }).key === "string" ? (v as { key: string }).key : null;
const pastHwKey = (fs: Read, index: number): string | null => {
  const list = fs["hw_past"];
  if (!Array.isArray(list)) return null;
  const row = list[index];
  return typeof row === "object" && row !== null && "key" in row && typeof (row as { key: unknown }).key === "string" && (row as { key: string }).key !== ""
    ? (row as { key: string }).key
    : null;
};
const refPropKey = (fs: Read, factName: string, prop: string): string | null => refNativeKey(objProps(fs[factName])?.[prop]);
const readKeys = (fs: Read, names: readonly string[]): Set<string> => new Set(names.map((n) => objKey(fs[n])).filter((k): k is string => k !== null));
const ownCheckKey = (fs: Read): string | null => {
  const list = fs["day_told"];
  if (!Array.isArray(list)) return null;
  const seen = readKeys(fs, HW_CHECK_FACTS);
  for (let idx = list.length - 1; idx >= 0; idx--) {
    const r = list[idx];
    if (typeof r !== "object" || r === null) continue;
    const row = r as { what?: unknown; key?: unknown; copied?: unknown };
    if (row.what === "check" && (row.copied === 0 || row.copied === undefined) && typeof row.key === "string" && row.key !== "" && !seen.has(row.key)) {
      return row.key;
    }
  }
  return null;
};
const nextUnlessSeen = (fs: Read, factName: string, prop: string, seenNames: readonly string[]): string | null => {
  const k = refPropKey(fs, factName, prop);
  return k === null || readKeys(fs, seenNames).has(k) ? null : k;
};

function asCheckObject(v: unknown): CheckObject | null {
  if (typeof v !== "object" || v === null || !("key" in v) || !("props" in v)) return null;
  const o = v as { key: string; props: Record<string, unknown> };
  const state = typeof o.props["state"] === "string" ? o.props["state"] : "";
  const tapped_at = typeof o.props["tapped_at"] === "string" ? o.props["tapped_at"] : "";
  if (!o.key || !state) return null;
  const homework = refNativeKey(o.props["homework"]) ?? undefined;
  const grade = typeof o.props["grade"] === "string" ? o.props["grade"] : undefined;
  const device = typeof o.props["device"] === "string" ? o.props["device"] : undefined;
  const corrects = refNativeKey(o.props["corrects"]) ?? undefined;
  return { key: o.key, state, tapped_at, ...(homework ? { homework } : {}), ...(grade !== undefined ? { grade } : {}), ...(device !== undefined ? { device } : {}), ...(corrects ? { corrects } : {}) };
}

/**
 * Applies R93 (check-day rule) to `day_told` by replacing non-copied `check` rows with the single winning check (or none).
 * When `hw_past` is absent (callers that do not supply U9 reads), returns `day_told` unchanged.
 * During `reading` (`atOnce` skips dynamic object reads so `hw_0`/`own_0` are undefined), returns no check row.
 */
export function applyCheckDay(i: Pick<Input, "day" | "first_day">, f: CheckDayFacts): DayToldRow[] {
  const rows = f.day_told ?? [];
  const kept = rows.filter((r) => r.what !== "check" || r.copied !== 0);
  // Any failed R93 read proposes nothing (not even a check of the day itself, because a correction could be hidden).
  if (R93_FACT_NAMES.some((name) => isReadFailed(f[name]))) return kept;
  const hwPast = f.hw_past;
  if (hwPast === undefined || isReadFailed(hwPast)) return [...rows];
  // Wait for dynamic object reads so a correction of an earlier lesson day (case h) never flashes during `reading`.
  if (f.hw_0 === undefined || f.own_0 === undefined) return kept;
  const checks: Record<string, CheckObject> = {};
  for (const name of CHECK_FACT_NAMES) {
    const parsed = asCheckObject(f[name]);
    if (parsed) checks[parsed.key] = parsed;
  }
  const standing_check_of: Record<string, string> = {};
  for (const name of HW_FACT_NAMES) {
    const obj = f[name];
    if (obj && !isReadFailed(obj)) {
      const ck = refNativeKey(obj.props["check"]);
      if (ck) standing_check_of[obj.key] = ck;
    }
  }
  const proposal = f.proposal && !f.proposal.refused ? f.proposal : null;
  const previous_lesson_date = proposal?.previousLesson?.date ?? "";
  const day_told_checks = rows
    .filter((r) => r.what === "check" && r.copied === 0)
    .map((r) => ({ key: r.key, state: r.state, grade: r.text }));
  const daysBefore = f.days_before && !isReadFailed(f.days_before) ? f.days_before : [];
  const recordsAfter = f.records_after && !isReadFailed(f.records_after) ? f.records_after : [];
  const chosen = checkForDay({
    day: i.day,
    first_day: i.first_day,
    days_before: daysBefore,
    record_days: [...(f.records_past ?? []).map((r) => r.lesson_on), ...recordsAfter.map((r) => r.lesson_on)],
    previous_lesson_date,
    homeworks: hwPast.slice(0, 2),
    checks,
    day_told_checks,
    standing_check_of,
  });
  if (!chosen.check) return kept;
  // When the draft did not answer (refused, null, or not asked), a check of an earlier day is not proposed.
  if (chosen.check.from === "ahead" && proposal === null) return kept;
  return [
    ...kept,
    { what: "check", key: chosen.check.key, unit: "", text: chosen.check.grade, state: chosen.check.state, n: 0, copied: 0, title: "", book: "", level: "", paper_no: "" },
  ];
}

/**
 * Pure R23 mapping from the day's facts to texts, codes, pale lines, evidence and `dailyrecord.draft` notes.
 * Reuses `contract/rules/record.ts` (`dayWork` / `dayFacts` / `dayNotes`) directly so terminal and screen never disagree.
 */
export function composeRecord(
  i: Input,
  f: Pick<Facts, "record" | "decided" | "day_told" | "tests" | "reminders" | "calendar" | "records_past" | "proposal"> & Omit<CheckDayFacts, "day_told" | "records_past" | "proposal">,
): ComposedRecord {
  const rawRows = f.day_told ?? [], reminders = f.reminders ?? [];
  const proposal = f.proposal && !f.proposal.refused ? f.proposal : null;
  // What the copy brought is said by the old record already: it stands as evidence only (contract R68).
  // Attendance comes from presses of THIS day alone: a homework check from an earlier day does not mark today's presence.
  const rawToday = rawRows.filter((r) => r.copied === 0);
  const attendanceRow = rawToday.find((r) => r.what === "attendance");
  const pressedToday = rawToday.some((r) => PRESS_ROWS.has(r.what) && !(r.what === "homework" && isFromRecordHomework(r.key))) || f.decided.some((d) => !isCopied(d.key) && !isFromRecord(d.key));
  const attendance = attendanceRow?.state === "N" ? "N" : attendanceRow?.state === "L" ? "L" : attendanceRow?.state === "Y" ? "Y" : attendanceCode(pressedToday, false);

  const rows = applyCheckDay(i, f);
  const today = rows.filter((r) => r.copied === 0);
  const levels = new Map(rows.map((r) => [r.key, r.level]));

  // `draftSources`: null while there is no draft yet; else the tests named by the draft's `dailyTestAssessment` suggestion.
  const dtSuggestion = proposal?.suggestions?.find((s) => s.field === "dailyTestAssessment");
  const draftSources = proposal ? (dtSuggestion?.sources ?? []).map(testKey) : null;

  // Shared pure derivation from `contract/rules/record.ts`: done entries, codes, homework, and `dayNotes`.
  const work = dayWork(rows, i.day, { first_day: i.first_day, tests: f.tests ?? [], draft_sources: draftSources });
  const { facts: df, entries, dailyTests, tests } = work;
  const dailyTest = df.daily_test;
  const homework = df.homework;
  const previousHomework = df.previous_homework;
  const done: DoneToday[] = [...df.done];

  // Corrections status of today's tests/sections so draft lines from edu-ops also reflect settled corrections.
  const correctedKeys = new Set(today.filter((r) => (r.what === "daily_test" || r.what === "unit_test" || r.what === "clinic") && r.corrected === "1").map((r) => r.key));
  const correctedSections = new Set(today.filter((r) => r.what === "verdict" && DONE_VERDICTS.has(r.state) && r.corrected === "1" && r.unit !== "").map((r) => r.unit));
  const unsettledKeys = new Set(today.filter((r) => (r.what === "daily_test" || r.what === "unit_test" || r.what === "clinic") && r.corrected !== "1" && (Number(r.wrong || 0) > 0 || (tests.byKey.get(r.key)?.wrong ?? 0) > 0)).map((r) => r.key));

  // The lines of the draft, with his points and corrections; what their sources cover is not said a second time.
  const composed = (proposal?.composed?.progress ?? []).filter((l) => l.text.trim() !== "" && l.text.trim() !== "-");
  const draftLines = composed.map((l) => {
    const res = withPoints(l, tests, levels);
    if (res.line.trim() === "" || HALF_DT_LINE.test(res.line) || res.line.includes("오답풀이")) return res;
    const keys = l.sources.map(testKey);
    const hitCorr = keys.some((k) => {
      if (correctedKeys.has(k)) return true;
      const t = tests.byKey.get(k);
      if (t && t.section !== "" && correctedSections.has(t.section)) return true;
      return t ? tests.spokenBy(t).of.some((o) => correctedKeys.has(o.key)) : false;
    });
    const hitOpen = keys.some((k) => {
      if (unsettledKeys.has(k)) return true;
      const t = tests.byKey.get(k);
      return t ? tests.spokenBy(t).of.some((o) => unsettledKeys.has(o.key)) : false;
    });
    return hitCorr && !hitOpen ? { ...res, line: `${res.line}, 오답풀이까지 완료` } : res;
  }).filter((l) => l.line.trim() !== "" && !HALF_DT_LINE.test(l.line));
  const sources = new Set(composed.flatMap((l) => l.sources.map(testKey)));
  const coveredTests = (f.tests ?? []).filter((t) => sources.has(t.key));
  const coveredPapers = new Set(coveredTests.map((t) => t.paper_no).filter(Boolean));
  // A paper taken twice on the LMS is two tests: a source that covers one of them says nothing of the other.
  const attempted = Map.groupBy((f.tests ?? []).filter((t) => t.paper_no && t.key.startsWith("lms:")), (t) => t.paper_no);
  for (const [paper, same] of attempted) if (same.length > 1) coveredPapers.delete(paper);
  // Of an attempt that our store has not read yet nobody knows whether a line of ours says the same.
  const unsure = composed.some((l) => l.sources.map(testKey).some((k) => k.startsWith("lms:") && !tests.byKey.has(k)));
  const covered = (r: DayToldRow): boolean => (r.what === "verdict" ? coveredTests.some((t) => t.section !== "" && t.section === r.unit)
    : r.what === "item" ? false
      : sources.has(r.key) || (r.paper_no !== "" && coveredPapers.has(r.paper_no)));

  const ours: string[] = [];
  const maybeTold: Line[] = [];
  const unmarkedClinics: Line[] = [];
  const evidence: Evidence[] = [];
  const namedTests: NamedTest[] = [];
  const scoreLines = draftLines.filter((l) => l.tests.length > 0);
  const seenKey = new Set<string>(), seenPaper = new Set<string>(), spoken = new Set<string>();
  const beside = (key: string, state: string, parts: readonly string[], mark: Evidence["mark"] = "open"): void => { evidence.push({ key, state, text: joined(parts, ", "), mark }); };
  const say = (r: DayToldRow, line: string, rests: string[] = []): void => {
    if (covered(r) || line.trim() === "" || HALF_DT_LINE.test(line)) return;
    // Two that read the same are written once, and the second is said beside the text.
    if (ours.includes(line) || maybeTold.some((l) => l.text === dashed(line))) { beside(r.key, "same_line", [line]); return; }
    if (unsure && (r.what === "verdict" || r.what === "clinic" || r.what === "daily_test" || r.what === "unit_test")) maybeTold.push({ key: r.key, text: dashed(line) });
    else ours.push(line);
    if (rests.length) scoreLines.push({ line, tests: rests });
  };
  for (const e of entries) say(e.row, progressLine(e.done), e.rests);

  /** One paper is one line, whatever readings it has. */
  const paperSeen = (r: DayToldRow): boolean => {
    const paper = r.paper_no ? `${r.what}|${r.paper_no}` : "";
    if (paper && seenPaper.has(paper)) return true;
    if (paper) seenPaper.add(paper);
    return false;
  };
  // A marked reading speaks for its paper before one that is not.
  const ordered = [...rows].sort((a, b) => Number(b.state === "marked") - Number(a.state === "marked"));

  for (const r of ordered) {
    const level = levelOf(r);
    if (r.copied !== 0) {
      beside(r.key, r.state, r.what === "homework" || r.what === "check" ? [r.text] : [r.book, r.title], "open");
      continue;
    }
    if (r.what === "verdict") {
      if (!DONE_VERDICTS.has(r.state)) beside(r.key, r.state, [r.book, r.title], r.state === "assumed" ? "warn" : "open");
    } else if (r.what === "clinic") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      const label = isClinicKind(r.text) ? CLINIC_LABELS[r.text]! : "클리닉", items = r.n > 0 ? `${r.n}문항` : "";
      namedTests.push({ key: r.key, daily: false, of_day: true, unmarked: r.state === "ungraded", names: [label, r.title].filter(Boolean) });
      if (paperSeen(r)) continue;
      if (r.state !== "marked") unmarkedClinics.push({ key: r.key, text: joined([r.book, joined([label, items, "풀이"], " ")], ", ") });
    } else if (r.what === "daily_test") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      namedTests.push({ key: r.key, daily: true, of_day: true, unmarked: r.state === "ungraded", names: [r.title].filter((s) => s.length > 1) });
      const t = tests.byKey.get(r.key);
      const by = t ? tests.spokenBy(t) : null;
      if (by) { if (spoken.has(by.speaks.key)) continue; spoken.add(by.speaks.key); }
      else if (paperSeen(r) || (r.paper_no !== "" && (f.tests ?? []).some((x) => x.paper_no === r.paper_no && x.kind === "daily_test"))) continue;
      const own = (by && rows.find((x) => x.what === "daily_test" && x.key === by.speaks.key)) || r, speaks = tests.byKey.get(own.key);
      const p = own.state === "marked" && speaks ? tests.points(speaks) : null;
      if (!(own.state === "marked" && p !== null)) {
        if (own.state === "ungraded" || own.state === "no_day") beside(own.key, own.state, [own.book, joined([own.title, "DailyTest"], " ")], "warn");
        // A test of which the day is not known may be an old one: it is not offered as work of today.
        if (own.state !== "no_day" && speaks?.day_known !== 0) unmarkedClinics.push({ key: own.key, text: wholeUnmarkedDt(own.book, own.title, levelOf(own) || level) });
      }
    } else if (r.what === "unit_test") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      namedTests.push({ key: r.key, daily: false, of_day: true, unmarked: r.state === "ungraded", names: [r.title, "단원평가"].filter((s) => s.length > 1) });
      if (r.state === "ungraded" || r.state === "no_day") beside(r.key, r.state, [r.book, joined([r.title, "단원평가"], " ")], "warn");
    } else if (r.what === "step") {
      if (r.state === "not_done") beside(r.key, `${r.text}_not_done`, [r.book, r.title]);
    } else if (r.what === "item") {
      beside(r.key, r.state, [r.book, r.title, `#${r.n}`], r.state === "assumed" ? "warn" : "open");
    }
  }
  // A test of another kind, such as that of a chapter, has no line of ours; its score in a text still names it.
  for (const t of f.tests ?? []) if (!namedTests.some((n) => n.key === t.key)) namedTests.push({ key: t.key, daily: t.kind === "daily_test", of_day: true, unmarked: t.ungraded === 1, names: [] });

  // Pale parent notices (R84, K24): from our store's due reminders (skipping class notices this pupil's earlier saved record already told),
  // any extra `proposedNotices` from the draft, and calendar notices for days within 14 days ahead.
  const earlier = toldEarlier(f.records_past, i.day);
  const notices: { key: string; revision: string; text: string }[] = [];
  const seenNotice = new Set<string>();
  const classNoticeTexts: string[] = [];
  for (const r of reminders) {
    if (r.kind !== "parent_notice" || (r.student !== i.student && r.student !== "") || !/\S/.test(r.text)) continue;
    if (r.student === "") classNoticeTexts.push(r.text);
    if (r.student === "" && earlier.keys.has(r.key)) continue;
    if (seenNotice.has(r.key)) continue;
    seenNotice.add(r.key);
    notices.push({ key: r.key, revision: r.revision, text: r.text });
  }
  for (const [idx, n] of (proposal?.proposedNotices ?? []).entries()) {
    const id = typeof n === "string" ? `proposal-notice-${idx}` : (n.id || `proposal-notice-${idx}`);
    const body = typeof n === "string" ? n : n.text;
    if (!/\S/.test(body) || seenNotice.has(id) || earlier.keys.has(id) || notices.some((x) => plainText(x.text) === plainText(body))) continue;
    seenNotice.add(id);
    notices.push({ key: id, revision: "", text: body });
  }
  for (const c of calendarNoticesOf(i.student, i.day, f.calendar, earlier, classNoticeTexts)) {
    if (seenNotice.has(c.key) || notices.some((x) => plainText(x.text) === plainText(c.text))) continue;
    seenNotice.add(c.key);
    notices.push(c);
  }

  // What the page fills into the fields he has not touched, and offers beside the others (R24, R25). It does not hang on what is kept.
  const proposalLines: Line[] = [];
  const progress = [...new Set([...draftLines.map((l) => l.line), ...ours])].filter((l) => l.trim() !== "" && !HALF_DT_LINE.test(l));
  if (progress.length) proposalLines.push({ key: "progress", text: dashed(progress.join("\n")) });
  // The homework he gave stands word for word; a draft made before he changed it must not take its place.
  const draftHw = proposal?.diff?.find((d) => d.field === "homework")?.after;
  if (homework) proposalLines.push({ key: "homework", text: homework });
  else if (draftHw && draftHw.trim()) proposalLines.push({ key: "homework", text: dashed(draftHw) });
  const draftMemo = proposal?.diff?.find((d) => d.field === "lessonMemo")?.after;
  if (draftMemo && draftMemo.trim()) proposalLines.push({ key: "lessonMemo", text: dashed(draftMemo) });
  if (dailyTest !== "") proposalLines.push({ key: "code:dailyTestAssessment", text: dailyTest });
  if (attendance !== "") proposalLines.push({ key: "code:attendance", text: attendance });
  if (previousHomework !== undefined) proposalLines.push({ key: "code:previousHomeworkAssessment", text: previousHomework });

  // Build `notes` using the shared pure rule `dayNotes` (always includes `[given]\nomit`). What is told already is decided above, not there.
  const notes = dayNotes(df);

  const prev = proposal?.previousLesson;
  const pastRows = (f.records_past ?? []).filter((r) => r.lesson_on < i.day);
  const lastSaved = pastRows[0];
  // A day saved past this store (terminal, LMS by hand) is known to the LMS only: the newer lesson day before today wins, the store when they are the same.
  const prevDay = prev?.date?.slice(0, 10) ?? "";
  const lmsIsNewer = lastSaved === undefined || (prevDay > lastSaved.lesson_on && prevDay < i.day);
  const chain = [
    ...(lmsIsNewer ? [{ day: prevDay, progress: prev?.progress ?? "" }] : []),
    ...pastRows.map((r) => ({ day: r.lesson_on, progress: r.progress })),
  ];
  const oldestAllowed = isDay(i.day) ? addDays(i.day, -31) : "";
  let passedExamOnly = false;
  let source: { day: string; progress: string } | undefined;
  for (let idx = 0; idx < chain.length && idx < 5; idx++) {
    const rec = chain[idx]!;
    if (idx > 0 && oldestAllowed !== "" && isDay(rec.day) && rec.day < oldestAllowed) break;
    if (hasWorkLine(rec.progress)) { source = rec; break; }
    if (MONTHLY_EXAM_RE.test(rec.progress)) passedExamOnly = true;
  }
  const found = source ? carryoverLinesOf(source.progress, progress) : [];
  const carryover = passedExamOnly
    ? found.filter((l) => !MONTHLY_EXAM_RE.test(l.text)).map((l, k) => ({ key: `carry:${k}`, text: l.text }))
    : found;
  const carryoverDay = carryover.length === 0 ? "" : source!.day;
  const lastRecord = prev
    ? [prev.date, prev.progress, prev.homework, prev.lessonMemo].filter((v): v is string => typeof v === "string" && v.trim() !== "").join("\n")
    : "";

  return {
    attendance, dailyTest, previousHomework, homework, done,
    progressLines: ours, maybeTold, unmarkedClinics, carryover, carryoverDay, notices, evidence, proposalLines,
    draftSources, dailyTests, namedTests, scoreLines, notes, lastRecord, lastAttendance: prev?.attendance ?? "",
  };
}

/** The notes file of `dailyrecord draft`: his words only, nothing composed beside them (specs/edu-ops/dailyrecord-g3.md:33). */
export function notes(c: Content): string {
  const texts = TEXTS.flatMap((f) => [`[${f}:replace:only]`, c[f]]);
  const codes = RECORD_FIELDS.filter((f): f is Exclude<RecordField, (typeof TEXTS)[number]> => !(TEXTS as readonly string[]).includes(f) && c[f] !== undefined).map((f) => `${f} = ${c[f]}`);
  return [...texts, ...(codes.length ? ["[codes]", ...codes] : []), ""].join("\n");
}

/** What `dailyrecord.draft` answers, as recorded: the errors are counted, and `diff` always has a line for each of the six fields. */
const fresh = z.looseObject({ refusals: z.array(z.unknown()), validators: z.looseObject({ errors: z.number() }), diff: z.array(z.looseObject({ field: z.string(), changed: z.boolean(), after: z.string().nullish() })) });
/** The first refusal of a draft by its own name when he has words for it: "breaks a writing rule" sends him to his text when the grade is the matter (S/dailyrecord-g3.ts:844). */
const NAMED = ["dailyrecord_previous_record_absent", "previous_record_pairing_mismatch", "previous_lesson_unconfirmed", "field_not_observed"] as const;
const whyRefused = (refusals: readonly unknown[]): string => NAMED.find((c) => c === z.looseObject({ reasonCode: z.string() }).safeParse(refusals[0]).data?.reasonCode) ?? "dailyrecord_rules_failed";
const settled = z.looseObject({ fields: z.array(z.looseObject({ field: z.string(), outcome: z.string(), reason: z.string().optional(), resolutionSha256: z.string().optional() })).min(1) });
/** `settled_before` says only that the ledger has closed the field; how it was closed stands in `reason` (S/dailyrecord-g3.ts:1556). */
function saved(f: { outcome: string; reason?: string | undefined }): boolean | null {
  const how = f.outcome === "settled_before" ? f.reason?.replace(/^teacher_confirmed_/, "") : f.outcome;
  return how === "persisted" ? true : how === "not_persisted" ? false : null;
}
const texts = (c: Content): [string, string][] => Object.entries(c).filter((x): x is [string, string] => typeof x[1] === "string" && x[1] !== "" && x[1] !== "-1");
const bare = (v: string | undefined): string => (v === undefined || v.trim() === "-1" ? "" : v.trim());
/** Does every field he approved, the empty ones too, stand so in these values? */
const asApproved = (values: Partial<Record<RecordField, string>>, c: Content): boolean => RECORD_FIELDS.every((f) => c[f] === undefined || bare(values[f]) === bare(c[f]));
/** As approved, and at least one field with something in it. */
const holds = (values: Partial<Record<RecordField, string>>, c: Content): boolean => texts(c).length > 0 && asApproved(values, c);
function looked(seen: readonly Outcome[], e: Sending<Content>): Seen {
  const a = dataOf(seen, 0, settled);
  if (a) {
    const all = a.fields.map(saved);
    if (all.every((x) => x === true)) return { is: "there", trace: { fields: a.fields.map((f) => f.field) } };
    if (all.every((x) => x === false)) return { is: "not_there" };
    return { is: "cannot_tell", why: all.includes(true) ? "partly_done" : "not_known_there" };
  }
  // Without the plan the ledger cannot be asked; the row itself still can.
  const live = dataOf(seen, 0, rowAnswer);
  if (!live) return { is: "cannot_tell", why: "not_known_there" };
  const row = rowOf(live, e.day);
  if (row.is === "row" && holds(row.values, e.content)) return { is: "there", trace: { fields: texts(e.content).map(([f]) => f) } };
  return row.is === "forbidden" ? { is: "cannot_tell", why: "record_of_other_teacher" } : { is: "as_before", base: row.base };
}

/** Reads `day_told`, `reminders` and `tests` from earlier facts to prepare `dailyrecord.draft`'s files. */
function proposalFiles(i: Input, fs: Read): { notes: string; memory: string | null } {
  const dayTold = z.array(dayToldRow).safeParse(fs["day_told"]).data ?? [];
  const tests = z.array(testRow).safeParse(fs["tests"]).data ?? [];
  const reminders = z.array(reminderRow).safeParse(fs["reminders"]).data ?? [];
  const recordsPast = z.array(pastRecordRow).safeParse(fs["records_past"]).data ?? [];
  const opt = <T extends z.ZodType>(s: T, k: string): z.infer<T> | { failed: true } | undefined => {
    if (!Object.hasOwn(fs, k)) return undefined;
    if (isReadFailed(fs[k])) return { failed: true };
    const p = s.safeParse(fs[k]);
    return p.success ? p.data : undefined;
  };
  const resolved = applyCheckDay(i, {
    day_told: dayTold,
    records_past: recordsPast,
    records_after: opt(z.array(pastRecordRow), "records_after"),
    proposal: null,
    days_before: opt(z.array(dayAheadRow), "days_before"),
    hw_past: opt(z.array(homeworkPastRow), "hw_past"),
    hw_0: opt(homeworkObject, "hw_0"),
    hwc_0_0: opt(homeworkCheckObject, "hwc_0_0"),
    hwc_0_1: opt(homeworkCheckObject, "hwc_0_1"),
    hwc_0_2: opt(homeworkCheckObject, "hwc_0_2"),
    hw_1: opt(homeworkObject, "hw_1"),
    hwc_1_0: opt(homeworkCheckObject, "hwc_1_0"),
    hwc_1_1: opt(homeworkCheckObject, "hwc_1_1"),
    hwc_1_2: opt(homeworkCheckObject, "hwc_1_2"),
    own_0: opt(homeworkCheckObject, "own_0"),
    own_1: opt(homeworkCheckObject, "own_1"),
    own_2: opt(homeworkCheckObject, "own_2"),
  });
  const due = dueNoticesOf(i, reminders, recordsPast);
  return { notes: dayNotes(dayFacts(resolved, i.day, { first_day: i.first_day, tests })), memory: due.length ? JSON.stringify({ lesson_date: i.day, due_notices: due }) : null };
}

const pupil = { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, first_day: false };
const record = { key: recordKey(PUPILS.vega.key, TODAY), revision: "r1", props: { progress: "Prime factors, step 2", homework: "- until 2027-01-18: step 2", attendance: "Y" } };
const emptyRow = { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] };
const base: Fixture<Input, Facts, Edits> = { input: pupil, facts: { record, row: emptyRow, decided: [] }, edits: {}, stops: [], effect: "daily_record", ends: "confirmed" };

/** What the view shows beside the draft and his press does not approve (`Draft.beside`). */
interface Beside {
  /** A pupil whom the LMS does not know by a number yet (R13). */
  noNumber: boolean;
  paleClinics: Line[];
  paleCarryover: Line[];
  carryoverDay: string;
  maybeTold: Line[];
  /** What of this text does not stand so in the store: "Save" keeps it before it approves. */
  toKeep: Line[];
  /** The fields that are his by the record, under their names here: no draft fills them (R25). */
  own: Line[];
  /** The notices that the memo tells, each by its key with its lines: a reload forgets none. */
  told: Line[];
  /** By decision, the plate on which it lies and what he calls it. */
  plates: { key: string; object: string; label: string }[];
  paleNotices: { key: string; revision: string; text: string }[];
  proposalLines: Line[];
  /** The daily-test code as it is now where the kept one is another: the page keeps it, or his press would rest on the old one (R25). */
  recounted: Line[];
  /** Each code standing on the LMS now and whether this save leaves or writes it. */
  codes_on_lms: CodeOnLms[];
  /** What of this text tells a result of a test that nobody marked: "Leave it out" takes it away (R27). */
  unmarked: Line[];
  /** Parent notices that he took into the memo: the readback of this record closes them (R62). */
  taken: string[];
  /** By the field that breaks a writing rule ("text": nobody said which): the lines of his that do. */
  ruleIssues: { field: string; lines: { key: string; text: string; mark: "warn" }[] }[];
  evidence: Evidence[];
  lastRecord: string;
  lastAttendance: string;
}
const besideOf = (d: { beside?: unknown }): Beside | undefined => d.beside as Beside | undefined;
/** The order of the headings beside the text; a state without a word of its own stands under "other". */
const EVIDENCE = ["open", "assumed", "waived", "done", "done_no_working", "checked_on_paper", "ungraded", "no_day", "preview_not_done", "blank_test_not_done", "same_line", "other"];
const listBlock = (word: string, lines: readonly { key: string; text: string; mark?: "open" | "warn" }[]): ViewBlock[] =>
  (lines.length ? [{ is: "list", word, lines: lines.map((l) => ({ key: l.key, text: l.text, ...(l.mark ? { mark: l.mark } : {}) })) }] : []);

export default job<Input, Facts, Edits, Content>({
  id: "daily_record", input, facts, edits,
  reads: (i, dir, e) => [
    { name: "record", from: "object", type: "lesson_record", key: recordKey(i.student, i.day) },
    ...(i.lms === "" ? [] : [{ name: "row", from: "op" as const, call: { op: "dailyrecord.get" as const, input: { student: i.lms, day: i.day } } }]),
    { name: "decided", from: "store", fn: "sql_decisions_of_day", args: { student: i.student, ...decidedBetween(i.day) } },
    { name: "tests", from: "store", fn: "sql_tests_of_day", args: { student: i.student, day: i.day } },
    { name: "day_told", from: "store", fn: "sql_day_told", args: { student: i.student, day: i.day } },
    { name: "reminders", from: "store", fn: "sql_reminders_due", args: { students: [i.student], day: i.day } },
    { name: "calendar", from: "store", fn: "sql_calendar_days", args: { students: [i.student], from_on: i.day, until_on: addDays(i.day, 28) } },
    { name: "records_past", from: "store", fn: "sql_records_past", args: { student: i.student, before_day: i.day } },
    // `day + 29` reads saved records on or after `day` for R93 without taking slots from `records_past`.
    { name: "records_after", from: "store", fn: "sql_records_past", args: { student: i.student, before_day: addDays(i.day, 29) }, may_fail: true },
    // `day - 29` makes `sql_days_ahead` list the 28 days before `day` (R93).
    { name: "days_before", from: "store", fn: "sql_days_ahead", args: { student: i.student, today: addDays(i.day, -29) }, may_fail: true },
    { name: "hw_past", from: "store", fn: "sql_homework_past", args: { student: i.student }, may_fail: true },
    { name: "hw_0", from: "object_of", type: "homework", key: (fs: Read) => pastHwKey(fs, 0), may_fail: true },
    { name: "hwc_0_0", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hw_0", "check"), may_fail: true },
    { name: "hwc_0_1", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hwc_0_0", "corrects"), may_fail: true },
    { name: "hwc_0_2", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hwc_0_1", "corrects"), may_fail: true },
    { name: "hw_1", from: "object_of", type: "homework", key: (fs: Read) => pastHwKey(fs, 1), may_fail: true },
    { name: "hwc_1_0", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hw_1", "check"), may_fail: true },
    { name: "hwc_1_1", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hwc_1_0", "corrects"), may_fail: true },
    { name: "hwc_1_2", from: "object_of", type: "homework_check", key: (fs: Read) => refPropKey(fs, "hwc_1_1", "corrects"), may_fail: true },
    // An own check of the day outside the two newest homeworks still needs its `corrects` chain (R93 case h).
    { name: "own_0", from: "object_of", type: "homework_check", key: (fs: Read) => ownCheckKey(fs), may_fail: true },
    { name: "own_1", from: "object_of", type: "homework_check", key: (fs: Read) => nextUnlessSeen(fs, "own_0", "corrects", HW_CHECK_FACTS), may_fail: true },
    { name: "own_2", from: "object_of", type: "homework_check", key: (fs: Read) => nextUnlessSeen(fs, "own_1", "corrects", HW_CHECK_FACTS), may_fail: true },
    ...(i.lms === "" ? [] : [{
      name: "proposal", from: "op" as const,
      files: (fs: Read) => { const p = proposalFiles(i, fs), out: Record<string, string> = { "notes.txt": p.notes }; if (p.memory) out["memory.json"] = p.memory; return out; },
      // Without `out`: it prints the whole draft, each line with what it rests on, and a proposal that wrote no file is never applied.
      call: (fs: Read) => {
        const row = rowAnswer.safeParse(fs["row"]);
        if (!row.success || rowOf(row.data, i.day).is !== "row") return null;
        const p = proposalFiles(i, fs);
        return { op: "dailyrecord.draft" as const, input: { student: i.lms, day: i.day, notes: `${dir}/notes.txt`, ...(p.memory ? { memory: `${dir}/memory.json` } : {}) }, once: true as const };
      },
    }]),
    // The writing rules are checked for every text that stands there, by a reading of our own file that asks no other side (R27).
    {
      name: "check", from: "op" as const,
      files: (fs: Read) => {
        const stored = recordContent(objectOf(recordShape).safeParse(fs["record"] ?? null).data?.props ?? {});
        return { "fields.json": JSON.stringify({ progress: dashed(e.progress ?? stored["progress"] ?? ""), homework: dashed(e.homework ?? stored["homework"] ?? ""), lessonMemo: dashed(e.lessonMemo ?? stored["lessonMemo"] ?? "") }) };
      },
      call: (fs: Read) => {
        const stored = recordContent(objectOf(recordShape).safeParse(fs["record"] ?? null).data?.props ?? {});
        return TEXTS.some((t) => (e[t] ?? stored[t] ?? "") !== "") ? { op: "dailyrecord.check" as const, input: { file: `${dir}/fields.json` }, once: true as const } : null;
      },
    },
  ],
  derive: (i, f, { not_told, given_back, taken_notices, taken_clinics: _tc, notice_lines, touched, ...e }) => {
    const refused = f.row && "refused" in f.row ? String(f.row.refused) : "";
    const row = rowOf(refused ? { records: [] } : f.row ?? { records: [] }, i.day), rests = behind(f.decided, [], not_told ?? []);
    const composed = composeRecord(i, f);
    const stored = recordContent(f.record?.props ?? {});
    const own = ownFields(f.record?.props ?? {}).flatMap((n) => RECORD_FIELDS[(RECORD_OWN as readonly string[]).indexOf(n)] ?? []);
    const isHis = (field: RecordField): boolean => Boolean(touched?.includes(field) || (own.includes(field) && !given_back?.includes(field)));
    const proposalByKey = new Map(composed.proposalLines.map((l) => [l.key, l.text]));
    // An edit shows at once; before [Save] the page sends it as write_record, or the press is a question.
    const c = { ...stored, ...Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined).map(([k, v]) => [k, (TEXTS as readonly string[]).includes(k) ? dashed(v as string) : v])) } as Content;
    // Untouched fields always show the text of the present draft, never a stale stored line or copied edit (R25).
    if (f.day_told !== undefined) {
      for (const field of TEXTS) {
        if (!isHis(field) && e[field] === undefined) c[field] = dashed(proposalByKey.get(field) ?? "");
      }
      if (!isHis("attendance") && e.attendance === undefined) {
        const val = proposalByKey.get("code:attendance");
        if (val && codeIsSet(val)) c.attendance = val as never;
        else delete c.attendance;
      }
    }
    // The page never clears a code on the LMS: an emptied field is left out so the LMS keeps what it has (R35).
    const codeFields = ["dailyTestAssessment", "previousHomeworkAssessment"] as const;
    const rowCode = (field: (typeof codeFields)[number]): string => (codeIsSet(row.values[field]) ? row.values[field]! : "");
    const recounted: Line[] = [];
    const setCode = (field: (typeof codeFields)[number]): void => {
      const edit = e[field], rowVal = rowCode(field);
      if (edit === "" || edit === "-1") { delete c[field]; return; }
      if (edit !== undefined) return;
      if (isHis(field)) {
        if (!codeIsSet(stored[field])) delete c[field];
        return;
      }
      const draft = f.day_told === undefined ? "" : field === "dailyTestAssessment"
        ? (composed.draftSources !== null ? composed.dailyTest : "")
        : (proposalByKey.get("code:previousHomeworkAssessment") ?? "");
      if (codeIsSet(draft) && !(field === "dailyTestAssessment" && draft === "0" && rowVal !== "" && rowVal !== "0")) c[field] = draft;
      else delete c[field];
      const kept = stored.dailyTestAssessment;
      if (field === "dailyTestAssessment" && f.day_told !== undefined && composed.draftSources !== null && kept !== undefined && (c.dailyTestAssessment ?? "") !== kept) {
        recounted.push({ key: "code:dailyTestAssessment", text: c.dailyTestAssessment ?? "" });
      }
    };
    for (const field of codeFields) setCode(field);
    const codes_on_lms: CodeOnLms[] = codeFields.flatMap((field) => {
      const on_lms = rowCode(field);
      if (on_lms === "") return [];
      const text = c[field];
      return [{ field, on_lms, this_save: text === undefined ? "stays" : "writes", text: text ?? "" }];
    });
    const now: Readonly<Record<string, string | undefined>> = c;
    const toKeep = RECORD_FIELDS.filter((k) => now[k] !== stored[k]).map((k) => ({ key: k, text: now[k] ?? "" }));

    // The tests whose result this text tells: by the sources of its lines, and by what a line says (R48).
    const told = (texts: readonly string[], code?: string): string[] => {
      const there = texts.flatMap((t) => t.split("\n"));
      const bySource = composed.scoreLines.filter((l) => there.includes(dashed(l.line))).flatMap((l) => l.tests);
      return [...new Set([...bySource, ...namesResult({ texts, daily_test: code }, composed.namedTests)])];
    };
    const unmarkedKeys = new Set(composed.namedTests.filter((t) => t.unmarked).map((t) => t.key));
    const named = told([c.progress, c.homework, c.lessonMemo], c.dailyTestAssessment);
    // Only a test with an unmarked written answer whose score/result this text names stops the record (R27).
    const stopsFor = named.filter((k) => unmarkedKeys.has(k));
    const unmarked: Line[] = stopsFor.length === 0 ? [] : [
      ...TEXTS.flatMap((field) => c[field].split("\n").flatMap((line, n) => (told([line]).some((k) => unmarkedKeys.has(k)) ? [{ key: `${field}:${n}`, text: line }] : []))),
      ...(told([], c.dailyTestAssessment).some((k) => unmarkedKeys.has(k)) ? [{ key: "code:dailyTestAssessment", text: c.dailyTestAssessment! }] : []),
    ];
    const tested = new Set((f.tests ?? []).map((t) => t.key));
    const sittings = named.filter((k) => tested.has(k) || unmarkedKeys.has(k));

    const checkFailed = Boolean(f.check && (f.check.refused === "dailyrecord_rules_failed" || (f.check.errors ?? 0) > 0));
    const ruleIssues: Beside["ruleIssues"] = [];
    const broken = (field: string): Beside["ruleIssues"][number]["lines"] => {
      let one = ruleIssues.find((x) => x.field === field);
      if (!one) ruleIssues.push(one = { field, lines: [] });
      return one.lines;
    };
    // No rule name, message or line number stands on the screen (R11): the heading names the field, and his own line is shown.
    for (const [idx, v] of (f.check?.violations ?? []).filter((x) => x.severity === "error" || x.severity === undefined).entries()) {
      const field = TEXTS.find((t) => t === v.field), line = field && v.line !== undefined ? c[field].split("\n")[v.line - 1] : undefined;
      const lines = broken(field ?? "text");
      if (line) lines.push({ key: `${field}:${idx}`, text: line, mark: "warn" });
    }
    if (checkFailed && ruleIssues.length === 0) broken("text");

    // A notice is never found by its text: it goes by what he took, and only the pupil's own is closed by his record (R62).
    // It counts as told only while each of its lines stands in the memo that is saved (R84); one that lost a line comes again.
    const notices = (f.reminders ?? []).filter((r) => r.kind === "parent_notice"), memo = new Set(linesOf(c.lessonMemo));
    const said = taken_notices
      ? Object.fromEntries(taken_notices.map((k) => [k, notice_lines?.[k] ?? linesOf(composed.notices.find((n) => n.key === k)?.text ?? notices.find((r) => r.key === k)?.text ?? "")]))
      : toldBefore(f.record?.props["told_notices"]);
    const standing = Object.entries(said).filter(([, l]) => l.length > 0 && l.every((x) => memo.has(x)));
    const taken = notices.filter((r) => r.student === i.student && standing.some(([k]) => k === r.key)).map((r) => r.key);

    return {
      subject: i.student, student: i.student, thing: "", day: i.day, recipient: "lms:record", content: c, base: row.base, decisions: rests.decisions, sittings,
      stops: [
        ...(refused ? [Object.hasOwn(WORDS, refused) ? refused : "read_failed"] : []),
        ...(TEXTS.every((t) => c[t] === "") ? ["text_empty"] : []),
        ...(TEXTS.some((t) => textWidth(c[t]) > TEXT_LIMIT) ? ["text_too_long"] : []),
        // The LMS has no earlier lesson to grade on a first day and refuses the whole record.
        ...(i.first_day && codeIsSet(c.previousHomeworkAssessment) ? ["first_day_has_no_homework_grade"] : []),
        ...(row.is === "forbidden" ? ["record_of_other_teacher"] : []),
        ...(stopsFor.length > 0 ? ["score_not_marked"] : []),
        ...(checkFailed ? ["dailyrecord_rules_failed"] : []),
        ...rests.stops,
      ],
      beside: {
        noNumber: i.lms === "",
        paleClinics: composed.unmarkedClinics,
        paleCarryover: composed.carryover,
        carryoverDay: composed.carryoverDay,
        maybeTold: composed.maybeTold,
        toKeep,
        own: own.map((k) => ({ key: k, text: "" })),
        told: standing.map(([key, l]) => ({ key, text: l.join("\n") })),
        plates: f.decided.map((d) => ({ key: d.key, object: d.object, label: d.label })),
        paleNotices: composed.notices,
        proposalLines: composed.proposalLines,
        recounted, codes_on_lms, unmarked, taken,
        ruleIssues,
        evidence: composed.evidence,
        lastRecord: composed.lastRecord,
        lastAttendance: composed.lastAttendance,
      } satisfies Beside,
    };
  },
  effects: [{
    kind: "daily_record", rule: EFFECT_RULES.daily_record, content,
    files: (e) => ({ "notes.txt": notes(e.content) }),
    prepare: (e) => [{ op: "dailyrecord.get", input: { student: e.lms, day: e.day } }, 
      // Without a row of his there is nothing to plan on.
      (a) => (rowOf(a[0], e.day).is === "row" ? { op: "dailyrecord.draft", input: { student: e.lms, day: e.day, notes: `${e.dir}/notes.txt`, out: `${e.dir}/plan.json` } } : null)],
    found: (answers, e) => {
      const row = rowOf(answers[0], e.day);
      if (row.is === "no_row") return { is: "no_row" };
      if (row.is === "forbidden") return { is: "stop", code: "record_of_other_teacher" };
      const plan = fresh.safeParse(answers[1]);
      if (!plan.success) return { is: "stop", code: "read_failed" };
      if (plan.data.refusals.length || plan.data.validators.errors) return { is: "stop", code: whyRefused(plan.data.refusals) };
      const changed = plan.data.diff.filter((d) => d.changed);
      // edu-ops proposes codes of its own; a field that he did not approve, or not so, never goes out.
      if (changed.some((d) => (d.after ?? "").trim() !== (e.content[d.field as RecordField] ?? "").trim())) return { is: "stop", code: "plan_differs", there: row.base };
      if (changed.length) {
        // The row as this plan would leave it. edu-ops leaves a text that the notes do not fill as it is (S/dailyrecord-g3.ts:787-790), so
        // one that he emptied cannot be saved there; an emptied attendance code is sent as `attendance = ` (S/dailyrecord-rules.ts:413).
        const after = { ...row.values, ...Object.fromEntries(changed.map((d) => [d.field, d.after ?? ""])) };
        return asApproved(after, e.content) ? planned(answers, row.base) : { is: "stop", code: "plan_differs", there: row.base };
      }
      // Nothing to change because the row holds just what he approved: an earlier press, never settled, had done it (R35).
      return holds(row.values, e.content) ? { is: "there", trace: { fields: texts(e.content).map(([f]) => f) } } : { is: "stop", code: "dailyrecord_no_change", there: row.base };
    },
    act: (e, approve) => ({ op: "dailyrecord.apply", input: { plan: `${e.dir}/plan.json`, approve } }),
    gave: (a) => ({ fields: (z.looseObject({ fields: z.array(z.looseObject({ field: z.string() })) }).safeParse(a).data?.fields ?? []).map((f) => f.field) }),
    look: (e) => (e.plan ? [{ op: "dailyrecord.reconcile", input: { plan: `${e.plan}/plan.json` } }] : [{ op: "dailyrecord.get", input: { student: e.lms, day: e.day } }]),
    looked,
    // Only `unsettled` stays open in the ledger; every other outcome closes its attempt (S/dailyrecord-g3.ts:1574-1581). Without the plan
    // there is no reading of the ledger (S/cli.ts, `dailyrecord reconcile --plan`), so nobody knows what it holds.
    tell: (seen, happened, e) => {
      const open = dataOf(seen, 0, settled)?.fields.filter((f) => f.outcome === "unsettled");
      if (!open || open.some((f) => !f.resolutionSha256)) return null;
      return open.map((f) => ({ op: "dailyrecord.resolve", input: { plan: `${e.plan}/plan.json`, field: f.field, saved: happened, approve: f.resolutionSha256 } }));
    },
  }],
  view: (d, size) => {
    const extra = besideOf(d);
    const under = (state: string): string => (EVIDENCE.includes(state) ? state : "other");
    const last = extra?.lastAttendance === "L" ? "_late" : extra?.lastAttendance === "N" ? "_absent" : "";
    const blocks: ViewBlock[] = [
      ...(extra?.noNumber ? [text("daily_record.waits_for_number", "")] : []),
      // What the page keeps by itself, before he reads on; it is no part of what he approves.
      ...listBlock("daily_record.recounted", extra?.recounted ?? []),
      // First, in one line and also when they are empty: a code that nobody set is as easily missed as a wrong one.
      text("record_codes", inLine(d.content.attendance, d.content.dailyTestAssessment, d.content.previousHomeworkAssessment)),
      ...TEXTS.map((f) => ({ is: "edit" as const, word: f, field: f, text: d.content[f], limit: TEXT_LIMIT, counts: "width" as const })),
      ...listBlock("daily_record.pale_carryover", extra?.paleCarryover ?? []),
      ...listBlock("daily_record.pale_clinics", extra?.paleClinics ?? []),
      ...listBlock("daily_record.pale_notices", extra?.paleNotices ?? []),
      ...listBlock("daily_record.proposal_lines", extra?.proposalLines ?? []),
      ...listBlock("daily_record.unmarked_lines", extra?.unmarked ?? []),
      ...listBlock("daily_record.maybe_told", extra?.maybeTold ?? []),
      ...(extra?.ruleIssues ?? []).map((x) => ({ is: "list" as const, word: `daily_record.breaks.${x.field}`, lines: x.lines })),
      ...EVIDENCE.flatMap((state) => listBlock(`daily_record.evidence.${state}`, (extra?.evidence ?? []).filter((x) => under(x.state) === state))),
      ...(extra?.lastRecord ? [text(`daily_record.last_record${last}`, extra.lastRecord)] : []),
      ...(d.base ? [compare("row_on_lms", canonical(d.content), d.base)] : []),
      // The line of evidence says what the decision is on.
      ...decisionList(d.decisions).map((b) => (b.is === "list" ? { ...b, lines: b.lines.map((l) => ({ ...l, text: extra?.plates.find((x) => x.key === l.key)?.label ?? "" })) } : b)),
      // For the page alone: what "Save" keeps first, and every reason that stops it, not only the one the button says.
      ...listBlock("daily_record.to_keep", extra?.toKeep ?? []),
      ...listBlock("daily_record.own", extra?.own ?? []),
      ...listBlock("daily_record.told", extra?.told ?? []),
      ...listBlock("daily_record.plates", (extra?.plates ?? []).filter((x) => x.object !== "").map((x) => ({ key: x.key, text: x.object }))),
      ...listBlock("daily_record.stops", d.stops.map((s) => ({ key: s, text: "" }))),
      toWhom(d.recipient),
    ];
    return show(size, "daily_record", blocks, [main("save", "approve_text", d.stops)]);
  },
  // The day that the pencilled lines under way come from, and what this save does to each code standing on the LMS.
  beside: (d) => ({ carryover_day: besideOf(d)?.carryoverDay ?? "", codes_on_lms: besideOf(d)?.codes_on_lms ?? [] }),
  besideShape: besideAnswer,
  press: (i, d, f) => {
    return {
      do: "approve_text", kind: "daily_record", subject: d.subject, student: i.student, day: d.day, recipient: d.recipient,
      content: d.content, base: d.base, decisions: d.decisions.filter((x) => x.told).map((x) => x.key), sittings: [...d.sittings],
      sees: [...(f.record ? [`lesson_record:${f.record.key}`] : []), ...(besideOf(d)?.taken ?? []).map((k) => `reminder:${k}`)],
    };
  },
  fixtures: {
    ok: base,
    refused: { ...base, input: { ...pupil, first_day: true }, edits: { previousHomeworkAssessment: "4", progress: "x".repeat(TEXT_LIMIT + 1) }, stops: ["text_too_long", "first_day_has_no_homework_grade"], ends: "refused" },
    drift: { ...base, ends: "refused" },
    unverified: { ...base, ends: "uncertain" },
  },
});
