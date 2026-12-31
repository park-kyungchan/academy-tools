/**
 * Plain typed model and press handlers for `exam_paper` (R53–R58, R91, R59 data).
 * Holds all state, parsing, rules, and press logic; `screen/jobs/exam-paper.ts` only draws it.
 */
import type { ExamForm } from "../../../contract/job/kinds/exam-paper.ts";
import { evenPointsCents, parseCents } from "../../../contract/job/parts.ts";
import type { ViewBlock } from "../../../contract/messages/api.ts";
import { MAX_EXAM_ITEMS, MAX_POOL_ITEMS } from "../../../contract/ops/table.ts";
import { addDays } from "../../../contract/rules.ts";
import type { OpenJob } from "../../job.ts";

export type ExamTab = "begin" | "choose" | "pdf" | "lms" | "assign";

export interface ParsedSlotMeta {
  number: number;
  item: string;
  form: ExamForm;
  difficulty: string;
  /** Null when absent ("nobody said"); 0 is an explicit value. */
  expectedPercent: number | null;
  purposeBy: string;
  points: string;
  outerKey: string;
  unit: string;
  candidates: string[];
}

export interface MetInfo {
  item: string;
  student: string;
  who: string;
  day: string;
  where: string;
  result: string;
  help: string;
  resultDay: string;
}

export interface CandidateModel {
  key: string;
  label: string;
  unit: string;
  itemType: string;
  itemTypeLabel: string;
  /** "" when nobody said — never 0. */
  difficulty: string;
  form: string;
  outerKey: string;
  typeWrong: number;
  typeTried: number;
  typeLastWrongOn: string;
  met: MetInfo[];
  isChosen: boolean;
  /** The other number of this exam in which the same item stands; 0: none. Twice the same item is no exam, so it is not offered. */
  usedIn: number;
}

/** How the item of a number lies on the sheet: nothing there, pressed and not stored yet, stored, not taken by the store, or laid there and not sent, because it still wants his share. */
export type Lies = "empty" | "pinned" | "glued" | "fell" | "loose";
/** One fact about an item, from what was read. Two items are compared fact by fact, in this order. */
export interface Fact { about: "type" | "type_wrong" | "unit" | "difficulty" | "met" | "form"; text: string }
/** What is equal is said once; what differs stands on each, first and in the same order. */
export interface Compared { same: string[]; own: [string[], string[]] }
/** Why "with these items" cannot be pressed, and at which number. */
export interface ChooseStop { code: string; number: number }

export interface RuleWording {
  by: "code" | "model" | "nobody";
  meantToCatch: string;
  /** Null when no first tries exist — never 0. */
  expectedPercent: number | null;
}

export interface ExamSlotModel {
  number: number;
  item: string;
  label: string;
  form: ExamForm;
  difficulty: string;
  meantToCatch: string;
  expectedPercent: number | null;
  expectedTapOptions: readonly [20, 40, 60, 80];
  purposeBy: string;
  ruleWording: RuleWording;
  points: string;
  outerKey: string;
  unit: string;
  candidates: CandidateModel[];
  candidatePair: CandidateModel[];
  offset: number;
  hasMoreOthers: boolean;
  missingPurpose: boolean;
  missingOuterKey: boolean;
  metAny: boolean;
  /** Planned by the page and not in the store yet. */
  planned: boolean;
  lies: Lies;
  /** Another item than the one that was printed at this number. */
  changed: boolean;
  /** What he typed for "catches" and no press has carried yet; "" for none. */
  typedCatch: string;
  /** Who said the share: a rule, a model, he; "" when the store does not tell. */
  shareBy: "rule" | "model" | "his" | "";
  /** Only of the number under the lamp. */
  compared: Compared | null;
  unitTitle: string;
  /** What the pupils of this exam did at their first try in this unit; only who tried. */
  tries: { name: string; rate: number; items: number }[];
  /** "Others" is looked for at this moment, or there are none left. */
  others: "more" | "look" | "looking" | "none";
}

export interface FirstTryModel {
  student: string;
  name: string;
  unit: string;
  items: number;
  wrong: number;
  /** Null when items === 0 — never 0. */
  rate: number | null;
}

export interface ExamGroupModel {
  form: ExamForm;
  word: string;
  slots: ExamSlotModel[];
}

export interface ExamOpenItem {
  key: string;
  title: string;
  grade: string;
  student: string;
  state: string;
  madeOn: string;
  pupils: number;
  marked: number;
  lmsPaperNo: string;
  lmsPoolNo: string;
}

export interface ExamPupilOption {
  key: string;
  name: string;
  lms: string;
  edition: string;
  selected: boolean;
  sittings: number;
  leftOut: number;
}

export interface AssignTarget {
  studentName: string;
  studentKey: string;
  gradeNo: string;
  clsNo: string;
}

export interface ExamModel {
  loaded: boolean;
  reading: boolean;
  why: string;
  held: string;
  tab: ExamTab;
  hasExam: boolean;
  paperKey: string;
  paperTitle: string;
  paperState: string;
  grade: string;
  singleStudent: string;
  lmsPaperNo: string;
  lmsPoolNo: string;
  clinicAttempt: string;
  hasOpenEffect: boolean;
  marksCount: number;
  isPrinted: boolean;
  wasPrinted: boolean;
  hasPaperNumber: boolean;
  hasPoolNumber: boolean;
  isLocked: boolean;
  lastExamDay: string;
  edition: string;
  units: { key: string; parent: string; level: string; title: string; printedNo: string; position: number; selected: boolean }[];
  openExams: ExamOpenItem[];
  allStudents: { key: string; name: string; lms: string; status: string }[];
  gradePupils: ExamPupilOption[];
  examPupils: ExamPupilOption[];
  firstTries: FirstTryModel[];
  groups: ExamGroupModel[];
  slots: ExamSlotModel[];
  activeSlot: ExamSlotModel | null;
  chosenCount: number;
  itemCount: number;
  totalPoints: number;
  pointsOk: boolean;
  missingPurposeSlots: number[];
  hasMissingOuterKey: boolean;
  tooManyPupils: boolean;
  canChooseAll: boolean;
  chooseAllReason: string;
  chooseStop: ChooseStop | null;
  /** The numbers beyond the last stored one are only planned: he may end the exam here. */
  mayEndAt: number;
  /** The last search did not come back; what he had chosen stands all the same. */
  searchFailed: boolean;
  /** What was printed has other items, or another order, than what stands here now. */
  oldPrintsWrong: boolean;
  /** Printed before this page knew the items of it: nobody here can say whether it still fits. */
  oldPrintsMaybe: boolean;
  /** Numbers with typed words that are not on their way yet. */
  wordsWait: number[];
  grades: string[];
  teacher: string;
  beginForm: {
    mode: "grade" | "pupil";
    title: string;
    grade: string;
    student: string;
    itemCount: number;
    selectedPupils: string[];
    selectedUnits: string[];
    canBegin: boolean;
    beginReason: string;
  };
  pdf: {
    ready: boolean;
    reason: string;
    printedNotRight: boolean;
    noDifficultyNote: true;
    driveTeacherNote: true;
  };
  lms: {
    mode: "paper" | "pool";
    canMakeOnLms: boolean;
    noDeleteNotice: true;
    poolNot24: boolean;
    overPoolMax: boolean;
    overExamMax: boolean;
    reason: string;
  };
  canAssign: boolean;
  assignTargets: AssignTarget[];
  leftOutPupils: { key: string; name: string; why: "target_unknown" }[];
  assignForm: {
    day: string;
    start: string;
    end: string;
    minutes: number | null;
    defaultMinutes: number | null;
    needsMinutesInput: boolean;
    selectedPupils: string[];
    rosterLoaded: boolean;
    ready: boolean;
    reason: string;
  };
  missingTypes: string[];
  metWordText: string;
  /** True when view carries `data-n` count needed for seenWhole. */
  blockCount: number;
  maxPoolItems: number;
  maxExamItems: number;
}

const EXPECTED_TAPS: readonly [20, 40, 60, 80] = [20, 40, 60, 80];
const GROUP_ORDER: readonly ExamForm[] = ["obj", "sbj", "des"];
const GROUP_WORD: Readonly<Record<ExamForm, string>> = { obj: "ep_group_obj", sbj: "ep_group_sbj", des: "ep_group_des" };
const FORM_WORD: Readonly<Record<string, string>> = { obj: "ep_group_obj", sbj: "ep_group_sbj", des: "ep_group_des" };

/** Classifies an item into the LMS answer sheet group order: choice, short answer, written. */
export function groupOfForm(form: string, written: number): ExamForm {
  if (written === 1 || form === "des") return "des";
  if (form === "sbj") return "sbj";
  return "obj";
}

/** Distributes 100 points evenly across `total` items in integer hundredths so the sum is always exactly 100. */
export function evenPoints(total: number, index: number): number {
  return evenPointsCents(total, index) / 100;
}

