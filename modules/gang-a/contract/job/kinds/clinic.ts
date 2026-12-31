/**
 * Choosing and making a clinic (specs/gang-a/jobs.md, R30 to R34, R36, R88 to R92).
 * What stands is read from `sql_clinics_unfinished` + `sql_papers_open` + `sql_items_by_keys`; the page remembers nothing.
 * The reviewed `effects` block is untouched.
 */
import { z } from "zod";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { BOOKS, ITEM_TYPES, ITEMS, PUPILS, SITTINGS, TODAY, UNITS, itemKey } from "../../invented/class.ts";
import { storeRef } from "../../keys.ts";
import { HARDEST, SPLIT_ABOVE, firstTests, lmsCount, metWord, occasionOf, type FindAnswer, type MetWord } from "../../rules.ts";
import { CLINIC_KINDS, CLINIC_OCCASIONS, isFinished, type ClinicKind, type Verdict } from "../../vocabulary.ts";
import { job, type Call, type Facts, type Fixture, type Read } from "../kind.ts";
import { dataOf, digits, failed, main, objectOf, planned, pupilDay, show, text, toWhom } from "../parts.ts";
import { fillCall, findCall, missingTypes, type Search } from "../search.ts";

/** Three ways the LMS can make one: similar items of a test, types with a number for each difficulty, or the wrong items of a book. */
const content = z.discriminatedUnion("by", [
  z.strictObject({ by: z.literal("similar"), testing: digits, mode: z.enum(["multiply", "divide"]), count: z.number().int().min(1).max(100) }),
  z.strictObject({ by: z.literal("types"), testing: digits, types: z.array(z.strictObject({ type: digits, d4: z.number().int().min(0), d3: z.number().int().min(0), d2: z.number().int().min(0), d1: z.number().int().min(0) })).min(1).max(100) }),
  z.strictObject({ by: z.literal("wrong"), course: digits, book: digits, testings: z.array(digits).min(1).max(50) }),
]);
type Content = z.infer<typeof content>;
/** A release that does not say whether the clinic it found is the approved one has not looked. */
const sameChange = z.boolean().default(false);
const isDigits = (s: string): boolean => /^[0-9]{1,32}$/.test(s);
const lmsTestingNo = (sitting: string): string => (sitting.startsWith("lms:") && isDigits(sitting.slice(4)) ? sitting.slice(4) : "");

const input = pupilDay.extend({
  lms: z.union([digits, z.literal("")]),
  paper: z.string().min(1).optional(),
});
const sourceRow = z.object({
  sitting: z.string(), label: z.string(), kind: z.string(), taken_on: z.string(), section: z.string(),
  answer: z.string(), item: z.string(), item_type: z.string(), state: z.string(), copied: z.number(),
  number: z.number(), source: z.string(), items_total: z.number(), items_wrong: z.number(), grading: z.string(),
  result: z.string(), item_label: z.string(), type_label: z.string(), difficulty: z.string(), form: z.string(),
  section_title: z.string(), course: z.string(), book: z.string(),
});
const boardRow = z.object({
  part: z.string(), student: z.string(), key: z.string(), revision: z.string(), about: z.string(),
  label: z.string(), state: z.string(), kind: z.string(), day: z.string(), n: z.number(), text: z.string(),
  early: z.number().default(0), copied: z.number().default(0), was: z.string().default(""),
});
const bookUnitRow = z.object({
  key: z.string(), parent: z.string(), level: z.string(), title: z.string(),
  printed_no: z.string(), position: z.number(), page: z.number(), paper_no: z.string(),
});
const unfinishedRow = z.object({
  paper: z.string(), revision: z.string(), kind: z.string(), state: z.string(),
  decision: z.string(), source: z.string(), made: z.string(), out: z.number(), made_on: z.string(),
});
const openPaperRow = z.object({
  key: z.string(), student: z.string(), title: z.string(), kind: z.string(), state: z.string(),
  section: z.string(), level: z.string(), first_no: z.string(), item_count: z.string(),
  lms_paper_no: z.string(), sheet: z.string(), on_drive: z.number(), items: z.string(),
  types: z.string().default("[]"), per_type: z.number().default(0), dropped: z.string().default("[]"),
  made_on: z.string(),
});
const itemInfoRow = z.object({
  key: z.string(), label: z.string(), unit: z.string(), item_type: z.string(),
  item_type_label: z.string(), difficulty: z.string(), form: z.string(), outer_key: z.string(),
});
const sheetRow = z.object({ key: z.string(), kind: z.string(), settled_at: z.string() });
const metRow = z.object({ item: z.string(), student: z.string(), day: z.string(), where: z.string() });
const findItem = z.looseObject({
  key: z.string(), label: z.string(), type: z.string(), difficulty: z.string(), form: z.string(),
  met: z.union([z.string(), z.array(z.string())]).optional(), text: z.boolean().optional(),
  defect: z.union([z.string(), z.array(z.unknown())]).optional(),
});
const findMissingType = z.looseObject({
  type: z.union([z.string(), z.number()]).transform(String),
  name: z.string().nullable().optional(),
  items: z.union([z.number(), z.string()]),
  cached: z.number().optional(),
  unit: z.string(),
});
const findResult = z.looseObject({
  items: z.array(findItem),
  totalCount: z.number(),
  missing: z.looseObject({
    nothing: z.boolean(),
    types: z.array(findMissingType),
    attempts: z.looseObject({
      daysNotRead: z.union([z.string(), z.array(z.object({ from: z.string(), to: z.string() }))]),
      sittingsWithoutItems: z.number(),
      notInLms: z.looseObject({ count: z.number() }).optional(),
      command: z.string().nullable(),
    }).optional(),
  }),
  leftOut: z.looseObject({
    met: z.looseObject({
      total: z.number(),
      items: z.array(z.looseObject({ key: z.string(), type: z.string(), met: z.array(z.string()) })),
    }).optional(),
  }).optional(),
});
const paperObj = objectOf({
  kind: z.string(), state: z.string(), title: z.string(),
  clinic_attempt: z.string().optional(), lms_paper_no: z.string().optional(), lms_pool_no: z.string().optional(),
  items: z.array(z.object({ native_key: z.string() })).optional(),
  dropped: z.array(z.object({ native_key: z.string() })).optional(),
  types: z.array(z.object({ native_key: z.string() })).optional(),
  sources: z.array(z.object({ native_key: z.string() })).optional(),
  per_type: z.number().optional(),
  occasion: z.string().optional(),
  made_on: z.string().optional(),
  section: z.object({ native_key: z.string() }).optional(),
  drive_file: z.string().optional(),
});
const facts = z.object({
  paper: paperObj.optional(),
  unfinished: z.array(unfinishedRow).optional(),
  papers_open: z.array(openPaperRow).optional(),
  sources: z.array(sourceRow).optional(),
  board: z.array(boardRow).optional(),
  book: z.array(bookUnitRow).optional(),
  items_info: z.array(itemInfoRow).optional(),
  paper_out: z.number().optional(),
  paper_sheet: z.array(sheetRow).optional(),
  met_items: z.array(metRow).optional(),
  found: z.union([findResult, failed]).nullish(),
  filled: z.union([z.looseObject({ fill: z.looseObject({ fetchedItems: z.number() }) }), failed]).nullish(),
  tests_fill: z.union([z.looseObject({ sittings: z.number(), sittingsWithItems: z.number(), firstClassDay: z.string() }), failed]).nullish(),
});
/** By wrong answer, how many problems more than the others it brings ("one more like this"). */
const moreOf = z.record(z.string(), z.number().int().min(1).max(20));
const trayDraft = z.object({
  dropped: z.array(z.string()).max(200).optional(),
  extra: z.array(z.string()).max(200).optional(),
  sources: z.array(z.string()).max(50).optional(),
  excluded_sources: z.array(z.string()).max(50).optional(),
  with_daily: z.array(z.string()).max(50).optional(),
  per_type: z.number().int().min(1).max(20).optional(),
  more: moreOf.optional(),
  occasion: z.enum(CLINIC_OCCASIONS).optional(),
  unit: z.string().max(80).optional(),
  words: z.string().max(100).optional(),
});
const edits = z.object({
  make: content.optional(),
  tray: z.enum(CLINIC_KINDS).optional(),
  weak_concept: z.boolean().optional(),
  unit: z.string().max(80).optional(),
  words: z.string().max(100).optional(),
  with_daily: z.array(z.string()).max(50).optional(),
  excluded_sources: z.array(z.string()).max(50).optional(),
  sources: z.array(z.string()).max(50).optional(),
  dropped: z.array(z.string()).max(200).optional(),
  extra: z.array(z.string()).max(200).optional(),
  per_type: z.number().int().min(1).max(20).optional(),
  more: moreOf.optional(),
  occasion: z.enum(CLINIC_OCCASIONS).optional(),
  title: z.string().max(120).optional(),
  fetch_types: z.array(z.object({ type: digits, unit: digits })).max(32).optional(),
  read_tests_fill: z.boolean().optional(),
  replacing: z.string().min(1).optional(),
  paper: z.string().min(1).optional(),
  dismissed_effects: z.array(z.string()).max(50).optional(),
  tray_drafts: z.record(z.string(), trayDraft).optional(),
});
type Input = z.infer<typeof input>;
type FactsType = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;
type Occasion = (typeof CLINIC_OCCASIONS)[number];
type SourceRow = z.infer<typeof sourceRow>;
type BookUnitRow = z.infer<typeof bookUnitRow>;
type UnfinishedRow = z.infer<typeof unfinishedRow>;
type OpenPaperRow = z.infer<typeof openPaperRow>;
type ItemInfoRow = z.infer<typeof itemInfoRow>;

