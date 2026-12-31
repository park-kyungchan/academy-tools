/** An exam from his chosen items: a pool or a paper on the LMS, and later its assignment to single pupils. Neither can be taken back. */
import { z } from "zod";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { EXAM, itemKey, PUPILS, TODAY } from "../../invented/class.ts";
import { storeRef } from "../../keys.ts";
import { MAX_EXAM_ITEMS, MAX_POOL_ITEMS, type Outcome } from "../../ops/table.ts";
import { addDays } from "../../rules.ts";
import { metWord } from "../../rules/clinic.ts";
import { ledgerSays } from "../carry-out.ts";
import { effect, job, type Call, type Fixture, type JobKind, type Seen, type Sending } from "../kind.ts";
import { attempts, dataOf, digits, evenPointsCents, formatCents, inLine, main, objectOf, openThere, parseCents, planned, show, text, toWhom } from "../parts.ts";
import { findCall, missingTypes, search } from "../search.ts";

const TEST_KIND = "1161"; // the monthly exam, as edu-ops names it (S/exam.ts, --test-gubun)
/** `outerLectureKey`: the lecture of the LMS behind the item; a pool cannot be made without it (S/exam.ts:719). */
const candidate = z.strictObject({ key: digits, outerLectureKey: digits.optional(), type: z.enum(["obj", "sbj", "des"]), unitName: z.string(), /** Absent when nobody said; edu-ops takes a candidate without it. */ difficulty: z.number().int().min(1).max(4).optional(), points: z.number().positive().max(100).optional() });
/** `paper` is a finished paper of 100 points (summed in integer cents); `pool` carries no points at all. */
const make = z.strictObject({ as: z.enum(["paper", "pool"]), name: z.string().min(1).max(120), items: z.array(candidate).min(1).max(MAX_EXAM_ITEMS) }).superRefine((val, ctx) => {
  if (val.as === "pool") {
    val.items.forEach((it, idx) => {
      if (it.points !== undefined) ctx.addIssue({ code: "custom", path: ["items", idx, "points"], message: "a pool carries no points" });
      if (it.type === "obj") ctx.addIssue({ code: "custom", path: ["items", idx, "type"], message: "a pool takes written answers only (sbj or des)" });
    });
    return;
  }
  let totalCents = 0;
  let allValid = true;
  val.items.forEach((it, idx) => {
    if (it.points === undefined) {
      allValid = false;
      ctx.addIssue({ code: "custom", path: ["items", idx, "points"], message: "points required for a paper" });
      return;
    }
    const c = parseCents(it.points);
    if (c === null || c <= 0 || c > 10000) {
      allValid = false;
      ctx.addIssue({ code: "custom", path: ["items", idx, "points"], message: "points must be > 0 and <= 100 with at most 2 decimals" });
      return;
    }
    totalCents += c;
  });
  if (allValid && totalCents !== 10000) {
    ctx.addIssue({ code: "custom", path: ["items"], message: `points sum to ${formatCents(totalCents)}, not 100` });
  }
});
type Make = z.infer<typeof make>;
const when = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const classDigits = z.string().regex(/^[0-9]{1,15}$/);
/** Pupils by name and number, because the LMS asks for both; the content is restricted in the store. */
const assign = z.strictObject({ paper: digits, name: z.string().min(1).max(120), items: z.number().int().min(1).max(MAX_EXAM_ITEMS), minutes: z.number().int().min(1).max(300), start: when, end: when, targets: z.array(z.strictObject({ studentName: z.string(), studentKey: digits, gradeNo: classDigits, clsNo: classDigits })).min(1).max(40) });
type Assign = z.infer<typeof assign>;

const slot = z.object({
  key: z.string(),
  revision: z.string().optional(),
  number: z.number().int(),
  item: z.string(),
  outer_key: z.string(),
  label: z.string(),
  item_type: z.string().optional(),
  /** "": nobody said. */
  difficulty: z.string(),
  written: z.number().int(),
  meant_to_catch: z.string(),
  /** "": nobody said; "0" is his word. */
  expected_percent: z.string(),
  points: z.string(),
  candidates: z.union([z.string(), z.array(z.unknown())]).optional(),
  unit: z.string().optional(),
  form: z.string().optional(),
  item_type_label: z.string().optional(),
  purpose_by: z.string().optional(),
});
const examPupilRow = z.object({ student: z.string(), name: z.string(), sittings: z.number().int(), left_out: z.number().int().default(0) });
const openExamRow = z.object({ key: z.string(), revision: z.string().optional(), title: z.string(), grade: z.string().default(""), student: z.string().default(""), state: z.string(), made_on: z.string().default(""), pupils: z.number().int().default(0), marked: z.number().int().default(0), lms_paper_no: z.string().default(""), lms_pool_no: z.string().default("") });
const studentRow = z.object({ key: z.string(), revision: z.string().optional(), name: z.string().default(""), slug: z.string().default(""), student_id: z.string().default(""), status: z.string().default("") });
const gradePupilRow = z.object({ student: z.string(), name: z.string(), lms: z.string().default(""), edition: z.string().default("") });
const lastExamRow = z.object({ key: z.string(), made_on: z.string(), state: z.string() });
const examMarkRow = z.object({ student: z.string(), sitting: z.string(), item: z.string().default(""), item_type: z.string().default(""), result: z.string().default(""), number: z.number().int().default(0), unsolved: z.number().int().default(0), type_label: z.string().default("") });
const bookUnitRow = z.object({ key: z.string(), parent: z.string().default(""), level: z.string(), title: z.string(), printed_no: z.string().default(""), position: z.number().int().default(0), page: z.number().int().default(0), paper_no: z.string().default("") });
const itemRow = z.object({ key: z.string(), label: z.string(), unit: z.string().default(""), item_type: z.string().default(""), item_type_label: z.string().default(""), difficulty: z.string().default(""), form: z.string().default(""), outer_key: z.string().default("") });
const itemTypeRow = z.object({ key: z.string(), label: z.string().default(""), unit: z.string().default("") });
const typeWrongRow = z.object({ item_type: z.string(), wrong_pupils: z.number().int(), tried_pupils: z.number().int(), wrong_answers: z.number().int().default(0), last_wrong_on: z.string().default("") });
const metRow = z.object({ item: z.string(), student: z.string(), day: z.string().default(""), where: z.string().default(""), result: z.string().default(""), help: z.string().default(""), result_day: z.string().default("") });
const firstTryRow = z.object({ student: z.string(), unit: z.string(), items: z.number().int(), wrong: z.number().int() });
const openEffectRow = z.object({ key: z.string(), kind: z.string(), subject: z.string().default(""), thing: z.string().default(""), state: z.string().default("") });