export function evenPointsText(total: number, index: number): string {
  const v = evenPoints(total, index);
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/** Default exam duration (R57): 80 for grade 3, 100 for grades 4 and 5, null otherwise so he types it. */
export function defaultMinutesForGrade(grade: string): number | null {
  const g = grade.trim().toUpperCase();
  if (g === "3" || g === "E3" || g === "G3" || g === "초3") return 80;
  if (g === "4" || g === "E4" || g === "G4" || g === "초4" || g === "5" || g === "E5" || g === "G5" || g === "초5") return 100;
  return null;
}

function addMinutes(time: string, minutes: number): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return "19:00";
  const total = (Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function parseJsonArray(raw: string | undefined): unknown[] {
  if (!raw) return [];
  try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** Parses structured slot metadata encoded in `ep_slots_detail` line keys. */
export function parseSlotMeta(raw: string): ParsedSlotMeta {
  const arr = parseJsonArray(raw);
  const num = Number(arr[0] ?? 0);
  const item = typeof arr[1] === "string" ? arr[1] : "";
  const f = arr[2] === "des" || arr[2] === "sbj" ? arr[2] : "obj";
  const difficulty = typeof arr[3] === "string" ? arr[3] : "";
  const expRaw = typeof arr[4] === "string" ? arr[4] : "";
  const expectedPercent = expRaw !== "" && /^[0-9]+$/.test(expRaw) ? Number(expRaw) : null;
  const purposeBy = typeof arr[5] === "string" ? arr[5] : "";
  const points = typeof arr[6] === "string" ? arr[6] : "";
  const outerKey = typeof arr[7] === "string" ? arr[7] : "";
  const unit = typeof arr[8] === "string" ? arr[8] : "";
  const candidates = Array.isArray(arr[9]) ? arr[9].filter((x): x is string => typeof x === "string" && x !== "") : [];
  return { number: num, item, form: f, difficulty, expectedPercent, purposeBy, points, outerKey, unit, candidates };
}

function findListBlock(blocks: readonly ViewBlock[], word: string): Extract<ViewBlock, { is: "list" }> | undefined {
  return blocks.find((b): b is Extract<ViewBlock, { is: "list" }> => b.is === "list" && b.word === word);
}

function findTextBlock(blocks: readonly ViewBlock[], word: string): string {
  const b = blocks.find((x): x is Extract<ViewBlock, { is: "text" }> => x.is === "text" && x.word === word);
  return b?.text ?? "";
}

function parseCsvList(typed: Map<string, string>, key: string): string[] {
  const raw = typed.get(key);
  return raw ? raw.split(",").filter(Boolean) : [];
}

function ruleWordingFor(
  w: (code: string, fill?: Record<string, string | number>) => string,
  unit: string,
  itemTypeLabel: string,
  unitTitle: string,
  form: ExamForm,
  firstTries: readonly FirstTryModel[],
  pupilKeys: readonly string[],
): RuleWording {
  const formWord = w(FORM_WORD[form] ?? "ep_group_obj");
  const meantToCatch = itemTypeLabel
    ? w("ep_slot_catch_rule", { type: itemTypeLabel, form: formWord })
    : unitTitle ? w("ep_slot_catch_unit", { unit: unitTitle }) : w("ep_slot_catch_generic");
  // Expected share from the group's first tries on this unit; null when nobody has data (never 0!).
  const matching = firstTries.filter((ft) => ft.items > 0 && (!unit || ft.unit === unit) && (pupilKeys.length === 0 || pupilKeys.includes(ft.student)));
  const totalItems = matching.reduce((n, ft) => n + ft.items, 0);
  const totalWrong = matching.reduce((n, ft) => n + ft.wrong, 0);
  const expectedPercent = totalItems > 0 ? Math.round(((totalItems - totalWrong) / totalItems) * 100) : null;
  return { by: "code", meantToCatch, expectedPercent };
}

// ---- Why A rather than B -------------------------------------------------------------------------------------------------

type Say = (code: string, fill?: Record<string, string | number>) => string;
/** What differs stands on each in the same place, what is equal is said once. Nothing differs: both sides are empty, and that is said too. */
export function comparePair(a: readonly Fact[], b: readonly Fact[]): Compared {
  const like = new Set(a.filter((x) => b.some((y) => y.about === x.about && y.text === x.text)).map((x) => x.about)), rest = (of: readonly Fact[]): string[] => of.filter((x) => !like.has(x.about)).map((x) => x.text);
  return { same: a.filter((x) => like.has(x.about)).map((x) => x.text), own: [rest(a), rest(b)] };
}
/** A paper of ours that held the item is no proof that it was worked; a sitting tells its newest result, help and day. */
function metFact(w: Say, met: readonly MetInfo[]): string {
  if (met.length === 0) return w("ep_unmet");
  const fmtDay = (d: string): string => (d ? d.slice(5).replace("-", "/") : "");
  const lineOf = (x: MetInfo): string => {
    const day = fmtDay(x.resultDay || x.day);
    if (x.result === "right" || x.result === "wrong" || x.result === "blank") {
      const result = w(x.result);
      const help = x.help === "alone" || x.help === "helped" ? w(x.help) : "";
      if (help && day) return w("ep_met_result_help_day", { who: x.who, result, help, day });
      if (day) return w("ep_met_result_day", { who: x.who, result, day });
      if (help) return w("ep_met_result_help", { who: x.who, result, help });
      return w("ep_met_result", { who: x.who, result });
    }
    if (x.result === "unread") {
      return day ? w("ep_met_unread_day", { who: x.who, day }) : w("ep_met_unread", { who: x.who });
    }
    return w(x.day === "" ? "ep_met_once" : x.where === "paper" ? "ep_met_paper" : "ep_met_test", { who: x.who, day: fmtDay(x.day) });
  };
  return [...new Map(met.map((x) => [x.who, lineOf(x)])).values()].join(", ");
}
function typeWrongFact(w: Say, c: CandidateModel): string {
  if (c.typeTried <= 0) return w("ep_type_untried");
  if (c.typeWrong <= 0) return w("ep_type_all_right", { tried: c.typeTried });
  if (c.typeLastWrongOn) return w("ep_type_wrong_day", { wrong: c.typeWrong, tried: c.typeTried, day: c.typeLastWrongOn.slice(5).replace("-", "/") });
  return w("ep_type_wrong", { wrong: c.typeWrong, tried: c.typeTried });
}
function compareAt(w: Say, slot: ExamSlotModel, slots: readonly ExamSlotModel[], items: ReadonlyMap<string, ItemInfo>, titleOf: (unit: string) => string, tries: readonly FirstTryModel[], pupils: readonly string[]): Compared {
  const labels = new Map([...items.values()].filter((x) => x.itemType && x.itemTypeLabel).map((x) => [x.itemType, x.itemTypeLabel])), typeOf = (x: { itemType: string; itemTypeLabel: string } | undefined): string => x?.itemTypeLabel || labels.get(x?.itemType ?? "") || "";
  const others = slots.filter((s) => s.number !== slot.number && s.item !== ""), types = others.map((s) => typeOf(items.get(s.item))), levels = others.map((s) => s.difficulty || items.get(s.item)?.difficulty || "");
  // A number is counted only where all others are known: "none" would else say more than was read.
  const with_ = (text: string, all: readonly string[], mine: string): string => { if (all.includes("")) return text; const n = all.filter((x) => x === mine).length; return `${text} (${w(n === 0 ? "ep_in_none" : n === 1 ? "ep_in_one" : "ep_in_n", { n })})`; };
  const pair = slot.candidatePair, manyUnits = new Set(pair.map((c) => c.unit)).size > 1, anyTypeTried = pair.some((c) => c.typeTried > 0);
  const factsOf = (c: CandidateModel): Fact[] => {
    const type = typeOf(c), of = tries.filter((x) => x.unit === c.unit && pupils.includes(x.student)), done = of.reduce((n, x) => n + x.items, 0), wrong = of.reduce((n, x) => n + x.wrong, 0);
    return [
      { about: "type", text: type ? with_(type, types, type) : w("ep_type_unknown") },
      ...(anyTypeTried ? [{ about: "type_wrong" as const, text: typeWrongFact(w, c) }] : []),
      ...(manyUnits ? [{ about: "unit" as const, text: `${titleOf(c.unit) || w("not_known")}: ${done ? w("ep_unit_wrong", { wrong, of: done }) : w("ep_unit_untried")}` }] : []),
      { about: "difficulty", text: c.difficulty ? with_(w("ep_slot_reason_diff", { n: c.difficulty }), levels, c.difficulty) : w("ep_level_unknown") },
      { about: "met", text: metFact(w, c.met) },
      { about: "form", text: FORM_WORD[c.form] ? w(FORM_WORD[c.form]!) : w("ep_form_unknown") },
    ];
  };
  const [a, b] = pair.map(factsOf);
  return b ? comparePair(a!, b) : { same: [], own: [a!.map((x) => x.text), []] };
}

// ---- What only this page knows ------------------------------------------------------------------------------------------

type ItemInfo = { key: string; label: string; unit: string; itemType: string; itemTypeLabel: string; difficulty: string; form: string; outerKey: string; typeWrong: number; typeTried: number; typeLastWrongOn: string };
interface Bench {
  /** By number, what he pressed last: it lies under a pin until the store has it. `words`: typed ones that went with it. */
  laid: Map<number, { tap: string; item: string; meant: string; by: string; share: number | null; shown: string[]; words: string }>;
  /** An item without a share, laid where the store has another item with one: sent without a share, the store would keep that of the old item. */
  loose: Map<number, { item: string; shown: string[] }>;
  /** What he said of an item, by item: it does not go to another one, and it is there again with its own. */
  shares: Map<string, number>;
  /** "These 24" was pressed while typed words were still on their way: it goes when they are kept. */
  chooseAfter: boolean;
  /** Items that a search brought, by the search that brought them. An answer carries only the last search, so they are kept here. */
  found: Map<string, ItemInfo[]>;
  asked: Set<string>;
  /** The blocks of the last answer that had an exam: a search that fails takes the exam of the answer with it. */
  blocks: ViewBlock[];
  changed: Set<number>;
}
const benches = new WeakMap<OpenJob, Bench>();
export function benchOf(job: OpenJob): Bench {
  let b = benches.get(job);
  if (!b) { b = { laid: new Map(), loose: new Map(), shares: new Map(), chooseAfter: false, found: new Map(), asked: new Set(), blocks: [], changed: new Set() }; benches.set(job, b); }
  return b;
}
interface Wanted { want: { by: "unit"; unit: string } | { by: "like"; items: string[] }; count: number; lms?: string }
const searchKey = (s: unknown): string => {
  const w = (s as { want?: { by?: string; unit?: string; items?: string[] } } | undefined)?.want;
  return !w ? "" : w.by === "unit" ? `unit:${w.unit}` : `like:${(w.items ?? []).join(",")}`;
};
/** The number of a unit on the LMS out of its key here (`edition|unit`, `edition|unit|section`); "" when it has none. */
export function lmsUnit(key: string): string {
  if (/^\d+$/.test(key)) return key;
  const p = key.split("|");
  return p.length > 1 && p[0] !== "own" && /^\d+$/.test(p[1]!) ? p[1]! : "";
}
const DEFAULT_COUNT = 24, SEARCH_COUNT = 24;

/** Builds the complete plain model for the open `exam_paper` tool. */
export function model(job: OpenJob): ExamModel {
  const { desk, typed } = job;
  const w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill);
  const mine = benchOf(job), now = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
  const there = findListBlock(now, "ep_meta")?.lines.some((l) => l.key === "state" && l.choice !== "none") ?? false;
  const searchFailed = !findListBlock(now, "ep_meta") && Boolean(job.answer?.code) && job.answer?.code !== "reading" && job.edits["search"] !== undefined && mine.blocks.length > 0;
  if (there) mine.blocks = now;
  const allBlocks = searchFailed ? mine.blocks : now;
  const loaded = job.shown !== null && job.answer?.code !== "reading";
  const paperKey = String(job.input["paper"] ?? "");
  const paperObj = `paper:${paperKey}`;
  const held = job.held(paperObj);

  const metaBlock = findListBlock(allBlocks, "ep_meta");
  const metaText = (k: string): string => metaBlock?.lines.find((l) => l.key === k)?.text ?? "";
  const metaChoice = (k: string): string => metaBlock?.lines.find((l) => l.key === k)?.choice ?? "";
  const rawState = metaChoice("state");
  const paperState = rawState === "none" ? "" : rawState;
  const hasExam = paperState !== "";
  const paperTitle = findTextBlock(allBlocks, "exam");
  const grade = metaText("grade") || (typeof job.edits["grade"] === "string" ? job.edits["grade"] : String(job.input["grade"] ?? ""));
  const singleStudent = metaText("student") || (typeof job.edits["student"] === "string" ? job.edits["student"] : String(job.input["student"] ?? ""));
  const lmsPaperNo = metaText("lms_paper_no");
  const lmsPoolNo = metaText("lms_pool_no");
  const clinicAttempt = metaText("clinic_attempt");
  const hasOpenEffect = metaChoice("open_effect") === "ep_yes_flag";
  const marksCount = Number(metaText("marks") || "0");
  const isPrinted = metaChoice("printed") === "ep_yes_flag";
  const wasPrinted = isPrinted || paperState === "printed" || typed.get(`was_printed:${paperKey}`) === "yes";
  if (isPrinted || paperState === "printed") typed.set(`was_printed:${paperKey}`, "yes");
  const hasPaperNumber = Boolean(lmsPaperNo);
  const hasPoolNumber = Boolean(lmsPoolNo);
  const isLocked = hasPaperNumber || hasPoolNumber || Boolean(clinicAttempt) || hasOpenEffect || marksCount > 0;
  const lastExamDay = metaText("last_exam");
  const edition = metaText("edition");
  const missingTypes = metaText("missing_types") ? metaText("missing_types").split(",").filter(Boolean) : [];
  const metWordText = metaText("met_word");

  const openExams: ExamOpenItem[] = (findListBlock(allBlocks, "ep_open_exams")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return {
      key: String(a[0] ?? ""),
      title: l.text,
      grade: String(a[1] ?? ""),
      student: String(a[2] ?? ""),
      state: String(a[3] ?? l.choice ?? ""),
      madeOn: String(a[4] ?? ""),
      pupils: Number(a[5] ?? 0),
      marked: Number(a[6] ?? 0),
      lmsPaperNo: String(a[7] ?? ""),
      lmsPoolNo: String(a[8] ?? ""),
    };
  });

  const allStudents = (findListBlock(allBlocks, "ep_all_students")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return { key: String(a[0] ?? ""), name: l.text, lms: String(a[1] ?? ""), status: String(a[2] ?? "") };
  });

  const beginMode: "grade" | "pupil" = typed.get("begin_mode") === "pupil" ? "pupil" : "grade";
  const grades = [...new Set([String(job.input["grade"] ?? ""), ...openExams.map((x) => x.grade)].filter(Boolean))];
  const beginGrade = typed.get("begin_grade") ?? grade;
  const beginStudent = typed.get("begin_student") ?? (singleStudent || "");
  const beginFor = beginMode === "grade" ? beginGrade.trim() : allStudents.find((x) => x.key === beginStudent)?.name ?? "";
  const beginTitle = typed.get("begin_title") ?? (beginFor ? w(beginMode === "grade" ? "ep_title_grade" : "ep_title_pupil", { month: Number(job.day.slice(5, 7)), day: Number(job.day.slice(8, 10)), who: beginFor }) : "");
  const beginCountRaw = typed.get("begin_count");
  const itemCount = beginCountRaw && /^[0-9]+$/.test(beginCountRaw) ? Math.min(MAX_EXAM_ITEMS, Math.max(1, Number(beginCountRaw))) : DEFAULT_COUNT;

  const gradePupilsRaw = (findListBlock(allBlocks, "ep_grade_pupils")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return { key: String(a[0] ?? ""), name: l.text, lms: String(a[1] ?? ""), edition: String(a[2] ?? "") };
  });
  const storedBeginPupils = typed.get("begin_pupils");
  const selectedBeginPupils = storedBeginPupils !== undefined
    ? parseCsvList(typed, "begin_pupils")
    : beginMode === "pupil"
      ? (beginStudent ? [beginStudent] : [])
      // Beside an open exam the list is that of its grade: for another grade nobody is chosen by himself.
      : hasExam && beginGrade.trim() !== grade ? [] : gradePupilsRaw.map((p) => p.key);
  const gradePupils: ExamPupilOption[] = gradePupilsRaw.map((p) => ({
    ...p,
    selected: selectedBeginPupils.includes(p.key),
    sittings: 0,
    leftOut: 0,
  }));

  const examPupilsRaw = (findListBlock(allBlocks, "ep_exam_pupils")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return { key: String(a[0] ?? ""), name: l.text, sittings: Number(a[1] ?? 0), leftOut: Number(a[2] ?? 0) };
  });
  const lmsByStudent = new Map<string, string>();
  for (const s of allStudents) if (s.lms) lmsByStudent.set(s.key, s.lms);
  for (const gp of gradePupilsRaw) if (gp.lms) lmsByStudent.set(gp.key, gp.lms);
  const examPupils: ExamPupilOption[] = examPupilsRaw.map((p) => ({
    ...p,
    lms: lmsByStudent.get(p.key) ?? "",
    edition: "",
    selected: true,
  }));

  const rawUnits = (findListBlock(allBlocks, "ep_units")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return { key: String(a[0] ?? ""), parent: String(a[1] ?? ""), level: String(a[2] ?? ""), title: l.text, printedNo: String(a[3] ?? ""), position: Number(a[4] ?? 0) };
  });
  const storedUnits = typed.get("begin_units");
  const selectedUnits = storedUnits !== undefined ? parseCsvList(typed, "begin_units") : rawUnits.filter((u) => u.level === "small").map((u) => u.key);
  const units = rawUnits.map((u) => ({ ...u, selected: selectedUnits.includes(u.key) }));

  const metByItem = new Map<string, MetInfo[]>();
  for (const l of findListBlock(allBlocks, "ep_met_detail")?.lines ?? []) {
    const a = parseJsonArray(l.key);
    const item = String(a[0] ?? "");
    const student = String(a[1] ?? "");
    const day = String(a[2] ?? "");
    const where = String(a[3] ?? "");
    const result = String(a[4] ?? "");
    const help = String(a[5] ?? "");
    const resultDay = String(a[6] ?? "");
    const who = l.text.includes(", ") && day ? l.text.slice(0, l.text.lastIndexOf(", ")) : l.text;
    const list = metByItem.get(item) ?? [];
    list.push({ item, student, who, day, where, result, help, resultDay });
    metByItem.set(item, list);
  }

  const firstTries: FirstTryModel[] = (findListBlock(allBlocks, "ep_first_tries")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    const items = Number(a[2] ?? 0);
    const wrong = Number(a[3] ?? 0);
    const name = l.text.includes(": ") ? l.text.slice(0, l.text.indexOf(": ")) : l.text;
    return { student: String(a[0] ?? ""), name, unit: String(a[1] ?? ""), items, wrong, rate: items > 0 ? Math.round(((items - wrong) / items) * 100) : null };
  });

  const candidateMap = new Map<string, ItemInfo>();
  for (const l of findListBlock(allBlocks, "ep_candidates_detail")?.lines ?? []) {
    const a = parseJsonArray(l.key);
    const key = String(a[0] ?? "");
    if (!key) continue;
    candidateMap.set(key, {
      key,
      label: l.text,
      unit: String(a[1] ?? ""),
      itemType: String(a[2] ?? ""),
      itemTypeLabel: String(a[3] ?? ""),
      difficulty: String(a[4] ?? ""),
      form: String(a[5] ?? ""),
      outerKey: String(a[6] ?? ""),
      typeWrong: Number(a[7] ?? 0) || 0,
      typeTried: Number(a[8] ?? 0) || 0,
      typeLastWrongOn: String(a[9] ?? ""),
    });
  }

  const examPupilKeys = examPupils.map((p) => p.key);
  // What a search brought stays beside the exam: the next answer carries only the next search.
  const cameBy = searchKey(job.edits["search"]), brought = metaText("search_items").split(",").filter(Boolean);
  if (job.ready && !searchFailed && cameBy && there) {
    const unit = cameBy.startsWith("unit:") ? cameBy.slice(5) : "", unitKey = rawUnits.find((u) => u.level !== "section" && lmsUnit(u.key) === unit && unit)?.key ?? "";
    mine.found.set(cameBy, brought.flatMap((k) => { const c = candidateMap.get(k); return c ? [{ ...c, unit: c.unit || unitKey }] : []; }));
  }
  for (const list of mine.found.values()) for (const c of list) if (!candidateMap.has(c.key)) candidateMap.set(c.key, c);

  interface Raw { meta: ParsedSlotMeta; text: string; planned: boolean }
  const stored: Raw[] = (findListBlock(allBlocks, "ep_slots_detail")?.lines ?? []).map((l) => ({ meta: parseSlotMeta(l.key ?? ""), text: l.text, planned: false }));
  const lastStored = stored.reduce((n, r) => Math.max(n, r.meta.number), 0), changeable = hasExam && !isLocked && ["draft", "chosen", "printed"].includes(paperState);
  const planRaw = Number(typed.get("plan") ?? "0"), total = Math.min(MAX_EXAM_ITEMS, Math.max(lastStored, planRaw || (changeable && lastStored === 0 ? DEFAULT_COUNT : 0)));
  const ofExam = units.filter((u) => u.level === "small" && u.selected);
  const plannedUnit = (n: number): string => ofExam.length ? ofExam[Math.min(ofExam.length - 1, Math.floor(((n - 1) * ofExam.length) / Math.max(1, total)))]!.key : "";
  const raws: Raw[] = [...stored];
  if (changeable) for (let n = 1; n <= total; n++) if (!stored.some((r) => r.meta.number === n)) raws.push({ planned: true, text: "", meta: { number: n, item: "", form: "obj", difficulty: "", expectedPercent: null, purposeBy: "", points: "", outerKey: "", unit: "", candidates: [] } });
  // What he pressed and the store has not told back yet lies on the sheet as his, under a pin.
  const lies = new Map<number, Lies>();
  for (const [n, x] of [...mine.laid]) {
    const how = desk.said.get(x.tap)?.how, raw = raws.find((r) => r.meta.number === n);
    if (!raw || how === undefined || (how === "kept" && job.ready && job.heldForApproval(paperObj) === "")) { mine.laid.delete(n); continue; }
    // His words come back into the field: they stand nowhere else.
    if (how === "refused" || how === "question") { lies.set(n, "fell"); if (x.words && !typed.has(`catch:${n}`)) typed.set(`catch:${n}`, x.words); x.words = ""; continue; }
    lies.set(n, "pinned");
  }
  for (const [n, x] of [...mine.loose]) { const raw = raws.find((r) => r.meta.number === n); if (!raw || isLocked || (raw.meta.item === x.item && !mine.laid.has(n))) mine.loose.delete(n); else lies.set(n, "loose"); }
  const itemAt = (r: Raw): string => { const n = r.meta.number, how = lies.get(n); return how === "loose" ? mine.loose.get(n)!.item : how === "pinned" ? mine.laid.get(n)!.item : r.meta.item; };
  const usedIn = new Map<string, number>();
  for (const r of [...raws].sort((a, b) => a.meta.number - b.meta.number)) { const i = itemAt(r); if (i && !usedIn.has(i)) usedIn.set(i, r.meta.number); }
  const lastForms = new Map<number, ExamForm>(); let formNow: ExamForm = "obj";
  for (const r of [...raws].sort((a, b) => a.meta.number - b.meta.number)) { if (!r.planned) formNow = r.meta.form; lastForms.set(r.meta.number, formNow); }
  const unitTitleOf = (key: string): string => rawUnits.find((u) => u.key === key)?.title ?? "";
  const reading = !job.ready && !searchFailed;
  const parsedSlots: ExamSlotModel[] = raws.map((raw) => {
    const { meta } = raw, n = meta.number, item = itemAt(raw), swapped = item !== meta.item;
    const chosenInfo = item ? candidateMap.get(item) : undefined;
    const unit = typed.get(`unit_of:${n}`) || (swapped ? chosenInfo?.unit : "") || meta.unit || chosenInfo?.unit || plannedUnit(n), unitNo = lmsUnit(unit);
    const form = swapped && (chosenInfo?.form === "obj" || chosenInfo?.form === "sbj" || chosenInfo?.form === "des") ? chosenInfo.form : raw.planned ? lastForms.get(n)! : meta.form;
    const how = lies.get(n), laid = how === "pinned" ? mine.laid.get(n) : undefined, shownThen = (how === "loose" ? mine.loose.get(n)?.shown : laid?.shown) ?? [];
    // What he pressed stays on the side where he pressed it.
    const own = typed.get(`unit_of:${n}`) && !raw.planned ? [] : meta.candidates.length ? meta.candidates : shownThen, fromUnit = unitNo ? mine.found.get(`unit:${unitNo}`) : undefined, likeKey = item ? `like:${item}` : "", like = likeKey ? mine.found.get(likeKey) : undefined;
    const fits = (f: string): number => { const at = GROUP_ORDER.indexOf(f as ExamForm), from = GROUP_ORDER.indexOf(form); return at < 0 ? 5 : at === from ? 0 : at > from ? at : 9; };
    // Those that keep the order of the answer sheet come first: like the number before, then what may follow it.
    const foundKeys = [...(fromUnit ?? []), ...(like ?? [])].sort((a, b) => fits(a.form) - fits(b.form)).map((c) => c.key), whole = [...new Set([...own, ...(item && !own.includes(item) ? [item] : []), ...foundKeys])];
    // The same item twice is no exam: what stands in another number is not offered here.
    const allCandKeys = whole.filter((k) => k === item || !usedIn.has(k));
    const pages = Math.max(1, Math.ceil(allCandKeys.length / 2)), offsetRaw = Number(typed.get(`cand_offset:${n}`) ?? "0");
    const offset = Math.min(Math.max(0, offsetRaw), (pages - 1) * 2);
    const cands: CandidateModel[] = allCandKeys.map((ck) => {
      const info = candidateMap.get(ck);
      const met = metByItem.get(ck) ?? [];
      const itemTypeLabel = info?.itemTypeLabel ?? "";
      const cForm = info?.form || (ck === meta.item ? meta.form : "");
      const difficulty = info?.difficulty ?? "";
      return {
        key: ck,
        label: info?.label || `Item ${ck}`,
        unit: info?.unit || unit,
        itemType: info?.itemType ?? "",
        itemTypeLabel,
        difficulty,
        form: cForm,
        outerKey: info?.outerKey || (ck === meta.item ? meta.outerKey : ""),
        typeWrong: info?.typeWrong ?? 0,
        typeTried: info?.typeTried ?? 0,
        typeLastWrongOn: info?.typeLastWrongOn ?? "",
        met,
        isChosen: ck === item,
        usedIn: usedIn.get(ck) !== n ? usedIn.get(ck) ?? 0 : 0,
      };
    });
    const pair = cands.slice(offset, offset + 2);
    const chosenCand = cands.find((c) => c.key === item);
    const itemTypeLabel = chosenCand?.itemTypeLabel || pair[0]?.itemTypeLabel || "";
    const ruleWording = ruleWordingFor(w, unit, itemTypeLabel, unitTitleOf(unit), form, firstTries, examPupilKeys);
    const storedCatch = raw.text && raw.text !== (candidateMap.get(meta.item)?.label ?? "") ? raw.text : "";
    const hisOwn = storedCatch !== "" && meta.purposeBy === "nobody";
    const cleanCatch = laid ? laid.meant : how === "loose" && !hisOwn ? ruleWording.meantToCatch : storedCatch, expectedPercent = laid ? laid.share : how === "loose" ? null : meta.expectedPercent;
    const purposeBy = laid ? laid.by : how === "loose" && !hisOwn ? "code" : meta.purposeBy, words = (typed.get(`catch:${n}`) ?? "").trim(), typedCatch = words !== "" && words !== (cleanCatch || ruleWording.meantToCatch) ? words : "";
    const shareBy = expectedPercent === null ? "" : mine.shares.get(item) === expectedPercent || purposeBy === "nobody" ? "his" as const : purposeBy === "model" ? "model" as const : expectedPercent === ruleWording.expectedPercent ? "rule" as const : "" as const;
    const more = offset + 2 < allCandKeys.length, looksFor = [unitNo && `unit:${unitNo}`, likeKey].filter(Boolean) as string[];
    const others = more ? "more" : reading && cameBy && looksFor.includes(cameBy) ? "looking" : looksFor.some((k) => !mine.asked.has(k)) || searchFailed ? "look" : allCandKeys.length > 2 ? "more" : "none";
    return {
      number: n,
      item,
      label: chosenCand?.label ?? raw.text,
      form,
      difficulty: swapped ? chosenCand?.difficulty ?? "" : meta.difficulty,
      meantToCatch: cleanCatch,
      expectedPercent,
      expectedTapOptions: EXPECTED_TAPS,
      purposeBy,
      ruleWording,
      points: meta.points,
      outerKey: swapped ? chosenCand?.outerKey ?? "" : meta.outerKey,
      unit,
      candidates: cands,
      candidatePair: pair,
      offset,
      hasMoreOthers: allCandKeys.length > 2,
      missingPurpose: !item || !cleanCatch || expectedPercent === null,
      missingOuterKey: !(swapped ? chosenCand?.outerKey : meta.outerKey),
      metAny: Boolean(chosenCand?.met.length),
      planned: raw.planned,
      lies: lies.get(n) ?? (item ? "glued" : "empty"),
      changed: mine.changed.has(n),
      typedCatch,
      shareBy,
      compared: null,
      unitTitle: unitTitleOf(unit),
      tries: examPupils.flatMap((p) => { const of = firstTries.filter((ft) => ft.student === p.key && ft.unit === unit && ft.items > 0), all = of.reduce((k, x) => k + x.items, 0), bad = of.reduce((k, x) => k + x.wrong, 0); return all > 0 ? [{ name: p.name, rate: Math.round(((all - bad) / all) * 100), items: all }] : []; }),
      others,
    };
  });

  // The order of the numbers for `slots`, while `groups` strictly orders obj -> sbj -> des.
  const slotsByNumber = [...parsedSlots].sort((a, b) => a.number - b.number);
  const groups: ExamGroupModel[] = GROUP_ORDER.map((form) => ({
    form,
    word: GROUP_WORD[form],
    slots: slotsByNumber.filter((s) => s.form === form),
  })).filter((g) => g.slots.length > 0);

  // What lies on the table of the pupils: known here only while this page saw the exam in the state "printed". A share changes nothing on paper.
  const printedKey = `printed_items:${paperKey}`;
  if (paperState === "printed" && !lies.size) typed.set(printedKey, JSON.stringify(slotsByNumber.map((s) => s.item)));
  const printedItems = typed.has(printedKey) ? parseJsonArray(typed.get(printedKey)).map(String) : null, changeableNow = ["draft", "chosen", "printed"].includes(paperState);
  if (printedItems) slotsByNumber.forEach((s, i) => { s.changed = printedItems[i] !== s.item; });
  const oldPrintsWrong = wasPrinted && changeableNow && printedItems !== null && (printedItems.length !== slotsByNumber.length || slotsByNumber.some((s) => s.changed)), oldPrintsMaybe = wasPrinted && ["draft", "chosen"].includes(paperState) && printedItems === null;
  const loose = slotsByNumber.some((s) => s.lies === "loose");

  const activeNoRaw = Number(typed.get("active_slot") ?? "0");
  const firstOpen = slotsByNumber.find((s) => s.missingPurpose);
  const activeSlot = slotsByNumber.find((s) => s.number === activeNoRaw) ?? firstOpen ?? slotsByNumber[0] ?? null;

  if (activeSlot?.candidatePair.length) activeSlot.compared = compareAt(w, activeSlot, slotsByNumber, candidateMap, unitTitleOf, firstTries, examPupilKeys);

  const chosenCount = slotsByNumber.filter((s) => s.item !== "").length;
  const missingPurposeSlots = slotsByNumber.filter((s) => s.missingPurpose).map((s) => s.number);
  const allUnsetPoints = slotsByNumber.length > 0 && slotsByNumber.every((s) => s.points.trim() === "");
  const slotCentsList = slotsByNumber.map((s) => (allUnsetPoints ? null : parseCents(s.points)));
  const totalCents = allUnsetPoints
    ? 10000
    : slotCentsList.every((c): c is number => c !== null && c > 0 && c <= 10000)
      ? slotCentsList.reduce((n, c) => n + c, 0)
      : -1;
  const totalPoints = totalCents >= 0 ? totalCents / 100 : 0;
  const pointsOk = slotsByNumber.length > 0 && totalCents === 10000;
  const unknownFormNos = metaText("item_form_unknown_nos").split(",").map((x) => x.trim()).filter(Boolean);
  const poolChoiceNos = metaText("pool_choice_nos").split(",").map((x) => x.trim()).filter(Boolean);
  const hasMissingOuterKey = slotsByNumber.some((s) => s.missingOuterKey);
  const tooManyPupils = (hasExam ? examPupils.length : selectedBeginPupils.length) > 40;

  const makeAs: "paper" | "pool" = job.edits["as"] === "pool" ? "pool" : "paper";
  const poolNot24 = makeAs === "pool" && slotsByNumber.length !== 24;
  const overPoolMax = makeAs === "pool" && slotsByNumber.length > MAX_POOL_ITEMS;
  const overExamMax = slotsByNumber.length > MAX_EXAM_ITEMS;

  const chooseStop = ((): ChooseStop | null => {
    const empty = slotsByNumber.find((s) => !s.item), bare = slotsByNumber.find((s) => s.missingPurpose), fell = slotsByNumber.find((s) => s.lies === "fell");
    if (fell) return { code: "ep_stop_fell", number: fell.number };
    if (empty) return { code: "ep_stop_empty", number: empty.number };
    if (bare) return { code: bare.expectedPercent === null ? "ep_stop_share" : "ep_stop_purpose", number: bare.number };
    const twice = slotsByNumber.find((s, i) => slotsByNumber.findIndex((x) => x.item === s.item) < i);
    if (twice) return { code: "ep_stop_twice", number: twice.number };
    const back = slotsByNumber.find((s, i) => i > 0 && GROUP_ORDER.indexOf(s.form) < GROUP_ORDER.indexOf(slotsByNumber[i - 1]!.form));
    if (back) return { code: "ep_stop_order", number: back.number };
    return null;
  })();
  const waitsForStore = slotsByNumber.some((s) => s.lies === "pinned");
  const canChooseAll = hasExam && !isLocked && paperState === "draft" && slotsByNumber.length > 0 && missingPurposeSlots.length === 0 && chooseStop === null && !waitsForStore;
  const chooseAllReason = !hasExam
    ? "ep_no_exam_yet"
    : isLocked
      ? "paper_made_already"
      : paperState !== "draft"
        ? "not_an_exam_draft"
        : slotsByNumber.length === 0
          ? "exam_empty"
          : missingPurposeSlots.length > 0
            ? "purpose_missing"
            : chooseStop
              ? chooseStop.code
              : waitsForStore
                ? "ep_being_kept"
                : "";
  const plannedTail = slotsByNumber.findIndex((s, i) => s.planned && slotsByNumber.slice(i).every((x) => x.planned && x.lies === "empty")), mayEndAt = plannedTail > 0 && chooseStop?.number === slotsByNumber[plannedTail]!.number && chooseStop.code === "ep_stop_empty" ? slotsByNumber[plannedTail - 1]!.number : 0;

  const beginReason = !beginTitle.trim()
    ? "ep_title_needed"
    : beginMode === "grade" && !beginGrade.trim()
      ? "ep_grade_or_pupil"
      : beginMode === "pupil" && !beginStudent
        ? "ep_grade_or_pupil"
        : selectedBeginPupils.length === 0
          ? "ep_read_pupils_needed"
          : selectedBeginPupils.length > 40
            ? "too_many_pupils"
            : "";

  const pdfReady = hasExam && !loose && paperState !== "draft" && paperState !== "waived" && slotsByNumber.length > 0;
  const pdfReason = !hasExam ? "ep_no_exam_yet" : paperState === "draft" ? "not_chosen_yet" : slotsByNumber.length === 0 ? "exam_empty" : "";
  const printedNotRight = paperState === "draft" && (oldPrintsWrong || oldPrintsMaybe);

  const canMakeOnLms = hasExam && !isLocked;
  const lmsReason = !hasExam
    ? "ep_no_exam_yet"
    : hasPoolNumber
      ? "is_a_pool"
      : hasPaperNumber || Boolean(clinicAttempt) || hasOpenEffect || marksCount > 0
        ? "paper_made_already"
        : paperState !== "chosen" && paperState !== "printed"
          ? "not_chosen_yet"
          : missingPurposeSlots.length > 0
            ? "purpose_missing"
            : unknownFormNos.length > 0
              ? "item_form_unknown"
              : makeAs === "pool" && poolChoiceNos.length > 0
                ? "pool_choice_item"
                : makeAs === "paper" && !pointsOk
                ? "points_not_100"
              : overPoolMax
                ? "pool_size"
                : makeAs === "pool" && hasMissingOuterKey
                  ? "lecture_missing"
                  : "";

  // Assign (R57): ONLY for a paper on the LMS (never for a pool).
  const canAssign = hasExam && hasPaperNumber && !hasPoolNumber;
  const rosterEntries = (findListBlock(allBlocks, "ep_roster_read")?.lines ?? []).map((l) => {
    const a = parseJsonArray(l.key);
    return { studentKey: String(a[0] ?? ""), gradeNo: String(a[1] ?? ""), clsNo: String(a[2] ?? ""), studentName: l.text };
  });
  const rosterByKey = new Map(rosterEntries.map((r) => [r.studentKey, r]));
  const storedAssignPupils = typed.get("assign_pupils");
  const selectedAssignPupils = storedAssignPupils !== undefined ? parseCsvList(typed, "assign_pupils") : examPupils.map((p) => p.key);
  const assignTargets: AssignTarget[] = [];
  const leftOutPupils: { key: string; name: string; why: "target_unknown" }[] = [];
  for (const p of examPupils) {
    if (!selectedAssignPupils.includes(p.key)) continue;
    const r = p.lms ? rosterByKey.get(p.lms) : undefined;
    if (r && r.gradeNo && r.clsNo) {
      assignTargets.push({ studentName: p.name, studentKey: p.lms, gradeNo: r.gradeNo, clsNo: r.clsNo });
    } else {
      leftOutPupils.push({ key: p.key, name: p.name, why: "target_unknown" });
    }
  }
  const defaultMin = defaultMinutesForGrade(grade);
  const typedMin = typed.get("assign_minutes");
  const assignMinutes = typedMin !== undefined ? (/^[0-9]+$/.test(typedMin) && Number(typedMin) > 0 ? Number(typedMin) : null) : defaultMin;
  const assignDay = typed.get("assign_day") ?? job.day;
  const assignStart = typed.get("assign_start") ?? "18:00";
  const assignEnd = typed.get("assign_end") ?? addMinutes(assignStart, assignMinutes ?? 60);
  const assignReason = !canAssign
    ? (hasPoolNumber ? "is_a_pool" : "paper_has_no_number")
    : assignMinutes === null
      ? "ep_assign_minutes_type"
      : assignEnd <= assignStart
        ? "ep_assign_end_bad"
        : assignTargets.length === 0
        ? "target_unknown"
        : assignTargets.length > 40
          ? "too_many_pupils"
          : "";

  const wantedTab = typed.get("tab") as ExamTab | undefined;
  const tab: ExamTab = loose && wantedTab !== "begin"
    ? "choose"
    : wantedTab === "assign" && canAssign
    ? "assign"
    : wantedTab === "lms" && hasExam && paperState !== "draft" && !isLocked
      ? "lms"
    : wantedTab === "pdf" && hasExam && paperState !== "draft"
      ? "pdf"
      : wantedTab === "begin"
        ? "begin"
        : wantedTab === "choose" && hasExam
          ? "choose"
          : !hasExam
            ? "begin"
            : paperState === "draft"
              ? "choose"
              : "pdf";

  return {
    loaded,
    reading: job.reading,
    why: job.why,
    held,
    tab,
    hasExam,
    paperKey,
    paperTitle,
    paperState,
    grade,
    singleStudent,
    lmsPaperNo,
    lmsPoolNo,
    clinicAttempt,
    hasOpenEffect,
    marksCount,
    isPrinted,
    wasPrinted,
    hasPaperNumber,
    hasPoolNumber,
    isLocked,
    lastExamDay,
    edition,
    units,
    openExams,
    allStudents,
    gradePupils,
    examPupils,
    firstTries,
    groups,
    slots: slotsByNumber,
    activeSlot,
    chosenCount,
    itemCount: slotsByNumber.length || itemCount,
    totalPoints,
    pointsOk,
    missingPurposeSlots,
    hasMissingOuterKey,
    tooManyPupils,
    canChooseAll,
    chooseAllReason,
    chooseStop,
    mayEndAt,
    searchFailed,
    oldPrintsWrong,
    oldPrintsMaybe,
    wordsWait: slotsByNumber.filter((s) => s.typedCatch !== "").map((s) => s.number),
    grades,
    teacher: teacherOf(job),
    beginForm: {
      mode: beginMode,
      title: beginTitle,
      grade: beginGrade,
      student: beginStudent,
      itemCount,
      selectedPupils: selectedBeginPupils,
      selectedUnits,
      canBegin: beginReason === "",
      beginReason,
    },
    pdf: {
      ready: pdfReady,
      reason: pdfReason,
      printedNotRight,
      noDifficultyNote: true,
      driveTeacherNote: true,
    },
    lms: {
      mode: makeAs,
      canMakeOnLms,
      noDeleteNotice: true,
      poolNot24,
      overPoolMax,
      overExamMax,
      reason: lmsReason,
    },
    canAssign,
    assignTargets,
    leftOutPupils,
    assignForm: {
      day: assignDay,
      start: assignStart,
      end: assignEnd,
      minutes: assignMinutes,
      defaultMinutes: defaultMin,
      needsMinutesInput: defaultMin === null && assignMinutes === null,
      selectedPupils: selectedAssignPupils,
      rosterLoaded: rosterEntries.length > 0,
      ready: assignReason === "",
      reason: assignReason,
    },
    missingTypes,
    metWordText,
    blockCount: allBlocks.length,
    maxPoolItems: MAX_POOL_ITEMS,
    maxExamItems: MAX_EXAM_ITEMS,
  };
}

