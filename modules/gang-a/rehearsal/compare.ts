/**
 * Pure comparison functions for F1b, F4, F5, F6, and F7.
 * Zero I/O, zero clocks. Exact line comparison after trimming spaces at the ends; empty codes stay empty.
 */
import { isNonRecordField, type Decision, type DecisionField, type DecisionSource } from "./decisions.ts";
import type { PressResult } from "./presses.ts";

export type CountedField = "attendance" | "daily_test" | "previous_homework" | "progress" | "homework" | "memo";
export type MissCause = "no_press" | "no_source" | "refused" | "differs" | "extra";
export type Bucket = "own_words" | "from_record" | "by_code" | "memo_from_record" | "no_source";
export const TYPED_KINDS = [
  "corrections",
  "havruta",
  "certification",
  "review",
  "section_under_way",
  "other",
] as const;
export type TypedKind = (typeof TYPED_KINDS)[number];

/** Classifies a line that only typing gives (no press produces it) into one of the six `typed_by_kind` buckets. */
export function classifyTypedLine(line: string): TypedKind {
  const t = line.trim();
  if (/하브루타|havruta/i.test(t)) return "havruta";
  if (/인증|certification/i.test(t)) return "certification";
  if (/복습|review/i.test(t)) return "review";
  if (/오답|정정|수정|다시\s*풀|correction/i.test(t)) return "corrections";
  if (/진행\s*중|풀이\s*중|학습\s*중|하는\s*중|미완료|남음|남은|계속|이어서|in\s*progress|under\s*way|ongoing|halfway/i.test(t)) return "section_under_way";
  return "other";
}

export const COUNTED_FIELDS: readonly CountedField[] = [
  "attendance",
  "daily_test",
  "previous_homework",
  "progress",
  "homework",
  "memo",
];
export const CODE_FIELDS: readonly CountedField[] = ["attendance", "daily_test", "previous_homework"];
export const TEXT_FIELDS: readonly CountedField[] = ["progress", "homework", "memo"];
export const MISS_CAUSES: readonly MissCause[] = ["no_press", "no_source", "refused", "differs", "extra"];
const DRAFT_FIELDS = ["attendance", "dailyTestAssessment", "previousHomeworkAssessment", "progress", "homework", "lessonMemo"] as const;

export interface RecordFields {
  attendance: string;
  dailyTestAssessment: string;
  previousHomeworkAssessment: string;
  progress: string;
  homework: string;
  lessonMemo: string;
}

export interface AcceptedDiff {
  day: string;
  pupil: string;
  field: CountedField;
  line?: string;
  word_key: string;
}

export interface ClinicPrintEntry {
  day: string;
  pupil: string;
  kind?: string;
  title?: string;
  paper?: string;
}

/** Input decision shape accepted by `compareRecords` (supports raw `Decision` and legacy object values). */
export interface ComparableDecision {
  id: string;
  day: string;
  pupil: string;
  field: DecisionField;
  kind: string;
  value: unknown;
  source: DecisionSource;
  after_save: boolean;
}

export interface DayCompareInput {
  day: string;
  pupil: string;
  A: RecordFields;
  S: RecordFields;
  T: RecordFields;
  /** F1e point 1: set when `dailyrecord draft` for A failed; recorded in `by_cause` and forces `trial`. */
  draftErrorA?: string | undefined;
  /** F7: set when `dailyrecord draft` refused or returned an unread field; never treated as equal to A. */
  draftError?: string | undefined;
  /** F1f point 7: S fields whose saved value is not known (e.g. `previous_homework` when the prior row was not observed). */
  unknownSFields?: readonly CountedField[] | undefined;
  decisions: readonly (Decision | ComparableDecision)[];
  results: readonly PressResult[];
  typedFields?: ReadonlySet<string> | undefined;
  /** F8 / R23: whether the SCREEN's draft asked `dailyrecord draft` (NOT whether T asked). */
  askedDraft: boolean;
}

export interface Share {
  matched: number;
  total: number;
  percent: number | null;
}

export interface MissEntry {
  day: string;
  pupil: string;
  field: CountedField;
  cause: MissCause;
  bucket: Bucket;
  code?: string;
  expected?: string;
  actual?: string;
}

export interface TextDiff {
  day: string;
  pupil: string;
  field: CountedField;
  a: string;
  t: string;
  accepted?: string;
  code?: string;
}

export interface TextChange {
  day: string;
  pupil: string;
  field: CountedField;
  code?: string;
}

export interface ClinicCompare {
  chosen: number;
  matched_print: number;
  missing_print: number;
}

export interface TooManyFinding {
  day: string;
  pupil: string;
  field: CountedField;
  line: string;
}