const studentRef = z.union([z.string(), z.looseObject({ native_key: z.string() })]);
const input = z.object({ paper: z.string().min(1), day: z.string(), group: z.string().min(1), grade: z.string().optional(), student: z.string().optional() });
const facts = z.object({
  paper: objectOf({
    title: z.string(),
    state: z.string(),
    kind: z.string(),
    grade: z.string().optional(),
    student: studentRef.optional(),
    made_on: z.string().optional(),
    lms_paper_no: z.string().optional(),
    lms_pool_no: z.string().optional(),
    clinic_attempt: z.string().optional(),
  }),
  slots: z.array(slot),
  exam_pupils: z.array(examPupilRow).default([]),
  exams_open: z.array(openExamRow).default([]),
  students: z.array(studentRow).default([]),
  grade_pupils: z.array(gradePupilRow).default([]),
  last_exam: z.array(lastExamRow).default([]),
  exam_marks: z.array(examMarkRow).default([]),
  book_units: z.array(bookUnitRow).default([]),
  candidate_items: z.array(itemRow).default([]),
  item_types: z.array(itemTypeRow).default([]),
  type_wrong: z.array(typeWrongRow).default([]),
  met_items: z.array(metRow).default([]),
  first_tries: z.array(firstTryRow).default([]),
  open_effects: z.array(openEffectRow).default([]),
  print_check: z.number().int().default(0),
  search_result: z.unknown().optional(),
  roster: z.unknown().optional(),
});
const edits = z.object({
  as: make.shape.as.default("paper"),
  assign: assign.omit({ paper: true }).optional(),
  want_assign: z.boolean().optional(),
  grade: z.string().optional(),
  student: z.string().optional(),
  edition: z.string().optional(),
  search: search.optional(),
});
type Input = z.infer<typeof input>; type Facts = z.infer<typeof facts>; type Edits = z.infer<typeof edits>;
export type ExamSlotFact = z.infer<typeof slot>;
export type ExamForm = "obj" | "sbj" | "des";

/** Parses `sql_exam_slots.candidates` whether it arrives as JSON text or an already-parsed list. */
export function parseCandidateKeys(raw: unknown): string[] {
  let list: unknown[] = [];
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try { const parsed: unknown = JSON.parse(raw); list = Array.isArray(parsed) ? parsed : []; } catch { return []; }
  } else if (Array.isArray(raw)) {
    list = raw;
  }
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry === "string" && entry) out.push(entry);
    else if (typeof entry === "object" && entry !== null && typeof (entry as { native_key?: unknown }).native_key === "string") {
      out.push((entry as { native_key: string }).native_key);
    }
  }
  return [...new Set(out)];
}

/** Extracts the key from a student ref or plain string. */
export const refKey = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null && typeof (v as { native_key?: unknown }).native_key === "string") return (v as { native_key: string }).native_key;
  return "";
};

const gradeOf = (f: Record<string, unknown>, i: Input, e: Edits): string => {
  if (e.grade !== undefined) return e.grade;
  const paper = f["paper"] as { props?: { grade?: unknown } } | null | undefined;
  if (typeof paper?.props?.grade === "string" && paper.props.grade) return paper.props.grade;
  return i.grade ?? "";
};

const studentOf = (f: Record<string, unknown>, i: Input, e: Edits): string => {
  if (e.student !== undefined) return e.student;
  const paper = f["paper"] as { props?: { student?: unknown } } | null | undefined;
  const fromPaper = refKey(paper?.props?.student);
  if (fromPaper) return fromPaper;
  return i.student ?? "";
};

const editionOf = (f: Record<string, unknown>, e: Edits): string => {
  if (e.edition) return e.edition;
  const gp = Array.isArray(f["grade_pupils"]) ? (f["grade_pupils"] as { edition?: string }[]) : [];
  return gp.find((p) => p.edition)?.edition ?? "";
};

const searchItemKeys = (raw: unknown): string[] => {
  const parsed = z.looseObject({ items: z.array(z.looseObject({ key: z.string() })) }).safeParse(raw);
  return parsed.success ? parsed.data.items.map((x) => x.key) : [];
};

const searchTypeKeys = (raw: unknown): string[] => {
  const parsed = z.looseObject({ items: z.array(z.looseObject({ type: z.union([z.string(), z.number()]).optional() })) }).safeParse(raw);
  return parsed.success ? parsed.data.items.map((x) => (x.type === undefined ? "" : String(x.type))).filter(Boolean) : [];
};

