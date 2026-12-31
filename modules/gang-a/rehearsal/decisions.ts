/**
 * D (the decisions of the rehearsal) and R (their resolutions into screen presses):
 * zod forms, freeze manifests, separation of first and second lists, and the D+R join (F1, F1b).
 * Faults in input lines are reported only by line number and code, never with line text.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { HOMEWORK_HOWS } from "../contract/vocabulary.ts";

/** Error carrying only a safe machine code and optional safe location (never input data text). */
export class RehearsalRefusal extends Error {
  constructor(readonly code: string, readonly where = "") {
    super(where ? `${code}: ${where}` : code);
    this.name = "RehearsalRefusal";
  }
}

export const decisionField = z.enum(["attendance", "daily_test", "previous_homework", "progress", "homework", "memo", "other", "none"]);
export type DecisionField = z.infer<typeof decisionField>;
export const isNonRecordField = (f: DecisionField): boolean => f === "other" || f === "none";

export const decisionSource = z.union([
  z.strictObject({ file: z.string().min(1), line: z.number().int().min(1) }),
  z.strictObject({ prompt_at: z.string().min(1), cli: z.string().min(1).optional() }),
  z.literal("memory"),
  z.literal("from_record"),
]);
export type DecisionSource = z.infer<typeof decisionSource>;

/** One JSON line of D (F1): `{id, sid?, day, pupil, field, kind, value, source, after_save}`. */
export const decision = z.strictObject({
  id: z.string().min(1).max(120),
  sid: z.string().min(1).max(200).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Number of the LMS, or his word for the pupil. */
  pupil: z.string().min(1).max(120).regex(/\S/),
  field: decisionField,
  kind: z.string().min(1).max(80),
  /** What he said, as text. */
  value: z.string(),
  source: decisionSource,
  after_save: z.boolean(),
});
export type Decision = z.infer<typeof decision>;
export type DecisionListKind = "first" | "second";
export type FreezeTarget = "d" | "r";

/** Press kinds that `presses.ts` knows (F1b, F1d, F1h, F1i). */
export const RESOLUTION_PRESS_KINDS = [
  "attendance",
  "not_here",
  "homework_check",
  "homework_given",
  "daily_test_points",
  "section_done",
  "blank_test_done",
  "preview_done",
  "memo",
  "class_notice",
  "take_notice",
  "take_line",
  "line_ending",
  "line_fix",
  "set_day",
  "reminder",
  "clinic_chosen",
  "choose_clinic",
  "take_test",
  "mark_paper",
  "mark_answers",
  "judge_item",
  "call_marked",
  "keep_step",
  "uncheck_homework",
  "with",
  "progress_text",
  "homework_text",
] as const;
export type ResolutionPressKind = (typeof RESOLUTION_PRESS_KINDS)[number];
export const resolutionPressKind = z.enum(RESOLUTION_PRESS_KINDS);

/** Calendar kinds that the page actually sends (`screen/class-days.ts:9` + `screen/jobs/model/next-time.ts:17`). `moved_lesson` has no button. */
export const PAGE_CALENDAR_KINDS = ["closed", "exam", "extra_lesson", "as_usual"] as const;
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const lmsId = z.string().regex(/^[0-9]{1,32}$/);
const GENERIC_PRESS_KINDS = RESOLUTION_PRESS_KINDS.filter(
  (k): k is Exclude<ResolutionPressKind, "class_notice" | "set_day" | "take_line" | "take_notice" | "line_ending" | "line_fix" | "homework_given"> =>
    k !== "class_notice" && k !== "set_day" && k !== "take_line" && k !== "take_notice" && k !== "line_ending" && k !== "line_fix" && k !== "homework_given",
) as [
  Exclude<ResolutionPressKind, "class_notice" | "set_day" | "take_line" | "take_notice" | "line_ending" | "line_fix" | "homework_given">,
  ...Exclude<ResolutionPressKind, "class_notice" | "set_day" | "take_line" | "take_notice" | "line_ending" | "line_fix" | "homework_given">[],
];