const sawForSlot = (job: OpenJob, paperKey: string, slotNo: number): Record<string, string> => {
  const pObj = `paper:${paperKey}`;
  const sObj = `exam_slot:${paperKey}|${slotNo}`;
  return {
    [pObj]: job.answer?.saw?.[pObj] ?? job.desk.revisionOf(pObj),
    [sObj]: job.answer?.saw?.[sObj] ?? job.desk.revisionOf(sObj),
  };
};

const sawForPaper = (job: OpenJob, paperKey: string): Record<string, string> => {
  const pObj = `paper:${paperKey}`;
  return { [pObj]: job.answer?.saw?.[pObj] ?? job.desk.revisionOf(pObj) };
};

/** What stands in no exam yet: the key under which the tool is opened from the bench. */
export const NEW_EXAM = "c-new-exam";
/** Whose own copy it is: the teacher of the classes on this bench; "" while no class is known. */
const teacherOf = (job: OpenJob): string => job.desk.rows().find((r) => r.part === "class" && r.about)?.about ?? "";
/** What the store has for a number. */
const storedAt = (job: OpenJob, number: number): ParsedSlotMeta | undefined => findListBlock((job.shown?.view.pages ?? []).flatMap((p) => p.blocks), "ep_slots_detail")?.lines.map((l) => parseSlotMeta(l.key ?? "")).find((x) => x.number === number);
const parseSlotCandidates = (job: OpenJob, number: number): string[] => storedAt(job, number)?.candidates ?? [];