export type StandingKind = "none" | "chosen_ours" | "chosen_lms" | "being_made" | "made" | "out";
export type ClinicMetWord = MetWord | { word: "clinic.met_not_known" };

export interface ClinicSourceView {
  sitting: string; testing: string; label: string; kind: string; taken_on: string;
  section: string; section_title: string; course: string; book: string;
  items_total: number; items_wrong: number; open_wrong: number;
  is_daily: boolean; is_own: boolean;
  has_items: boolean; types: string[];
  missing_numbers: string[];
  can_lms_make: boolean; lms_reason?: string;
  standing_state: StandingKind; standing_paper?: string;
  selected: boolean;
}
export interface ClinicItemView {
  key: string; number_label: string; source_number: string; paper_number: number | null; label: string;
  unit: string; unit_title: string;
  type: string; type_label: string;
  difficulty: string; form: string;
  section: string; section_title: string;
  day: string; for_answer: string; sitting: string; items_total: number; items_wrong: number;
  met?: string | undefined; dropped: boolean;
  /** Of a searched item: how many like it the bank still holds that lie on no place of this sheet. */
  more_left?: number;
}
export interface ClinicPaperItem {
  key: string; number: number; source_number: number | null; paper_number: number | null; label: string;
  unit_title: string; type_label: string; difficulty: string; form: string;
  dropped: boolean; met?: string | undefined;
}
export interface StandingClinic {
  paper: string; revision: string; decision: string; title: string;
  kind: ClinicKind; occasion: Occasion; per_type: number; state: string; made: string; out: number; made_on: string;
  sources: string[]; source_labels: string[];
  standing: Exclude<StandingKind, "none">;
  items: ClinicPaperItem[];
  all_items: string[];
  dropped_items: string[];
  lms_number: string;
  out_how: "print" | "drive";
  out_when: string;
  effect_key?: string; effect_state?: string; effect_code?: string;
  types: { type: string; name: string; d4: number; d3: number; d2: number; d1: number; total: number }[];
  make_count: number;
  can_make: boolean; make_reason?: string;
  make?: Content;
}
export interface MissingWrongGroup {
  sitting: string; label: string; numbers: string[];
  can_lms_make: boolean; lms_reason?: string;
}
export interface LmsChoiceGroup {
  sitting: string; label: string; section: string;
  types: string[]; count: number;
  can_lms_make: boolean; lms_reason?: string;
}
export interface ClinicSplitGroup { section: string; section_title: string; items: string[] }
export interface ClinicMissingType { type: string; name: string; items: number | string; cached: number; unit: string; fetchable: boolean }
export interface ClinicUnitOption { key: string; title: string; lms_unit: string | null }
export interface ClinicReplacing {
  paper: string; revision: string; decision: string; kind: ClinicKind; occasion: Occasion;
  title: string; sources: string[];
  items: string[]; dropped: string[]; per_type: number;
  item_numbers: Readonly<Record<string, string>>;
}

export interface ClinicChooserContent {
  tray: ClinicKind;
  weak_concept: boolean;
  unit: string;
  weak_unit_unmapped: boolean;
  words: string;
  occasion: Occasion;
  title: string;
  per_type: number;
  without_hardest: boolean;
  has_lms_number: boolean;
  student_revision: string;
  replacing: ClinicReplacing | null;
  focused_paper: StandingClinic | null;
  standing: StandingClinic[];
  /** His other clinics that are not finished: those of another kind than this tray. With `standing` they are all there are. */
  standing_elsewhere: StandingClinic[];
  sources: ClinicSourceView[];
  daily_sources: ClinicSourceView[];
  items: ClinicItemView[];
  kept_items: string[];
  dropped_items: string[];
  selected_sources: string[];
  selected_types: string[];
  shared_section: string;
  split: ClinicSplitGroup[];
  missing_wrong_numbers: MissingWrongGroup[];
  can_choose_lms_sources: LmsChoiceGroup[];
  search_state: "idle" | "ok" | "failed";
  search_refused: string;
  met_left_out: number;
  met_word: ClinicMetWord;
  has_attempts_gap: boolean;
  missing_types: ClinicMissingType[];
  fetchable_types: { type: string; unit: string }[];
  fetched_count: number | null;
  waiting_clinics: number;
  units: ClinicUnitOption[];
  on: string;
}

interface LmsMakeBeside {
  paper: string;
  revision: string;
  decision: string;
  title: string;
  kind: ClinicKind;
  sources: string[];
  all_items: string[];
  dropped_items: string[];
  per_type: number;
  source_labels: string[];
  type_names: Readonly<Record<string, string>>;
  make_count: number;
  other_papers: { paper: string; title: string; standing: Exclude<StandingKind, "none"> }[];
}

const plan = (c: Content, lms: string, dir: string): Call => {
  const out = `${dir}/plan.json`;
  if (c.by === "similar") return { op: "clinic.plan", input: { student: lms, testing: c.testing, mode: c.mode, count: c.count, out } };
  if (c.by === "types") return { op: "clinic.plan_patterns", input: { student: lms, testing: c.testing, patterns: `${dir}/types.json`, out } };
  return { op: "clinic.plan_wrong", input: { student: lms, course: c.course, book: c.book, testings: c.testings, out } };
};

const TRAY_TITLE: Readonly<Record<ClinicKind, string>> = { wrong_items: "오답 클리닉", similar_items: "유사 클리닉", retest: "재시험 클리닉" };
const defaultTitle = (tray: ClinicKind, day: string): string => `${TRAY_TITLE[tray]} ${day}`;
const metDateOf = (met: string | string[] | undefined): string | undefined => {
  if (!met || met === "no" || met === "not known") return undefined;
  const list = Array.isArray(met) ? met : [met];
  for (const s of list) { const m = /\d{4}-\d{2}-\d{2}/.exec(s); if (m) return m[0]; }
  return undefined;
};
const isMet = (met: string | string[] | undefined): boolean => Boolean(met && met !== "no" && met !== "not known");
const diffNum = (d: string): number | null => (/^[1-4]$/.test(d.trim()) ? Number(d.trim()) : null);
const parseRefList = (json: string): string[] => {
  try {
    const arr = JSON.parse(json || "[]") as unknown[];
    return arr.map((x) => (typeof x === "string" ? x : (x as { native_key?: string })?.native_key ?? "")).filter(Boolean);
  } catch { return []; }
};

function editionOf(board: unknown): string {
  if (!Array.isArray(board)) return "";
  const all = board.filter((r): r is { part: string; about: string; kind?: string; state?: string } => typeof r === "object" && r !== null && (r as { part?: unknown }).part === "book" && typeof (r as { about?: unknown }).about === "string");
  const books = all.filter((b) => b.state === undefined || b.state === "in_use");
  const pool = books.length ? books : all;
  return (pool.find((b) => b.kind === "main") ?? pool[0])?.about ?? "";
}

/**
 * Turns a store `book_unit` key into its LMS unit key using the book map (`contract/schema/types.ts:65`, `contract/store/books.ts:64-77`).
 * Returns `null` when the book or unit has no LMS map (e.g. `own:*` or non-numeric unit segment). Never falls back to wrong types.
 */
export function lmsUnitOf(unitKey: string, book: readonly BookUnitRow[]): string | null {
  if (!unitKey || unitKey.startsWith("own:")) return null;
  const byKey = new Map(book.map((u) => [u.key, u]));
  const row = byKey.get(unitKey);
  const resolved = row?.level === "section" && row.parent ? row.parent : unitKey;
  if (!resolved || resolved.startsWith("own:")) return null;
  const parts = resolved.split("|");
  if (parts.length < 2 || !parts[0] || parts[0] === "own") return null;
  return isDigits(parts[1]!) ? parts[1]! : null;
}

function bookUnitOptions(book: readonly BookUnitRow[]): ClinicUnitOption[] {
  const nonSections = book.filter((u) => u.level !== "section");
  const list = nonSections.length > 0 ? nonSections : book;
  return list.map((u) => ({ key: u.key, title: u.title, lms_unit: lmsUnitOf(u.key, book) }));
}

function defaultWeakUnit(book: readonly BookUnitRow[], board: readonly z.infer<typeof boardRow>[]): string {
  const inUse = board.filter((r) => r.part === "book" && (r.state === "" || r.state === "in_use"));
  const books = inUse.length ? inUse : board.filter((r) => r.part === "book");
  const mainBook = books.find((r) => r.kind === "main") ?? books[0];
  const atUnit = mainBook?.text ?? "";
  const opts = bookUnitOptions(book);
  if (atUnit) {
    const byKey = new Map(book.map((u) => [u.key, u]));
    const row = byKey.get(atUnit);
    const resolved = row?.level === "section" && row.parent ? row.parent : atUnit;
    if (opts.some((o) => o.key === resolved)) return resolved;
  }
  return opts[0]?.key ?? "";
}