const itemTypeKeysFrom = (f: Record<string, unknown>): string[] => {
  const keys: string[] = [];
  const rawSlots = Array.isArray(f["slots"]) ? (f["slots"] as { item_type?: string }[]) : [];
  for (const s of rawSlots) if (s.item_type) keys.push(s.item_type);
  const cands = Array.isArray(f["candidate_items"]) ? (f["candidate_items"] as { item_type?: string }[]) : [];
  for (const c of cands) if (c.item_type) keys.push(c.item_type);
  keys.push(...searchTypeKeys(f["search_result"]));
  return [...new Set(keys)].slice(0, 500);
};

const candidateKeysFrom = (f: Record<string, unknown>): string[] => {
  const keys: string[] = [];
  const rawSlots = Array.isArray(f["slots"]) ? (f["slots"] as { item?: string; candidates?: unknown }[]) : [];
  for (const s of rawSlots) {
    if (s.item) keys.push(s.item);
    keys.push(...parseCandidateKeys(s.candidates));
  }
  keys.push(...searchItemKeys(f["search_result"]));
  return [...new Set(keys)].slice(0, 500);
};

const pupilKeysFrom = (f: Record<string, unknown>, i: Input, e: Edits): string[] => {
  const ep = Array.isArray(f["exam_pupils"]) ? (f["exam_pupils"] as { student: string }[]).map((p) => p.student).filter(Boolean) : [];
  if (ep.length > 0) return [...new Set(ep)].slice(0, 100);
  const keys: string[] = [];
  const gp = Array.isArray(f["grade_pupils"]) ? (f["grade_pupils"] as { student: string }[]) : [];
  for (const p of gp) if (p.student) keys.push(p.student);
  const single = studentOf(f, i, e);
  if (single) keys.push(single);
  return [...new Set(keys)].slice(0, 100);
};

const sinceFrom = (f: Record<string, unknown>): string => {
  const last = Array.isArray(f["last_exam"]) ? (f["last_exam"] as { made_on?: string }[]) : [];
  return last[0]?.made_on || "2020-01-01";
};

const typeWrongSinceFrom = (f: Record<string, unknown>, day: string): string => {
  const last = Array.isArray(f["last_exam"]) ? (f["last_exam"] as { made_on?: string }[]) : [];
  if (last[0]?.made_on) return last[0].made_on;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? addDays(day, -60) : "2020-01-01";
};

const knownFormOf = (form: string | undefined, written: number): ExamForm | null => {
  if (form === "obj" || form === "sbj" || form === "des") return form;
  if (written === 1) return "des";
  return null;
};

const formWordOf = (form: ExamForm | ""): string => (form === "des" ? "ep_group_des" : form === "sbj" ? "ep_group_sbj" : form === "obj" ? "ep_group_obj" : "ep_form_unknown");
const purposeByWordOf = (by: string | undefined): string => (by === "code" ? "ep_by_rule" : by === "model" ? "ep_by_model" : by === "nobody" ? "ep_nobody_said" : "ep_by_teacher");

/** Cleanly extracts roster class numbers when `read.roster` provides them. */
export interface RosterClass { studentKey: string; studentName: string; gradeNo: string; clsNo: string }
export function parseRosterClasses(raw: unknown): RosterClass[] {
  if (typeof raw !== "object" || raw === null) return [];
  const obj = raw as Record<string, unknown>;
  const out: RosterClass[] = [];
  const push = (e: Record<string, unknown>): void => {
    const key = String(e["studentKey"] ?? e["student_pri_no"] ?? e["user_key"] ?? "");
    const gradeNo = typeof e["gradeNo"] === "string" || typeof e["gradeNo"] === "number" ? String(e["gradeNo"]) : "";
    const clsNo = typeof e["clsNo"] === "string" || typeof e["clsNo"] === "number" ? String(e["clsNo"]) : "";
    const studentName = String(e["studentName"] ?? e["student_name"] ?? e["user_name"] ?? "");
    if (/^[0-9]{1,32}$/.test(key)) out.push({ studentKey: key, studentName, gradeNo, clsNo });
  };
  for (const field of ["targets", "todayClass", "students"]) {
    const arr = obj[field];
    if (Array.isArray(arr)) for (const x of arr) if (typeof x === "object" && x !== null) push(x as Record<string, unknown>);
  }
  return out;
}

const slotKeyOf = (s: { number: number; item: string; form: ExamForm | ""; difficulty: string; expected_percent: string; purpose_by: string; points: string; outer_key: string; unit: string; candidates: string[] }): string =>
  JSON.stringify([s.number, s.item, s.form, s.difficulty, s.expected_percent, s.purpose_by, s.points, s.outer_key, s.unit, s.candidates]);

const slots = [1, 2].map((n) => ({ key: `${EXAM}|${n}`, number: n, item: itemKey(20 + n), outer_key: `90000000060${n}`, label: `ZZ item ${20 + n}`, difficulty: "2", written: 0, form: "obj", meant_to_catch: "Counts the number itself as no divisor", expected_percent: "70", points: "50" }));
const paper = { key: EXAM, revision: "r1", props: { title: "Winter review M1", state: "chosen", kind: "exam" } };
const emptyLists = { exam_pupils: [], exams_open: [], students: [], grade_pupils: [], last_exam: [], exam_marks: [], book_units: [], candidate_items: [], item_types: [], type_wrong: [], met_items: [], first_tries: [], open_effects: [], print_check: 0 };
const base: Fixture<Input, Facts, Edits> = { input: { paper: EXAM, day: TODAY, group: "M1" }, facts: { paper, slots, ...emptyLists }, edits: { as: "paper", assign: undefined }, stops: [], effect: "exam_paper", ends: "confirmed" };
const giving: Omit<Assign, "paper"> = { name: "Winter review M1", items: 2, minutes: 50, start: "2027-01-25 18:00", end: "2027-01-25 19:00", targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "7", clsNo: "1" }] };