export type WrongPupilOwnRule = "part_of_own_line" | "bracket_in_own_line";

export interface WrongPupilFinding {
  day: string;
  pupil: string;
  other_pupil: string;
  field: CountedField;
  line: string;
  rule?: WrongPupilOwnRule;
}

export interface ComparisonResult {
  pupil_days: number;
  decisions: Share;
  decisions_typed: Share;
  too_many: TooManyFinding[];
  wrong_pupil: WrongPupilFinding[];
  wrong_pupil_own: WrongPupilFinding[];
  saved_unknown: number;
  own_words: Share;
  from_record: Share;
  by_code: Share;
  memo_from_record: Share;
  by_day: Record<string, Share>;
  by_field: Record<CountedField, Share>;
  by_cause: Record<MissCause, number>;
  by_miss_code: Record<string, number>;
  typed_by_kind: Record<TypedKind, number>;
  no_source: number;
  by_code_count: number;
  not_resolved: number;
  draft_failures: number;
  texts_equal: number;
  texts_total: number;
  texts_compared: number;
  texts_left: number;
  texts_refused: number;
  texts_changed: number;
  text_diffs: TextDiff[];
  text_changes: TextChange[];
  drift: number;
  misses: MissEntry[];
  unrecorded_by_kind: Record<string, number>;
  outside_by_why: Record<string, number>;
  clinics: ClinicCompare;
}

/** An empty code (including LMS sentinel `-1`) stays empty and is never filled from the row (F4). */
export function emptyCode(v: string | undefined | null): string {
  if (v === undefined || v === null) return "";
  const t = v.trim();
  return t === "" || t === "-1" ? "" : t;
}

/** Splits text into non-empty lines with leading/trailing spaces cut (F4: letter-for-letter after trim). */
export function contentLines(text: string | undefined | null): string[] {
  if (!text) return [];
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
}

export function emptyRecord(): RecordFields {
  return {
    attendance: "",
    dailyTestAssessment: "",
    previousHomeworkAssessment: "",
    progress: "",
    homework: "",
    lessonMemo: "",
  };
}

export function recordFieldsFromStore(props: Readonly<Record<string, unknown>> | null | undefined): RecordFields {
  if (!props) return emptyRecord();
  const s = (k: string): string => (typeof props[k] === "string" ? (props[k] as string) : "");
  return {
    attendance: emptyCode(s("attendance")),
    dailyTestAssessment: emptyCode(s("daily_test")),
    previousHomeworkAssessment: emptyCode(s("previous_homework")),
    progress: s("progress"),
    homework: s("homework"),
    lessonMemo: s("lesson_memo"),
  };
}

/** Reads `RecordFields` from the `data` payload of `edu-ops dailyrecord get`. */
export function recordFieldsFromGet(data: unknown, day: string): RecordFields | null {
  if (typeof data !== "object" || data === null) return null;
  const records = (data as { records?: unknown }).records;
  if (!Array.isArray(records)) return null;
  const row = records.find((r): r is { recordStatus?: string; fields?: { field?: string; value?: string }[] } =>
    typeof r === "object" && r !== null && (r as { lessonDate?: unknown }).lessonDate === day,
  );
  if (!row || row.recordStatus === "no_record_on_date") return null;
  const out = emptyRecord();
  for (const f of row.fields ?? []) {
    const val = typeof f.value === "string" ? f.value : "";
    switch (f.field) {
      case "attendance": out.attendance = emptyCode(val); break;
      case "dailyTestAssessment": out.dailyTestAssessment = emptyCode(val); break;
      case "previousHomeworkAssessment": out.previousHomeworkAssessment = emptyCode(val); break;
      case "progress": out.progress = val; break;
      case "homework": out.homework = val; break;
      case "lessonMemo": out.lessonMemo = val; break;
      default: break;
    }
  }
  return out;
}

const safeReasonCode = (raw: unknown, fallback: string): string =>
  typeof raw === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(raw) ? raw : fallback;

/**
 * F7: builds T from `edu-ops dailyrecord draft` output: `before` with `changes` (`changed: true`) laid over it.
 * A refusal, validator error, or missing/unreadable field returns `{ ok: false, code }` and is never treated as equal.
 */
