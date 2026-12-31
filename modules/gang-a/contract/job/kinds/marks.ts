/** Marking printed papers (R35, R90), viewing answers on screen only (R81), written answers on the LMS (R82), and exam marks (R83). */
import { z } from "zod";
import { PUPILS, SITTINGS, TODAY } from "../../invented/class.ts";
import { answerKey } from "../../keys.ts";
import { isMarkablePaper } from "../../store/papers.ts";
import { CORRECTIONS } from "../../vocabulary.ts";
import { job, type Call, type Fixture, type Read } from "../kind.ts";
import { failed, formatCents, inLine, objectOf, parseCents, show, text } from "../parts.ts";
import type { ViewBlock } from "../../messages/api.ts";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS_RE = /^[0-9]{1,32}$/;
const POINTS_RE = /^[0-9]+([.][0-9]+)?$/;
const MAX_ANSWER_CHUNKS = 2;
const ANSWER_CHUNK = 32;

const input = z.object({
  student: z.string().min(1).optional(),
  day: z.string().regex(DAY_RE),
  paper: z.string().min(1).optional(),
  sitting: z.string().min(1).optional(),
  exam: z.string().min(1).optional(),
});

const refOrString = z.union([z.string(), z.looseObject({ native_key: z.string() })]);
const paperOpenRow = z.looseObject({
  key: z.string(),
  student: z.string(),
  title: z.string(),
  kind: z.string(),
  state: z.string(),
  section: z.string().default(""),
  level: z.string().default(""),
  first_no: z.string().default(""),
  item_count: z.string().default(""),
  lms_paper_no: z.string().default(""),
  sheet: z.string().default(""),
  on_drive: z.number().int().default(0),
  items: z.string().default("[]"),
  made_on: z.string().default(""),
});
const boardLite = z.array(z.looseObject({
  part: z.string(),
  key: z.string(),
  revision: z.string().default(""),
  about: z.string().default(""),
  label: z.string().default(""),
  state: z.string().default(""),
  kind: z.string().default(""),
  day: z.string().default(""),
  n: z.number().int().default(0),
  text: z.string().default(""),
})).default([]);
const sittingRefRow = z.object({ key: z.string(), revision: z.string(), points: z.string().default("") });
const answerRow = z.looseObject({
  key: z.string(),
  revision: z.string(),
  label: z.string().default(""),
  result: z.string().default(""),
  grading: z.string().default(""),
  state: z.string().default(""),
  copied: z.number().int().default(0),
  mark: z.string().default(""),
  number: z.number().int().default(0),
  item: z.string().default(""),
  points: z.string().default(""),
});
const samePaperRow = z.looseObject({
  key: z.string(),
  revision: z.string().default(""),
  taken_on: z.string().default(""),
  grading: z.string().default(""),
  source: z.string().default(""),
  paper: z.string().default(""),
});
const examOpenRow = z.looseObject({
  key: z.string(),
  revision: z.string().default(""),
  title: z.string(),
  grade: z.string().default(""),
  student: z.string().default(""),
  state: z.string().default(""),
  made_on: z.string().default(""),
  pupils: z.number().int().default(0),
  marked: z.number().int().default(0),
  lms_paper_no: z.string().default(""),
  lms_pool_no: z.string().default(""),
});
const examPupilRow = z.looseObject({
  student: z.string(),
  name: z.string(),
  sittings: z.number().int().default(0),
  left_out: z.number().int().default(0),
});
const examMarkRow = z.looseObject({
  student: z.string(),
  sitting: z.string(),
  item: z.string().default(""),
  item_type: z.string().default(""),
  result: z.string().default("right"),
  number: z.number().int().default(0),
  unsolved: z.number().int().default(0),
  type_label: z.string().default(""),
});
const examSlotRow = z.looseObject({
  number: z.number().int(),
  item: z.string().default(""),
  item_type: z.string().default(""),
  item_type_label: z.string().default(""),
});
const markedTodayRow = z.looseObject({
  paper: z.string().default(""),
  sitting: z.string(),
  sitting_revision: z.string().default(""),
  student: z.string().default(""),
  title: z.string().default(""),
  kind: z.string().default(""),
  section: z.string().default(""),
  first_no: z.number().int().default(0),
  item_count: z.number().int().default(0),
  wrong: z.number().int().default(0),
  blank: z.number().int().default(0),
  unsolved: z.number().int().default(0),
  final_points: z.string().default(""),
  marked_at: z.string().default(""),
  source: z.string().default(""),
});
const leftOutRow = z.looseObject({
  key: z.string(),
  revision: z.string().default(""),
  what: z.string(),
  object: z.string(),
  student: z.string().default(""),
  on_day: z.string().default(""),
  in_force: z.number().int().default(0),
});
const itemAnswerOpResult = z.union([
  z.looseObject({
    answers: z.array(z.looseObject({
      label: z.string(),
      lectureKey: z.string().optional(),
      outerLectureKey: z.string().optional(),
      answerLiteral: z.string().nullable(),
    })),
    notFoundLabels: z.array(z.string()).default([]),
  }),
  failed,
  z.null(),
]).optional();