/** The ledger of the sends knows the call by its plan. Without the plan it lists every open attempt of an exam, and reads nothing on the LMS. */
const look = (e: Sending<unknown>): Call[] => [{ op: "exam.reconcile", input: e.plan ? { plan: `${e.plan}/plan.json` } : { lost: true } }];
/**
 * For a paper and a pool the ledger looks by content, so the same items under another plan are this very paper. An assignment it finds by
 * paper and pupil only: one of another plan may be for another day.
 */
function looked(seen: readonly Outcome[], e: Sending<unknown>, trace: (key: string) => Record<string, string>, sameContent: boolean): Seen {
  const a = dataOf(seen, 0, attempts);
  // Without the plan the list holds other papers too: none of them is taken for this one by its content.
  return a ? ledgerSays(a.attempts, e.approve, trace, sameContent && e.plan !== "") : { is: "cannot_tell", why: "not_known_there" };
}
/**
 * With the plan the list is of this very thing. Without it (`--plan-lost`) only the attempt of our own plan is known to be it, so only
 * that one is closed; while another of the same way is open and ours is not, nobody can say that nothing of this thing is open.
 */
const tell = (kinds: readonly string[]) => (seen: readonly Outcome[], happened: boolean, e: Sending<unknown>): Call[] | null => {
  if (e.plan) return openThere(seen, happened)?.map((x) => ({ op: "exam.abandon", input: { plan: `${e.plan}/plan.json`, ...x } })) ?? null;
  const a = dataOf(seen, 0, attempts);
  if (!a) return null;
  const open = a.attempts.filter((x) => x.state === "uncertain" && (x.kind === undefined || kinds.includes(x.kind))), ours = open.filter((x) => e.approve !== "" && x.planSha256 === e.approve);
  if (ours.length === 0) return open.length ? null : [];
  return happened || ours.some((x) => !x.abandonSha256) ? null : ours.map((x) => ({ op: "exam.abandon", input: { lost: true, attempt: x.attemptId, approve: x.abandonSha256! } }));
};

const window = (c: Assign, dir: string) => ({ paper: c.paper, name: c.name, items: c.items, targets: `${dir}/targets.json`, start: c.start, end: c.end, minutes: c.minutes });

interface BesideExam {
  paperState: string;
  grade: string;
  student: string;
  paperNo: string;
  poolNo: string;
  clinicAttempt: string;
  hasOpenEffect: boolean;
  marksCount: number;
  isPrinted: boolean;
  lastExamDay: string;
  edition: string;
  hasNumber: boolean;
  slots: { number: number; item: string; label: string; form: ExamForm | ""; difficulty: string; meant_to_catch: string; expected_percent: string; purpose_by: string; points: string; outer_key: string; unit: string; item_type_label: string; candidates: string[] }[];
  unknownFormSlots: number[];
  poolChoiceSlots: number[];
  missingClassPupils: { student: string; name: string }[];
  candidates: { key: string; label: string; unit: string; item_type: string; item_type_label: string; difficulty: string; form: string; outer_key: string; type_wrong_pupils: number; type_tried_pupils: number; type_last_wrong_on: string }[];
  typeWrong: { item_type: string; wrong_pupils: number; tried_pupils: number; wrong_answers: number; last_wrong_on: string }[];
  examPupils: { student: string; name: string; sittings: number; left_out: number }[];
  gradePupils: { student: string; name: string; lms: string; edition: string }[];
  openExams: { key: string; title: string; grade: string; student: string; state: string; made_on: string; pupils: number; marked: number; lms_paper_no: string; lms_pool_no: string }[];
  students: { key: string; name: string; student_id: string; status: string }[];
  bookUnits: { key: string; parent: string; level: string; title: string; printed_no: string; position: number }[];
  metItems: { item: string; student: string; day: string; where: string; result: string; help: string; result_day: string; name: string }[];
  firstTries: { student: string; name: string; unit: string; items: number; wrong: number }[];
  roster: RosterClass[];
  missingTypes: string[];
  metWordText: string;
  searchItems: string[];
}