export function recordFieldsFromDraft(
  stdout: string,
  exit: number | null,
): { ok: true; fields: RecordFields } | { ok: false; code: string } {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    return { ok: false, code: "draft_unreadable" };
  }
  if (typeof env !== "object" || env === null) return { ok: false, code: "draft_unreadable" };
  const obj = env as { ok?: unknown; reasonCode?: unknown; data?: unknown };
  if (exit !== 0 || obj.ok !== true) {
    return { ok: false, code: safeReasonCode(obj.reasonCode, "draft_refused") };
  }
  const data = obj.data;
  if (typeof data !== "object" || data === null) return { ok: false, code: "draft_field_unread" };
  const d = data as { refusals?: unknown; validators?: { errors?: unknown }; diff?: unknown };
  if (Array.isArray(d.refusals) && d.refusals.length > 0) return { ok: false, code: "draft_refusals" };
  if (typeof d.validators?.errors === "number" && d.validators.errors > 0) return { ok: false, code: "dailyrecord_rules_failed" };
  if (!Array.isArray(d.diff)) return { ok: false, code: "draft_field_unread" };

  const out = emptyRecord();
  const seen = new Set<string>();
  for (const entry of d.diff) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as { field?: unknown; before?: unknown; after?: unknown; changed?: unknown };
    if (typeof e.field !== "string" || !(DRAFT_FIELDS as readonly string[]).includes(e.field)) continue;
    if (typeof e.before !== "string" || typeof e.after !== "string" || typeof e.changed !== "boolean") {
      return { ok: false, code: "draft_field_unread" };
    }
    const finalVal = e.changed ? e.after : e.before;
    seen.add(e.field);
    switch (e.field) {
      case "attendance": out.attendance = emptyCode(finalVal); break;
      case "dailyTestAssessment": out.dailyTestAssessment = emptyCode(finalVal); break;
      case "previousHomeworkAssessment": out.previousHomeworkAssessment = emptyCode(finalVal); break;
      case "progress": out.progress = finalVal; break;
      case "homework": out.homework = finalVal; break;
      case "lessonMemo": out.lessonMemo = finalVal; break;
    }
  }
  if (seen.size !== DRAFT_FIELDS.length) return { ok: false, code: "draft_field_unread" };
  return { ok: true, fields: out };
}

const propOf = (r: RecordFields, field: CountedField): string => {
  switch (field) {
    case "attendance": return r.attendance;
    case "daily_test": return r.dailyTestAssessment;
    case "previous_homework": return r.previousHomeworkAssessment;
    case "progress": return r.progress;
    case "homework": return r.homework;
    case "memo": return r.lessonMemo;
  }
};

const toShare = (matched: number, total: number): Share => ({
  matched,
  total,
  percent: total === 0 ? null : Math.round((matched / total) * 10000) / 100,
});

const isCodeField = (f: CountedField): boolean => f === "attendance" || f === "daily_test" || f === "previous_homework";

function linesOfValue(value: unknown): string[] {
  if (typeof value === "string") return contentLines(value);
  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    if (typeof obj["line"] === "string") return contentLines(obj["line"]);
    if (typeof obj["text"] === "string") return contentLines(obj["text"]);
  }
  return [];
}

function multisetCount(lines: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

function isAccepted(
  accepted: readonly AcceptedDiff[],
  day: string,
  pupil: string,
  field: CountedField,
  aVal: string,
  tVal: string,
): string | undefined {
  for (const entry of accepted) {
    if (entry.day !== day || entry.pupil !== pupil || entry.field !== field) continue;
    if (entry.line === undefined) return entry.word_key;
    const tLines = contentLines(tVal);
    const aLines = contentLines(aVal);
    const line = entry.line.trim();
    if (tLines.includes(line) || aLines.includes(line)) return entry.word_key;
  }
  return undefined;
}

const BEFORE_CLAUSE_RE = /(?:^|[·,;>])\s*$/;
const AFTER_CLAUSE_RE = /^\s*(?:$|[,;])/;

function normalizeOwnLine(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("- ")) s = s.slice(2).trim();
  if (s.endsWith(".")) s = s.slice(0, -1).trim();
  return s;
}

function isBoundedPart(hay: string, needle: string): boolean {
  if (needle === "") return false;
  let from = 0;
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from);
    if (idx < 0) return false;
    const end = idx + needle.length;
    if (BEFORE_CLAUSE_RE.test(hay.slice(0, idx)) && AFTER_CLAUSE_RE.test(hay.slice(end))) return true;
    from = idx + 1;
  }
  return false;
}

const REFUSED_DRAFT_ERRORS = new Set(["dailyrecord_rules_failed", "draft_refusals"]);
const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/gu;

function isLongEnoughOwnPart(needle: string): boolean {
  const words = needle.split(/\s+/).filter(Boolean).length;
  if (words < 3) return false;
  const alnum = needle.match(LETTER_OR_DIGIT_RE)?.length ?? 0;
  return alnum >= 8;
}

function topLevelParenSpans(s: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === ")" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        spans.push({ start, end: i + 1 });
        start = -1;
      }
    }
  }
  return spans;
}