const facts = z.object({
  papers_open: z.array(paperOpenRow).optional(),
  board: boardLite.optional(),
  paper: objectOf({
    kind: z.string(),
    state: z.string(),
    title: z.string(),
    student: refOrString.optional(),
    first_no: z.number().int().optional(),
    items: z.array(refOrString).optional(),
    pupils: z.array(refOrString).optional(),
    lms_paper_no: z.string().optional(),
    made_on: z.string().optional(),
    drive_file: z.string().optional(),
  }).optional(),
  paper_sittings: z.array(sittingRefRow).optional(),
  paper_answers: z.array(answerRow).optional(),
  sitting: objectOf({
    student: refOrString.optional(),
    paper: refOrString.optional(),
    label: z.string().optional(),
    kind: z.string().optional(),
    source: z.string().optional(),
    lms_paper_no: z.string().optional(),
    try_state: z.string().optional(),
    items_total: z.number().int().optional(),
    items_wrong: z.number().int().optional(),
    wrong_unlisted: z.number().int().optional(),
    grading: z.string().optional(),
    lms_points: z.string().optional(),
    final_points: z.string().optional(),
    taken_on: z.string().optional(),
  }).optional(),
  answers: z.array(answerRow).optional(),
  same_paper_sittings: z.array(samePaperRow).optional(),
  same_paper_answers: z.array(answerRow).optional(),
  exams_open: z.array(examOpenRow).optional(),
  exam_paper: objectOf({
    kind: z.string(),
    state: z.string(),
    title: z.string(),
    grade: z.string().optional(),
    items: z.array(refOrString).optional(),
    pupils: z.array(refOrString).optional(),
    made_on: z.string().optional(),
  }).optional(),
  exam_pupils: z.array(examPupilRow).optional(),
  exam_marks: z.array(examMarkRow).optional(),
  exam_slots: z.array(examSlotRow).optional(),
  marked_today: z.array(markedTodayRow).optional(),
  left_out_rows: z.array(leftOutRow).optional(),
  item_answers_0: itemAnswerOpResult,
  item_answers_1: itemAnswerOpResult,
});

const paperMarksMap = z.record(z.string(), z.record(z.string(), z.enum(["wrong", "blank"])));
const writtenChoiceMap = z.record(z.string(), z.enum(["right", "wrong", "blank"]));
const examPupilEdit = z.object({
  wrong: z.string().optional(),
  blank: z.string().optional(),
  unsolved: z.string().optional(),
});
const edits = z.object({
  mode: z.enum(["papers", "written", "exam"]).optional(),
  marks: paperMarksMap.optional(),
  counts: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
  written: writtenChoiceMap.optional(),
  final_points: z.string().optional(),
  /** Of a DailyTest on paper, by its run: the points that he types instead of the share right; empty gives them back to it. */
  paper_points: z.record(z.string(), z.string().max(12)).optional(),
  exam_rows: z.record(z.string(), examPupilEdit).optional(),
  exam: z.string().optional(),
  exam_pupil: z.string().optional(),
  /** Run id, paper key, or sitting key for which R81 answers should be shown. Never holds answer text. */
  answers_for: z.string().optional(),
  correction: z.enum(CORRECTIONS).optional(),
  run: z.string().optional(),
});

type Input = z.infer<typeof input>;
type Facts = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;

export interface PaperInfo {
  key: string;
  revision: string;
  title: string;
  kind: string;
  daily: boolean;
  state: string;
  /** Positive sheet start number, or null when unset (never 0). */
  first: number | null;
  count: number;
  sheet: string;
  on_drive: boolean;
  made_on: string;
  days: number;
  lms_paper_no: string;
  items: string[];
}
export interface RunStanding {
  sitting: string;
  revision: string;
  wrong: { number: number; blank: boolean; item?: string }[];
  /** The points that he typed; empty while the share right counts. */
  points: string;
}
export interface RunInfo {
  id: string;
  daily: boolean;
  days: number;
  parts: PaperInfo[];
  standing: RunStanding | null;
}
export interface AnswerEntry {
  number: number;
  answer: string | null;
  status: "found" | "missing" | "not_read";
}
export interface MarkedTodayEntry {
  paper: string;
  sitting: string;
  sitting_revision: string;
  student: string;
  title: string;
  kind: string;
  first_no: number | null;
  item_count: number;
  wrong: number;
  blank: number;
  unsolved: number;
  final_points: string;
  marked_at: string;
  source: string;
}
export interface LeftOutTodayEntry {
  key: string;
  revision: string;
  what: string;
  object: string;
  student: string;
  title: string;
  on_day: string;
  can_take_back: boolean;
}
export interface AnswerTable {
  target: string;
  entries: AnswerEntry[];
  truncated: boolean;
  refused: boolean;
}
export interface WrittenAnswerInfo {
  key: string;
  revision: string;
  number: number;
  label: string;
  item: string;
  grading: string;
  stored_result: string;
  mark: string;
  points: string | null;
  /** Chosen mark in this draft (from edits, prefill from paper marks, or standing mark). */
  choice: "right" | "wrong" | "blank" | null;
  prefilled: boolean;
}
export interface WrittenInfo {
  sitting: string;
  revision: string;
  label: string;
  items_total: number;
  has_ungraded: boolean;
  /** True when correcting an already-graded sitting. */
  is_correction: boolean;
  lms_points: string | null;
  stored_final_points: string | null;
  auto_points: string | null;
  final_points: string;
  points_required: boolean;
  points_invalid: boolean;
  prefilled_from_paper: boolean;
  answers: WrittenAnswerInfo[];
}
export interface ExamSummary {
  key: string;
  title: string;
  grade: string;
  state: string;
  pupils: number;
  marked: number;
  made_on: string;
}
export interface ExamPupilInfo {
  student: string;
  name: string;
  marked: boolean;
  absent: boolean;
  left_out_revision: string;
  sitting: string;
  sitting_revision: string;
  wrong: number[];
  blank: number[];
  unsolved: number[];
}
export interface ExamCommonGroup {
  /** Display label; null when type name is unknown (never a raw key). */
  type_label: string | null;
  items: { number: number; pupils: string[] }[];
}
export interface ExamInfo {
  key: string;
  revision: string;
  title: string;
  grade: string;
  state: string;
  items_total: number;
  /** True when item count comes from the paper's items or slots (not typed manually). */
  items_known: boolean;
  /** Ordered item keys for each exam number (0-indexed for number - 1). */
  items: string[];
  pupils: ExamPupilInfo[];
  common_unsolved: ExamCommonGroup[];
  all_done: boolean;
}
export interface Content {
  mode: "papers" | "written" | "exam";
  runs: RunInfo[];
  written: WrittenInfo | null;
  ungraded_sittings: { key: string; label: string; count: number }[];
  exams_open: ExamSummary[];
  exam: ExamInfo | null;
  marked_today: MarkedTodayEntry[];
  left_out_today: LeftOutTodayEntry[];
  answers_table: AnswerTable | null;
  correction?: (typeof CORRECTIONS)[number];
  /** Present for `press()` when in papers or exam mode. */
  active_run?: string;
  active_exam_pupil?: string;
}