const exam: Omit<JobKind<Input, Facts, Edits, Make | Assign>, "effects"> = {
  id: "exam_paper", input, facts, edits,
  reads: (i, _dir, e) => [
    { name: "paper", from: "object", type: "paper", key: i.paper },
    { name: "slots", from: "store", fn: "sql_exam_slots", args: { paper: i.paper } },
    { name: "exam_pupils", from: "store", fn: "sql_exam_pupils", args: { paper: i.paper } },
    { name: "exams_open", from: "store", fn: "sql_exams_open", args: {} },
    { name: "students", from: "store", fn: "sql_students", args: {} },
    { name: "exam_marks", from: "store", fn: "sql_exam_marks", args: { paper: i.paper } },
    { name: "open_effects", from: "store", fn: "sql_effects_open", args: {} },
    { name: "print_check", from: "store", fn: "sql_papers_printed", args: { papers: [storeRef("paper", i.paper)] } },
    { name: "grade_pupils", from: "store", fn: "sql_pupils_by_grade", args: (f) => ({ grade: gradeOf(f, i, e), day: i.day }) },
    { name: "last_exam", from: "store", fn: "sql_last_exam", args: (f) => ({ grade: gradeOf(f, i, e), student: studentOf(f, i, e) }) },
    { name: "book_units", from: "store", fn: "sql_book", args: (f) => ({ edition: editionOf(f, e) }) },
    { name: "search_result", from: "op", call: () => (e.search ? findCall(e.search) : null) },
    { name: "roster", from: "op", call: () => (e.assign || e.want_assign ? { op: "read.roster", input: {} } : null) },
    { name: "candidate_items", from: "store", fn: "sql_items_by_keys", args: (f) => ({ list: candidateKeysFrom(f) }) },
    { name: "item_types", from: "store", fn: "sql_item_types", args: (f) => ({ list: itemTypeKeysFrom(f) }) },
    { name: "type_wrong", from: "store", fn: "sql_type_wrong", args: (f) => ({ students: pupilKeysFrom(f, i, e), types: itemTypeKeysFrom(f), since: typeWrongSinceFrom(f, i.day) }) },
    { name: "met_items", from: "store", fn: "sql_items_met", args: (f) => ({ students: pupilKeysFrom(f, i, e), items: candidateKeysFrom(f) }) },
    { name: "first_tries", from: "store", fn: "sql_first_tries_by_unit", args: (f) => ({ students: pupilKeysFrom(f, i, e), since: sinceFrom(f) }) },
  ],
  derive: (i, f, e) => {
    const title = f.paper?.props.title ?? "";
    const props = f.paper?.props, number = props?.lms_paper_no ?? "", pool = props?.lms_pool_no ?? "";
    const clinicAttempt = props?.clinic_attempt ?? "";
    const hasOpenEffect = f.open_effects.some((x) => x.kind === "exam_paper" && x.thing === i.paper);
    const marksCount = f.exam_marks.length;
    const isPrinted = f.print_check > 0 || props?.state === "printed";
    const hasNumber = Boolean(clinicAttempt || number || pool || hasOpenEffect || marksCount > 0);
    const grade = gradeOf(f as unknown as Record<string, unknown>, i, e);
    const student = studentOf(f as unknown as Record<string, unknown>, i, e);
    const nameByStudent = new Map<string, string>();
    const lmsByStudent = new Map<string, string>();
    for (const s of f.students) { nameByStudent.set(s.key, s.name || s.slug); if (s.student_id) lmsByStudent.set(s.key, s.student_id); }
    for (const p of f.grade_pupils) { if (!nameByStudent.has(p.student)) nameByStudent.set(p.student, p.name); if (p.lms && !lmsByStudent.has(p.student)) lmsByStudent.set(p.student, p.lms); }
    for (const p of f.exam_pupils) if (!nameByStudent.has(p.student)) nameByStudent.set(p.student, p.name);
    const rosterRows = parseRosterClasses(f.roster);
    const rosterByKey = new Map(rosterRows.map((r) => [r.studentKey, r]));
    const missingClassPupils = f.roster === undefined || f.roster === null
      ? []
      : f.exam_pupils
        .filter((p) => {
          const lmsKey = lmsByStudent.get(p.student) ?? "";
          const r = lmsKey ? rosterByKey.get(lmsKey) : undefined;
          return !r || !/^[0-9]{1,15}$/.test(r.gradeNo) || !/^[0-9]{1,15}$/.test(r.clsNo);
        })
        .map((p) => ({ student: p.student, name: p.name }));
    const unknownFormSlots = f.slots.filter((s) => knownFormOf(s.form, s.written) === null).map((s) => s.number);
    const poolChoiceSlots = e.as === "pool" ? f.slots.filter((s) => knownFormOf(s.form, s.written) === "obj").map((s) => s.number) : [];
    const allPointsUnset = f.slots.every((s) => s.points.trim() === "");
    const slotCents = f.slots.map((s, idx) => {
      if (e.as === "pool") return null;
      if (allPointsUnset) return evenPointsCents(f.slots.length, idx);
      const c = parseCents(s.points);
      return c !== null && c > 0 && c <= 10000 ? c : null;
    });
    const totalCents = e.as === "paper" && slotCents.every((c): c is number => c !== null)
      ? slotCents.reduce((a, b) => a + b, 0)
      : null;
    const candidateByKey = new Map<string, z.infer<typeof itemRow>>();
    for (const c of f.candidate_items) candidateByKey.set(c.key, c);
    // Parse search results if any (R33, R34)
    const searchItems = searchItemKeys(f.search_result);
    const searchMissing = f.search_result ? missingTypes(f.search_result) : [];
    const searchMet = (() => {
      if (!f.search_result || typeof f.search_result !== "object") return "";
      const sr = f.search_result as { missing?: { attempts?: unknown } };
      if (!sr.missing?.attempts) return "";
      const mw = metWord(sr as Parameters<typeof metWord>[0], i.day);
      return mw.word === "not_known_days" || mw.word === "not_known_tests" ? `${mw.word}:${mw.n}` : mw.word;
    })();
    const typeLabelByKey = new Map<string, string>();
    const typeUnitByKey = new Map<string, string>();
    for (const t of f.item_types) {
      if (t.key && t.label) typeLabelByKey.set(t.key, t.label);
      if (t.key && t.unit) typeUnitByKey.set(t.key, t.unit);
    }
    for (const c of f.candidate_items) if (c.item_type && c.item_type_label && !typeLabelByKey.has(c.item_type)) typeLabelByKey.set(c.item_type, c.item_type_label);
    for (const s of f.slots) if (s.item_type && s.item_type_label && !typeLabelByKey.has(s.item_type)) typeLabelByKey.set(s.item_type, s.item_type_label);
    const searchParsed = z.looseObject({
      items: z.array(z.looseObject({ key: z.string(), label: z.string().default(""), type: z.union([z.string(), z.number()]).default(""), difficulty: z.string().default(""), form: z.string().default("") })),
      missing: z.looseObject({ types: z.array(z.looseObject({ type: z.union([z.string(), z.number()]), name: z.string().nullable().optional() })).optional() }).optional(),
    }).safeParse(f.search_result);
    const said = (v: string | null | undefined): string => (v && v !== "not known" ? v : "");
    if (searchParsed.success) {
      for (const mt of searchParsed.data.missing?.types ?? []) {
        const k = String(mt.type), name = said(mt.name);
        if (k && name && !typeLabelByKey.has(k)) typeLabelByKey.set(k, name);
      }
      for (const si of searchParsed.data.items) {
        const typeKey = String(si.type);
        const typeLabel = typeLabelByKey.get(typeKey) || said(si.label);
        if (!candidateByKey.has(si.key)) {
          candidateByKey.set(si.key, {
            key: si.key, label: si.label, unit: typeUnitByKey.get(typeKey) ?? "", item_type: typeKey, item_type_label: typeLabel,
            // Never turn "not known" into 0 or a digit.
            difficulty: /^[1-4]$/.test(si.difficulty) ? si.difficulty : "",
            form: si.form === "obj" || si.form === "sbj" || si.form === "des" ? si.form : "",
            outer_key: "",
          });
        } else {
          const existing = candidateByKey.get(si.key)!;
          if (!existing.item_type_label && typeLabel) existing.item_type_label = typeLabel;
        }
      }
    }
    const beside: BesideExam = {
      paperState: props?.state ?? "",
      grade, student,
      paperNo: number, poolNo: pool, clinicAttempt,
      hasOpenEffect, marksCount, isPrinted, hasNumber,
      lastExamDay: f.last_exam[0]?.made_on ?? "",
      edition: editionOf(f as unknown as Record<string, unknown>, e),
      slots: f.slots.map((s) => ({
        number: s.number, item: s.item, label: s.label,
        form: knownFormOf(s.form, s.written) ?? "",
        difficulty: s.difficulty,
        meant_to_catch: s.meant_to_catch,
        expected_percent: s.expected_percent,
        purpose_by: s.purpose_by ?? "",
        points: s.points,
        outer_key: s.outer_key,
        unit: s.unit ?? "",
        item_type_label: s.item_type_label ?? "",
        candidates: parseCandidateKeys(s.candidates),
      })),
      unknownFormSlots,
      poolChoiceSlots,
      missingClassPupils,
      candidates: (() => {
        const byType = new Map(f.type_wrong.map((tw) => [tw.item_type, tw]));
        return [...candidateByKey.values()].map((c) => {
          const tw = c.item_type ? byType.get(c.item_type) : undefined;
          return { ...c, type_wrong_pupils: tw?.wrong_pupils ?? 0, type_tried_pupils: tw?.tried_pupils ?? 0, type_last_wrong_on: tw?.last_wrong_on ?? "" };
        });
      })(),
      typeWrong: f.type_wrong,
      examPupils: f.exam_pupils,
      gradePupils: f.grade_pupils,
      openExams: f.exams_open,
      students: f.students.map((s) => ({ key: s.key, name: s.name || s.slug, student_id: s.student_id, status: s.status })),
      bookUnits: f.book_units,
      metItems: f.met_items.map((m) => ({ ...m, name: nameByStudent.get(m.student) ?? m.student })),
      firstTries: f.first_tries.map((ft) => ({ ...ft, name: nameByStudent.get(ft.student) ?? ft.student })),
      roster: rosterRows,
      missingTypes: searchMissing,
      metWordText: searchMet,
      searchItems,
    };
    const common = { subject: `class:${i.group}`, thing: i.paper, day: i.day, base: "", decisions: [], sittings: [], beside };
    if (e.assign) {
      const badTarget = e.assign.targets.length === 0 || e.assign.targets.some((t) => !/^[0-9]{1,15}$/.test(t.gradeNo) || !/^[0-9]{1,15}$/.test(t.clsNo));
      return {
        ...common, recipient: "lms:assign", content: { ...e.assign, paper: number },
        stops: [
          ...(!f.paper ? ["paper_missing"] : !number ? [pool ? "is_a_pool" : "paper_has_no_number"] : []),
          ...(e.assign.items === f.slots.length ? [] : ["exam_items_differ"]),
          ...(badTarget ? ["target_unknown"] : []),
          ...(e.assign.targets.length > 40 ? ["too_many_pupils"] : []),
        ],
      };
    }
    return {
      ...common, recipient: "lms:exam",
      content: {
        as: e.as,
        name: title,
        items: f.slots.map((s, idx) => {
          const itemForm = knownFormOf(s.form, s.written);
          const ptsCents = slotCents[idx];
          return {
            key: s.item,
            ...(s.outer_key ? { outerLectureKey: s.outer_key } : {}),
            type: (itemForm ?? "unknown") as ExamForm,
            unitName: s.label,
            ...(s.difficulty === "" ? {} : { difficulty: Number(s.difficulty) }),
            ...(e.as === "paper" && ptsCents != null ? { points: ptsCents / 100 } : {}),
          };
        }),
      },
      stops: [
        ...(!f.paper ? ["paper_missing"] : hasNumber ? ["paper_made_already"] : f.paper.props.state === "draft" ? ["not_chosen_yet"] : f.paper.props.state !== "chosen" && f.paper.props.state !== "printed" ? ["not_an_exam_draft"] : []), ...(f.slots.length ? [] : ["exam_empty"]),
        ...(f.slots.some((s) => !s.item || !s.meant_to_catch || s.expected_percent === "") ? ["purpose_missing"] : []),
        ...(unknownFormSlots.length ? ["item_form_unknown"] : []),
        ...(poolChoiceSlots.length ? ["pool_choice_item"] : []),
        ...(e.as === "paper" && f.slots.length > 0 && totalCents !== 10000 ? ["points_not_100"] : []),
        ...(e.as === "pool" && f.slots.length > MAX_POOL_ITEMS ? ["pool_size"] : []), ...(e.as === "pool" && f.slots.some((s) => !s.outer_key) ? ["lecture_missing"] : []),
      ],
    };
  },
  unseen: ["items.*.key", "items.*.outerLectureKey", "paper", "targets.*.studentKey"],
  view: (d, size) => {
    const b = (d.beside ?? undefined) as BesideExam | undefined;
    const metaBlocks = b ? [
      {
        is: "list" as const, word: "ep_meta",
        lines: [
          { key: "state", kind: "ep_state", choice: b.paperState || "none", text: "" },
          ...(b.grade ? [{ key: "grade", text: b.grade }] : []),
          ...(b.student ? [{ key: "student", text: b.student }] : []),
          ...(b.paperNo ? [{ key: "lms_paper_no", text: b.paperNo }] : []),
          ...(b.poolNo ? [{ key: "lms_pool_no", text: b.poolNo }] : []),
          ...(b.clinicAttempt ? [{ key: "clinic_attempt", text: b.clinicAttempt }] : []),
          { key: "marks", text: String(b.marksCount) },
          { key: "open_effect", kind: "ep_making", choice: b.hasOpenEffect ? "ep_yes_flag" : "ep_no_flag", text: "" },
          { key: "printed", kind: "ep_printed_flag", choice: b.isPrinted ? "ep_yes_flag" : "ep_no_flag", text: "" },
          ...(b.lastExamDay ? [{ key: "last_exam", text: b.lastExamDay }] : []),
          ...(b.edition ? [{ key: "edition", text: b.edition }] : []),
          ...(b.missingTypes.length ? [{ key: "missing_types", text: b.missingTypes.join(",") }] : []),
          ...(b.metWordText ? [{ key: "met_word", text: b.metWordText }] : []),
          ...(b.searchItems.length ? [{ key: "search_items", text: b.searchItems.join(",") }] : []),
          ...(b.unknownFormSlots.length ? [{ key: "item_form_unknown_nos", text: b.unknownFormSlots.join(", ") }] : []),
          ...(b.poolChoiceSlots.length ? [{ key: "pool_choice_nos", text: b.poolChoiceSlots.join(", ") }] : []),
        ],
      },
      ...(b.openExams.length ? [{
        is: "list" as const, word: "ep_open_exams",
        lines: b.openExams.map((x) => ({ key: JSON.stringify([x.key, x.grade, x.student, x.state, x.made_on, x.pupils, x.marked, x.lms_paper_no, x.lms_pool_no]), text: x.title, kind: "ep_state", choice: x.state, mark: (x.state === "draft" ? "open" : "good") as "open" | "good" })),
      }] : []),
      ...(b.gradePupils.length ? [{
        is: "list" as const, word: "ep_grade_pupils",
        lines: b.gradePupils.map((p) => ({ key: JSON.stringify([p.student, p.lms, p.edition]), text: p.name })),
      }] : []),
      ...(b.examPupils.length ? [{
        is: "list" as const, word: "ep_exam_pupils",
        lines: b.examPupils.map((p) => ({ key: JSON.stringify([p.student, p.sittings, p.left_out]), text: p.name })),
      }] : []),
      ...(b.students.length ? [{
        is: "list" as const, word: "ep_all_students",
        lines: b.students.map((s) => ({ key: JSON.stringify([s.key, s.student_id, s.status]), text: s.name })),
      }] : []),
      ...(b.bookUnits.length ? [{
        is: "list" as const, word: "ep_units",
        lines: b.bookUnits.map((u) => ({ key: JSON.stringify([u.key, u.parent, u.level, u.printed_no, u.position]), text: u.title })),
      }] : []),
      ...(b.slots.length ? [{
        is: "list" as const, word: "ep_slots_detail",
        lines: b.slots.map((s) => ({ key: slotKeyOf(s), text: s.meant_to_catch || s.label, kind: formWordOf(s.form), choice: purposeByWordOf(s.purpose_by), mark: (!s.item || !s.meant_to_catch || s.expected_percent === "" ? "open" : "good") as "open" | "good" })),
      }] : []),
      ...(b.candidates.length ? [{
        is: "list" as const, word: "ep_candidates_detail",
        lines: b.candidates.map((c) => ({ key: JSON.stringify([c.key, c.unit, c.item_type, c.item_type_label, c.difficulty, c.form, c.outer_key, c.type_wrong_pupils, c.type_tried_pupils, c.type_last_wrong_on]), text: c.label })),
      }] : []),
      ...(b.metItems.length ? [{
        is: "list" as const, word: "ep_met_detail",
        lines: b.metItems.map((m) => ({ key: JSON.stringify([m.item, m.student, m.day, m.where, m.result, m.help, m.result_day]), text: m.day ? `${m.name}, ${m.day}` : m.name, mark: "warn" as const })),
      }] : []),
      ...(b.firstTries.length ? [{
        is: "list" as const, word: "ep_first_tries",
        lines: b.firstTries.map((ft) => ({ key: JSON.stringify([ft.student, ft.unit, ft.items, ft.wrong]), text: `${ft.name}: ${ft.items - ft.wrong} / ${ft.items}` })),
      }] : []),
      ...(b.roster.length ? [{
        is: "list" as const, word: "ep_roster_read",
        lines: b.roster.map((r) => ({ key: JSON.stringify([r.studentKey, r.gradeNo, r.clsNo]), text: r.studentName })),
      }] : []),
    ] : [];

    if ("targets" in d.content) {
      return show(size, "exam_assign", [
        text("exam", d.content.name), text("time", `${d.content.start} - ${d.content.end}`), text("minutes", String(d.content.minutes)), text("items", String(d.content.items)),
        { is: "list", word: "pupils", lines: d.content.targets.map((t) => ({ text: `${t.studentName}, ${t.gradeNo}-${t.clsNo}`, key: t.studentKey })) },
        ...(b?.missingClassPupils.length ? [{ is: "list" as const, word: "ep_left_out_pupils", lines: b.missingClassPupils.map((p) => ({ text: p.name, key: p.student, mark: "warn" as const })) }] : []),
        toWhom(d.recipient),
        ...metaBlocks,
      ], [main("assign_exam", "request_effect", d.stops)]);
    }
    const hideMake = Boolean(b?.hasNumber);
    return show(size, "exam_paper", [
      text("exam", d.content.name), text("make_as", d.content.as),
      { is: "list", word: "items", lines: d.content.items.map((x) => ({ text: inLine(x.unitName, x.type, x.difficulty, x.points), key: x.key })) },
      toWhom(d.recipient),
      ...metaBlocks,
    ], hideMake ? [] : [main(d.content.as === "pool" ? "make_pool" : "make_paper", "request_effect", d.stops)]);
  },
  press: (_i, d, f) => ({
    do: "request_effect", kind: "targets" in d.content ? "exam_assign" : "exam_paper",
    subject: d.subject, thing: d.thing, paper: d.thing, day: d.day, recipient: d.recipient,
    content: d.content, base: d.base, papers: [], sheets_total: 0,
    sees: [
      ...(f.paper ? [`paper:${f.paper.key}`] : []),
      ...f.slots.map((s) => `exam_slot:${f.paper?.key ?? d.thing}|${s.number}`),
    ],
  }),
  fixtures: {
    ok: base,
    refused: { ...base, facts: { paper, slots: [slots[0]!, { ...slots[1]!, meant_to_catch: "", points: "40" }], ...emptyLists }, stops: ["purpose_missing", "points_not_100"], ends: "refused" },
    drift: { ...base, facts: { paper: { ...paper, props: { ...paper.props, lms_paper_no: "950000000001" } }, slots, ...emptyLists }, edits: { as: "paper", assign: giving }, effect: "exam_assign", ends: "refused" },
    unverified: { ...base, ends: "uncertain" },
  },
};