/** One JSON line of R (F1b, F1h): a press resolution, a class notice, a calendar day, a taken notice/line, or an `outside` entry. */
export const resolutionPress = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.enum(GENERIC_PRESS_KINDS),
  value: z.unknown(),
});
export const resolutionClassNotice = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: z.union([lmsId, z.literal("class")]).optional(),
  kind: z.literal("class_notice"),
  value: z.unknown(),
});
export const resolutionTakeNotice = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.literal("take_notice"),
  value: z.union([
    z.strictObject({ notice: z.string().min(1).max(200) }),
    z.strictObject({ calendar: isoDay }),
  ]),
});
export const resolutionTakeLine = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.literal("take_line"),
  value: z.union([
    z.strictObject({ key: z.string().min(1).max(200), as_done: z.boolean().optional() }),
    z.strictObject({ kind: z.enum(["carryover", "clinic", "maybe", "absent"]), as_done: z.boolean().optional() }),
  ]),
});
export const resolutionLineEnding = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.literal("line_ending"),
  value: z.union([
    z.strictObject({ ending: z.literal("havruta"), count: z.number().int().min(0).optional() }),
    z.strictObject({ ending: z.enum(["wrong", "ongoing"]), line: z.string().min(1).max(300) }),
  ]),
});
export const resolutionLineFix = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.literal("line_fix"),
  value: z.union([
    z.strictObject({ fix: z.literal("clear_hw_grade"), line: z.string().min(1).max(300).optional() }),
    z.strictObject({ fix: z.enum(["leave_out", "take_line"]), line: z.string().min(1).max(300) }),
  ]),
});
export const resolutionSetDay = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: z.union([lmsId, z.literal("class")]).optional(),
  kind: z.literal("set_day"),
  value: z.strictObject({
    day: isoDay,
    kind: z.enum(PAGE_CALENDAR_KINDS),
    label: z.string().min(1).max(120).optional(),
    pupil: lmsId.optional(),
  }),
}).refine((r) => {
  const topPupil = r.pupil && r.pupil !== "class" ? r.pupil : undefined;
  if (topPupil && r.value.pupil && topPupil !== r.value.pupil) return false;
  const target = r.value.pupil ?? topPupil;
  // `exam` is only offered on the whole-class calendar (`screen/class-days.ts:9`); `next-time.ts:17` has no `exam` button.
  return !(target !== undefined && r.value.kind === "exam");
}, { message: "set_day_form_invalid" });
const homeworkHowList = z.array(z.enum(HOMEWORK_HOWS)).min(1).max(4);
export const resolutionHomeworkGiven = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay,
  pupil: lmsId,
  kind: z.literal("homework_given"),
  value: z.looseObject({
    how: z.record(z.string().min(1).max(220), homeworkHowList).optional(),
  }),
});
export const resolutionOutside = z.strictObject({
  of: z.string().min(1).max(120),
  day: isoDay.optional(),
  pupil: lmsId.optional(),
  kind: z.literal("outside"),
  why: z.string().min(1).max(200),
});
export const resolution = z.union([
  resolutionClassNotice,
  resolutionSetDay,
  resolutionTakeNotice,
  resolutionTakeLine,
  resolutionLineEnding,
  resolutionLineFix,
  resolutionHomeworkGiven,
  resolutionPress,
  resolutionOutside,
]);