function activeTrayOf(e: Edits, activePaper: string | undefined, unfinished: readonly UnfinishedRow[], paper: z.infer<typeof paperObj> | undefined): ClinicKind {
  // New problems of a unit are never "his wrong ones", whichever tray lay in front before; as similar ones they are kept from being met twice.
  if (e.weak_concept) return "similar_items";
  if (e.tray) return e.tray;
  if (activePaper) {
    const u = unfinished.find((r) => r.paper === activePaper);
    if (u && (CLINIC_KINDS as readonly string[]).includes(u.kind)) return u.kind as ClinicKind;
    if (paper && (CLINIC_KINDS as readonly string[]).includes(paper.props.kind)) return paper.props.kind as ClinicKind;
  }
  return "wrong_items";
}

function selectedState1Sources(
  rows: readonly SourceRow[],
  tray: ClinicKind,
  unfinished: readonly UnfinishedRow[],
  e: Edits,
): SourceRow[] {
  const openRows = rows.filter((r) => !isFinished(r.state as Verdict));
  const covered = new Set(unfinished.filter((u) => u.kind === tray && u.source !== "" && u.paper !== e.replacing).map((u) => u.source));
  const withDaily = new Set(e.with_daily ?? []);
  const excluded = new Set(e.excluded_sources ?? []);
  const explicit = e.sources ? new Set(e.sources) : null, first = firstTests(openRows.filter((r) => r.kind !== "daily_test" && !covered.has(r.sitting)));
  return openRows.filter((r) => {
    if (covered.has(r.sitting)) return false;
    if (r.kind === "daily_test") {
      if (explicit) return explicit.has(r.sitting) && !excluded.has(r.sitting);
      return withDaily.has(r.sitting) && !excluded.has(r.sitting);
    }
    if (explicit) return explicit.has(r.sitting) && !excluded.has(r.sitting);
    return first.has(r.sitting) && !excluded.has(r.sitting);
  });
}

function makeSearchCall(i: Input, e: Edits, factsObj: Facts): Call | null {
  const activePaper = e.paper ?? i.paper;
  const unfinished = (factsObj["unfinished"] ?? []) as UnfinishedRow[];
  const paper = factsObj["paper"] as z.infer<typeof paperObj> | undefined;
  // Inspecting a standing paper (without replacing it) needs no item-bank search
  if (activePaper && e.replacing !== activePaper) {
    const u = unfinished.find((r) => r.paper === activePaper);
    if (u || (paper && !["waived", "marked"].includes(paper.props.state))) return null;
  }
  const board = (factsObj["board"] ?? []) as z.infer<typeof boardRow>[];
  const book = (factsObj["book"] ?? []) as BookUnitRow[];
  // B.7: Weak concept maps unit via book map; if unmapped, return null and NEVER fall through to wrong types!
  if (e.weak_concept) {
    const unitKey = e.unit ?? defaultWeakUnit(book, board);
    const lmsUnit = lmsUnitOf(unitKey, book);
    if (!lmsUnit) return null;
    const s: Search = { want: { by: "unit", unit: lmsUnit }, ...(isDigits(i.lms) ? { lms: i.lms } : {}), ...(e.words ? { words: e.words } : {}), count: 50 };
    return findCall(s);
  }
  const tray = activeTrayOf(e, activePaper, unfinished, paper);
  // Wrong items come from our own store (`sql_clinic_sources` + `sql_items_by_keys`), not `item_bank.find`
  if (tray === "wrong_items") return null;
  const sources = (factsObj["sources"] ?? []) as SourceRow[];
  const selected = selectedState1Sources(sources, tray, unfinished, e);
  const types = [...new Set(selected.map((r) => r.item_type).filter(isDigits))].slice(0, 32);
  if (types.length === 0) return null;
  const s: Search = { want: { by: "types", types }, ...(isDigits(i.lms) ? { lms: i.lms } : {}), ...(e.words ? { words: e.words } : {}), count: 50 };
  return findCall(s);
}

function collectAllItemKeys(factsObj: Facts): string[] {
  const keys = new Set<string>();
  for (const r of (factsObj["sources"] ?? []) as SourceRow[]) if (r.item) keys.add(r.item);
  const p = factsObj["paper"] as z.infer<typeof paperObj> | undefined;
  if (p) {
    for (const x of p.props.items ?? []) if (x.native_key) keys.add(x.native_key);
    for (const x of p.props.dropped ?? []) if (x.native_key) keys.add(x.native_key);
  }
  for (const po of (factsObj["papers_open"] ?? []) as OpenPaperRow[]) {
    for (const k of parseRefList(po.items)) keys.add(k);
    for (const k of parseRefList(po.dropped)) keys.add(k);
  }
  for (const x of foundKeys(factsObj)) keys.add(x);
  return [...keys].slice(0, 500);
}

function foundKeys(factsObj: Facts): string[] {
  const found = factsObj["found"] as { items?: { key?: string }[] } | null | undefined;
  return (Array.isArray(found?.items) ? found.items : []).flatMap((x) => (x.key ? [x.key] : []));
}

function collectPaperItemKeys(factsObj: Facts): string[] {
  // What the search found first: the LMS does not know what he was given on a paper of ours alone.
  const keys = new Set<string>(foundKeys(factsObj));
  const p = factsObj["paper"] as z.infer<typeof paperObj> | undefined;
  if (p) {
    for (const x of p.props.items ?? []) if (x.native_key) keys.add(x.native_key);
    for (const x of p.props.dropped ?? []) if (x.native_key) keys.add(x.native_key);
  }
  for (const po of (factsObj["papers_open"] ?? []) as OpenPaperRow[]) {
    for (const k of parseRefList(po.items)) keys.add(k);
    for (const k of parseRefList(po.dropped)) keys.add(k);
  }
  return [...keys].slice(0, 500);
}