function removeSpans(s: string, spans: readonly { start: number; end: number }[], mask: number): string {
  let out = "";
  let cursor = 0;
  for (let i = 0; i < spans.length; i++) {
    if ((mask & (1 << i)) === 0) continue;
    const sp = spans[i]!;
    out += s.slice(cursor, sp.start);
    cursor = sp.end;
  }
  out += s.slice(cursor);
  return out;
}

const UNIT_PAREN_RE = /^\(\d+\s*(?:분|시간|점|문항|쪽|회)\)$/;

function equalsWithoutParens(hay: string, needle: string): boolean {
  const spans = topLevelParenSpans(hay).filter((sp) => UNIT_PAREN_RE.test(hay.slice(sp.start, sp.end)));
  if (spans.length === 0 || spans.length > 6) return false;
  const total = 1 << spans.length;
  for (let mask = 1; mask < total; mask++) {
    if (removeSpans(hay, spans, mask).trim() === needle) return true;
  }
  return false;
}

export function compareRecords(input: {
  days: readonly DayCompareInput[];
  accepted?: readonly AcceptedDiff[];
  clinicPrints?: readonly ClinicPrintEntry[];
}): ComparisonResult {
  const accepted = input.accepted ?? [];
  const clinicPrints = input.clinicPrints ?? [];

  let totalMatched = 0;
  let totalCount = 0;
  let typedMatched = 0;
  let typedTotal = 0;
  let savedUnknown = 0;
  const tooMany: TooManyFinding[] = [];
  const wrongPupil: WrongPupilFinding[] = [];
  const wrongPupilOwn: WrongPupilFinding[] = [];

  // Index each day/field's S lines by pupil so extra lines of A can be checked against other pupils of that day.
  const sLinesByDayField = new Map<string, Map<string, Set<string>>>();
  for (const item of input.days) {
    const unknownSet = new Set(item.unknownSFields ?? []);
    for (const field of TEXT_FIELDS) {
      if (unknownSet.has(field)) continue;
      const lines = new Set(contentLines(propOf(item.S, field)));
      if (lines.size === 0) continue;
      const dfKey = `${item.day}|${field}`;
      const byPupil = sLinesByDayField.get(dfKey) ?? new Map<string, Set<string>>();
      byPupil.set(item.pupil, lines);
      sLinesByDayField.set(dfKey, byPupil);
    }
  }
  const findOtherPupilWithLine = (day: string, pupil: string, field: CountedField, line: string): string | undefined => {
    const byPupil = sLinesByDayField.get(`${day}|${field}`);
    if (!byPupil) return undefined;
    for (const [other, lines] of byPupil) {
      if (other !== pupil && lines.has(line)) return other;
    }
    return undefined;
  };
  const ownRuleFor = (day: string, pupil: string, field: CountedField, line: string, aCount: ReadonlyMap<string, number>, usedOwnLines: Set<string>): WrongPupilOwnRule | undefined => {
    const ownLines = sLinesByDayField.get(`${day}|${field}`)?.get(pupil);
    if (!ownLines || ownLines.size === 0) return undefined;
    // A line that another pupil saved and the screen does not show for him has moved: no excuse.
    if (input.days.some((o) => o.day === day && o.pupil !== pupil
      && sLinesByDayField.get(`${day}|${field}`)?.get(o.pupil)?.has(line)
      && !contentLines(propOf(o.A, field)).includes(line))) return undefined;
    const needle = normalizeOwnLine(line);
    if (needle === "") return undefined;
    for (const raw of ownLines) {
      if (aCount.has(raw) || usedOwnLines.has(raw)) continue;
      const hay = normalizeOwnLine(raw);
      if (hay === "") continue;
      if (equalsWithoutParens(hay, needle)) {
        usedOwnLines.add(raw);
        return "bracket_in_own_line";
      }
    }
    if (!isLongEnoughOwnPart(needle)) return undefined;
    for (const raw of ownLines) {
      if (aCount.has(raw) || usedOwnLines.has(raw)) continue;
      const hay = normalizeOwnLine(raw);
      if (hay === "") continue;
      if (isBoundedPart(hay, needle)) {
        usedOwnLines.add(raw);
        return "part_of_own_line";
      }
    }
    return undefined;
  };
  const bucketTotals: Record<Bucket, { m: number; n: number }> = {
    own_words: { m: 0, n: 0 },
    from_record: { m: 0, n: 0 },
    by_code: { m: 0, n: 0 },
    memo_from_record: { m: 0, n: 0 },
    no_source: { m: 0, n: 0 },
  };
  const dayTotals = new Map<string, { m: number; n: number }>();
  const fieldTotals: Record<CountedField, { m: number; n: number }> = {
    attendance: { m: 0, n: 0 },
    daily_test: { m: 0, n: 0 },
    previous_homework: { m: 0, n: 0 },
    progress: { m: 0, n: 0 },
    homework: { m: 0, n: 0 },
    memo: { m: 0, n: 0 },
  };
  const byCause: Record<MissCause, number> = {
    no_press: 0,
    no_source: 0,
    refused: 0,
    differs: 0,
    extra: 0,
  };
  const typedByKind: Record<TypedKind, number> = {
    corrections: 0,
    havruta: 0,
    certification: 0,
    review: 0,
    section_under_way: 0,
    other: 0,
  };
  const byMissCode: Record<string, number> = {};
  const bumpMissCode = (cause: MissCause, code: string | undefined): void => {
    if (!code || !/^[a-z0-9_]+$/.test(code)) return;
    const key = `${cause}.${code}`;
    byMissCode[key] = (byMissCode[key] ?? 0) + 1;
  };
  const misses: MissEntry[] = [];
  const textDiffs: TextDiff[] = [];
  let textsEqual = 0;
  let textsCompared = 0;
  let textsLeft = 0;
  let textsRefused = 0;
  let textsChanged = 0;
  const textChanges: TextChange[] = [];
  let drift = 0;
  let notResolved = 0;
  let draftFailures = 0;
  const unrecordedByKind: Record<string, number> = {};
  const outsideByWhy: Record<string, number> = {};
  let clinicsChosen = 0;
  let clinicsMatched = 0;

  const bump = (day: string, field: CountedField, bucket: Bucket, matched: boolean): void => {
    totalCount++;
    if (matched) totalMatched++;
    bucketTotals[bucket].n++;
    if (matched) bucketTotals[bucket].m++;
    const dt = dayTotals.get(day) ?? { m: 0, n: 0 };
    dt.n++;
    if (matched) dt.m++;
    dayTotals.set(day, dt);
    fieldTotals[field].n++;
    if (matched) fieldTotals[field].m++;
  };

  for (const item of input.days) {
    const { day, pupil, A, S, T, decisions, results, typedFields, draftError, draftErrorA } = item;
    if (draftErrorA) {
      draftFailures++;
      byCause.refused++;
      const normalized = draftErrorA.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "draft_failed";
      bumpMissCode("refused", normalized);
    }
    const resultsById = new Map<string, PressResult[]>();
    for (const r of results) {
      if (r.code === "not_resolved") notResolved++;
      if (r.outcome === "outside") {
        unrecordedByKind["outside"] = (unrecordedByKind["outside"] ?? 0) + 1;
        const why = r.code ?? "outside";
        outsideByWhy[why] = (outsideByWhy[why] ?? 0) + 1;
        continue;
      }
      const arr = resultsById.get(r.id) ?? [];
      arr.push(r);
      resultsById.set(r.id, arr);
    }

    // F1b: a D counts as pressed only when ALL of its non-reminder press R lines were taken (`kept`).
    const allTakenById = new Map<string, boolean>();
    const firstNotTakenById = new Map<string, PressResult>();
    for (const [id, rs] of resultsById) {
      const recordRs = rs.filter((r) => r.kind !== "reminder");
      const bad = recordRs.find((r) => r.outcome !== "kept");
      if (bad) {
        allTakenById.set(id, false);
        firstNotTakenById.set(id, bad);
      } else if (recordRs.length > 0) {
        allTakenById.set(id, true);
      }
    }

    // F6: reminder presses always stay outside the 95% regardless of D.field.
    const reminderResults = results.filter((r) => r.kind === "reminder" && r.outcome !== "outside");
    if (reminderResults.length > 0) {
      unrecordedByKind["reminder"] = (unrecordedByKind["reminder"] ?? 0) + reminderResults.length;
    }

    // F6: non-record decisions (`other`, `none`) stay outside the 95%, listed by kind; clinics compared with print ledger.
    for (const d of decisions) {
      if (!isNonRecordField(d.field)) continue;
      const rs = resultsById.get(d.id) ?? [];
      if (rs.length > 0) {
        for (const r of rs) {
          if (r.kind === "reminder") continue;
          unrecordedByKind[r.kind] = (unrecordedByKind[r.kind] ?? 0) + 1;
          if (r.kind === "clinic_chosen") {
            clinicsChosen++;
            const obj = typeof r.value === "object" && r.value !== null ? (r.value as Record<string, unknown>) : {};
            const title = typeof obj["title"] === "string" ? obj["title"].trim() : "";
            const paper = typeof obj["paper"] === "string" ? obj["paper"].trim() : "";
            const matchedPrint = clinicPrints.some((p) => {
              if (p.day !== day || p.pupil !== pupil) return false;
              if (paper && p.paper === paper) return true;
              if (title && p.title?.trim() === title) return true;
              return false;
            });
            if (matchedPrint) clinicsMatched++;
          }
        }
      } else if (!results.some((r) => r.id === d.id && r.outcome === "outside")) {
        unrecordedByKind[d.kind] = (unrecordedByKind[d.kind] ?? 0) + 1;
        if (d.kind === "clinic_chosen") {
          clinicsChosen++;
          const obj = typeof d.value === "object" && d.value !== null ? (d.value as Record<string, unknown>) : {};
          const title = typeof obj["title"] === "string" ? obj["title"].trim() : "";
          const paper = typeof obj["paper"] === "string" ? obj["paper"].trim() : "";
          const matchedPrint = clinicPrints.some((p) => {
            if (p.day !== day || p.pupil !== pupil) return false;
            if (paper && p.paper === paper) return true;
            if (title && p.title?.trim() === title) return true;
            return false;
          });
          if (matchedPrint) clinicsMatched++;
        }
      }
    }

    // F4 & F5: codes and text lines.
    const unknownSet = new Set(item.unknownSFields ?? []);
    for (const field of COUNTED_FIELDS) {
      const ds = decisions.filter((d) => {
        if (d.field !== field) return false;
        const dRs = resultsById.get(d.id) ?? [];
        // F6: a decision resolved only to `reminder` stays outside the 95%.
        return !(dRs.length > 0 && dRs.every((r) => r.kind === "reminder"));
      });
      const rs = ds.flatMap((d) => (resultsById.get(d.id) ?? []).filter((r) => r.kind !== "reminder"));

      // F1f point 7: an unknown S field leaves both sides of the share and counts as `saved_unknown`.
      if (unknownSet.has(field)) {
        const hasLine = isCodeField(field)
          ? ds.length > 0 || emptyCode(propOf(A, field)) !== ""
          : ds.length > 0 || contentLines(propOf(A, field)).length > 0;
        if (hasLine) savedUnknown++;
        continue;
      }

      if (isCodeField(field)) {
        const aVal = emptyCode(propOf(A, field));
        const sVal = emptyCode(propOf(S, field));
        const hasDecision = ds.length > 0;
        const notTaken = rs.find((r) => r.outcome !== "kept");
        if (aVal === "" && sVal === "" && !notTaken) continue;

        const fromRecord = hasDecision && ds.every((d) => d.source === "from_record");
        const bucket: Bucket = !hasDecision ? (aVal !== "" ? "by_code" : "no_source") : fromRecord ? "from_record" : "own_words";
        const noPress = notTaken?.outcome === "no_press" ? notTaken : rs.find((r) => r.outcome === "no_press");
        const refused = notTaken && notTaken.outcome !== "no_press" ? notTaken : rs.find((r) => r.outcome === "refused" || r.outcome === "question" || r.outcome === "aside" || r.outcome === "not_kept");

        if (aVal === sVal && !notTaken) {
          bump(day, field, bucket, true);
        } else {
          let cause: MissCause;
          let code: string | undefined;
          if (!hasDecision) cause = sVal === "" ? "extra" : "no_source";
          else if (noPress) { cause = "no_press"; code = noPress.code; }
          else if (refused) { cause = "refused"; code = refused.code; }
          else if (sVal === "") cause = "extra";
          else cause = "differs";
          byCause[cause]++;
          if (cause === "extra" && aVal !== "") tooMany.push({ day, pupil, field, line: aVal });
          bumpMissCode(cause, code);
          bump(day, field, bucket, false);
          misses.push({ day, pupil, field, cause, bucket, ...(code !== undefined ? { code } : {}), expected: sVal, actual: aVal });
        }
      } else {
        const aLines = contentLines(propOf(A, field));
        const sLines = contentLines(propOf(S, field));
        const aCount = multisetCount(aLines);
        const sCount = multisetCount(sLines);
        const distinct = new Set([...aCount.keys(), ...sCount.keys()]);
        const usedOwnLines = new Set<string>();

        const lineDecisions = new Map<string, { d: Decision | ComparableDecision; r: PressResult | undefined }[]>();
        for (const d of ds) {
          const dResults = resultsById.get(d.id) ?? [];
          let addedFromR = false;
          for (const r of dResults) {
            const lines = linesOfValue(r.value);
            if (lines.length > 0) addedFromR = true;
            for (const l of lines) {
              const arr = lineDecisions.get(l) ?? [];
              arr.push({ d, r });
              lineDecisions.set(l, arr);
            }
          }
          if (!addedFromR) {
            const dLines = linesOfValue(d.value);
            const fallbackR = firstNotTakenById.get(d.id) ?? dResults[0];
            for (const l of dLines) {
              const arr = lineDecisions.get(l) ?? [];
              arr.push({ d, r: fallbackR });
              lineDecisions.set(l, arr);
            }
          }
        }
        const typedOnlyProgressOrHw = (field === "progress" || field === "homework") && Boolean(typedFields?.has(field));

        for (const line of distinct) {
          const nA = aCount.get(line) ?? 0;
          const nS = sCount.get(line) ?? 0;
          const matches = Math.min(nA, nS);
          const missing = Math.max(0, nS - nA);
          const extra = Math.max(0, nA - nS);

          const matchedDecs = lineDecisions.get(line) ?? [];
          const hasDec = matchedDecs.length > 0;
          const isFromRecord = hasDec && matchedDecs.every((x) => x.d.source === "from_record");
          const hasPressedDec = matchedDecs.some((x) =>
            x.r !== undefined &&
            x.r.outcome === "kept" &&
            x.r.kind !== "progress_text" &&
            x.r.kind !== "homework_text" &&
            x.d.kind !== "progress_text" &&
            x.d.kind !== "homework_text",
          );
          const isNoPressTyped =
            (field === "progress" || field === "homework") &&
            (matchedDecs.some((x) => x.r?.outcome === "no_press" || x.r?.kind === "progress_text" || x.r?.kind === "homework_text" || x.d.kind === "progress_text" || x.d.kind === "homework_text") ||
              (typedOnlyProgressOrHw && !hasPressedDec));
          const anyDNotTaken = matchedDecs.find((x) => allTakenById.get(x.d.id) === false);
          const badR = anyDNotTaken ? (firstNotTakenById.get(anyDNotTaken.d.id) ?? anyDNotTaken.r) : undefined;

          const bucketFor = (inA: boolean): Bucket => {
            if (!hasDec) return inA ? "by_code" : "no_source";
            if (isFromRecord) return field === "memo" ? "memo_from_record" : "from_record";
            return "own_words";
          };

          for (let i = 0; i < matches; i++) {
            const bucket = bucketFor(true);
            if (isNoPressTyped) {
              // F5: progress or homework line satisfied only as typed text is a miss (`no_press`) in `decisions` and reported in `decisions_typed`.
              typedMatched++;
              typedTotal++;
              byCause.no_press++;
              typedByKind[classifyTypedLine(line)]++;
              bumpMissCode("no_press", "typed_text_not_a_press");
              bump(day, field, bucket, false);
              misses.push({ day, pupil, field, cause: "no_press", bucket, code: "typed_text_not_a_press", expected: line, actual: line });
            } else if (badR) {
              const cause: MissCause = badR.outcome === "no_press" ? "no_press" : "refused";
              byCause[cause]++;
              if (cause === "no_press" && badR.code === "typed_text_not_a_press") typedByKind[classifyTypedLine(line)]++;
              bumpMissCode(cause, badR.code);
              bump(day, field, bucket, false);
              misses.push({ day, pupil, field, cause, bucket, ...(badR.code !== undefined ? { code: badR.code } : {}), expected: line, actual: line });
            } else {
              bump(day, field, bucket, true);
            }
          }
          for (let i = 0; i < missing; i++) {
            const bucket = bucketFor(false);
            const refused = badR && badR.outcome !== "no_press" ? badR : matchedDecs.find((x) => x.r && (x.r.outcome === "refused" || x.r.outcome === "question" || x.r.outcome === "aside" || x.r.outcome === "not_kept"))?.r;
            const noPress = isNoPressTyped || badR?.outcome === "no_press" || matchedDecs.some((x) => x.r?.outcome === "no_press");
            let cause: MissCause;
            let code: string | undefined;
            if (!hasDec) cause = "no_source";
            else if (noPress) {
              cause = "no_press";
              code = (badR?.outcome === "no_press" ? badR.code : matchedDecs.find((x) => x.r?.outcome === "no_press")?.r?.code) ?? (isNoPressTyped ? "typed_text_not_a_press" : undefined);
              if (isNoPressTyped || code === "typed_text_not_a_press") {
                typedTotal++;
                typedByKind[classifyTypedLine(line)]++;
              }
            }
            else if (refused) { cause = "refused"; code = refused.code; }
            else cause = "differs";
            byCause[cause]++;
            bumpMissCode(cause, code);
            bump(day, field, bucket, false);
            misses.push({ day, pupil, field, cause, bucket, ...(code !== undefined ? { code } : {}), expected: line, actual: "" });
          }
          for (let i = 0; i < extra; i++) {
            const bucket = bucketFor(true);
            byCause.extra++;
            const otherPupil = findOtherPupilWithLine(day, pupil, field, line);
            if (otherPupil !== undefined) {
              const ownRule = ownRuleFor(day, pupil, field, line, aCount, usedOwnLines);
              if (ownRule !== undefined) {
                wrongPupilOwn.push({ day, pupil, other_pupil: otherPupil, field, line, rule: ownRule });
                tooMany.push({ day, pupil, field, line });
              } else {
                wrongPupil.push({ day, pupil, other_pupil: otherPupil, field, line });
              }
            } else {
              tooMany.push({ day, pupil, field, line });
            }
            bump(day, field, bucket, false);
            misses.push({ day, pupil, field, cause: "extra", bucket, expected: "", actual: line });
          }
        }
      }
    }

    // F7: A vs T in all 6 fields, and T vs S drift. A draft refusal/unread field is always a difference.
    let pupilTextOk = true;
    if (draftError !== undefined) {
      pupilTextOk = false;
      textDiffs.push({ day, pupil, field: "progress", a: "", t: "", code: draftError });
      if (REFUSED_DRAFT_ERRORS.has(draftError)) {
        textsRefused++;
      } else {
        textsChanged++;
        textChanges.push({ day, pupil, field: "progress", code: draftError });
      }
    } else {
      textsCompared++;
      for (const field of COUNTED_FIELDS) {
        const aNorm = isCodeField(field) ? emptyCode(propOf(A, field)) : contentLines(propOf(A, field)).join("\n");
        const tNorm = isCodeField(field) ? emptyCode(propOf(T, field)) : contentLines(propOf(T, field)).join("\n");
        const sNorm = isCodeField(field) ? emptyCode(propOf(S, field)) : contentLines(propOf(S, field)).join("\n");
        if (!unknownSet.has(field) && tNorm !== sNorm) drift++;
        const staysServerValue = aNorm === "" && !unknownSet.has(field) && tNorm === sNorm;
        if (staysServerValue) {
          if (aNorm !== tNorm && !isCodeField(field)) textsLeft++;
        } else if (aNorm !== tNorm) {
          const wordKey = isAccepted(accepted, day, pupil, field, aNorm, tNorm);
          textDiffs.push({ day, pupil, field, a: aNorm, t: tNorm, ...(wordKey !== undefined ? { accepted: wordKey } : {}) });
          if (wordKey === undefined) {
            pupilTextOk = false;
            textsChanged++;
            textChanges.push({ day, pupil, field });
          }
        }
      }
    }
    if (pupilTextOk) textsEqual++;
  }

  return {
    pupil_days: input.days.length,
    decisions: toShare(totalMatched, totalCount),
    decisions_typed: toShare(typedMatched, typedTotal),
    too_many: tooMany,
    wrong_pupil: wrongPupil,
    wrong_pupil_own: wrongPupilOwn,
    saved_unknown: savedUnknown,
    own_words: toShare(bucketTotals.own_words.m, bucketTotals.own_words.n),
    from_record: toShare(bucketTotals.from_record.m, bucketTotals.from_record.n),
    by_code: toShare(bucketTotals.by_code.m, bucketTotals.by_code.n),
    memo_from_record: toShare(bucketTotals.memo_from_record.m, bucketTotals.memo_from_record.n),
    by_day: Object.fromEntries([...dayTotals.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, x]) => [d, toShare(x.m, x.n)])),
    by_field: Object.fromEntries(COUNTED_FIELDS.map((f) => [f, toShare(fieldTotals[f].m, fieldTotals[f].n)])) as Record<CountedField, Share>,
    by_cause: byCause,
    by_miss_code: Object.fromEntries(Object.entries(byMissCode).sort(([a], [b]) => (a < b ? -1 : 1))),
    typed_by_kind: typedByKind,
    no_source: bucketTotals.no_source.n,
    by_code_count: bucketTotals.by_code.n,
    not_resolved: notResolved,
    draft_failures: draftFailures,
    texts_equal: textsEqual,
    texts_total: input.days.length,
    texts_compared: textsCompared,
    texts_left: textsLeft,
    texts_refused: textsRefused,
    texts_changed: textsChanged,
    text_diffs: textDiffs,
    text_changes: textChanges,
    drift,
    misses,
    unrecorded_by_kind: unrecordedByKind,
    outside_by_why: outsideByWhy,
    clinics: { chosen: clinicsChosen, matched_print: clinicsMatched, missing_print: clinicsChosen - clinicsMatched },
  };
}