/** One exact example of every R kind accepted by `parseResolutionsJsonl` (also printed by `main.ts needs`). */
export const R_EXAMPLES: Readonly<Record<ResolutionPressKind | "outside", Record<string, unknown>>> = {
  attendance: { of: "d-att", day: "2027-01-11", pupil: "10000001", kind: "attendance", value: "Y" },
  not_here: { of: "d-abs", day: "2027-01-11", pupil: "10000001", kind: "not_here", value: { here: false, reason: "ill" } },
  homework_check: { of: "d-hwc", day: "2027-01-11", pupil: "10000001", kind: "homework_check", value: { homework: "<homework_key>", grade: "4" } },
  homework_given: { of: "d-hwg", day: "2027-01-11", pupil: "10000001", kind: "homework_given", value: { due_on: "2027-01-13", units: ["<unit_key>", "paper:<paper_key>"], how: { "<unit_key>": ["solve", "correct"] } } },
  daily_test_points: { of: "d-dt", day: "2027-01-11", pupil: "10000001", kind: "daily_test_points", value: { sitting: "<sitting_key>", answers: [{ attempt_item: "<item_key>", result: "right" }], final_points: "90" } },
  section_done: { of: "d-sec", day: "2027-01-11", pupil: "10000001", kind: "section_done", value: { section: "<unit_key>", verdict: "done" } },
  blank_test_done: { of: "d-bt", day: "2027-01-11", pupil: "10000001", kind: "blank_test_done", value: { unit: "<unit_key>", done: true } },
  preview_done: { of: "d-pv", day: "2027-01-11", pupil: "10000001", kind: "preview_done", value: { unit: "<unit_key>", done: true } },
  memo: { of: "d-memo", day: "2027-01-11", pupil: "10000001", kind: "memo", value: "- <memo line>" },
  class_notice: { of: "d-cn", day: "2027-01-11", pupil: "class", kind: "class_notice", value: { text: "<notice text>", due_on: "2027-01-11", until_on: "2027-01-25" } },
  take_notice: { of: "d-tn", day: "2027-01-11", pupil: "10000001", kind: "take_notice", value: { calendar: "2027-01-15" } },
  take_line: { of: "d-tl", day: "2027-01-11", pupil: "10000001", kind: "take_line", value: { key: "carry:0", as_done: false } },
  line_ending: { of: "d-le", day: "2027-01-11", pupil: "10000001", kind: "line_ending", value: { ending: "havruta", count: 6 } },
  line_fix: { of: "d-lf", day: "2027-01-11", pupil: "10000001", kind: "line_fix", value: { fix: "leave_out", line: "<line or label>" } },
  set_day: { of: "d-day", day: "2027-01-11", pupil: "class", kind: "set_day", value: { day: "2027-01-15", kind: "closed", label: "휴원" } },
  reminder: { of: "d-rem", day: "2027-01-11", pupil: "10000001", kind: "reminder", value: { text: "<follow-up text>", kind: "follow_up", due: "2027-01-13" } },
  clinic_chosen: { of: "d-clc", day: "2027-01-11", pupil: "10000001", kind: "clinic_chosen", value: { title: "<title>", clinic_kind: "similar_items", occasion: "book_or_lesson", items: ["<item_key>"] } },
  choose_clinic: { of: "d-cl", day: "2027-01-11", pupil: "10000001", kind: "choose_clinic", value: { title: "<title>", clinic_kind: "similar_items", occasion: "book_or_lesson", items: ["<item_key>"] } },
  take_test: { of: "d-tt", day: "2027-01-11", pupil: "10000001", kind: "take_test", value: { unit: "<unit_key>", level: "basic", number: "12345", title: "<title>" } },
  mark_paper: { of: "d-mp", day: "2027-01-11", pupil: "10000001", kind: "mark_paper", value: { paper: "<paper_key>", items_total: 10, wrong: [{ number: 3, blank: false }] } },
  mark_answers: { of: "d-ma", day: "2027-01-11", pupil: "10000001", kind: "mark_answers", value: { sitting: "<sitting_key>", answers: [{ attempt_item: "<item_key>", result: "wrong" }], final_points: "80" } },
  judge_item: { of: "d-ji", day: "2027-01-11", pupil: "10000001", kind: "judge_item", value: { attempt_item: "<item_key>", verdict: "done", solved_again: true } },
  call_marked: { of: "d-cm", day: "2027-01-11", pupil: "10000001", kind: "call_marked", value: { paper: "<paper_key>", why: "old_record" } },
  keep_step: { of: "d-ks", day: "2027-01-11", pupil: "10000001", kind: "keep_step", value: { unit: "<unit_key>", step: "blank_test", done: true } },
  uncheck_homework: { of: "d-uh", day: "2027-01-11", pupil: "10000001", kind: "uncheck_homework", value: { homework: "<homework_key>" } },
  with: { of: "d-w", day: "2027-01-11", pupil: "10000001", kind: "with", value: { of: "d-other" } },
  progress_text: { of: "d-pt", day: "2027-01-11", pupil: "10000001", kind: "progress_text", value: "- <typed progress>" },
  homework_text: { of: "d-ht", day: "2027-01-11", pupil: "10000001", kind: "homework_text", value: "- <typed homework>" },
  outside: { of: "d-out", day: "2027-01-11", pupil: "10000001", kind: "outside", why: "<reason>" },
};
export const unsaidLine = z.strictObject({
  sid: z.string().min(1).max(200),
  why: z.string().min(1).max(300),
});
export type UnsaidLine = z.infer<typeof unsaidLine>;
export type Resolution = z.infer<typeof resolution>;
export type ResolutionPress = z.infer<typeof resolutionPress>;
export type ResolutionOutside = z.infer<typeof resolutionOutside>;