function buildStandingClinics(
  i: Input,
  f: FactsType,
  e: Edits,
  activePaper: string | undefined,
  unitTitleByKey: ReadonlyMap<string, string>,
  itemInfoByKey: ReadonlyMap<string, ItemInfoRow>,
  typeNameByKey: ReadonlyMap<string, string>,
  withoutHardest: boolean,
): StandingClinic[] {
  const unfinished = f.unfinished ?? [];
  const openPapers = new Map((f.papers_open ?? []).map((p) => [p.key, p]));
  const allSources = f.sources ?? [];
  const sourceBySitting = new Map<string, SourceRow[]>();
  for (const r of allSources) {
    const list = sourceBySitting.get(r.sitting) ?? [];
    list.push(r);
    sourceBySitting.set(r.sitting, list);
  }
  const board = f.board ?? [];
  const dismissed = new Set(e.dismissed_effects ?? []);
  const effectByPaper = new Map<string, z.infer<typeof boardRow>>();
  for (const r of board) {
    if (r.part === "effect" && r.kind === "clinic" && r.about) {
      if (["queued", "waiting", "sending", "uncertain"].includes(r.state) || (r.state === "refused" && !dismissed.has(r.key))) {
        effectByPaper.set(r.about, r);
      }
    }
  }
  const metRowsByItem = new Map<string, { day: string; where: string }[]>();
  for (const m of f.met_items ?? []) {
    if ((m.where === "sitting" || m.where === "paper") && m.day) {
      const list = metRowsByItem.get(m.item) ?? [];
      list.push({ day: m.day, where: m.where });
      metRowsByItem.set(m.item, list);
    }
  }
  const openPaperItems = new Map<string, Set<string>>();
  for (const [k, po] of openPapers) openPaperItems.set(k, new Set(parseRefList(po.items)));

  // Group sql_clinics_unfinished rows by paper
  const grouped = new Map<string, UnfinishedRow[]>();
  for (const u of unfinished) {
    const list = grouped.get(u.paper) ?? [];
    list.push(u);
    grouped.set(u.paper, list);
  }
  // If an explicit activePaper object exists in f.paper (e.g. from input.paper) and isn't in unfinished yet, include it if not marked/waived
  if (activePaper && f.paper?.key === activePaper && !grouped.has(f.paper.key) && !["marked", "waived"].includes(f.paper.props.state) && (CLINIC_KINDS as readonly string[]).includes(f.paper.props.kind)) {
    const p = f.paper.props;
    const srcs = (p.sources ?? []).map((s) => s.native_key);
    const fakeRows: UnfinishedRow[] = (srcs.length ? srcs : [""]).map((s) => ({
      paper: f.paper!.key, revision: f.paper!.revision, kind: p.kind, state: p.state,
      decision: "", source: s,
      made: p.clinic_attempt || p.lms_paper_no || p.lms_pool_no || p.state === "on_lms" ? "made" : "no",
      out: (f.paper_out ?? 0) > 0 || p.state === "printed" || Boolean(p.drive_file) ? 1 : 0,
      made_on: p.made_on ?? i.day,
    }));
    grouped.set(f.paper.key, fakeRows);
  }

  const out: StandingClinic[] = [];
  for (const [paperKey, rows] of grouped) {
    const first = rows[0]!;
    if (!(CLINIC_KINDS as readonly string[]).includes(first.kind)) continue;
    const kind = first.kind as ClinicKind;
    const po = openPapers.get(paperKey);
    const full = f.paper?.key === paperKey ? f.paper : null;
    const sources = [...new Set(rows.map((r) => r.source).filter(Boolean))];
    if (sources.length === 0 && full?.props.sources) {
      for (const s of full.props.sources) if (s.native_key) sources.push(s.native_key);
    }
    const sourceLabels = sources.map((s) => sourceBySitting.get(s)?.[0]?.label ?? "").filter(Boolean);

    const keptKeys = full?.props.items ? full.props.items.map((x) => x.native_key) : po ? parseRefList(po.items) : [];
    const droppedKeys = full?.props.dropped ? full.props.dropped.map((x) => x.native_key) : po ? parseRefList(po.dropped) : [];
    const allItemKeys = [...new Set([...keptKeys, ...droppedKeys])];

    const sheet = f.paper?.key === paperKey ? f.paper_sheet?.[0] : undefined;
    const isOut = first.out > 0 || full?.props.state === "printed" || Boolean(full?.props.drive_file) || (f.paper?.key === paperKey && (f.paper_out ?? 0) > 0);
    const isMade = !isOut && (first.made === "made" || full?.props.state === "on_lms" || Boolean(full?.props.clinic_attempt || full?.props.lms_paper_no || full?.props.lms_pool_no || po?.lms_paper_no));
    const effRow = effectByPaper.get(paperKey);
    const isBeingMade = !isOut && !isMade && (first.made === "being_made" || effRow !== undefined);

    const standing: Exclude<StandingKind, "none"> = isOut ? "out" : isMade ? "made" : isBeingMade ? "being_made" : allItemKeys.length > 0 ? "chosen_ours" : "chosen_lms";

    const items: ClinicPaperItem[] = allItemKeys.map((k, idx) => {
      const info = itemInfoByKey.get(k);
      const srcMatch = allSources.find((s) => s.item === k && sources.includes(s.sitting))
        ?? allSources.find((s) => s.item === k);
      const sourceNumber = srcMatch && srcMatch.number > 0 ? srcMatch.number : null;
      const isDropped = droppedKeys.includes(k);
      const keptIdx = keptKeys.indexOf(k);
      const paperNumber = isDropped ? null : (keptIdx >= 0 ? keptIdx + 1 : null);
      const unitKey = info?.unit || srcMatch?.section || "";
      const unitTitle = unitTitleByKey.get(unitKey) ?? srcMatch?.section_title ?? "";
      const typeLabel = info?.item_type_label || srcMatch?.type_label || typeNameByKey.get(info?.item_type ?? "") || "";
      const onOtherOpenPaper = [...openPaperItems.entries()].some(([ok, set]) => ok !== paperKey && set.has(k));
      const metRow = (metRowsByItem.get(k) ?? []).find(
        (m) => m.where === "sitting" || m.day !== first.made_on || onOtherOpenPaper,
      );
      const metDay = metRow?.day;
      return {
        key: k,
        number: sourceNumber ?? (idx + 1),
        source_number: sourceNumber,
        paper_number: paperNumber,
        label: info?.label || srcMatch?.item_label || "",
        unit_title: unitTitle,
        type_label: typeLabel,
        difficulty: info?.difficulty || srcMatch?.difficulty || "",
        form: info?.form || srcMatch?.form || "",
        dropped: isDropped,
        met: metDay,
      };
    });

    // For chosen_lms (State 3): derive the LMS make plan + type names, levels, counts from the paper itself (sql_papers_open / object_paper), not sql_clinic_sources (B.3)
    const perType = full?.props.per_type ?? (po && po.per_type > 0 ? po.per_type : 1);
    const rawOccasion = full?.props.occasion;
    const primarySourceForOcc = sources[0] ?? "";
    const firstSrcKind = sourceBySitting.get(primarySourceForOcc)?.[0]?.kind ?? "";
    const occasion: Occasion = rawOccasion && (CLINIC_OCCASIONS as readonly string[]).includes(rawOccasion)
      ? (rawOccasion as Occasion)
      : occasionOf(firstSrcKind, kind);
    const rawTypes = full?.props.types
      ? full.props.types.map((x) => x.native_key).filter(isDigits)
      : po
        ? parseRefList(po.types).filter(isDigits)
        : [];
    const primarySource = sources[0] ?? "";
    const testing = lmsTestingNo(primarySource);
    const firstSourceRow = sourceBySitting.get(primarySource)?.[0];
    const course = firstSourceRow?.course ?? "";
    const bookNo = firstSourceRow?.book ?? "";
    const hasBook = isDigits(course) && isDigits(bookNo);
    const allTestings = [...new Set(sources.map(lmsTestingNo))];
    const allSourcesLms = sources.length > 0 && sources.every((s) => !s.startsWith("own:") && lmsTestingNo(s) !== "");
    const sameBook = sources.every((s) => {
      const row = sourceBySitting.get(s)?.[0];
      return !row || (row.course === course && row.book === bookNo);
    });

    const typeBreakdown = rawTypes.map((t) => {
      const d3 = withoutHardest ? 0 : perType;
      const d2 = withoutHardest ? perType : 0;
      const name = typeNameByKey.get(t) ?? ITEM_TYPES.find((x) => x.key === t)?.label ?? "";
      return { type: t, name, d4: 0, d3, d2, d1: 0, total: d3 + d2 };
    });

    let make: Content | undefined;
    let makeReason: string | undefined;
    if (!isDigits(i.lms)) {
      makeReason = "not_known_there";
    } else if (!primarySource || primarySource.startsWith("own:") || !testing) {
      makeReason = "clinic_scope_unresolved";
    } else if (kind === "wrong_items") {
      if (!hasBook || !allSourcesLms || !sameBook || allTestings.length > 50) makeReason = "clinic_scope_unresolved";
      else make = { by: "wrong", course, book: bookNo, testings: allTestings };
    } else if (typeBreakdown.length > 0) {
      make = {
        by: "types", testing,
        types: typeBreakdown.map((t) => ({ type: t.type, d4: t.d4, d3: t.d3, d2: t.d2, d1: t.d1 })),
      };
    } else {
      make = { by: "similar", testing, mode: "multiply", count: perType };
    }

    const wrongCount = sources.reduce((n, s) => n + (sourceBySitting.get(s)?.length ?? 0), 0);
    const makeCount = make?.by === "types"
      ? make.types.reduce((n, t) => n + t.d4 + t.d3 + t.d2 + t.d1, 0)
      : make?.by === "similar"
        ? make.count
        : wrongCount || 1;

    out.push({
      paper: paperKey,
      revision: full?.revision ?? first.revision,
      decision: first.decision,
      title: full?.props.title || po?.title || defaultTitle(kind, first.made_on),
      kind, occasion, per_type: perType, state: full?.props.state ?? first.state, made: first.made, out: first.out, made_on: first.made_on,
      sources, source_labels: sourceLabels,
      standing,
      items,
      all_items: allItemKeys,
      dropped_items: droppedKeys,
      lms_number: full?.props.lms_paper_no || po?.lms_paper_no || full?.props.clinic_attempt || "",
      out_how: sheet?.kind === "drive" || po?.on_drive === 1 || Boolean(full?.props.drive_file) ? "drive" : "print",
      out_when: sheet?.settled_at ? sheet.settled_at.slice(0, 10) : first.made_on,
      ...(effRow ? { effect_key: effRow.key, effect_state: effRow.state, effect_code: effRow.label } : {}),
      types: typeBreakdown,
      make_count: makeCount,
      can_make: Boolean(make && !makeReason),
      ...(makeReason ? { make_reason: makeReason } : {}),
      ...(make ? { make } : {}),
    });
  }
  return out;
}

const formatTypeLine = (t: { type: string; d4: number; d3: number; d2: number; d1: number }, names: Readonly<Record<string, string>>): string => {
  const name = names[t.type] || ITEM_TYPES.find((x) => x.key === t.type)?.label || t.type;
  const levels = ([[4, t.d4], [3, t.d3], [2, t.d2], [1, t.d1]] as const)
    .filter(([, n]) => n > 0)
    .map(([lvl, n]) => `L${lvl}: ${n}`);
  const total = t.d4 + t.d3 + t.d2 + t.d1;
  return `${name} · ${levels.length ? levels.join(", ") : "0"} (${total})`;
};