const keyOfRef = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "object" && v !== null && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string"
    ? (v as { native_key: string }).native_key
    : "";

const parseRefList = (raw: string | undefined): string[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(keyOfRef).filter(Boolean) : [];
  } catch {
    return [];
  }
};

const daysBetween = (from: string, to: string): number => {
  if (!from || !DAY_RE.test(from) || !DAY_RE.test(to)) return 0;
  return Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
};

/** `first_no` 0 or "" means unset, never a paper number. */
const positiveInt = (v: string | number | undefined): number | null => {
  if (v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const parsePoint = (raw: string | undefined): number | null => {
  if (!raw || !POINTS_RE.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const formatPoints = (n: number): string => {
  const rounded = Math.round(Math.max(0, n) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
};

/** Parse teacher-typed number lists like "1, 3 5". */
export function parseNumberList(raw: string | undefined): { valid: number[]; invalid: number[] } {
  if (!raw || raw.trim() === "") return { valid: [], invalid: [] };
  const valid = new Set<number>();
  const invalid: number[] = [];
  for (const token of raw.split(/[\s,]+/).filter(Boolean)) {
    const n = Number(token);
    if (Number.isInteger(n) && n >= 1) valid.add(n);
    else if (Number.isFinite(n)) invalid.push(n);
    else invalid.push(NaN);
  }
  return { valid: [...valid].sort((a, b) => a - b), invalid };
}

const paperBelongsToOther = (i: Input, props: { kind?: string | undefined; student?: unknown } | undefined): boolean => {
  if (!i.student || !props || props.kind === "exam") return false;
  const owner = keyOfRef(props.student);
  return owner !== "" && owner !== i.student;
};

const sittingBelongsToOther = (i: Input, props: { student?: unknown } | undefined): boolean => {
  if (!i.student || !props) return false;
  const owner = keyOfRef(props.student);
  return owner !== "" && owner !== i.student;
};

/**
 * Matches a paper-marked sitting of the SAME DailyTest attempt (R35), never an older sitting of the same number from
 * weeks ago (R57 retake). Uses the shared `paper` ref when linked, otherwise requires the same `taken_on` day.
 */
function matchingPaperSitting(
  sittingKey: string,
  props: { source?: string | undefined; lms_paper_no?: string | undefined; taken_on?: string | undefined; paper?: unknown } | undefined,
  list: readonly { key: string; taken_on?: string | undefined; source: string; paper?: string | undefined }[] | undefined,
): { key: string; taken_on?: string | undefined; source: string; paper?: string | undefined } | undefined {
  if (!props || props.source === "paper" || !props.lms_paper_no || !list?.length) return undefined;
  const linkedPaper = keyOfRef(props.paper);
  const takenOn = props.taken_on ?? "";
  for (let idx = list.length - 1; idx >= 0; idx--) {
    const x = list[idx]!;
    if (x.source !== "paper" || x.key === sittingKey) continue;
    if (linkedPaper !== "") {
      if (x.paper === linkedPaper) return x;
    } else if (takenOn !== "" && x.taken_on === takenOn) {
      return x;
    }
  }
  return undefined;
}

function papersFromFacts(i: Input, f: Facts): PaperInfo[] {
  const boardMap = new Map<string, { revision: string; sheet: string }>();
  for (const r of f.board ?? []) {
    if (r.part === "paper") boardMap.set(r.key, { revision: r.revision, sheet: r.text });
  }
  const byKey = new Map<string, PaperInfo>();
  for (const r of f.papers_open ?? []) {
    if (i.student && r.student && r.student !== i.student) continue;
    const isRequested = i.paper === r.key;
    // Only papers printed or on Drive wait to be marked (unless explicitly opened by key).
    if (!isRequested && !isMarkablePaper(r)) continue;
    // Later-day papers do not hang out unless explicitly requested.
    if (!isRequested && r.made_on && r.made_on > i.day) continue;
    const items = parseRefList(r.items);
    const count = r.item_count !== "" && Number.isInteger(Number(r.item_count)) && Number(r.item_count) > 0 ? Number(r.item_count) : items.length;
    const board = boardMap.get(r.key);
    byKey.set(r.key, {
      key: r.key,
      revision: board?.revision ?? "",
      title: r.title,
      kind: r.kind,
      daily: r.kind === "daily_test",
      state: r.state,
      first: positiveInt(r.first_no),
      count,
      sheet: r.sheet || board?.sheet || "",
      on_drive: r.on_drive === 1,
      made_on: r.made_on,
      days: daysBetween(r.made_on, i.day),
      lms_paper_no: r.lms_paper_no,
      items,
    });
  }
  // Include explicitly requested paper (e.g. already marked, for R7 correction in the same or reopened drawer).
  if (i.paper && f.paper && !byKey.has(i.paper) && !paperBelongsToOther(i, f.paper.props)) {
    const p = f.paper.props;
    if (p.kind !== "exam" && p.state !== "waived") {
      const items = (p.items ?? []).map(keyOfRef).filter(Boolean);
      const madeOn = p.made_on ?? "";
      const board = boardMap.get(i.paper);
      const markedCount = (f.marked_today ?? []).find((m) => m.paper === i.paper && m.item_count > 0)?.item_count ?? 0;
      byKey.set(i.paper, {
        key: i.paper,
        revision: f.paper.revision,
        title: p.title,
        kind: p.kind,
        daily: p.kind === "daily_test",
        state: p.state,
        first: positiveInt(p.first_no),
        count: items.length > 0 ? items.length : markedCount,
        sheet: board?.sheet ?? "",
        on_drive: Boolean(p.drive_file),
        made_on: madeOn,
        days: daysBetween(madeOn, i.day),
        lms_paper_no: p.lms_paper_no ?? "",
        items,
      });
    }
  }
  return [...byKey.values()];
}

function buildRuns(papers: readonly PaperInfo[], i: Input, f: Facts): RunInfo[] {
  const groups = new Map<string, PaperInfo[]>();
  for (const p of papers) {
    // Papers known only by attempt/number (`items: []` / `count: 0`) are files of their own beginning at 1 (R90, R60).
    const id = p.daily || p.count === 0 || p.items.length === 0 || p.sheet === "" ? p.key : `sheet:${p.sheet}`;
    groups.set(id, [...(groups.get(id) ?? []), p]);
  }
  const standingSitting = i.paper && f.paper_sittings?.[0] ? f.paper_sittings[0] : null;
  const rawStandingWrong = standingSitting
    ? (f.paper_answers ?? [])
      .filter((a) => a.result === "wrong" || a.result === "blank")
      .map((a) => ({ number: a.number, blank: a.result === "blank", ...(a.item ? { item: a.item } : {}) }))
      .sort((a, b) => a.number - b.number)
    : [];

  return [...groups.entries()]
    .map(([id, list]): RunInfo => {
      const sorted = [...list].sort((a, b) => (a.first ?? Number.MAX_SAFE_INTEGER) - (b.first ?? Number.MAX_SAFE_INTEGER) || a.key.localeCompare(b.key));
      const parts: PaperInfo[] = [];
      for (const p of sorted) {
        const prev = parts.at(-1);
        const first = p.daily ? 1 : (p.first ?? (prev ? prev.first! + prev.count : 1));
        parts.push({ ...p, first });
      }
      const standingPart = standingSitting !== null && i.paper !== undefined ? parts.find((p) => p.key === i.paper) : undefined;
      // Convert stored per-paper numbers to printed sheet numbers (stored + first - 1).
      const offset = (standingPart?.first ?? 1) - 1;
      const standing: RunStanding | null = standingPart && standingSitting
        ? {
          sitting: standingSitting.key,
          revision: standingSitting.revision,
          wrong: rawStandingWrong.map((w) => ({ ...w, number: w.number + offset })),
          points: standingSitting.points,
        }
        : null;
      return {
        id,
        daily: parts[0]?.daily ?? false,
        days: Math.max(0, ...parts.map((p) => p.days)),
        parts,
        standing,
      };
    })
    .sort((a, b) => b.days - a.days || a.id.localeCompare(b.id));
}

/** Item keys (with their display numbers) for `answers_for` (R81). */
function answerTargets(i: Input, f: Facts, e: Edits): { number: number; item: string }[] {
  const target = e.answers_for;
  if (!target) return [];
  const papers = papersFromFacts(i, f);
  const runs = buildRuns(papers, i, f);
  const run = runs.find((r) => r.id === target || r.parts.some((p) => p.key === target));
  if (run) {
    const out: { number: number; item: string }[] = [];
    for (const part of run.parts) {
      const start = part.first ?? 1;
      for (let idx = 0; idx < part.items.length; idx++) {
        out.push({ number: start + idx, item: part.items[idx]! });
      }
    }
    return out;
  }
  if (i.sitting === target && f.answers && !sittingBelongsToOther(i, f.sitting?.props)) {
    return f.answers.filter((a) => a.item !== "").map((a) => ({ number: a.number, item: a.item }));
  }
  const activeExamKey = e.exam ?? i.exam;
  if (activeExamKey === target && f.exam_paper) {
    const items = (f.exam_paper.props.items ?? []).map(keyOfRef).filter(Boolean);
    return items.map((item, idx) => ({ number: idx + 1, item }));
  }
  return [];
}

function answerItemKeys(i: Input, f: Facts, e: Edits): string[] {
  const seen = new Set<string>();
  for (const t of answerTargets(i, f, e)) {
    if (DIGITS_RE.test(t.item)) seen.add(t.item);
  }
  return [...seen];
}

function buildAnswerTable(i: Input, f: Facts, e: Edits): AnswerTable | null {
  const target = e.answers_for;
  if (!target) return null;
  const targets = answerTargets(i, f, e);
  const digitKeys = answerItemKeys(i, f, e);
  const truncated = digitKeys.length > ANSWER_CHUNK * MAX_ANSWER_CHUNKS;
  const asked0 = new Set(digitKeys.slice(0, ANSWER_CHUNK));
  const asked1 = new Set(digitKeys.slice(ANSWER_CHUNK, ANSWER_CHUNK * MAX_ANSWER_CHUNKS));
  const chunks: [typeof f.item_answers_0, typeof f.item_answers_1] = [f.item_answers_0, f.item_answers_1];
  const chunkRefused: [boolean, boolean] = [false, false];
  const lookup = new Map<string, string | null>();
  const notFound = new Set<string>();
  for (const [ci, c] of chunks.entries()) {
    if (!c) continue;
    if ("refused" in c) { chunkRefused[ci] = true; continue; }
    for (const nf of c.notFoundLabels ?? []) notFound.add(nf);
    for (const a of c.answers) {
      const val = typeof a.answerLiteral === "string" && a.answerLiteral.trim() !== "" ? a.answerLiteral : null;
      lookup.set(a.label, val);
      if (a.lectureKey) lookup.set(a.lectureKey, val);
      if (a.outerLectureKey) lookup.set(a.outerLectureKey, val);
    }
  }
  const refused = (asked0.size > 0 && chunkRefused[0]) && (asked1.size === 0 || chunkRefused[1]);
  const entries: AnswerEntry[] = targets.map((t) => {
    if (!DIGITS_RE.test(t.item)) return { number: t.number, answer: null, status: "not_read" };
    if (asked0.has(t.item)) {
      if (chunkRefused[0]) return { number: t.number, answer: null, status: "not_read" };
    } else if (asked1.has(t.item)) {
      if (chunkRefused[1]) return { number: t.number, answer: null, status: "not_read" };
    } else {
      // Beyond the 64-item cap: nobody asked the LMS.
      return { number: t.number, answer: null, status: "not_read" };
    }
    if (notFound.has(t.item)) return { number: t.number, answer: null, status: "missing" };
    if (!lookup.has(t.item)) return { number: t.number, answer: null, status: "not_read" };
    const val = lookup.get(t.item) ?? null;
    return { number: t.number, answer: val, status: val !== null ? "found" : "missing" };
  });
  return { target, entries, truncated, refused };
}

function buildWritten(i: Input, f: Facts, e: Edits): WrittenInfo | null {
  if (!i.sitting || !f.sitting || sittingBelongsToOther(i, f.sitting.props)) return null;
  const s = f.sitting.props;
  const rows = f.answers ?? [];
  const hasUngraded = rows.some((a) => a.grading === "ungraded") || s.grading === "ungraded";
  const paperSitting = matchingPaperSitting(i.sitting, s, f.same_paper_sittings);
  const prefillByNo = new Map<number, "wrong" | "blank">();
  if (paperSitting) {
    for (const a of f.same_paper_answers ?? []) {
      if (a.result === "wrong" || a.result === "blank") prefillByNo.set(a.number, a.result);
    }
  }
  const hasPrefill = Boolean(paperSitting) && rows.some((a) => a.grading === "ungraded");
  let prefilledUsed = false;

  const answers: WrittenAnswerInfo[] = rows.map((a) => {
    const edited = e.written?.[a.key];
    const fromPaper = a.grading === "ungraded" && paperSitting ? (prefillByNo.get(a.number) ?? "right") : undefined;
    const standing = a.grading === "graded" && (a.result === "right" || a.result === "wrong" || a.result === "blank") ? a.result : null;
    const choice: "right" | "wrong" | "blank" | null = edited ?? fromPaper ?? standing;
    const prefilled = edited === undefined && fromPaper !== undefined;
    if (prefilled) prefilledUsed = true;
    const pts = parsePoint(a.points) !== null ? a.points.trim() : null;
    return {
      key: a.key,
      revision: a.revision,
      number: a.number,
      label: a.label || String(a.number),
      item: a.item,
      grading: a.grading,
      stored_result: a.result,
      mark: a.mark,
      points: pts,
      choice,
      prefilled,
    };
  });

  const lmsPoints = s.lms_points && parsePoint(s.lms_points) !== null ? s.lms_points.trim() : null;
  const storedFinal = s.final_points && parsePoint(s.final_points) !== null ? s.final_points.trim() : null;

  // Auto-calculate final points only from a clean baseline (stored final_points, or LMS points with no prior teacher marks)
  // where every item whose right/wrong state changed carries per-item points (R82), summing strictly in integer cents.
  let autoPoints: string | null = null;
  const allChosen = answers.every((a) => a.choice !== null);
  const baseCents = storedFinal !== null
    ? parseCents(storedFinal)
    : lmsPoints !== null && !answers.some((a) => a.mark !== "")
      ? parseCents(lmsPoints)
      : null;
  if (allChosen && answers.length > 0 && baseCents !== null) {
    let deltaCents = 0;
    let canCompute = true;
    for (const a of answers) {
      const wasWrong = a.stored_result === "wrong" || a.stored_result === "blank";
      const nowWrong = a.choice === "wrong" || a.choice === "blank";
      if (wasWrong !== nowWrong) {
        const ptsCents = a.points === null ? null : parseCents(a.points);
        if (ptsCents === null) { canCompute = false; break; }
        deltaCents += nowWrong ? -ptsCents : ptsCents;
      }
    }
    if (canCompute) autoPoints = formatCents(Math.max(0, baseCents + deltaCents));
  }

  const rawPoints = e.final_points !== undefined ? e.final_points.trim() : (autoPoints ?? "");
  const pointsInvalid = rawPoints !== "" && !POINTS_RE.test(rawPoints);
  const isCorrection = answers.some((a) => a.grading === "graded" && a.stored_result !== "unread" && a.choice !== null && a.choice !== a.stored_result);
  const pointsRequired = storedFinal !== null && rawPoints === "";

  return {
    sitting: i.sitting,
    revision: f.sitting.revision,
    label: s.label || "",
    items_total: s.items_total ?? 0,
    has_ungraded: hasUngraded,
    is_correction: isCorrection,
    lms_points: lmsPoints,
    stored_final_points: storedFinal,
    auto_points: autoPoints,
    final_points: rawPoints,
    points_required: pointsRequired,
    points_invalid: pointsInvalid,
    prefilled_from_paper: hasPrefill && prefilledUsed,
    answers,
  };
}

function ungradedSittingsFromBoard(f: Facts): { key: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of f.board ?? []) {
    if (r.part === "item" && r.state === "ungraded") {
      const cut = r.key.lastIndexOf("|");
      if (cut > 0) {
        const sit = r.key.slice(0, cut);
        counts.set(sit, (counts.get(sit) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()].map(([key, count]) => ({ key, label: "", count }));
}

function buildExam(examKey: string, f: Facts, e: Edits): ExamInfo | null {
  if (!f.exam_paper) return null;
  const p = f.exam_paper.props;
  const items = (p.items ?? []).map(keyOfRef).filter(Boolean);
  const slots = f.exam_slots ?? [];
  const itemsKnown = items.length > 0 || slots.length > 0;
  const itemsTotal = items.length > 0 ? items.length : slots.length > 0 ? slots.length : (e.counts?.[examKey] ?? 0);

  const slotTypeLabels = new Map<number, string>();
  for (const sl of slots) {
    if (sl.item_type_label) slotTypeLabels.set(sl.number, sl.item_type_label);
  }

  // Trap: sql_exam_marks returns one row with number 0 and result "right" for a pupil with no wrong answers. Never show or count it!
  const markRows = (f.exam_marks ?? []).filter((r) => r.number > 0 && r.result !== "right");
  const marksByPupil = new Map<string, { sitting: string; wrong: number[]; blank: number[]; unsolved: number[] }>();
  for (const r of markRows) {
    const entry = marksByPupil.get(r.student) ?? { sitting: r.sitting, wrong: [], blank: [], unsolved: [] };
    if (r.result === "blank") entry.blank.push(r.number);
    else entry.wrong.push(r.number);
    if (r.unsolved === 1) entry.unsolved.push(r.number);
    marksByPupil.set(r.student, entry);
  }
  // A pupil with none wrong still has a sitting row with number 0; record its sitting key so corrections see it.
  const sittingByPupil = new Map<string, string>();
  for (const r of f.exam_marks ?? []) sittingByPupil.set(r.student, r.sitting);
  const sittingRevByKey = new Map<string, string>();
  for (const mt of f.marked_today ?? []) if (mt.sitting_revision) sittingRevByKey.set(mt.sitting, mt.sitting_revision);
  const leftRevByObject = new Map<string, string>();
  for (const lo of f.left_out_rows ?? []) if (lo.what === "exam_marks") leftRevByObject.set(lo.object, lo.revision);

  const pupils: ExamPupilInfo[] = (f.exam_pupils ?? []).map((ep) => {
    const m = marksByPupil.get(ep.student);
    const sitting = m?.sitting ?? sittingByPupil.get(ep.student) ?? "";
    return {
      student: ep.student,
      name: ep.name,
      marked: ep.sittings > 0,
      absent: ep.left_out === 1,
      left_out_revision: leftRevByObject.get(`${examKey}|${ep.student}`) ?? "",
      sitting,
      sitting_revision: sittingRevByKey.get(sitting) ?? "",
      wrong: [...new Set(m?.wrong ?? [])].sort((a, b) => a - b),
      blank: [...new Set(m?.blank ?? [])].sort((a, b) => a - b),
      unsolved: [...new Set(m?.unsolved ?? [])].sort((a, b) => a - b),
    };
  });

  const nameByPupil = new Map(pupils.map((x) => [x.student, x.name]));
  // Group unsolved items left by 2+ pupils, by type label (never raw item_type key!).
  const unsolvedByNumber = new Map<number, { typeLabel: string | null; pupils: Set<string> }>();
  for (const r of markRows) {
    if (r.unsolved !== 1) continue;
    const typeLabel = r.type_label || slotTypeLabels.get(r.number) || null;
    const entry = unsolvedByNumber.get(r.number) ?? { typeLabel, pupils: new Set<string>() };
    if (!entry.typeLabel && typeLabel) entry.typeLabel = typeLabel;
    entry.pupils.add(r.student);
    unsolvedByNumber.set(r.number, entry);
  }
  const byType = new Map<string, { type_label: string | null; items: { number: number; pupils: string[] }[] }>();
  for (const [number, entry] of [...unsolvedByNumber.entries()].sort((a, b) => a[0] - b[0])) {
    if (entry.pupils.size < 2) continue;
    const bucketKey = entry.typeLabel ?? "";
    const bucket = byType.get(bucketKey) ?? { type_label: entry.typeLabel, items: [] };
    bucket.items.push({
      number,
      pupils: [...entry.pupils].map((s) => nameByPupil.get(s) ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b)),
    });
    byType.set(bucketKey, bucket);
  }
  const commonUnsolved = [...byType.values()].sort((a, b) => {
    if (a.type_label === null && b.type_label !== null) return 1;
    if (a.type_label !== null && b.type_label === null) return -1;
    return (a.type_label ?? "").localeCompare(b.type_label ?? "");
  });

  return {
    key: examKey,
    revision: f.exam_paper.revision,
    title: p.title,
    grade: p.grade ?? "",
    state: p.state,
    items_total: itemsTotal,
    items_known: itemsKnown,
    items,
    pupils,
    common_unsolved: commonUnsolved,
    all_done: pupils.length > 0 && pupils.every((x) => x.marked || x.absent),
  };
}

function answerChunkRead(chunkIdx: number, i: Input, e: Edits): { name: string; from: "op"; call: (f: Facts) => Call | null } {
  return {
    name: `item_answers_${chunkIdx}`,
    from: "op",
    call: (f: Facts): Call | null => {
      const keys = answerItemKeys(i, f, e);
      const slice = keys.slice(chunkIdx * ANSWER_CHUNK, (chunkIdx + 1) * ANSWER_CHUNK);
      return slice.length > 0 ? { op: "item.answers", input: { items: slice } } : null;
    },
  };
}

const rigelWrittenKey = answerKey(SITTINGS.rigel, 7);
const rigelSitting = {
  key: SITTINGS.rigel,
  revision: "r1",
  props: {
    student: PUPILS.rigel.key,
    label: "Common divisors, step 1",
    kind: "section",
    source: "lms",
    items_total: 10,
    items_wrong: 1,
    grading: "ungraded",
    lms_points: "90",
  },
};
const rigelAnswers = [
  { key: answerKey(SITTINGS.rigel, 3), revision: "r1", label: "3", result: "wrong", grading: "graded", state: "open", copied: 0, mark: "", number: 3, item: "900000004002", points: "10" },
  { key: rigelWrittenKey, revision: "r1", label: "7", result: "unread", grading: "ungraded", state: "open", copied: 0, mark: "", number: 7, item: "900000004007", points: "10" },
];
const baseFixture: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.rigel.key, day: TODAY, sitting: SITTINGS.rigel },
  facts: { sitting: rigelSitting, answers: rigelAnswers, papers_open: [], board: [] },
  edits: { mode: "written", written: { [rigelWrittenKey]: "wrong" }, final_points: "80" },
  stops: [],
  ends: "kept",
};

export default job<Input, Facts, Edits, Content>({
  id: "marks",
  input,
  facts,
  edits,
  reads: (i, _dir, e) => {
    const activeExam = e.exam ?? i.exam;
    const reads: Read[] = [];
    if (i.student) {
      reads.push({ name: "papers_open", from: "store", fn: "sql_papers_open", args: { students: [i.student] } });
      reads.push({ name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } });
      reads.push({ name: "marked_today", from: "store", fn: "sql_papers_marked_on", args: { students: [i.student], day: i.day } });
      reads.push({ name: "left_out_rows", from: "store", fn: "sql_left_out", args: { students: [i.student] } });
    }
    if (i.paper) {
      reads.push({ name: "paper", from: "object", type: "paper", key: i.paper });
      if (i.student) {
        reads.push({ name: "paper_sittings", from: "store", fn: "sql_sittings_of_paper", args: { paper: i.paper, student: i.student } });
        reads.push({
          name: "paper_answers",
          from: "store",
          fn: "sql_answers_of_sitting",
          args: (f) => {
            const list = Array.isArray(f["paper_sittings"]) ? (f["paper_sittings"] as { key: string }[]) : [];
            return { sitting: list[0]?.key ?? "" };
          },
        });
      }
    }
    if (i.sitting) {
      reads.push({ name: "sitting", from: "object", type: "sitting", key: i.sitting });
      reads.push({ name: "answers", from: "store", fn: "sql_answers_of_sitting", args: { sitting: i.sitting } });
      if (i.student) {
        reads.push({
          name: "same_paper_sittings",
          from: "store",
          fn: "sql_sittings_by_number",
          args: (f) => {
            const props = (f["sitting"] as { props?: { student?: unknown; lms_paper_no?: string } } | null)?.props;
            if (!props || sittingBelongsToOther(i, props)) return { student: i.student!, lms_paper_no: "" };
            return { student: i.student!, lms_paper_no: props.lms_paper_no ?? "" };
          },
        });
        reads.push({
          name: "same_paper_answers",
          from: "store",
          fn: "sql_answers_of_sitting",
          args: (f) => {
            const props = (f["sitting"] as { props?: { student?: unknown; source?: string; lms_paper_no?: string; taken_on?: string; paper?: unknown } } | null)?.props;
            if (!props || sittingBelongsToOther(i, props)) return { sitting: "" };
            const list = Array.isArray(f["same_paper_sittings"]) ? (f["same_paper_sittings"] as { key: string; taken_on?: string; source: string; paper?: string }[]) : [];
            const paper = matchingPaperSitting(i.sitting!, props, list);
            return { sitting: paper?.key ?? "" };
          },
        });
      }
    }
    if (activeExam || !i.student) {
      reads.push({ name: "exams_open", from: "store", fn: "sql_exams_open", args: {} });
    }
    if (activeExam) {
      reads.push({ name: "exam_paper", from: "object", type: "paper", key: activeExam });
      reads.push({ name: "exam_pupils", from: "store", fn: "sql_exam_pupils", args: { paper: activeExam } });
      reads.push({ name: "exam_marks", from: "store", fn: "sql_exam_marks", args: { paper: activeExam } });
      reads.push({ name: "exam_slots", from: "store", fn: "sql_exam_slots", args: { paper: activeExam } });
      if (!i.student) {
        reads.push({
          name: "marked_today",
          from: "store",
          fn: "sql_papers_marked_on",
          args: (f) => {
            const pupils = Array.isArray(f["exam_pupils"]) ? (f["exam_pupils"] as { student: string }[]) : [];
            return { students: pupils.map((p) => p.student), day: i.day };
          },
        });
        reads.push({
          name: "left_out_rows",
          from: "store",
          fn: "sql_left_out",
          args: (f) => {
            const pupils = Array.isArray(f["exam_pupils"]) ? (f["exam_pupils"] as { student: string }[]) : [];
            return { students: pupils.map((p) => p.student) };
          },
        });
      }
    }
    // R81: only ask item.answers when the teacher explicitly pressed "Answers".
    if (e.answers_for) {
      reads.push(answerChunkRead(0, i, e));
      reads.push(answerChunkRead(1, i, e));
    }
    return reads;
  },
  derive: (i, f, e) => {
    const papers = papersFromFacts(i, f);
    const runs = buildRuns(papers, i, f);
    const written = buildWritten(i, f, e);
    const ungraded = ungradedSittingsFromBoard(f);
    const examsOpen: ExamSummary[] = (f.exams_open ?? []).map((x) => ({
      key: x.key,
      title: x.title,
      grade: x.grade,
      state: x.state,
      pupils: x.pupils,
      marked: x.marked,
      made_on: x.made_on,
    }));
    const activeExamKey = e.exam ?? i.exam ?? "";
    const exam = activeExamKey ? buildExam(activeExamKey, f, e) : null;
    const markedToday: MarkedTodayEntry[] = (f.marked_today ?? []).map((m) => ({
      paper: m.paper,
      sitting: m.sitting,
      sitting_revision: m.sitting_revision,
      student: m.student,
      title: m.title,
      kind: m.kind,
      first_no: positiveInt(m.first_no),
      item_count: m.item_count,
      wrong: m.wrong,
      blank: m.blank,
      unsolved: m.unsolved,
      final_points: m.final_points,
      marked_at: m.marked_at,
      source: m.source,
    }));
    const leftOutToday: LeftOutTodayEntry[] = (f.left_out_rows ?? [])
      .filter((r) => (r.what === "paper" || r.what === "exam_marks") && r.in_force === 1 && r.on_day === i.day)
      .filter((r) => !activeExamKey || i.student !== undefined || (r.what === "exam_marks" && r.object.startsWith(`${activeExamKey}|`)))
      .map((r) => {
        let title = "";
        if (r.what === "paper") {
          title = f.paper?.key === r.object ? f.paper.props.title : "";
        } else {
          const paperKey = r.object.slice(0, r.object.lastIndexOf("|"));
          title = f.exam_paper?.key === paperKey
            ? f.exam_paper.props.title
            : (f.exams_open ?? []).find((x) => x.key === paperKey)?.title ?? "";
        }
        return {
          key: r.key,
          revision: r.revision,
          what: r.what,
          object: r.object,
          student: r.student,
          title,
          on_day: r.on_day,
          // `from-press` refuses taking back a waived paper (`not_backwards`); only exam_marks has a take-back press.
          can_take_back: r.what === "exam_marks",
        };
      });
    const answersTable = buildAnswerTable(i, f, e);

    const paperOtherPupil = Boolean(i.paper && paperBelongsToOther(i, f.paper?.props));
    const sittingOtherPupil = Boolean(i.sitting && sittingBelongsToOther(i, f.sitting?.props));
    const mode: Content["mode"] = e.mode ?? (activeExamKey || !i.student ? "exam" : i.sitting && !i.paper ? "written" : "papers");
    const stops: string[] = [];
    if (mode === "written") {
      if (sittingOtherPupil) stops.push("other_pupil");
      else if (!written) stops.push("not_known_yet");
      else {
        if (written.answers.some((a) => a.choice === null)) stops.push("answers_unmarked");
        if (written.points_required) stops.push("points_missing");
        if (written.points_invalid) stops.push("counts_wrong");
        if (written.is_correction && !e.correction) stops.push("correction_missing");
      }
    } else if (mode === "exam") {
      if (!exam) stops.push("paper_missing");
      else if (exam.items_total < 1) stops.push("counts_wrong");
    } else {
      const targetRun = runs.find((r) => r.id === e.run) ?? runs[0];
      if (paperOtherPupil) stops.push("other_pupil");
      if (!targetRun) stops.push("paper_missing");
      else if (targetRun.standing && !e.correction) stops.push("correction_missing");
    }

    const activeRun = runs.find((r) => r.id === e.run)?.id ?? runs[0]?.id;
    const activeExamPupil = e.exam_pupil ?? exam?.pupils.find((p) => !p.marked && !p.absent)?.student ?? exam?.pupils[0]?.student;

    return {
      subject: i.student ?? (activeExamKey ? `class:${activeExamKey}` : "class"),
      ...(i.student ? { student: i.student } : {}),
      thing: i.paper ?? i.sitting ?? activeExamKey ?? "",
      day: i.day,
      recipient: "",
      base: "",
      decisions: [],
      sittings: [],
      content: {
        mode,
        runs,
        written,
        ungraded_sittings: ungraded,
        exams_open: examsOpen,
        exam,
        marked_today: markedToday,
        left_out_today: leftOutToday,
        answers_table: answersTable,
        ...(e.correction !== undefined ? { correction: e.correction } : {}),
        ...(activeRun !== undefined ? { active_run: activeRun } : {}),
        ...(activeExamPupil !== undefined ? { active_exam_pupil: activeExamPupil } : {}),
      },
      stops,
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const blocks: ViewBlock[] = [];
    if (c.mode === "written" && c.written) {
      if (c.written.has_ungraded) blocks.push(text("marks_lms_counts_right", ""));
      blocks.push({
        is: "list" as const,
        word: "marks_written_answers",
        lines: c.written.answers.map((a) => ({
          text: `${a.label}: ${a.choice ?? ""}`,
          ...(a.choice === null ? { mark: "open" as const } : a.choice === "right" ? { mark: "good" as const } : { mark: "warn" as const }),
        })),
      });
      if (c.written.final_points !== "") {
        blocks.push(text("marks_final_points", c.written.final_points));
      }
    } else if (c.mode === "exam" && c.exam) {
      blocks.push(text("marks_exam", inLine(c.exam.title, c.exam.items_total)));
      blocks.push({
        is: "list" as const,
        word: "pupils",
        lines: c.exam.pupils.map((p) => ({ text: p.name, mark: p.marked ? ("good" as const) : p.absent ? ("warn" as const) : ("open" as const) })),
      });
    } else {
      blocks.push({
        is: "list" as const,
        word: "marks_printed_papers",
        lines: c.runs.flatMap((r) => r.parts.map((p) => ({ text: p.title, mark: p.state === "marked" ? ("good" as const) : ("open" as const) }))),
      });
    }
    if (c.answers_table) {
      blocks.push({
        is: "list" as const,
        word: "answers",
        lines: c.answers_table.entries.map((a) => ({
          text: `${a.number}: ${a.answer ?? ""}`,
        })),
      });
    }
    return show(size, "marks", blocks, []);
  },
  press: (i, d, f) => {
    const c = d.content;
    if (c.mode === "written" && c.written) {
      const answers = c.written.answers
        .filter((a) => a.choice !== null)
        .map((a) => ({ attempt_item: a.key, result: a.choice! }));
      const sees = [`sitting:${c.written.sitting}`, ...answers.map((a) => `attempt_item:${a.attempt_item}`)];
      return {
        do: "mark_answers",
        sitting: c.written.sitting,
        answers,
        ...(c.written.final_points !== "" && POINTS_RE.test(c.written.final_points) ? { final_points: c.written.final_points } : {}),
        ...(c.correction !== undefined ? { correction: c.correction } : {}),
        sees,
      };
    }
    if (c.mode === "exam" && c.exam) {
      const pupil = c.active_exam_pupil ?? c.exam.pupils[0]?.student ?? "";
      const sees = [
        `paper:${c.exam.key}`,
        ...c.exam.pupils.filter((p) => p.sitting !== "").map((p) => `sitting:${p.sitting}`),
      ];
      return {
        do: "mark_paper",
        papers: [c.exam.key],
        ...(pupil ? { student: pupil } : {}),
        on: i.day,
        items_total: Math.max(1, c.exam.items_total),
        wrong: [],
        ...(c.correction !== undefined ? { correction: c.correction } : {}),
        sees,
      };
    }
    const run = c.runs.find((r) => r.id === c.active_run) ?? c.runs[0];
    const itemsTotal = run ? run.parts.reduce((n, p) => n + p.count, 0) : 1;
    const ownPaper = f.paper && !paperBelongsToOther(i, f.paper.props) ? f.paper : null;
    const sees = c.runs.length > 0
      ? c.runs.flatMap((r) => [...r.parts.map((p) => `paper:${p.key}`), ...(r.standing ? [`sitting:${r.standing.sitting}`] : [])])
      : ownPaper ? [`paper:${ownPaper.key}`] : [];
    return {
      do: "mark_paper",
      papers: run ? run.parts.map((p) => p.key) : ownPaper ? [ownPaper.key] : i.paper && !paperBelongsToOther(i, f.paper?.props) ? [i.paper] : [""],
      ...(i.student ? { student: i.student } : {}),
      on: i.day,
      items_total: Math.max(1, itemsTotal),
      wrong: [],
      ...(c.correction !== undefined ? { correction: c.correction } : {}),
      sees,
    };
  },
  fixtures: {
    ok: baseFixture,
    refused: {
      input: { student: PUPILS.vega.key, day: TODAY, paper: "c-no-such-paper" },
      facts: { papers_open: [], board: [] },
      edits: { mode: "papers" },
      stops: ["paper_missing"],
      ends: "stopped",
    },
    drift: { ...baseFixture, edits: { mode: "written", written: { [rigelWrittenKey]: "right" } }, ends: "question" },
    unverified: { ...baseFixture, edits: { mode: "written", written: { [rigelWrittenKey]: "right" } }, ends: "not_kept" },
  },
});