export interface ResolvedPress {
  id: string;
  /** 0-based index among R lines belonging to this D. */
  rIndex: number;
  day: string;
  pupil: string;
  field: DecisionField;
  kind: ResolutionPressKind;
  value: unknown;
  source: DecisionSource;
  after_save: boolean;
  list: DecisionListKind;
}

export interface OutsideResolution {
  id: string;
  day: string;
  pupil: string;
  field: DecisionField;
  kind: "outside";
  why: string;
  source: DecisionSource;
  after_save: boolean;
  list: DecisionListKind;
}

export const freezeFile = z.strictObject({
  list: z.enum(["first", "second"]),
  target: z.enum(["d", "r"]).optional(),
  decisions_path: z.string().min(1),
  decisions_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  notes_sha256: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
  frozen_at: z.string().min(1),
  count: z.number().int().min(0),
});
export type FreezeFile = z.infer<typeof freezeFile>;

export const sha256Text = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
export const sha256File = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

function safeIssueCode(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return "schema_invalid";
  const path = first.path.filter((p): p is string => typeof p === "string" && /^[a-z_]+$/.test(p)).join(".");
  const code = /^[a-z_]+$/.test(first.code) ? first.code : "schema_invalid";
  return path ? `${path}_${code}` : code;
}

/** Parses a JSONL file of decisions (F1). Never includes line text in errors. */
export function parseDecisionsJsonl(text: string): Decision[] {
  const out: Decision[] = [];
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new RehearsalRefusal("invalid_json", `line:${idx + 1}`);
    }
    const r = decision.safeParse(parsed);
    if (!r.success) {
      throw new RehearsalRefusal("invalid_decision", `line:${idx + 1}:${safeIssueCode(r.error)}`);
    }
    out.push(r.data);
  }
  return out;
}

/** Parses a JSONL file of resolutions R (F1b). Never includes line text in errors. */
export function parseResolutionsJsonl(text: string): Resolution[] {
  const out: Resolution[] = [];
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new RehearsalRefusal("invalid_json", `line:${idx + 1}`);
    }
    const r = (() => {
      if (typeof parsed === "object" && parsed !== null && "kind" in parsed) {
        const k = (parsed as { kind?: unknown }).kind;
        if (k === "set_day") return resolutionSetDay.safeParse(parsed);
        if (k === "take_notice") return resolutionTakeNotice.safeParse(parsed);
        if (k === "take_line") return resolutionTakeLine.safeParse(parsed);
        if (k === "line_ending") return resolutionLineEnding.safeParse(parsed);
        if (k === "line_fix") return resolutionLineFix.safeParse(parsed);
        if (k === "class_notice") return resolutionClassNotice.safeParse(parsed);
        if (k === "homework_given") return resolutionHomeworkGiven.safeParse(parsed);
        if (k === "outside") return resolutionOutside.safeParse(parsed);
      }
      return resolution.safeParse(parsed);
    })();
    if (!r.success) {
      throw new RehearsalRefusal("invalid_resolution", `line:${idx + 1}:${safeIssueCode(r.error)}`);
    }
    out.push(r.data);
  }
  return out;
}

/** Parses `unsaid.jsonl` (`{sid, why}` per line). Never includes line text in errors. */
export function parseUnsaidJsonl(text: string): UnsaidLine[] {
  const out: UnsaidLine[] = [];
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new RehearsalRefusal("invalid_json", `line:${idx + 1}`);
    }
    const r = unsaidLine.safeParse(parsed);
    if (!r.success) {
      throw new RehearsalRefusal("invalid_unsaid", `line:${idx + 1}:${safeIssueCode(r.error)}`);
    }
    out.push(r.data);
  }
  return out;
}