const chosen = {
  key: "c-try", revision: "r1",
  props: {
    kind: "similar_items", state: "chosen", title: "Clinic A",
    sources: [storeRef("sitting", SITTINGS.mira_old)],
    types: [storeRef("item_type", ITEM_TYPES[0].key)],
    per_type: 1,
  },
};
const fixtureSources: SourceRow[] = [
  {
    sitting: SITTINGS.mira_new, label: "Common divisors, step 1", kind: "section", taken_on: "2027-01-08",
    section: "ZZ01|12|1", answer: `a-${SITTINGS.mira_new}-8`, item: itemKey(8), item_type: ITEM_TYPES[1].key,
    state: "open", copied: 0, number: 8, source: "lms", items_total: 6, items_wrong: 1, grading: "graded",
    result: "wrong", item_label: ITEMS[7]!.label, type_label: ITEM_TYPES[1].label, difficulty: String(ITEMS[7]!.difficulty),
    form: ITEMS[7]!.written ? "des" : "obj", section_title: "Common divisors, step 1", course: BOOKS[0].course, book: BOOKS[0].no,
  },
  {
    sitting: SITTINGS.mira_mid, label: "Prime factors, step 2", kind: "section", taken_on: "2027-01-05",
    section: "ZZ01|11|2", answer: `a-${SITTINGS.mira_mid}-5`, item: itemKey(5), item_type: ITEM_TYPES[0].key,
    state: "open", copied: 0, number: 5, source: "lms", items_total: 6, items_wrong: 1, grading: "graded",
    result: "wrong", item_label: ITEMS[4]!.label, type_label: ITEM_TYPES[0].label, difficulty: String(ITEMS[4]!.difficulty),
    form: ITEMS[4]!.written ? "des" : "obj", section_title: "Prime factors, step 2", course: BOOKS[0].course, book: BOOKS[0].no,
  },
  {
    sitting: SITTINGS.mira_old, label: "Prime factors, step 1", kind: "section", taken_on: "2027-01-02",
    section: "ZZ01|11|1", answer: `a-${SITTINGS.mira_old}-4`, item: itemKey(4), item_type: ITEM_TYPES[0].key,
    state: "open", copied: 0, number: 4, source: "lms", items_total: 6, items_wrong: 2, grading: "graded",
    result: "wrong", item_label: ITEMS[3]!.label, type_label: ITEM_TYPES[0].label, difficulty: String(ITEMS[3]!.difficulty),
    form: ITEMS[3]!.written ? "des" : "obj", section_title: "Prime factors, step 1", course: BOOKS[0].course, book: BOOKS[0].no,
  },
];
const fixtureItemsInfo: ItemInfoRow[] = [ITEMS[7]!, ITEMS[4]!, ITEMS[3]!].map((it) => ({
  key: it.key, label: it.label, unit: it.unit, item_type: it.type,
  item_type_label: ITEM_TYPES.find((t) => t.key === it.type)?.label ?? "",
  difficulty: String(it.difficulty), form: it.written ? "des" : "obj", outer_key: "",
}));
const fixtureBook: BookUnitRow[] = UNITS.map((u, idx) => ({
  key: u.key, parent: u.parent ?? "", level: u.level, title: u.title, printed_no: "", position: idx + 1, page: 0, paper_no: "",
}));
const base: Fixture<Input, FactsType, Edits> = {
  input: { student: PUPILS.mira.key, lms: PUPILS.mira.lms, day: TODAY, paper: "c-try" },
  facts: { paper: chosen, sources: fixtureSources, items_info: fixtureItemsInfo, book: fixtureBook },
  edits: { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } },
  stops: [], effect: "clinic", ends: "confirmed",
};