export default job<Input, Facts, Edits, never>({
  ...(exam as unknown as Omit<JobKind<Input, Facts, Edits, never>, "effects">),
  effects: [
    effect<Make>({
      kind: "exam_paper", rule: EFFECT_RULES.exam_paper, content: make,
      files: (e) => ({ "candidates.json": JSON.stringify({ candidates: e.content.items }) }),
      prepare: (e) => [
        { op: "exam.draft", input: { name: e.content.name, kind: TEST_KIND, candidates: `${e.dir}/candidates.json`, out: `${e.dir}/draft.json` } },
        e.content.as === "pool" ? { op: "exam.pool_plan", input: { draft: `${e.dir}/draft.json`, title: e.content.name, out: `${e.dir}/plan.json` } } : { op: "exam.save_plan", input: { draft: `${e.dir}/draft.json`, out: `${e.dir}/plan.json` } },
      ],
      found: (answers) => planned(answers),
      act: (e, approve) => (e.content.as === "pool"
        ? { op: "exam.pool_save", input: { draft: `${e.dir}/draft.json`, title: e.content.name, plan: `${e.dir}/plan.json`, approve, journal: `${e.dir}/journal.json` } }
        : { op: "exam.save", input: { draft: `${e.dir}/draft.json`, plan: `${e.dir}/plan.json`, approve } }),
      gave: (a, e) => {
        const r = z.looseObject({ result: z.looseObject({ paperNo: z.union([z.string(), z.number()]).optional(), poolNo: z.union([z.string(), z.number()]).optional() }) }).safeParse(a).data?.result;
        return e.content.as === "pool" ? { pool: String(r?.poolNo ?? "") } : { paper: String(r?.paperNo ?? "") };
      },
      look, looked: (seen, e) => looked(seen, e, (key) => (e.content.as === "pool" ? { pool: key } : { paper: key }), true), tell: tell(["exam_save", "exam_pool"]),
    }),
    effect<Assign>({
      kind: "exam_assign", rule: EFFECT_RULES.exam_assign, content: assign,
      files: (e) => ({ "targets.json": JSON.stringify(e.content.targets.map((t) => ({ ...t, iden: "1" }))) }),
      prepare: (e) => [{ op: "exam.assign_plan", input: { ...window(e.content, e.dir), out: `${e.dir}/plan.json` } }],
      found: (answers) => planned(answers),
      act: (e, approve) => ({ op: "exam.assign", input: { plan: `${e.dir}/plan.json`, approve } }),
      gave: (_a, e) => ({ paper: e.content.paper }), look, looked: (seen, e) => looked(seen, e, () => ({ paper: e.content.paper }), false), tell: tell(["exam_assign"]),
    }),
  ],
});