function collectFiles(path: string, root: string, out: Record<string, string>): void {
  const st = statSync(path);
  if (st.isDirectory()) {
    for (const name of readdirSync(path).sort()) {
      collectFiles(join(path, name), root, out);
    }
    return;
  }
  const key = path === root ? basename(path) : path.slice(root.length + 1);
  out[key] = sha256File(path);
}

/** SHA-256 digests of every notes file (or every file inside a notes directory). */
export function loadNotesDigests(notesPaths: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of notesPaths) {
    const p = resolve(raw);
    if (!existsSync(p)) throw new RehearsalRefusal("notes_missing");
    collectFiles(p, p, out);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Writes the freeze manifest for D or R and its notes files with mode 0600. */
export function writeFreeze(o: {
  list: DecisionListKind;
  target?: FreezeTarget;
  decisionsPath: string;
  notesPaths: readonly string[];
  outPath: string;
  now?: () => Date;
}): FreezeFile {
  const target: FreezeTarget = o.target ?? "d";
  const filePath = resolve(o.decisionsPath);
  if (!existsSync(filePath)) throw new RehearsalRefusal(target === "r" ? "resolutions_missing" : "decisions_missing");
  const raw = readFileSync(filePath, "utf8");
  let count: number;
  if (target === "d") {
    const decisions = parseDecisionsJsonl(raw);
    if (o.list === "first" && decisions.some((d) => d.source === "from_record")) {
      throw new RehearsalRefusal("from_record_in_first");
    }
    if (o.list === "second" && decisions.some((d) => d.source !== "from_record")) {
      throw new RehearsalRefusal("not_from_record_in_second");
    }
    count = decisions.length;
  } else {
    count = parseResolutionsJsonl(raw).length;
  }
  const manifest: FreezeFile = {
    list: o.list,
    target,
    decisions_path: basename(filePath),
    decisions_sha256: sha256Text(raw),
    notes_sha256: loadNotesDigests(o.notesPaths),
    frozen_at: (o.now ?? (() => new Date()))().toISOString(),
    count,
  };
  mkdirSync(dirname(resolve(o.outPath)), { recursive: true, mode: 0o700 });
  writeFileSync(resolve(o.outPath), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return manifest;
}

type FreezeError = { ok: false; code: "not_frozen" | "changed_after_freeze" | "seen_before_freeze" | "invalid_decisions" | "invalid_resolutions"; detail: string };

function verifyFreezeCommon(o: {
  list: DecisionListKind;
  target: FreezeTarget;
  filePath: string;
  freezePath: string;
  notesPaths?: readonly string[] | undefined;
  sFiles?: readonly string[] | undefined;
}): { ok: true; freeze: FreezeFile; raw: string } | FreezeError {
  const fPath = resolve(o.freezePath);
  if (!existsSync(fPath)) {
    return { ok: false, code: "not_frozen", detail: `${o.target}_${o.list}_not_frozen` };
  }
  let parsedFreeze: FreezeFile;
  try {
    parsedFreeze = freezeFile.parse(JSON.parse(readFileSync(fPath, "utf8")));
  } catch {
    return { ok: false, code: "changed_after_freeze", detail: "freeze_unreadable" };
  }
  if (parsedFreeze.list !== o.list) {
    return { ok: false, code: "changed_after_freeze", detail: "freeze_list_mismatch" };
  }
  if (parsedFreeze.target !== undefined && parsedFreeze.target !== o.target) {
    return { ok: false, code: "changed_after_freeze", detail: "freeze_target_mismatch" };
  }
  if (isAbsolute(parsedFreeze.decisions_path) || Object.keys(parsedFreeze.notes_sha256).some((k) => isAbsolute(k))) {
    return { ok: false, code: "changed_after_freeze", detail: "freeze_has_absolute_path" };
  }
  const dPath = resolve(o.filePath);
  if (!existsSync(dPath)) {
    return { ok: false, code: "changed_after_freeze", detail: "file_missing" };
  }
  const raw = readFileSync(dPath, "utf8");
  if (sha256Text(raw) !== parsedFreeze.decisions_sha256) {
    return { ok: false, code: "changed_after_freeze", detail: "digest_differs" };
  }
  if (o.notesPaths !== undefined) {
    let notesNow: Record<string, string>;
    try {
      notesNow = loadNotesDigests(o.notesPaths);
    } catch {
      return { ok: false, code: "changed_after_freeze", detail: "notes_missing" };
    }
    if (JSON.stringify(notesNow) !== JSON.stringify(parsedFreeze.notes_sha256)) {
      return { ok: false, code: "changed_after_freeze", detail: "notes_digest_differs" };
    }
  }
  if (o.list === "first" && o.sFiles && o.sFiles.length > 0) {
    const frozenMs = Date.parse(parsedFreeze.frozen_at);
    for (const sFile of o.sFiles) {
      if (!existsSync(sFile)) continue;
      const mtimeMs = statSync(sFile).mtimeMs;
      if (mtimeMs < frozenMs) {
        return { ok: false, code: "seen_before_freeze", detail: "seen_before_freeze" };
      }
    }
  }
  return { ok: true, freeze: parsedFreeze, raw };
}

/**
 * Verifies a freeze of D before a run (F1):
 * - `not_frozen` when the freeze file does not exist
 * - `changed_after_freeze` when D or any note changed (or notes disappeared)
 * - `seen_before_freeze` when an S file in the output is older than the freeze of the first list
 */
export function checkFreeze(o: {
  list: DecisionListKind;
  decisionsPath: string;
  freezePath: string;
  notesPaths?: readonly string[];
  sFiles?: readonly string[];
}): { ok: true; freeze: FreezeFile; decisions: Decision[] } | FreezeError {
  const checked = verifyFreezeCommon({
    list: o.list,
    target: "d",
    filePath: o.decisionsPath,
    freezePath: o.freezePath,
    notesPaths: o.notesPaths,
    sFiles: o.sFiles,
  });
  if (!checked.ok) return checked;
  try {
    return { ok: true, freeze: checked.freeze, decisions: parseDecisionsJsonl(checked.raw) };
  } catch (e) {
    return { ok: false, code: "invalid_decisions", detail: e instanceof RehearsalRefusal ? e.message : "invalid_decisions" };
  }
}

/** Verifies a freeze of R before a run (F1b). */
export function checkFreezeResolutions(o: {
  list: DecisionListKind;
  resolutionsPath: string;
  freezePath: string;
  notesPaths?: readonly string[];
  sFiles?: readonly string[];
}): { ok: true; freeze: FreezeFile; resolutions: Resolution[] } | FreezeError {
  const checked = verifyFreezeCommon({
    list: o.list,
    target: "r",
    filePath: o.resolutionsPath,
    freezePath: o.freezePath,
    notesPaths: o.notesPaths,
    sFiles: o.sFiles,
  });
  if (!checked.ok) return checked;
  try {
    return { ok: true, freeze: checked.freeze, resolutions: parseResolutionsJsonl(checked.raw) };
  } catch (e) {
    return { ok: false, code: "invalid_resolutions", detail: e instanceof RehearsalRefusal ? e.message : "invalid_resolutions" };
  }
}

const isCodeField = (f: DecisionField): boolean => f === "attendance" || f === "daily_test" || f === "previous_homework";

/** Canonical key identifying which line of S a decision covers. */
export function lineKeyOf(d: Decision, normalizePupil: (p: string) => string = (p) => p): string {
  const prefix = `${d.day}|${normalizePupil(d.pupil)}|${d.field}`;
  if (isCodeField(d.field)) return prefix;
  return `${prefix}|${d.value.trim()}`;
}

/**
 * Verifies the separation between the first list (own words) and the second list (`from_record`):
 * - First list must contain no `from_record`.
 * - Second list must contain only `from_record`.
 * - Second list may cover only lines of S that the first list does not cover.
 */
export function checkSecondList(
  first: readonly Decision[],
  second: readonly Decision[],
  normalizePupil: (p: string) => string = (p) => p,
): { ok: true } | { ok: false; code: "from_record_in_first" | "not_from_record_in_second" | "second_overlaps_first"; detail: string } {
  if (first.some((d) => d.source === "from_record")) {
    return { ok: false, code: "from_record_in_first", detail: "from_record_in_first" };
  }
  if (second.some((d) => d.source !== "from_record")) {
    return { ok: false, code: "not_from_record_in_second", detail: "not_from_record_in_second" };
  }
  const covered = new Set(first.filter((d) => !isNonRecordField(d.field)).map((d) => lineKeyOf(d, normalizePupil)));
  for (const d of second) {
    if (isNonRecordField(d.field)) continue;
    const k = lineKeyOf(d, normalizePupil);
    if (covered.has(k)) {
      return { ok: false, code: "second_overlaps_first", detail: "second_overlaps_first" };
    }
  }
  return { ok: true };
}

/**
 * Joins D and R for one list (F1b):
 * - A line of R whose `of` stands in no D is refused (`resolved_nothing`).
 * - A D without any line in R is returned in `unresolved` (`not_resolved`), never left out.
 * - Several lines of R for one D yield several `ResolvedPress` entries.
 * - `{of, kind: "outside", why}` goes to `outside`, not as a miss.
 */
export function joinDecisionsAndResolutions(
  decisions: readonly Decision[],
  resolutions: readonly Resolution[],
  list: DecisionListKind = "first",
  knownIds?: ReadonlySet<string>,
):
  | { ok: true; presses: ResolvedPress[]; outside: OutsideResolution[]; unresolved: Decision[] }
  | { ok: false; code: "resolved_nothing" | "duplicate_decision_id" | "with_target_missing" | "with_cycle"; detail: string } {
  const byId = new Map<string, Decision>();
  for (const d of decisions) {
    if (byId.has(d.id)) {
      return { ok: false, code: "duplicate_decision_id", detail: "duplicate_decision_id" };
    }
    byId.set(d.id, d);
  }
  const allIds = knownIds ?? new Set(byId.keys());
  const grouped = new Map<string, Resolution[]>();
  const withEdges = new Map<string, string[]>();
  for (const [idx, r] of resolutions.entries()) {
    if (!byId.has(r.of)) {
      return { ok: false, code: "resolved_nothing", detail: `r_line:${idx + 1}` };
    }
    if (r.kind === "with") {
      const target = typeof r.value === "object" && r.value !== null && typeof (r.value as { of?: unknown }).of === "string"
        ? (r.value as { of: string }).of.trim()
        : "";
      if (!target || (!byId.has(target) && !allIds.has(target))) {
        return { ok: false, code: "with_target_missing", detail: `r_line:${idx + 1}` };
      }
      if (target === r.of) {
        return { ok: false, code: "with_cycle", detail: `r_line:${idx + 1}` };
      }
      const edges = withEdges.get(r.of) ?? [];
      edges.push(target);
      withEdges.set(r.of, edges);
    }
    const arr = grouped.get(r.of) ?? [];
    arr.push(r);
    grouped.set(r.of, arr);
  }
  // Detect cycles among `with` links inside this list.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of withEdges.get(id) ?? []) {
      if (hasCycle(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const id of withEdges.keys()) {
    if (hasCycle(id)) {
      return { ok: false, code: "with_cycle", detail: "with_cycle" };
    }
  }

  const presses: ResolvedPress[] = [];
  const outside: OutsideResolution[] = [];
  const unresolved: Decision[] = [];
  for (const d of decisions) {
    const rs = grouped.get(d.id);
    if (!rs || rs.length === 0) {
      unresolved.push(d);
      continue;
    }
    let rIndex = 0;
    for (const r of rs) {
      if (r.kind === "outside") {
        outside.push({
          id: d.id,
          day: r.day ?? d.day,
          pupil: r.pupil ?? d.pupil,
          field: d.field,
          kind: "outside",
          why: r.why,
          source: d.source,
          after_save: d.after_save,
          list,
        });
      } else {
        presses.push({
          id: d.id,
          rIndex: rIndex++,
          day: r.day,
          pupil: r.pupil ?? (r.kind === "set_day" && r.value.pupil ? r.value.pupil : "class"),
          field: d.field,
          kind: r.kind,
          value: r.value,
          source: d.source,
          after_save: d.after_save,
          list,
        });
      }
    }
  }
  return { ok: true, presses, outside, unresolved };
}