function deriveClinic(i: Input, f: FactsType, e: Edits) {
  const board = f.board ?? [];
  const book = f.book ?? [];
  const allSources = f.sources ?? [];
  const unfinished = f.unfinished ?? [];
  const withoutHardest = board.some((r) => r.part === "exception" && r.kind === "clinic_hardest");
  const studentRevision = board.find((r) => r.part === "pupil" && r.key === i.student)?.revision ?? "";
  const waitingClinics = board.filter((r) => r.part === "paper" && (CLINIC_KINDS as readonly string[]).includes(r.kind) && ["chosen", "on_lms"].includes(r.state)).length;

  // Lookup maps from store (sql_book, sql_items_by_keys, sql_clinic_sources, found)
  const unitTitleByKey = new Map<string, string>();
  for (const u of book) if (u.key && u.title) unitTitleByKey.set(u.key, u.title);
  for (const r of allSources) if (r.section && r.section_title && !unitTitleByKey.has(r.section)) unitTitleByKey.set(r.section, r.section_title);
  const itemInfoByKey = new Map<string, ItemInfoRow>();
  for (const it of f.items_info ?? []) itemInfoByKey.set(it.key, it);
  /** The question for the items names 500 at most. One beyond them was not asked for, which is not "our bank lacks it": the line of its wrong answer has its name. */
  const askedItems = new Set(collectAllItemKeys(f)), notInBank = (r: SourceRow): boolean => !r.item || (f.items_info !== undefined && !itemInfoByKey.has(r.item) && (askedItems.has(r.item) || !r.item_label));
  const typeNameByKey = new Map<string, string>();
  for (const r of allSources) if (r.item_type && r.type_label) typeNameByKey.set(r.item_type, r.type_label);
  for (const it of f.items_info ?? []) if (it.item_type && it.item_type_label) typeNameByKey.set(it.item_type, it.item_type_label);

  const foundRaw = f.found && !("refused" in f.found) ? f.found : null;
  const searchRefused = f.found && "refused" in f.found && typeof f.found["refused"] === "string" ? f.found["refused"] : "";
  for (const t of foundRaw?.missing.types ?? []) if (t.type && t.name) typeNameByKey.set(t.type, t.name);

  // Explicit e.make (reviewed effect fixtures & explicit make calls)
  if (e.make) {
    const activePaper = e.paper ?? i.paper ?? "";
    const paperRow = f.paper;
    const sameSourceMade = activePaper !== "" && unfinished.some((u) => {
      if (u.paper === activePaper) return u.made === "made";
      const mine = unfinished.filter((x) => x.paper === activePaper);
      return mine.some((m) => m.kind === u.kind && m.source !== "" && m.source === u.source && u.made !== "no");
    });
    const stops = [
      ...(!i.lms ? ["not_known_there"] : []),
      ...(!paperRow ? ["paper_missing"] : paperRow.props.clinic_attempt || paperRow.props.lms_paper_no || paperRow.props.lms_pool_no || !["chosen", "printed"].includes(paperRow.props.state) || sameSourceMade ? ["clinic_made_already"] : []),
      ...(paperRow && (paperRow.props.kind === "wrong_items") !== (e.make.by === "wrong") ? ["clinic_of_other_kind"] : []),
    ];
    const typeNames: Record<string, string> = Object.fromEntries(typeNameByKey);
    const makeCount = e.make.by === "types"
      ? e.make.types.reduce((n, t) => n + t.d4 + t.d3 + t.d2 + t.d1, 0)
      : e.make.by === "similar" ? e.make.count : e.make.testings.length;
    const beside: LmsMakeBeside = {
      paper: activePaper,
      revision: paperRow?.revision ?? "",
      decision: unfinished.find((u) => u.paper === activePaper)?.decision ?? "",
      title: paperRow?.props.title ?? "",
      kind: (paperRow?.props.kind as ClinicKind | undefined) ?? "similar_items",
      sources: (paperRow?.props.sources ?? []).map((s) => s.native_key).filter(Boolean),
      all_items: [...new Set([
        ...(paperRow?.props.items ?? []).map((x) => x.native_key),
        ...(paperRow?.props.dropped ?? []).map((x) => x.native_key),
      ])],
      dropped_items: (paperRow?.props.dropped ?? []).map((x) => x.native_key),
      per_type: paperRow?.props.per_type ?? 1,
      source_labels: [],
      type_names: typeNames,
      make_count: makeCount,
      other_papers: [],
    };
    return {
      subject: i.student, student: i.student, thing: activePaper, day: i.day,
      recipient: "lms:clinic", content: e.make, base: "", decisions: [], sittings: [], stops, beside,
    };
  }

  const activePaper = e.paper ?? i.paper;
  const tray = activeTrayOf(e, activePaper, unfinished, f.paper);
  const weak = Boolean(e.weak_concept);
  const perType = e.per_type ?? 1;
  const allStanding = buildStandingClinics(i, f, e, activePaper, unitTitleByKey, itemInfoByKey, typeNameByKey, withoutHardest);
  const standingOfTray = allStanding.filter((s) => s.kind === tray);

  // Determine if a specific standing paper is focused
  let focusedPaper: StandingClinic | null = null;
  if (activePaper && e.replacing !== activePaper) {
    focusedPaper = allStanding.find((s) => s.paper === activePaper) ?? null;
  }

  // Filter open wrong answers from sql_clinic_sources
  const openRows = allSources.filter((r) => !isFinished(r.state as Verdict));
  const standingBySource = new Map<string, StandingClinic>();
  for (const s of standingOfTray) {
    if (s.paper === e.replacing) continue;
    for (const src of s.sources) if (!standingBySource.has(src)) standingBySource.set(src, s);
  }

  const dailyMap = new Map<string, SourceRow[]>();
  const regularMap = new Map<string, SourceRow[]>();
  for (const r of openRows) {
    const map = r.kind === "daily_test" ? dailyMap : regularMap;
    const list = map.get(r.sitting) ?? [];
    list.push(r);
    map.set(r.sitting, list);
  }

  const withDaily = new Set(e.with_daily ?? []);
  const excludedSources = new Set(e.excluded_sources ?? []);
  const explicitSources = e.sources ? new Set(e.sources) : null;
  const first = firstTests([...regularMap.values()].flat().filter((r) => !standingBySource.has(r.sitting)));

  const isSourceSelected = (sitting: string, isDaily: boolean, hasStanding: boolean): boolean => {
    if (hasStanding) return false;
    if (excludedSources.has(sitting)) return false;
    if (explicitSources) return explicitSources.has(sitting);
    return isDaily ? withDaily.has(sitting) : first.has(sitting);
  };

  const toSourceView = (sitting: string, rows: SourceRow[], isDaily: boolean): ClinicSourceView => {
    const first = rows[0]!;
    const st = standingBySource.get(sitting);
    const testing = lmsTestingNo(sitting);
    const hasBook = isDigits(first.course) && isDigits(first.book);
    const types = [...new Set(rows.map((r) => r.item_type).filter(isDigits))];
    const missingNumbers = rows
      .filter(notInBank)
      .map((r) => String(r.number));
    let lmsReason: string | undefined;
    if (!isDigits(i.lms)) lmsReason = "not_known_there";
    else if (sitting.startsWith("own:") || !testing) lmsReason = "clinic_scope_unresolved";
    else if (tray === "wrong_items" && !hasBook) lmsReason = "clinic_scope_unresolved";
    return {
      sitting, testing, label: first.label, kind: first.kind, taken_on: first.taken_on,
      section: first.section, section_title: unitTitleByKey.get(first.section) ?? first.section_title,
      course: first.course, book: first.book,
      items_total: first.items_total, items_wrong: first.items_wrong, open_wrong: rows.length,
      is_daily: isDaily, is_own: sitting.startsWith("own:"),
      has_items: rows.some((r) => r.item !== ""),
      types,
      missing_numbers: [...new Set(missingNumbers)],
      can_lms_make: lmsReason === undefined,
      ...(lmsReason ? { lms_reason: lmsReason } : {}),
      standing_state: st ? st.standing : "none",
      ...(st ? { standing_paper: st.paper } : {}),
      selected: isSourceSelected(sitting, isDaily, Boolean(st)),
    };
  };

  const sources = [...regularMap.entries()].map(([sit, rows]) => toSourceView(sit, rows, false));
  const dailySources = [...dailyMap.entries()].map(([sit, rows]) => toSourceView(sit, rows, true));
  const unchosenSources = [...sources, ...dailySources].filter((s) => s.standing_state === "none");

  // If no explicit paper was passed, not replacing, not weak_concept, and ALL regular sources are already standing:
  // auto-focus the first standing paper of this tray (so State 2/3/4/5/6 shows cleanly right away!)
  if (!focusedPaper && !e.replacing && !weak && standingOfTray.length > 0 && unchosenSources.filter((s) => !s.is_daily).length === 0) {
    focusedPaper = standingOfTray[0]!;
  }

  // State 3 (chosen_lms): when focused paper is `chosen_lms` and ready to make on LMS, return `recipient: "lms:clinic"`
  // so `view.presses` has the ONE foot key (`Make N on the LMS`) and `job.approve()` sends `request_effect` with `pages_shown`!
  if (focusedPaper && focusedPaper.standing === "chosen_lms" && focusedPaper.can_make && focusedPaper.make && e.replacing !== focusedPaper.paper) {
    const sameSourceMade = unfinished.some((u) => {
      if (u.paper === focusedPaper!.paper) return u.made !== "no";
      return focusedPaper!.sources.includes(u.source) && u.kind === focusedPaper!.kind && u.made !== "no";
    });
    const stops = [
      ...(!i.lms ? ["not_known_there"] : []),
      ...(sameSourceMade ? ["clinic_made_already"] : []),
    ];
    const typeNames: Record<string, string> = Object.fromEntries(typeNameByKey);
    for (const t of focusedPaper.types) if (t.name) typeNames[t.type] = t.name;
    const beside: LmsMakeBeside = {
      paper: focusedPaper.paper,
      revision: focusedPaper.revision,
      decision: focusedPaper.decision,
      title: focusedPaper.title,
      kind: focusedPaper.kind,
      sources: focusedPaper.sources,
      all_items: focusedPaper.all_items,
      dropped_items: focusedPaper.dropped_items,
      per_type: focusedPaper.per_type,
      source_labels: focusedPaper.source_labels,
      type_names: typeNames,
      make_count: focusedPaper.make_count,
      other_papers: standingOfTray.filter((s) => s.paper !== focusedPaper!.paper).map((s) => ({ paper: s.paper, title: s.title, standing: s.standing })),
    };
    return {
      subject: i.student, student: i.student, thing: focusedPaper.paper, day: i.day,
      recipient: "lms:clinic", content: focusedPaper.make, base: "", decisions: [], sittings: [], stops, beside,
    };
  }

  // ---- Chooser & States 1, 2, 4, 5, 6 (`recipient: ""`, `view.presses: []`) ----
  const selectedSourceViews = [...sources, ...dailySources].filter((s) => s.selected);
  const selectedSittingSet = new Set(selectedSourceViews.map((s) => s.sitting));
  const selectedRows = openRows.filter((r) => selectedSittingSet.has(r.sitting));
  const droppedSet = new Set(e.dropped ?? []);

  const units = bookUnitOptions(book);
  const selectedUnit = weak ? (e.unit ?? defaultWeakUnit(book, board)) : "";
  const weakLmsUnit = weak ? lmsUnitOf(selectedUnit, book) : null;
  const weakUnitUnmapped = weak && weakLmsUnit === null;

  // Search state (B.1): distinguish idle / ok / failed!
  const searchNeeded = weak ? !weakUnitUnmapped : (tray === "similar_items" || tray === "retest") && selectedRows.some((r) => isDigits(r.item_type));
  const searchState: "idle" | "ok" | "failed" = !searchNeeded
    ? "idle"
    : searchRefused !== "" || !foundRaw
      ? "failed"
      : "ok";

  // Met on a paper of ours too (`choose_clinic` refuses such an item), but not by the very paper that is being chosen anew.
  const beingReplaced = new Set(allStanding.find((s) => s.paper === e.replacing)?.items.map((x) => x.key) ?? []);
  const metInStore = new Map((f.met_items ?? []).filter((m) => m.where !== "paper" || !beingReplaced.has(m.item)).map((m) => [m.item, m.day]));
  const foundItems = (foundRaw?.items ?? []).map((x) => {
    const info = itemInfoByKey.get(x.key);
    const unitKey = info?.unit ?? (weak ? selectedUnit : "");
    return {
      key: x.key,
      label: info?.label || x.label,
      unit: unitKey,
      unit_title: unitTitleByKey.get(unitKey) ?? "",
      type: info?.item_type || x.type,
      type_label: info?.item_type_label || typeNameByKey.get(x.type) || (x.label && x.label !== "not known" ? x.label : ""),
      difficulty: info?.difficulty || x.difficulty,
      form: info?.form || x.form,
      met: isMet(x.met) || metInStore.has(x.key),
      met_day: metDateOf(x.met) ?? (metInStore.get(x.key) || undefined),
    };
  });
  const metLeftOut = foundRaw?.leftOut?.met?.total !== undefined
    ? foundRaw.leftOut.met.total + (foundRaw.items ?? []).filter((x) => !isMet(x.met) && metInStore.has(x.key)).length
    : foundItems.filter((x) => x.met).length;
  // B.8: "Not met" ONLY when a good search told it AND pupil has an LMS number; else "Not known whether he met it"!
  const word: ClinicMetWord = foundRaw && isDigits(i.lms)
    ? metWord(foundRaw as FindAnswer, i.day)
    : { word: "clinic.met_not_known" };
  const hasAttemptsGap = Boolean(foundRaw?.missing.attempts);
  const missingTypesList: ClinicMissingType[] = (foundRaw?.missing.types ?? []).map((t) => ({
    type: t.type, name: t.name || "", items: t.items, cached: t.cached ?? 0, unit: t.unit, fetchable: isDigits(t.unit),
  }));
  const fetchableTypes = (foundRaw ? missingTypes(foundRaw) : [])
    .map((type) => ({ type, unit: missingTypesList.find((m) => m.type === type)?.unit ?? "" }))
    .filter((x) => isDigits(x.unit));

  // Build proposed item cards for State 1 (B.5: number, unit, type, level from sql_items_by_keys)
  const items: ClinicItemView[] = [];
  const taken = new Set<string>();
  const withoutBySitting = new Map<string, SourceRow[]>();

  if (weak) {
    if (!weakUnitUnmapped && searchState === "ok") {
      let cardNo = 0;
      let keptPos = 0;
      for (const fi of foundItems) {
        if (fi.met || taken.has(fi.key)) continue;
        if (withoutHardest && diffNum(fi.difficulty) === HARDEST) continue;
        taken.add(fi.key);
        cardNo++;
        const isDropped = droppedSet.has(fi.key);
        items.push({
          key: fi.key, number_label: String(cardNo), source_number: "", paper_number: isDropped ? null : ++keptPos, label: fi.label,
          unit: fi.unit, unit_title: fi.unit_title || unitTitleByKey.get(selectedUnit) || "",
          type: fi.type, type_label: fi.type_label,
          difficulty: fi.difficulty, form: fi.form,
          section: selectedUnit, section_title: unitTitleByKey.get(selectedUnit) ?? "",
          day: "", for_answer: "", sitting: "", items_total: 0, items_wrong: 0,
          met: fi.met_day, dropped: isDropped,
        });
      }
    }
  } else if (tray === "wrong_items") {
    let keptPos = 0;
    for (const r of selectedRows) {
      const info = r.item ? itemInfoByKey.get(r.item) : undefined;
      if (notInBank(r)) {
        const list = withoutBySitting.get(r.sitting) ?? [];
        list.push(r);
        withoutBySitting.set(r.sitting, list);
        continue;
      }
      if (taken.has(r.item)) continue;
      taken.add(r.item);
      const unitKey = info?.unit || r.section;
      const isDropped = droppedSet.has(r.item);
      items.push({
        key: r.item,
        number_label: String(r.number),
        source_number: String(r.number),
        paper_number: isDropped ? null : ++keptPos,
        label: info?.label || r.item_label || String(r.number),
        unit: unitKey,
        unit_title: unitTitleByKey.get(unitKey) ?? unitTitleByKey.get(r.section) ?? r.section_title,
        type: info?.item_type || r.item_type,
        type_label: info?.item_type_label || r.type_label || typeNameByKey.get(r.item_type) || "",
        difficulty: info?.difficulty || r.difficulty,
        form: info?.form || r.form,
        section: r.section, section_title: unitTitleByKey.get(r.section) ?? r.section_title,
        day: r.taken_on, for_answer: r.answer, sitting: r.sitting,
        items_total: r.items_total, items_wrong: r.items_wrong,
        dropped: isDropped,
      });
    }
  } else if (searchState === "ok") {
    // Similar or retest: ONLY fill after a good search!
    let cardNo = 0;
    let keptPos = 0;
    const like = (r: SourceRow) => foundItems.filter((fi) => fi.type === r.item_type && !fi.met && fi.key !== r.item && !taken.has(fi.key) && !(withoutHardest && diffNum(fi.difficulty) === HARDEST));
    // Every wrong answer gets its own first; "one more like this" takes from what is left then, never from another one's place.
    const given = new Map<SourceRow, typeof foundItems>();
    for (const r of selectedRows) if (r.item_type) { const own = like(r).slice(0, perType); for (const x of own) taken.add(x.key); given.set(r, own); }
    for (const r of selectedRows) { const own = given.get(r), more = e.more?.[r.answer] ?? 0; if (own?.length && more > 0) for (const x of like(r).slice(0, more)) { taken.add(x.key); own.push(x); } }
    for (const r of selectedRows) {
      if (!r.item_type) {
        const list = withoutBySitting.get(r.sitting) ?? [];
        list.push(r);
        withoutBySitting.set(r.sitting, list);
        continue;
      }
      const matches = given.get(r) ?? [];
      if (matches.length === 0) {
        const list = withoutBySitting.get(r.sitting) ?? [];
        list.push(r);
        withoutBySitting.set(r.sitting, list);
        continue;
      }
      const left = like(r).length;
      for (const m of matches) {
        cardNo++;
        const isDropped = droppedSet.has(m.key);
        items.push({
          key: m.key, number_label: String(cardNo), source_number: String(r.number), paper_number: isDropped ? null : ++keptPos,
          label: m.label || r.type_label || m.type,
          unit: m.unit || r.section,
          unit_title: m.unit_title || unitTitleByKey.get(r.section) || r.section_title,
          type: m.type, type_label: m.type_label || typeNameByKey.get(m.type) || r.type_label,
          difficulty: m.difficulty, form: m.form,
          section: r.section, section_title: unitTitleByKey.get(r.section) ?? r.section_title,
          day: r.taken_on, for_answer: r.answer, sitting: r.sitting,
          items_total: r.items_total, items_wrong: r.items_wrong,
          met: m.met_day, dropped: isDropped, more_left: left,
        });
      }
    }
  }

  for (const extraKey of e.extra ?? []) {
    if (taken.has(extraKey)) continue;
    const fi = foundItems.find((x) => x.key === extraKey);
    if (!fi || (withoutHardest && diffNum(fi.difficulty) === HARDEST)) continue;
    taken.add(fi.key);
    const isDropped = droppedSet.has(extraKey);
    const keptSoFar = items.filter((x) => !x.dropped).length;
    items.push({
      key: fi.key, number_label: String(items.length + 1), source_number: "", paper_number: isDropped ? null : keptSoFar + 1,
      label: fi.label,
      unit: fi.unit, unit_title: fi.unit_title,
      type: fi.type, type_label: fi.type_label,
      difficulty: fi.difficulty, form: fi.form,
      section: selectedUnit, section_title: unitTitleByKey.get(selectedUnit) ?? "",
      day: "", for_answer: "", sitting: "", items_total: 0, items_wrong: 0,
      met: fi.met_day, dropped: isDropped,
    });
  }

  const keptItems = items.filter((x) => !x.dropped).map((x) => x.key);
  const droppedItems = items.filter((x) => x.dropped).map((x) => x.key);

  const split: ClinicSplitGroup[] = [];
  if (keptItems.length > SPLIT_ABOVE) {
    const bySec = Map.groupBy(items.filter((x) => !x.dropped), (x) => x.section || "");
    for (const [sec, xs] of bySec) split.push({ section: sec, section_title: xs[0]?.section_title ?? "", items: xs.map((x) => x.key) });
  }

  // B.4: wrong answers without an item in our bank (named by number!)
  const missingWrongNumbers: MissingWrongGroup[] = [];
  if (!weak && tray === "wrong_items") {
    for (const sv of selectedSourceViews) {
      const missingRows = withoutBySitting.get(sv.sitting) ?? [];
      if (missingRows.length === 0) continue;
      missingWrongNumbers.push({
        sitting: sv.sitting,
        label: sv.label,
        numbers: [...new Set(missingRows.map((r) => String(r.number)))],
        can_lms_make: sv.can_lms_make,
        ...(sv.lms_reason ? { lms_reason: sv.lms_reason } : {}),
      });
    }
  }

  // B.1: LMS pick choice ONLY after a good search (`searchState === "ok"`) found too few items!
  const canChooseLmsSources: LmsChoiceGroup[] = [];
  if (!weak && (tray === "similar_items" || tray === "retest") && searchState === "ok") {
    for (const sv of selectedSourceViews) {
      const missingRows = withoutBySitting.get(sv.sitting) ?? [];
      if (missingRows.length === 0) continue;
      const types = [...new Set(missingRows.map((r) => r.item_type).filter(isDigits))];
      canChooseLmsSources.push({
        sitting: sv.sitting, label: sv.label, section: sv.section,
        types, count: types.length > 0 ? lmsCount(types, perType) : missingRows.length,
        can_lms_make: sv.can_lms_make,
        ...(sv.lms_reason ? { lms_reason: sv.lms_reason } : {}),
      });
    }
  }

  const replacingPaper = e.replacing ? allStanding.find((s) => s.paper === e.replacing) ?? null : null;
  const replacing: ClinicReplacing | null = replacingPaper ? {
    paper: replacingPaper.paper, revision: replacingPaper.revision, decision: replacingPaper.decision,
    kind: replacingPaper.kind, occasion: replacingPaper.occasion,
    title: replacingPaper.title, sources: replacingPaper.sources,
    items: replacingPaper.items.filter((x) => !x.dropped).map((x) => x.key),
    dropped: replacingPaper.dropped_items,
    per_type: replacingPaper.per_type,
    item_numbers: Object.fromEntries(replacingPaper.items.map((x) => [x.key, x.source_number !== null ? String(x.source_number) : x.paper_number !== null ? String(x.paper_number) : String(x.number)])),
  } : null;

  const sections = [...new Set(selectedRows.map((r) => r.section).filter(Boolean))];
  const sharedSection = weak ? selectedUnit : sections.length === 1 ? sections[0]! : "";
  const primaryKind = weak ? "weak_concept" : selectedSourceViews[0]?.kind ?? "";
  const occasion: Occasion = e.occasion ?? (weak ? "weak_concept" : occasionOf(primaryKind, tray));
  const title = (e.title?.trim() || defaultTitle(tray, i.day)).slice(0, 120);

  const chooser: ClinicChooserContent = {
    tray, weak_concept: weak, unit: selectedUnit, weak_unit_unmapped: weakUnitUnmapped,
    words: e.words ?? "", occasion, title, per_type: perType,
    without_hardest: withoutHardest, has_lms_number: isDigits(i.lms),
    student_revision: studentRevision,
    replacing,
    focused_paper: focusedPaper,
    standing: standingOfTray,
    standing_elsewhere: allStanding.filter((s) => s.kind !== tray),
    sources, daily_sources: dailySources,
    items, kept_items: keptItems, dropped_items: droppedItems,
    selected_sources: selectedSourceViews.map((s) => s.sitting),
    selected_types: [...new Set(items.filter((x) => !x.dropped).map((x) => x.type).filter(Boolean))],
    shared_section: sharedSection, split,
    missing_wrong_numbers: missingWrongNumbers,
    can_choose_lms_sources: canChooseLmsSources,
    search_state: searchState, search_refused: searchRefused,
    met_left_out: metLeftOut, met_word: word, has_attempts_gap: hasAttemptsGap,
    missing_types: missingTypesList, fetchable_types: fetchableTypes,
    fetched_count: f.filled && !("refused" in f.filled) ? f.filled.fill.fetchedItems : null,
    waiting_clinics: waitingClinics,
    units, on: i.day,
  };

  return {
    subject: i.student, student: i.student, thing: focusedPaper?.paper ?? "", day: i.day,
    recipient: "", content: chooser as unknown as Content, base: "", decisions: [], sittings: [], stops: [],
  };
}