/** Press handlers that operate on the open `exam_paper` tool. */
export function actions(job: OpenJob) {
  const { desk, typed } = job;
  const syncAssignEdit = (m: ExamModel): void => {
    if (!m.canAssign) return;
    if (m.assignForm.ready && m.assignForm.minutes !== null) {
      job.set({
        as: "paper",
        want_assign: true,
        assign: {
          name: m.paperTitle,
          items: m.slots.length,
          minutes: m.assignForm.minutes,
          start: `${m.assignForm.day} ${m.assignForm.start}`,
          end: `${m.assignForm.day} ${m.assignForm.end}`,
          targets: m.assignTargets,
        },
      });
    } else {
      job.set({ as: "paper", want_assign: true, assign: undefined });
    }
  };
  /** `undefined` keeps what the store has. A sentence by rule stays one by rule: only what he typed himself is his word. */
  const sendSlot = (slot: ExamSlotModel, over: { item?: string; meantToCatch?: string; expectedPercent?: number | null; points?: string; purposeBy?: "code" | "model" | "nobody" }): void => {
    const m = model(job);
    if (!m.hasExam || m.isLocked || m.held !== "") return;
    const item = over.item ?? slot.item, swaps = over.item !== undefined && over.item !== slot.item;
    const shown = slot.candidatePair.map((c) => c.key), kept = parseSlotCandidates(job, slot.number);
    const list = [...new Set([...kept, ...shown, ...(item ? [item] : [])])].slice(0, 12);
    const his = slot.purposeBy === "nobody" && slot.meantToCatch !== "", stays = !swaps || his, words = slot.typedCatch, mine = benchOf(job);
    mine.chooseAfter = false;
    const rule = swaps ? ruleFor(m, slot, item) : slot.ruleWording;
    // Words that he typed and did not send go with whatever he presses next.
    const meant = over.meantToCatch ?? (words || (stays && slot.meantToCatch) || rule.meantToCatch);
    if (swaps && slot.item && slot.expectedPercent !== null && slot.shareBy !== "rule") mine.shares.set(slot.item, slot.expectedPercent);
    const expected = over.expectedPercent !== undefined ? over.expectedPercent : shareOf(slot, item, rule);
    const stored = storedAt(job, slot.number), before = mine.laid.get(slot.number) ?? { item: stored?.item ?? "", share: stored?.expectedPercent ?? null };
    if (expected === null && before.share !== null && before.item !== item) { mine.loose.set(slot.number, { item, shown }); desk.touch(); return; }
    const by = over.purposeBy ?? (words || his ? "nobody" : stays && slot.meantToCatch && slot.purposeBy === "model" ? "model" : "code");
    const press: Record<string, unknown> = {
      do: "set_exam_slot",
      paper: m.paperKey,
      number: slot.number,
      candidates: list,
      ...(item ? { item } : {}),
      ...(meant ? { meant_to_catch: meant } : {}),
      ...(expected !== null ? { expected_percent: expected } : {}),
      ...(over.points ? { points: over.points } : {}),
      ...(meant || expected !== null ? { purpose_by: by } : {}),
      saw: sawForSlot(job, m.paperKey, slot.number),
    };
    const tap = job.give(press, undefined, undefined, []);
    if (tap === "") { desk.touch(); return; }
    mine.laid.set(slot.number, { tap, item, meant, by, share: expected, shown: list, words }); mine.loose.delete(slot.number);
    typed.delete(`catch:${slot.number}`);
    if (swaps && (m.wasPrinted || m.paperState !== "draft")) mine.changed.add(slot.number);
    desk.touch();
  };
  /** The share of an item: what stands beside it, what he once said of it, or what the first tries say (R55); never what was said of another. */
  const shareOf = (slot: ExamSlotModel, item: string, rule: RuleWording): number | null => (item === slot.item ? slot.expectedPercent : null) ?? benchOf(job).shares.get(item) ?? rule.expectedPercent;
  /** Typed words are never left behind: any press that leaves the number sends them first. */
  const keepWords = (): void => { for (const s of model(job).slots) { if (s.typedCatch) sendSlot(s, {}); else typed.delete(`catch:${s.number}`); } };
  const ruleFor = (m: ExamModel, slot: ExamSlotModel, item: string): RuleWording => {
    const c = slot.candidates.find((x) => x.key === item), unit = c?.unit || slot.unit, form = c?.form === "obj" || c?.form === "sbj" || c?.form === "des" ? c.form : slot.form;
    return ruleWordingFor((code, fill) => desk.word(code, fill), unit, c?.itemTypeLabel ?? "", m.units.find((u) => u.key === unit)?.title ?? "", form, m.firstTries, m.examPupils.map((p) => p.key));
  };
  /** Looks in the cache for more items of this number: of its unit, and when these are used up, like the one that stands there. True: something is asked. */
  const look = (slot: ExamSlotModel): boolean => {
    const mine = benchOf(job), unit = lmsUnit(slot.unit), m = model(job), lms = m.singleStudent ? m.allStudents.find((x) => x.key === m.singleStudent)?.lms ?? "" : "";
    const more = { count: SEARCH_COUNT, ...(/^\d+$/.test(lms) ? { lms } : {}) };
    const wants: Wanted[] = [...(unit ? [{ want: { by: "unit" as const, unit }, ...more }] : []), ...(/^\d+$/.test(slot.item) ? [{ want: { by: "like" as const, items: [slot.item] }, ...more }] : [])];
    const next = wants.find((x) => !mine.asked.has(searchKey(x)) || (m.searchFailed && searchKey(x) === searchKey(job.edits["search"])));
    if (!next) return false;
    mine.asked.add(searchKey(next));
    job.set({ search: next });
    return true;
  };
  /** The item, what it is for and the share of `from` come to stand at the number `slot`. */
  const put = (slot: ExamSlotModel, from: ExamSlotModel): void => sendSlot({ ...slot, candidatePair: from.candidatePair }, { item: from.item, meantToCatch: from.meantToCatch, expectedPercent: from.expectedPercent, purposeBy: from.purposeBy === "model" || from.purposeBy === "code" ? from.purposeBy : "nobody" });
  const swap = (a: ExamSlotModel, b: ExamSlotModel): void => { put(a, b); put(b, a); };
  const goTo = (number: number): void => { typed.set("active_slot", String(number)); const s = model(job).activeSlot; if (s && s.candidatePair.length < 2 && !model(job).isLocked) look(s); };

  const all = {
    setTab: (tab: ExamTab): void => {
      typed.set("tab", tab);
      if (tab === "assign") {
        job.set({ as: "paper", want_assign: true });
        syncAssignEdit(model(job));
      } else if (job.edits["assign"] !== undefined || job.edits["want_assign"] !== undefined) {
        job.set({ assign: undefined, want_assign: false });
      }
      desk.touch();
    },
    openExam: (key: string, grade: string, student: string): void => {
      void desk.openJob("exam_paper", desk.classSubject, {
        paper: key,
        day: job.day,
        group: String(job.input["group"] ?? "class"),
        ...(grade ? { grade } : {}),
        ...(student ? { student } : {}),
      });
    },
    setBeginMode: (mode: "grade" | "pupil"): void => {
      typed.set("begin_mode", mode);
      typed.delete("begin_pupils");
      desk.touch();
    },
    setBeginField: (field: "title" | "grade" | "student" | "count", value: string): void => {
      typed.set(`begin_${field}`, value);
      if (field === "grade" && model(job).hasExam) typed.delete("begin_pupils");
      else if (field === "grade") {
        typed.delete("begin_pupils");
        job.set({ grade: value, student: undefined });
      } else if (field === "student") {
        typed.set("begin_pupils", value);
        job.set({ student: value, grade: undefined });
      }
      desk.touch();
    },
    toggleBeginPupil: (key: string): void => {
      const m = model(job);
      const cur = new Set(m.beginForm.selectedPupils);
      if (cur.has(key)) cur.delete(key); else cur.add(key);
      typed.set("begin_pupils", [...cur].join(","));
      desk.touch();
    },
    toggleBeginUnit: (key: string): void => {
      const m = model(job);
      const cur = new Set(m.beginForm.selectedUnits);
      if (cur.has(key)) cur.delete(key); else cur.add(key);
      typed.set("begin_units", [...cur].join(","));
      desk.touch();
    },
    submitBegin: (): void => {
      const m = model(job);
      if (!m.beginForm.canBegin) return;
      // Every new exam has a key of its own: under one name the second would open the first.
      const paper = m.hasExam || m.paperKey === NEW_EXAM ? `c-exam-${Date.now().toString(36)}` : m.paperKey, whom = m.beginForm.mode === "grade" ? { grade: m.beginForm.grade.trim() } : { student: m.beginForm.student };
      const press: Record<string, unknown> = {
        do: "begin_exam",
        paper,
        title: m.beginForm.title.trim(),
        ...whom,
        on: job.day,
        pupils: m.beginForm.selectedPupils,
        saw: {},
      };
      let at: OpenJob = job;
      if (paper !== m.paperKey) {
        void desk.openJob("exam_paper", desk.classSubject, { paper, day: job.day, group: String(job.input["group"] ?? "class"), ...whom });
        if (desk.sheet?.is !== "job") return;
        at = desk.sheet.job;
        for (const k of ["begin_mode", "begin_title", "begin_grade", "begin_student", "begin_count", "begin_pupils"]) typed.delete(k);
      }
      at.typed.set("plan", String(m.beginForm.itemCount));
      at.typed.set("begin_units", m.beginForm.selectedUnits.join(","));
      at.typed.delete("tab");
      at.give(press, undefined, undefined, [], `paper:${paper}`);
      desk.touch();
    },
    selectSlot: (number: number): void => {
      typed.set("tab", "choose");
      goTo(number);
      desk.touch();
    },
    pickCandidate: (side: "A" | "B"): void => {
      const m = model(job);
      const slot = m.activeSlot;
      if (!slot || m.isLocked || m.held !== "") return;
      const cand = side === "A" ? slot.candidatePair[0] : slot.candidatePair[1];
      if (!cand || cand.usedIn) return;
      const complete = shareOf(slot, cand.key, ruleFor(m, slot, cand.key)) !== null, stored = storedAt(job, slot.number), mine = benchOf(job);
      // The one that lies there already: a loose one goes away again, and an exam that is chosen or printed stays so.
      if (cand.key === stored?.item && !mine.laid.has(slot.number) && slot.typedCatch === "" && (slot.lies === "loose" || m.paperState !== "draft")) { mine.loose.delete(slot.number); typed.set("active_slot", String(slot.number)); desk.touch(); return; }
      sendSlot(slot, { item: cand.key });
      typed.delete(`unit_of:${slot.number}`);
      // On to the next number that needs him; he stays when the share is missing, and when he only mends one number of an exam that was whole.
      if (!complete || m.missingPurposeSlots.length === 0 && m.paperState !== "draft") { typed.set("active_slot", String(slot.number)); return; }
      const next = m.slots.find((x) => x.number > slot.number);
      goTo(next ? next.number : slot.number);
    },
    showOthers: (): void => {
      const m = model(job);
      const slot = m.activeSlot;
      if (!slot) return;
      // Two more of those that are here; only then the cache is asked (R33, R34; nothing is ever filled in by itself).
      const beyond = slot.offset + 2 < slot.candidates.length;
      if (beyond) typed.set(`cand_offset:${slot.number}`, String(slot.offset + 2));
      else if (look(slot)) typed.set(`cand_offset:${slot.number}`, String(slot.offset + (slot.candidatePair.length === 2 ? 2 : 0)));
      else typed.set(`cand_offset:${slot.number}`, "0");
      desk.touch();
    },
    /** The items of an empty number are looked for when he comes to it. */
    lookIfBare: (): void => { const m = model(job), s = m.activeSlot; if (s && m.tab === "choose" && !m.isLocked && !m.searchFailed && s.candidatePair.length < 2 && s.others === "look") look(s); },
    searchAgain: (): void => { const s = model(job).activeSlot; if (s) look(s); desk.touch(); },
    nextUnit: (): void => {
      const m = model(job), slot = m.activeSlot, units = m.units.filter((u) => u.level === "small");
      if (!slot || m.isLocked || units.length < 2) return;
      typed.set(`unit_of:${slot.number}`, units[(units.findIndex((u) => u.key === slot.unit) + 1) % units.length]!.key);
      typed.delete(`cand_offset:${slot.number}`);
      goTo(slot.number);
      desk.touch();
    },
    addNumber: (): void => { const m = model(job); if (m.isLocked || m.slots.length >= m.maxExamItems) return; const n = (m.slots.at(-1)?.number ?? 0) + 1; typed.set("plan", String(n)); typed.set("tab", "choose"); goTo(n); desk.touch(); },
    endHere: (): void => { const m = model(job); if (!m.mayEndAt) return; typed.set("plan", String(m.mayEndAt)); typed.set("active_slot", String(m.mayEndAt)); desk.touch(); },
    tapExpected: (pct: 20 | 40 | 60 | 80): void => {
      const m = model(job);
      const slot = m.activeSlot;
      if (!slot || !slot.item || m.isLocked || m.held !== "") return;
      const wasMissing = slot.missingPurpose;
      benchOf(job).shares.set(slot.item, pct);
      sendSlot(slot, { expectedPercent: pct });
      if (wasMissing && slot.meantToCatch + slot.ruleWording.meantToCatch) goTo(m.missingPurposeSlots.find((n) => n > slot.number) ?? m.missingPurposeSlots.find((n) => n !== slot.number) ?? slot.number);
    },
    savePurpose: (meantToCatch: string, expectedText: string): void => {
      const m = model(job);
      const slot = m.activeSlot;
      if (!slot || m.isLocked || m.held !== "") return;
      const trimmed = expectedText.trim();
      const exp = trimmed === "" ? null : (/^[0-9]+$/.test(trimmed) && Number(trimmed) <= 100 ? Number(trimmed) : slot.expectedPercent);
      if (!slot.item || !meantToCatch.trim()) return;
      sendSlot(slot, { meantToCatch: meantToCatch.trim(), expectedPercent: exp, purposeBy: "nobody" });
    },
    moveSlot: (number: number, dir: -1 | 1): void => {
      const m = model(job);
      if (m.isLocked || m.held !== "") return;
      const slot = m.slots.find((s) => s.number === number);
      if (!slot) return;
      const group = m.groups.find((g) => g.form === slot.form);
      if (!group) return;
      const pos = group.slots.findIndex((s) => s.number === number);
      const other = group.slots[pos + dir];
      // A swap is two numbers, and what is missing in one would silently stay what it was in the other.
      if (!other || slot.missingPurpose || other.missingPurpose) return;
      // Swap within the same group so obj -> sbj -> des order is always preserved (R56).
      swap(slot, other);
      typed.set("active_slot", String(other.number));
    },
    fixEvenPoints: (): void => {
      const m = model(job);
      if (!m.hasExam || m.isLocked || m.held !== "" || m.slots.length === 0) return;
      m.slots.forEach((slot, i) => { const pts = evenPointsText(m.slots.length, i); if (slot.item && slot.points !== pts) sendSlot(slot, { points: pts }); });
    },
    /** Choice, short answer, written: that is the order of the answer sheet, and a print in any other is refused. One press puts all numbers right. */
    sortForms: (): void => {
      const m = model(job);
      if (m.isLocked || m.held !== "" || m.missingPurposeSlots.length > 0) return;
      const wanted = GROUP_ORDER.flatMap((form) => m.slots.filter((x) => x.form === form));
      m.slots.forEach((slot, i) => { const from = wanted[i]!; if (from.number !== slot.number) put(slot, from); });
    },
    jumpMissing: (): void => {
      const m = model(job);
      const first = m.chooseStop?.number ?? m.missingPurposeSlots[0];
      if (first !== undefined) {
        typed.set("tab", "choose");
        goTo(first);
        desk.touch();
      }
    },
    chooseAll: (): void => {
      const m = model(job);
      if (!m.canChooseAll || m.held !== "") return;
      if (m.wordsWait.length > 0) { keepWords(); benchOf(job).chooseAfter = true; desk.touch(); return; }
      const items = m.slots.map((s) => s.item);
      const press: Record<string, unknown> = {
        do: "choose_exam_items",
        paper: m.paperKey,
        items,
        decided: {
          proposal_by: "nobody",
          seen: [],
          options: [String(items.length)],
          blind: false,
          on_paper_first: false,
          expected: `${items.length} items chosen`,
          check_on: addDays(job.day, 21),
        },
        saw: sawForPaper(job, m.paperKey),
      };
      job.give(press, undefined, undefined, []);
      typed.delete("tab");
      desk.touch();
    },
    setMakeAs: (as: "paper" | "pool"): void => {
      job.set({ as, assign: undefined });
      desk.touch();
    },
    openPrint: (copy: "pupils" | "teacher" = "pupils"): void => {
      const m = model(job);
      if (!m.pdf.ready || (copy === "teacher" && !m.teacher)) return;
      // A paper for one pupil is printed as that pupil's: the name stands on the tool, and one copy comes out.
      const one = copy === "pupils" ? m.singleStudent : "";
      void desk.openJob("print", one || desk.classSubject, {
        subject: copy === "teacher" ? `teacher:${m.teacher}` : one || `class:${String(job.input["group"] ?? "class")}`,
        ...(one ? { student: one } : {}),
        day: job.day,
        thing: m.paperKey,
        paper: m.paperKey,
      });
      // A pupil who is not on this bench today has a name all the same.
      const name = m.allStudents.find((p) => p.key === one)?.name;
      if (name && desk.sheet?.is === "job" && desk.sheet.job.face.kind === "print") desk.sheet.job.typed.set("whose", name);
    },
    toggleAssignPupil: (key: string): void => {
      const m = model(job);
      const cur = new Set(m.assignForm.selectedPupils);
      if (cur.has(key)) cur.delete(key); else cur.add(key);
      typed.set("assign_pupils", [...cur].join(","));
      syncAssignEdit(model(job));
      desk.touch();
    },
    setAssignField: (field: "day" | "start" | "end" | "minutes", value: string): void => {
      typed.set(`assign_${field}`, value);
      syncAssignEdit(model(job));
      desk.touch();
    },
    readRoster: (): void => {
      job.set({ as: "paper", want_assign: true });
      desk.touch();
    },
  };
  const leaving = <A extends unknown[]>(f: (...a: A) => void) => (...a: A): void => { keepWords(); f(...a); };
  return {
    ...all, setTab: leaving(all.setTab), openExam: leaving(all.openExam), submitBegin: leaving(all.submitBegin), selectSlot: leaving(all.selectSlot), showOthers: leaving(all.showOthers), nextUnit: leaving(all.nextUnit), addNumber: leaving(all.addNumber),
    endHere: leaving(all.endHere), moveSlot: leaving(all.moveSlot), sortForms: leaving(all.sortForms), fixEvenPoints: leaving(all.fixEvenPoints), jumpMissing: leaving(all.jumpMissing),
  };
}
/** Told when a draft has arrived: "These 24" goes now if it waited for words on their way. */
export function arrived(job: OpenJob): void {
  const mine = benchOf(job);
  if (!mine.chooseAfter) return;
  const m = model(job);
  if (m.slots.some((s) => s.lies === "pinned")) return;
  mine.chooseAfter = false;
  if (m.canChooseAll && m.wordsWait.length === 0) actions(job).chooseAll();
}