export default job<Input, FactsType, Edits, Content>({
  id: "clinic", input, facts, edits,
  reads: (i, _dir, e): readonly Read[] => {
    const activePaper = e.paper ?? i.paper;
    if (e.make) {
      const list: Read[] = [];
      if (activePaper) list.push({ name: "paper", from: "object", type: "paper", key: activePaper });
      list.push({ name: "unfinished", from: "store", fn: "sql_clinics_unfinished", args: { student: i.student } });
      list.push({ name: "sources", from: "store", fn: "sql_clinic_sources", args: { student: i.student } });
      list.push({ name: "book", from: "store", fn: "sql_book", args: { edition: "" } });
      list.push({ name: "items_info", from: "store", fn: "sql_items_by_keys", args: (f) => ({ list: collectAllItemKeys(f) }) });
      return list;
    }
    const list: Read[] = [
      { name: "unfinished", from: "store", fn: "sql_clinics_unfinished", args: { student: i.student } },
      { name: "papers_open", from: "store", fn: "sql_papers_open", args: { students: [i.student] } },
      { name: "sources", from: "store", fn: "sql_clinic_sources", args: { student: i.student } },
      { name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } },
      { name: "book", from: "store", fn: "sql_book", args: (f) => ({ edition: editionOf(f["board"]) }) },
    ];
    if (activePaper) {
      list.push({ name: "paper", from: "object", type: "paper", key: activePaper });
      list.push({ name: "paper_out", from: "store", fn: "sql_paper_out", args: { paper: storeRef("paper", activePaper) } });
      list.push({ name: "paper_sheet", from: "store", fn: "sql_sheet_of_paper", args: { paper: activePaper } });
    }
    if (e.read_tests_fill && isDigits(i.lms)) {
      list.push({ name: "tests_fill", from: "op", call: { op: "read.tests_fill", input: { student: i.lms } } });
    }
    if (e.fetch_types && e.fetch_types.length > 0) {
      list.push({
        name: "filled", from: "op",
        call: () => fillCall(
          { want: { by: "types", types: e.fetch_types!.map((t) => t.type) }, ...(isDigits(i.lms) ? { lms: i.lms } : {}), count: 50 },
          { missing: { types: e.fetch_types! } },
        ),
      });
    }
    list.push({ name: "found", from: "op", call: (f) => makeSearchCall(i, e, f) });
    list.push({ name: "items_info", from: "store", fn: "sql_items_by_keys", args: (f) => ({ list: collectAllItemKeys(f) }) });
    list.push({ name: "met_items", from: "store", fn: "sql_items_met", args: (f) => ({ students: [i.student], items: collectPaperItemKeys(f) }) });
    return list;
  },
  derive: deriveClinic,
  // ---- Reviewed effect block: DO NOT TOUCH ----
  effects: [{
    kind: "clinic", rule: EFFECT_RULES.clinic, content,
    files: (e): Record<string, string> => (e.content.by === "types" ? { "types.json": JSON.stringify(e.content.types.map((t) => ({ pat_no: Number(t.type), d4_cnt: t.d4, d3_cnt: t.d3, d2_cnt: t.d2, d1_cnt: t.d1 }))) } : {}),
    prepare: (e) => [plan(e.content, e.lms, e.dir)],
    found: (answers) => {
      // An earlier save, never settled, had made a paper of this test (S/clinic.ts:410). Only when edu-ops says that it is this very one
      // nothing more has to be made; else he looks at it, and his next press is planned anew (R35).
      const old = z.looseObject({ status: z.literal("already_persisted"), attemptId: z.string(), sameChange }).safeParse(answers[0]);
      if (!old.success) return planned(answers);
      return old.data.sameChange ? { is: "there", trace: { attempt: old.data.attemptId } } : { is: "stop", code: "earlier_clinic_found", there: old.data.attemptId };
    },
    act: (e, approve) => ({ op: "clinic.save", input: { plan: `${e.dir}/plan.json`, approve } }),
    gave: (a) => ({ attempt: z.looseObject({ attemptId: z.string() }).safeParse(a).data?.attemptId ?? "" }),
    look: (e) => (e.plan ? [{ op: "clinic.reconcile", input: { plan: `${e.plan}/plan.json` } }] : []),
    // `clear` says that no attempt is open, not that no paper was made; a save nobody can settle is a refusal there (S/clinic.ts:637-717).
    looked: (seen) => {
      const a = dataOf(seen, 0, z.looseObject({ outcome: z.literal("persisted"), attemptId: z.string(), sameChange }));
      if (!a) return { is: "cannot_tell", why: "not_known_there" };
      return a.sameChange ? { is: "there", trace: { attempt: a.attemptId } } : { is: "cannot_tell", why: "other_clinic_found" };
    },
    // The ledger of clinics takes no word of his (R38). It has nothing left to hear only when its own reading says that no attempt is open.
    tell: (seen) => (dataOf(seen, 0, z.looseObject({ status: z.literal("reconciled"), outcome: z.enum(["persisted", "clear"]) })) ? [] : null),
  }],
  // Of a test and a book the LMS wants the number; what the paper is called stands in the head of the drawer.
  unseen: ["testing", "course", "book", "testings.*"],
  view: (d, size) => {
    if (d.recipient === "lms:clinic") {
      const beside = d.beside as LmsMakeBeside | undefined;
      const names = beside?.type_names ?? {};
      const wayWord = d.content.by === "wrong" ? "clinic.lms_make_by_wrong" : d.content.by === "types" ? "clinic.lms_make_by_types" : "clinic.lms_make_by_similar";
      const makeCount = beside?.make_count ?? (d.content.by === "types"
        ? d.content.types.reduce((n, t) => n + t.d4 + t.d3 + t.d2 + t.d1, 0)
        : d.content.by === "similar" ? d.content.count : d.content.testings.length);
      const pressKey = d.content.by === "types" || d.content.by === "similar"
        ? { ...main("make_n_on_lms", "request_effect", d.stops), fill: { n: makeCount } }
        : main("make_clinic", "request_effect", d.stops);
      return show(size, "clinic", [
        toWhom(d.recipient),
        text(wayWord, beside?.title ?? ""),
        d.content.by === "types"
          ? { is: "list", word: "types", lines: d.content.types.map((t) => ({ text: formatTypeLine(t, names), key: t.type })) }
          : text("items", d.content.by === "similar" ? `${d.content.mode === "multiply" ? "×" : "÷"} ${d.content.count}` : String(d.content.testings.length)),
      ], [pressKey]);
    }
    // Every other state keeps via keys in the drawing (or has no keys): `view.presses` MUST be `[]`!
    const c = d.content as unknown as ClinicChooserContent;
    if (c.focused_paper) {
      const fp = c.focused_paper;
      return show(size, "clinic", [
        text("clinic.current_paper", fp.title),
        { is: "list", word: "items", lines: fp.items.map((x) => ({ text: x.label, key: x.key, ...(x.dropped ? { mark: "warn" as const } : {}) })) },
      ], []);
    }
    return show(size, "clinic", [
      text("clinic.trays", c.tray),
      { is: "list", word: "clinic.sources", lines: c.sources.filter((s) => s.selected).map((s) => ({ text: s.label, key: s.sitting })) },
      { is: "list", word: "items", lines: c.items.filter((x) => !x.dropped).map((x) => ({ text: x.label, key: x.key })) },
      text("clinic.occasion", c.occasion),
    ], []);
  },
  press: (i, d, f) => {
    if (d.recipient === "lms:clinic") {
      return {
        do: "request_effect", kind: "clinic", subject: d.subject, student: d.student,
        thing: d.thing, paper: d.thing, day: d.day, recipient: d.recipient, content: d.content,
        base: d.base, papers: [], sheets_total: 0,
        sees: d.thing ? [`paper:${d.thing}`] : f.paper ? [`paper:${f.paper.key}`] : [],
      };
    }
    const c = d.content as unknown as ClinicChooserContent;
    const standingSees = c.standing.map((s) => `paper:${s.paper}`);
    const sees = [...new Set([`student:${i.student}`, ...(c.replacing ? [`paper:${c.replacing.paper}`] : []), ...(c.focused_paper ? [`paper:${c.focused_paper.paper}`] : []), ...standingSees])];
    return {
      do: "choose_clinic", student: i.student, kind: c.tray, occasion: c.occasion, title: c.title,
      sources: c.selected_sources, ...(c.shared_section ? { section: c.shared_section } : {}),
      items: c.kept_items, types: c.selected_types, ...(c.per_type > 1 ? { per_type: c.per_type } : {}),
      dropped: c.dropped_items, on: i.day, ...(c.replacing ? { replaces: c.replacing.paper } : {}),
      sees,
    };
  },
  fixtures: {
    ok: base,
    refused: { ...base, facts: { paper: { ...chosen, props: { ...chosen.props, state: "on_lms" } } }, stops: ["clinic_made_already"], ends: "refused" },
    drift: { ...base, edits: { make: { by: "types", testing: "910000000005", types: [{ type: ITEM_TYPES[0].key, d4: 0, d3: 1, d2: 1, d1: 0 }] } }, ends: "refused" },
    unverified: { ...base, facts: { paper: { ...chosen, props: { ...chosen.props, kind: "wrong_items" } } }, edits: { make: { by: "wrong", course: "900000001001", book: "900000002001", testings: ["910000000005"] } }, ends: "uncertain" },
  },
});
