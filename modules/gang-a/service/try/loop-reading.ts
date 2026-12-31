/**
 * Weekly reading of the decision loop for the Lead (K41).
 * Opens a store file READ ONLY, writes nothing into it, and prints keys and counts only
 * (never a name or a text of a pupil). Plain lines by default, or --json for an agent.
 *
 *   bun service/try/loop-reading.ts --store <file> --from <day> --until <day> [--teacher <key>] [--seed <n>] [--json]
 */
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isCopied } from "../../contract/keys.ts";
import { addDays, normalizeHomeworkUnits, snapshotOfRows, type HomeworkBookSection, type SeenRow } from "../../contract/rules.ts";
import { functions } from "../../contract/schema/functions.ts";
import { notLive } from "../../copy/places.ts";

// ---- Types -------------------------------------------------------------------------------------------------

export interface LoopReadingOptions {
  store: string;
  from: string;
  until: string;
  teacher?: string | undefined;
  seed: number;
  by_hand?: boolean | undefined;
}

export interface KindSummaryRow {
  kind: string;
  total: number;
  with_basis: number;
  by_how: {
    proposed: number;
    silent: number;
    unasked: number;
    nothing: number;
    none: number;
  };
  cut: number;
  stale: number;
  read_later: number;
  with_reason: number;
  hidden: number;
  hidden_equal: number;
}

export interface ConstantGuessSummary {
  rule: "all_done_a";
  total: number;
  grade_a_count: number;
  frequency: number | null;
  by_grade: { grade: string; count: number; share: number }[];
  summary: string;
}

export interface HomeworkEdgeCases {
  total: number;
  agreed: number;
  differed: number;
  differed_keys: string[];
}

export interface RebuildableCase {
  decision: string;
  kind: string;
  ok: boolean;
  failed: string[];
  missing_seen: { key: string; revision: string }[];
}

export interface DiffGradeRow {
  guessed: string;
  given: string;
  count: number;
}

export interface RuleSummaryRow {
  key: string;
  version: string;
  state: string;
  fault: string;
  cases_total: number;
  same_total: number;
  blind_total: number;
  blind_differ_total: number;
  cases_week: number;
}

export interface HiddenFault {
  source: "decision" | "homework_check";
  rule: string;
  count: number;
  keys: string[];
}

export interface LoopReading {
  from: string;
  until: string;
  teacher: string | null;
  seed: number;
  excluded: { copied: number; typo: number; excused: number; duplicate: number };
  rebuildable: {
    criterion: string;
    drawn: number;
    passed: number;
    ok: boolean;
    cases: RebuildableCase[];
  };
  by_way_in: {
    total: number;
    by_device: Record<string, number>;
    by_kind_and_device: Record<string, Record<string, number>>;
  };
  connected: {
    total: number;
    known: number;
    unknown: number;
    by_source: { check: number; record: number };
    unknown_reasons: Record<string, number>;
  };
  edge_cases: {
    total: number;
    status: "ok" | "too_few_to_say";
    message: string;
    hidden: number;
    agreed: number;
    differed: number;
    differed_by_grade: DiffGradeRow[];
  };
  by_kind: KindSummaryRow[];
  homework_edge_cases: HomeworkEdgeCases;
  constant_guess: ConstantGuessSummary;
  hidden_share: {
    by_hand: boolean;
    homework_amount: {
      total: number;
      hidden: number;
      share: number | null;
      target: number | null;
      on_paper_first_hidden: number;
    };
    done_all_solved: {
      total: number;
      hidden: number;
      share: number | null;
      target: null;
    };
    faults: HiddenFault[];
  };
  due_without_outcome: {
    total: number;
    by_kind: Record<string, number>;
  };
  rules: RuleSummaryRow[];
}

// ---- Row shapes from schema functions ----------------------------------------------------------------------

interface WeekRow {
  key: string;
  student: string;
  kind: string;
  proposal: string;
  choice: string;
  reason: string;
  blind: number;
  on_paper_first: number;
  corrected: string;
  verdict: string;
  outcome: string;
  rule: string;
  agrees: number;
  copied: number;
  decided_at: string;
  cause: string;
  excused: number;
  outcome_text: string;
  expected: string;
  check_on: string;
}

interface HomeworkResultRow {
  homework: string;
  given_on: string;
  due_on: string;
  source: string;
  cause: string;
  copied: number;
  state: string;
}

interface DueRow {
  key: string;
  kind: string;
}

interface RuleRow {
  key: string;
  revision: string;
  version: string;
  state: string;
  fault: string;
  changed_at: string;
  cases: number;
  same: number;
  blind: number;
  blind_differ: number;
}

interface RuleCaseRow {
  decision: string;
  pupil: string;
  decided_at: string;
  blind: number;
  choice: string;
  units: string;
  seen: string;
  done_percent: string;
  copied: number;
}

interface DecisionDetailRow {
  _key: string;
  device: string;
  proposal_by: string;
  proposal_version: string | null;
  options: string;
  seen: string;
  reason: string | null;
  reason_code: string | null;
  expected: string | null;
  check_on: string | null;
  kind: string;
}

interface HomeworkCheckRow {
  _key: string;
  homework: string | null;
  student: string | null;
  state: string;
  done_percent: number | null;
  grade: string | null;
  rule: string | null;
  proposed: string | null;
  blind: number;
  agrees: number | null;
  corrects: string | null;
  correction: string | null;
  teacher: string | null;
  checked_at: string;
  hw_decision: string | null;
}

interface SeenEntry {
  what: string;
  key: string;
  revision: string;
}

// ---- Constants & pure helpers ------------------------------------------------------------------------------

const KNOWN_DEVICES = ["pc", "phone", "terminal", "read_back"] as const;
const CHECKED_KINDS = new Set([
  "judge_section",
  "judge_item",
  "choose_clinic",
  "set_homework",
  "choose_next",
  "choose_exam_items",
]);
const CONTENT_TABLE: Readonly<Record<string, string>> = {
  judge_section: "object_section_verdict",
  judge_item: "object_item_verdict",
  choose_clinic: "object_paper",
  set_homework: "object_homework",
  choose_next: "object_next_step",
  choose_exam_items: "object_paper",
  approve_text: "object_text_version",
  adopt_standard: "object_standard_version",
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function validDay(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(s);
}

/** Calendar day in Seoul (UTC+9) of a UTC timestamp, matching `functions.ts` `seoulDay`. */
function seoulDayOf(utc: string): string {
  const day = utc.slice(0, 10);
  if (!DATE_RE.test(day)) return day;
  return utc.slice(11, 13) >= "15" ? addDays(day, 1) : day;
}

function nativeKey(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "object" && "native_key" in raw) return String((raw as { native_key: unknown }).native_key ?? "");
  if (typeof raw === "string") {
    if (raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw) as { native_key?: unknown };
        return typeof parsed.native_key === "string" ? parsed.native_key : "";
      } catch {
        return "";
      }
    }
    return raw;
  }
  return "";
}

function isServiceSeen(what: string): boolean {
  return what.startsWith("rule.") || what.startsWith("text.") || what.startsWith("shown.");
}

function sortRecord(counts: Map<string, number>, fixed: readonly string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of fixed) out[k] = counts.get(k) ?? 0;
  for (const k of [...counts.keys()].filter((x) => !fixed.includes(x)).sort(cmp)) out[k] = counts.get(k)!;
  return out;
}

/** Deterministic PRNG (mulberry32) so the same seed and store always draw the same 5 decisions. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawDeterministic<T>(items: readonly T[], count: number, seed: number): T[] {
  const pool = [...items];
  if (pool.length <= count) return pool;
  const rand = mulberry32(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}

// ---- Read-only store access --------------------------------------------------------------------------------

function openReadOnly(storePath: string): { db: Database; close: () => void } {
  if (!existsSync(storePath)) throw new Error(`store not found: ${storePath}`);
  const file = statSync(storePath).isDirectory() ? join(storePath, "academy_memory.sqlite") : storePath;
  const safe = notLive(file);
  // Always read from a private scratch copy so SQLite never writes -shm or -wal beside the original WAL store.
  const scratchDir = mkdtempSync(join(tmpdir(), "gang-a-loop-reading-"));
  const copyFile = join(scratchDir, "academy_memory.sqlite");
  try {
    for (const suffix of ["", "-wal", "-journal"]) {
      if (existsSync(`${safe}${suffix}`)) copyFileSync(`${safe}${suffix}`, `${copyFile}${suffix}`);
    }
    // Bun takes `{ readonly: false }` alone for no way of opening at all ("bad parameter"), so a store with a journal beside it says `readwrite`.
    const db = new Database(copyFile, existsSync(`${copyFile}-wal`) ? { readwrite: true } : { readonly: true });
    return {
      db,
      close: () => {
        db.close();
        rmSync(scratchDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    rmSync(scratchDir, { recursive: true, force: true });
    throw e;
  }
}

function runFn<T>(db: Database, name: keyof typeof functions, args: Record<string, unknown>): T {
  const def = functions[name];
  if (!def) throw new Error(`unknown function: ${name}`);
  const bind: Record<string, string | number | null> = {};
  for (const p of Object.keys(def.parameters)) {
    if (!new RegExp(`:${p}\\b`).test(def.sql)) continue;
    const v = args[p];
    bind[`:${p}`] = v === undefined || v === null ? null : typeof v === "boolean" ? (v ? 1 : 0) : typeof v === "object" ? JSON.stringify(v) : (v as string | number);
  }
  return db.query(def.sql).all(bind) as T;
}

function loadDecisionDetails(db: Database, keys: readonly string[]): Map<string, DecisionDetailRow> {
  const out = new Map<string, DecisionDetailRow>();
  for (let i = 0; i < keys.length; i += 500) {
    const chunk = keys.slice(i, i + 500);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db
      .query(
        `SELECT _key, device, proposal_by, proposal_version, options, seen, reason, reason_code, expected, check_on, kind
         FROM object_lesson_decision WHERE _key IN (${placeholders})`,
      )
      .all(...chunk) as DecisionDetailRow[];
    for (const r of rows) out.set(r._key, r);
  }
  return out;
}

function revisionExists(db: Database, knownTypes: ReadonlySet<string>, key: string, revision: string): boolean {
  const direct = db
    .query("SELECT 1 FROM heads WHERE key = ? AND revision = ? UNION ALL SELECT 1 FROM history WHERE key = ? AND revision = ? LIMIT 1")
    .get(key, revision, key, revision);
  if (direct !== null) return true;
  const colon = key.indexOf(":");
  if (colon > 0) {
    const prefix = key.slice(0, colon);
    const rest = key.slice(colon + 1);
    if (knownTypes.has(prefix) && rest.length > 0) {
      const typed = db
        .query("SELECT 1 FROM heads WHERE type = ? AND key = ? AND revision = ? UNION ALL SELECT 1 FROM history WHERE type = ? AND key = ? AND revision = ? LIMIT 1")
        .get(prefix, rest, revision, prefix, rest, revision);
      if (typed !== null) return true;
    }
  }
  return false;
}

function checkRebuildable(
  db: Database,
  knownTypes: ReadonlySet<string>,
  row: WeekRow,
  detail: DecisionDetailRow | undefined,
): RebuildableCase {
  if (!detail) {
    return { decision: row.key, kind: row.kind, ok: false, failed: ["lesson_decision"], missing_seen: [] };
  }
  const failed: string[] = [];
  const missingSeen: { key: string; revision: string }[] = [];

  // 1. Every key in `seen` exists at the revision named.
  let seenOk = true, looked = 0;
  try {
    const parsed = JSON.parse(detail.seen || "[]") as unknown;
    if (!Array.isArray(parsed)) {
      seenOk = false;
    } else {
      for (const item of parsed) {
        if (typeof item !== "object" || item === null) {
          seenOk = false;
          continue;
        }
        const entry = item as Partial<SeenEntry>;
        const what = typeof entry.what === "string" ? entry.what : "";
        const key = typeof entry.key === "string" ? entry.key : "";
        const revision = typeof entry.revision === "string" ? entry.revision : "";
        if (isServiceSeen(what)) continue;
        if (revision === "" && key === "") continue;
        if (key === "" || revision === "") continue;
        looked++;
        if (!revisionExists(db, knownTypes, key, revision)) {
          seenOk = false;
          missingSeen.push({ key, revision });
        }
      }
    }
  } catch {
    seenOk = false;
  }
  if (!seenOk) failed.push("seen");
  // Nothing kept of what stood before him: the moment cannot be opened again, whatever else is there.
  else if (looked === 0) failed.push("seen_empty");

  // 2. Options are present and non-empty.
  let optionsOk = false;
  try {
    const opts = JSON.parse(detail.options || "[]") as unknown;
    optionsOk = Array.isArray(opts) && opts.length > 0 && opts.every((x) => typeof x === "string" && x.length > 0);
  } catch {
    optionsOk = false;
  }
  if (!optionsOk) failed.push("options");

  // 3. Proposal version is present when a rule or model proposed.
  if ((detail.proposal_by === "code" || detail.proposal_by === "model") && !(typeof detail.proposal_version === "string" && detail.proposal_version.trim() !== "")) {
    failed.push("proposal_version");
  }

  // 4. The choice points to its content (homework, paper, verdict, next step, text, or standard version).
  const table = CONTENT_TABLE[detail.kind];
  if (table) {
    const found = db.query(`SELECT 1 FROM ${table} WHERE json_extract(decision,'$.native_key') = ? LIMIT 1`).get(detail._key);
    if (found === null) failed.push("content");
  }

  // 5. Expected result and check_on day are present (for decision kinds that carry them).
  if (CHECKED_KINDS.has(detail.kind)) {
    if (!(typeof detail.expected === "string" && detail.expected.trim() !== "")) failed.push("expected");
    if (!(typeof detail.check_on === "string" && validDay(detail.check_on))) failed.push("check_on");
  }

  missingSeen.sort((a, b) => cmp(a.key, b.key) || cmp(a.revision, b.revision));
  return { decision: row.key, kind: detail.kind, ok: failed.length === 0, failed, missing_seen: missingSeen };
}

function guessedGrade(proposed: string | null): string {
  if (!proposed) return "unknown";
  try {
    const parsed = JSON.parse(proposed) as unknown;
    if (typeof parsed === "object" && parsed !== null && "grade" in parsed) {
      const g = (parsed as { grade?: unknown }).grade;
      if (typeof g === "string" && g.length > 0) return g;
    }
  } catch {
    // malformed JSON falls through to unknown
  }
  return "unknown";
}

// ---- Core reading ------------------------------------------------------------------------------------------

export function readLoop(opts: LoopReadingOptions): LoopReading {
  const teacher = opts.teacher && opts.teacher.length > 0 ? opts.teacher : null;
  const { db, close } = openReadOnly(opts.store);
  try {
    const weekRaw = runFn<WeekRow[]>(db, "sql_week", { from_on: opts.from, until_on: opts.until, teacher });
    const dueRows = runFn<DueRow[]>(db, "sql_decisions_due", { today: opts.until, teacher });
    const rulesRaw = runFn<RuleRow[]>(db, "sql_rules", {});
    const ruleSince = `${addDays(opts.from, -1)}T15:00:00Z`;
    const ruleByMap = new Map<string, string>(
      (db.query("SELECT _key, by FROM object_proposing_rule").all() as { _key: string; by: string }[]).map((r) => [r._key, r.by]),
    );
    const knownTypes = new Set<string>(
      (db.query("SELECT DISTINCT type FROM heads").all() as { type: string }[]).map((r) => r.type),
    );

    // Filter global exclusions on week decisions.
    const excluded = { copied: 0, typo: 0, excused: 0, duplicate: 0 };
    const seenDecisionKeys = new Set<string>();
    const keptDecisions: WeekRow[] = [];
    for (const r of weekRaw) {
      if (seenDecisionKeys.has(r.key)) {
        excluded.duplicate++;
        continue;
      }
      seenDecisionKeys.add(r.key);
      if (r.copied === 1 || isCopied(r.key)) {
        excluded.copied++;
        continue;
      }
      if (r.corrected === "typo") {
        excluded.typo++;
        continue;
      }
      if (r.excused === 1) {
        excluded.excused++;
        continue;
      }
      keptDecisions.push(r);
    }
    keptDecisions.sort((a, b) => cmp(a.decided_at, b.decided_at) || cmp(a.key, b.key));
    const details = loadDecisionDetails(db, keptDecisions.map((r) => r.key));
    const hwDecKeys = keptDecisions.filter((r) => r.kind === "set_homework").map((r) => r.key);
    const hwUnitsByDec = new Map<string, string[]>();
    for (let i = 0; i < hwDecKeys.length; i += 500) {
      const chunk = hwDecKeys.slice(i, i + 500);
      if (chunk.length === 0) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const hwRows = db
        .query(`SELECT json_extract(decision,'$.native_key') AS dec_key, units FROM object_homework WHERE json_extract(decision,'$.native_key') IN (${placeholders})`)
        .all(...chunk) as { dec_key: string; units: string }[];
      for (const h of hwRows) {
        try {
          const parsed = JSON.parse(h.units || "[]") as unknown;
          hwUnitsByDec.set(h.dec_key, Array.isArray(parsed) ? parsed.map(nativeKey).filter((x) => x !== "") : []);
        } catch {
          hwUnitsByDec.set(h.dec_key, []);
        }
      }
    }
    const byHand = opts.by_hand === true;

    // 1. Rebuildable (draw 5 by seed).
    const drawnRows = drawDeterministic(keptDecisions, 5, opts.seed);
    const cases = drawnRows.map((r) => checkRebuildable(db, knownTypes, r, details.get(r.key)));
    const passed = cases.filter((c) => c.ok).length;

    // 2. By way in (kept decisions by kind and device).
    const deviceCounts = new Map<string, number>();
    const kindDeviceCounts = new Map<string, Map<string, number>>();
    for (const r of keptDecisions) {
      const device = details.get(r.key)?.device || "unknown";
      deviceCounts.set(device, (deviceCounts.get(device) ?? 0) + 1);
      let kMap = kindDeviceCounts.get(r.kind);
      if (!kMap) {
        kMap = new Map<string, number>();
        kindDeviceCounts.set(r.kind, kMap);
      }
      kMap.set(device, (kMap.get(device) ?? 0) + 1);
    }
    const byKindAndDevice: Record<string, Record<string, number>> = {};
    for (const k of [...kindDeviceCounts.keys()].sort(cmp)) {
      byKindAndDevice[k] = sortRecord(kindDeviceCounts.get(k)!, KNOWN_DEVICES);
    }

    // 3. Connected (homeworks whose result is known by code, by source check/record, and reasons others have none).
    const students = teacher
      ? (db
          .query("SELECT DISTINCT json_extract(student,'$.native_key') AS student FROM object_enrollment WHERE json_extract(teacher,'$.native_key') = ? ORDER BY student ASC")
          .all(teacher) as { student: string }[])
      : (db.query("SELECT _key AS student FROM object_student ORDER BY _key ASC").all() as { student: string }[]);
    const seenHw = new Set<string>();
    let hwTotal = 0;
    let hwCheck = 0;
    let hwRecord = 0;
    const unknownReasons = new Map<string, number>();
    for (const { student } of students) {
      const hwRows = runFn<HomeworkResultRow[]>(db, "sql_homework_results", { student });
      for (const h of hwRows) {
        if (h.given_on < opts.from || h.given_on > opts.until) continue;
        if (h.copied === 1 || h.cause === "excused" || h.state === "excused") continue;
        if (seenHw.has(h.homework)) continue;
        seenHw.add(h.homework);
        hwTotal++;
        if (h.source === "check") hwCheck++;
        else if (h.source === "record") hwRecord++;
        else {
          const reason = h.cause || "unknown";
          unknownReasons.set(reason, (unknownReasons.get(reason) ?? 0) + 1);
        }
      }
    }

    // Load homework_check rows for Readings 4 & 5.
    const allChecks = db
      .query(
        `SELECT c._key, c.homework, c.student, c.state, c.done_percent, c.grade, c.rule, c.proposed,
                c.blind, c.agrees, c.corrects, c.correction, c.teacher, c.checked_at,
                h.decision AS hw_decision
         FROM object_homework_check AS c
         LEFT JOIN object_homework AS h ON h._key = json_extract(c.homework,'$.native_key')
         ORDER BY c.checked_at ASC, c._key ASC`,
      )
      .all() as HomeworkCheckRow[];
    const typoCorrectedChecks = new Set<string>();
    for (const c of allChecks) {
      if (c.correction === "typo" && c.corrects) typoCorrectedChecks.add(nativeKey(c.corrects));
    }

    const seenChecks = new Set<string>();
    const seenCheckChoices = new Set<string>();
    const weekChecks: HomeworkCheckRow[] = [];
    for (const c of allChecks) {
      const day = seoulDayOf(c.checked_at);
      if (day < opts.from || day > opts.until) continue;
      if (teacher && nativeKey(c.teacher) !== teacher) continue;
      if (seenChecks.has(c._key)) continue;
      seenChecks.add(c._key);
      if (typoCorrectedChecks.has(c._key)) continue;
      if (c.state === "given" || c.state === "excused") continue;
      const hwDecKey = nativeKey(c.hw_decision);
      if (hwDecKey && isCopied(hwDecKey)) continue;
      // Same choice twice on the same homework with identical check outcome.
      const sig = `${nativeKey(c.homework)}|${c.grade ?? ""}|${c.done_percent ?? ""}|${c.proposed ?? ""}`;
      if (seenCheckChoices.has(sig)) continue;
      seenCheckChoices.add(sig);
      weekChecks.push(c);
    }

    // 4. Edge cases (homework checks with a guess of the code).
    let ecTotal = 0;
    let ecHidden = 0;
    let ecAgreed = 0;
    let ecDiffered = 0;
    const diffMap = new Map<string, DiffGradeRow>();
    for (const c of weekChecks) {
      const ruleKey = nativeKey(c.rule);
      // Without a word whether it agreed, it is no case either way.
      if (!ruleKey || !c.proposed || c.agrees === null) continue;
      const proposer = ruleByMap.get(ruleKey);
      if (proposer !== undefined && proposer !== "code") continue;
      ecTotal++;
      if (c.blind === 1) ecHidden++;
      if (c.agrees === 1) ecAgreed++;
      else {
        ecDiffered++;
        const guessed = guessedGrade(c.proposed);
        const given = c.grade && c.grade.length > 0 ? c.grade : "unknown";
        const key = `${guessed}\u0000${given}`;
        const prev = diffMap.get(key);
        if (prev) prev.count++;
        else diffMap.set(key, { guessed, given, count: 1 });
      }
    }
    const differedByGrade = [...diffMap.values()].sort(
      (a, b) => b.count - a.count || cmp(a.guessed, b.guessed) || cmp(a.given, b.given),
    );
    const tooFew = ecTotal < 10;

    // 5. Hidden share & per-kind decision table.
    const kindMap = new Map<string, KindSummaryRow>();
    const hwEdge: HomeworkEdgeCases = { total: 0, agreed: 0, differed: 0, differed_keys: [] };
    let hwPropTotal = 0;
    let hwPropHidden = 0;
    let hwOnPaperHidden = 0;
    let secTotal = 0;
    let secHidden = 0;
    const faultMap = new Map<string, { source: "decision" | "homework_check"; rule: string; keys: string[] }>();
    const addFault = (source: "decision" | "homework_check", rule: string, key: string): void => {
      const id = `${source}\u0000${rule}`;
      let entry = faultMap.get(id);
      if (!entry) {
        entry = { source, rule, keys: [] };
        faultMap.set(id, entry);
      }
      entry.keys.push(key);
    };
    const sameHwUnits = (guessed: readonly string[], chosen: readonly string[], basis: unknown): boolean => {
      const book = (basis as { book?: Pick<HomeworkBookSection, "unit" | "small" | "test">[] } | null)?.book ?? [];
      const norm = (xs: readonly string[]): string => (book.length > 0 ? normalizeHomeworkUnits(xs, book) : [...new Set(xs)].sort(cmp)).join("\n");
      return norm(guessed) === norm(chosen);
    };
    for (const r of keptDecisions) {
      const detail = details.get(r.key);
      let seenRows: SeenRow[] = [];
      try {
        const parsed = JSON.parse(detail?.seen || "[]") as unknown;
        if (Array.isArray(parsed)) seenRows = parsed as SeenRow[];
      } catch {
        seenRows = [];
      }
      const snap = snapshotOfRows(seenRows);
      let kRow = kindMap.get(r.kind);
      if (!kRow) {
        kRow = {
          kind: r.kind,
          total: 0,
          with_basis: 0,
          by_how: { proposed: 0, silent: 0, unasked: 0, nothing: 0, none: 0 },
          cut: 0,
          stale: 0,
          read_later: 0,
          with_reason: 0,
          hidden: 0,
          hidden_equal: 0,
        };
        kindMap.set(r.kind, kRow);
      }
      kRow.total++;
      const how = snap ? snap.how : "none";
      kRow.by_how[how]++;
      if (snap !== null && snap.basis !== null) kRow.with_basis++;
      if (snap?.cut === true || seenRows.some((s) => s.what === "rule.cut")) kRow.cut++;
      if (snap?.stale === true) kRow.stale++;
      if (snap?.read_at !== null && snap !== null && snap.read_at > r.decided_at) kRow.read_later++;
      if (r.reason.trim() !== "" || (detail?.reason ?? "").trim() !== "" || (detail?.reason_code ?? "").trim() !== "") kRow.with_reason++;

      let equalChoice: boolean | null = null;
      if (r.rule !== "") equalChoice = r.agrees === 1;
      else if (snap && (snap.how === "unasked" || snap.how === "silent") && typeof snap.value === "object" && snap.value !== null) {
        const sv = snap.value as Record<string, unknown>;
        if (r.kind === "set_homework" && Array.isArray(sv["units"]) && hwUnitsByDec.has(r.key)) {
          const guessed = (sv["units"] as unknown[]).filter((u): u is string => typeof u === "string");
          equalChoice = sameHwUnits(guessed, hwUnitsByDec.get(r.key)!, snap.basis);
        } else if (r.kind === "judge_section" && typeof sv["verdict"] === "string") {
          equalChoice = sv["verdict"] === r.choice;
        }
      }
      if (r.blind === 1) {
        kRow.hidden++;
        if (equalChoice === true) kRow.hidden_equal++;
      }

      // Homework edge cases (set_homework where guess and choice differ).
      if (r.kind === "set_homework" && snap && (snap.how === "proposed" || snap.how === "unasked" || snap.how === "silent")) {
        const sv = typeof snap.value === "object" && snap.value !== null ? (snap.value as Record<string, unknown>) : null;
        if (snap.how === "proposed" && r.rule !== "") {
          hwEdge.total++;
          if (r.agrees === 1) hwEdge.agreed++;
          else { hwEdge.differed++; hwEdge.differed_keys.push(r.key); }
        } else if (sv && Array.isArray(sv["units"]) && hwUnitsByDec.has(r.key)) {
          const guessed = (sv["units"] as unknown[]).filter((u): u is string => typeof u === "string");
          hwEdge.total++;
          if (sameHwUnits(guessed, hwUnitsByDec.get(r.key)!, snap.basis)) hwEdge.agreed++;
          else { hwEdge.differed++; hwEdge.differed_keys.push(r.key); }
        }
      }

      if (r.rule === "done_all_solved" || (r.kind === "judge_section" && r.rule === "")) {
        secTotal++;
        if (r.blind === 1) secHidden++;
      }
      if (r.rule === "homework_amount") {
        if (r.on_paper_first === 1) {
          if (r.blind === 1) hwOnPaperHidden++;
        } else {
          hwPropTotal++;
          if (r.blind === 1) hwPropHidden++;
        }
      } else if (r.blind === 1 && r.rule !== "all_done_a") {
        if (!(byHand && (r.rule === "done_all_solved" || r.kind === "judge_section" || r.kind === "set_homework"))) {
          addFault("decision", r.rule || "(none)", r.key);
        }
      }
    }
    hwEdge.differed_keys.sort(cmp);
    const byKind = [...kindMap.values()].sort((a, b) => cmp(a.kind, b.kind));
    for (const c of weekChecks) {
      const ruleKey = nativeKey(c.rule);
      if (c.blind === 1 && ruleKey !== "all_done_a") {
        if (!(byHand && (ruleKey === "homework_amount" || ruleKey === "done_all_solved"))) {
          addFault("homework_check", ruleKey || "(none)", c._key);
        }
      }
    }
    const faults: HiddenFault[] = [...faultMap.values()]
      .map((f) => ({ source: f.source, rule: f.rule, count: f.keys.length, keys: [...f.keys].sort(cmp) }))
      .sort((a, b) => b.count - a.count || cmp(a.source, b.source) || cmp(a.rule, b.rule));

    // Constant guess (all_done_a) reported as a neutral frequency.
    const allDoneChecks = weekChecks.filter((c) => nativeKey(c.rule) === "all_done_a");
    const gradeCounts = new Map<string, number>();
    for (const c of allDoneChecks) {
      const g = c.grade && c.grade.length > 0 ? c.grade : "unknown";
      gradeCounts.set(g, (gradeCounts.get(g) ?? 0) + 1);
    }
    const cgTotal = allDoneChecks.length;
    const cgA = gradeCounts.get("4") ?? 0;
    const cgByGrade = [...gradeCounts.entries()]
      .map(([grade, count]) => ({ grade, count, share: cgTotal === 0 ? 0 : count / cgTotal }))
      .sort((a, b) => b.count - a.count || cmp(a.grade, b.grade));
    const constantGuess: ConstantGuessSummary = {
      rule: "all_done_a",
      total: cgTotal,
      grade_a_count: cgA,
      frequency: cgTotal === 0 ? null : cgA / cgTotal,
      by_grade: cgByGrade,
      summary:
        cgTotal === 0
          ? "all_done_a: no checks recorded (frequency n/a)"
          : `all_done_a: grade 4 occurred ${cgA} of ${cgTotal} times (${((cgA / cgTotal) * 100).toFixed(1)}%)`,
    };

    // Context from sql_decisions_due and sql_rules / sql_rule_cases (keys & counts only).
    const dueByKind = new Map<string, number>();
    for (const d of dueRows) dueByKind.set(d.kind, (dueByKind.get(d.kind) ?? 0) + 1);

    const rules: RuleSummaryRow[] = [...rulesRaw]
      .sort((a, b) => cmp(a.key, b.key))
      .map((r) => {
        const rc = runFn<RuleCaseRow[]>(db, "sql_rule_cases", { rule: r.key, since: ruleSince });
        const seenRc = new Set<string>();
        let casesWeek = 0;
        for (const c of rc) {
          if (c.copied === 1 || isCopied(c.decision)) continue;
          const day = seoulDayOf(c.decided_at);
          if (day < opts.from || day > opts.until) continue;
          if (seenRc.has(c.decision)) continue;
          seenRc.add(c.decision);
          casesWeek++;
        }
        return {
          key: r.key,
          version: r.version,
          state: r.state,
          fault: r.fault,
          cases_total: r.cases,
          same_total: r.same,
          blind_total: r.blind,
          blind_differ_total: r.blind_differ,
          cases_week: casesWeek,
        };
      });

    return {
      from: opts.from,
      until: opts.until,
      teacher,
      seed: opts.seed,
      excluded,
      rebuildable: {
        criterion: "5 of 5 a week",
        drawn: cases.length,
        passed,
        ok: cases.length === 0 ? true : passed === cases.length,
        cases,
      },
      by_way_in: {
        total: keptDecisions.length,
        by_device: sortRecord(deviceCounts, KNOWN_DEVICES),
        by_kind_and_device: byKindAndDevice,
      },
      connected: {
        total: hwTotal,
        known: hwCheck + hwRecord,
        unknown: hwTotal - hwCheck - hwRecord,
        by_source: { check: hwCheck, record: hwRecord },
        unknown_reasons: sortRecord(unknownReasons),
      },
      edge_cases: {
        total: ecTotal,
        status: tooFew ? "too_few_to_say" : "ok",
        message: tooFew ? `too few to say (${ecTotal})` : `${ecTotal} cases`,
        hidden: ecHidden,
        agreed: ecAgreed,
        differed: ecDiffered,
        differed_by_grade: differedByGrade,
      },
      by_kind: byKind,
      homework_edge_cases: hwEdge,
      constant_guess: constantGuess,
      hidden_share: {
        by_hand: byHand,
        homework_amount: {
          total: hwPropTotal,
          hidden: hwPropHidden,
          share: hwPropTotal === 0 ? null : hwPropHidden / hwPropTotal,
          target: byHand ? null : 0.25,
          on_paper_first_hidden: hwOnPaperHidden,
        },
        done_all_solved: {
          total: secTotal,
          hidden: secHidden,
          share: secTotal === 0 ? null : secHidden / secTotal,
          target: null,
        },
        faults,
      },
      due_without_outcome: {
        total: dueRows.length,
        by_kind: sortRecord(dueByKind),
      },
      rules,
    };
  } finally {
    close();
  }
}

// ---- Formatting --------------------------------------------------------------------------------------------

export function formatPlain(r: LoopReading): string {
  const lines: string[] = [];
  lines.push(`loop-reading ${r.from}..${r.until}${r.teacher ? ` teacher=${r.teacher}` : ""} seed=${r.seed}`);
  lines.push(`excluded: copied=${r.excluded.copied} typo=${r.excluded.typo} excused=${r.excluded.excused} duplicate=${r.excluded.duplicate}`);

  lines.push(`1. rebuildable (${r.rebuildable.criterion}): ${r.rebuildable.passed}/${r.rebuildable.drawn}${r.rebuildable.drawn === 0 ? " (none)" : r.rebuildable.ok ? " ok" : " FAIL"}`);
  for (const c of r.rebuildable.cases) {
    lines.push(`   - ${c.decision} (${c.kind}): ${c.ok ? "ok" : `fail [${c.failed.join(", ")}]`}`);
  }

  const dev = Object.entries(r.by_way_in.by_device).map(([k, v]) => `${k}=${v}`).join(" ");
  lines.push(`2. by_way_in: total=${r.by_way_in.total} ${dev}`);
  for (const [kind, devs] of Object.entries(r.by_way_in.by_kind_and_device)) {
    const parts = Object.entries(devs).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(" ");
    lines.push(`   - ${kind}: ${parts}`);
  }

  const reasons = Object.entries(r.connected.unknown_reasons).map(([k, v]) => `${k}=${v}`).join(" ") || "none";
  lines.push(`3. connected: total=${r.connected.total} known=${r.connected.known} (check=${r.connected.by_source.check} record=${r.connected.by_source.record}) unknown=${r.connected.unknown} reasons: ${reasons}`);

  lines.push(`4. ${r.constant_guess.summary}`);
  for (const g of r.constant_guess.by_grade) {
    lines.push(`   - grade ${g.grade}: ${g.count} (${(g.share * 100).toFixed(1)}%)`);
  }
  if (r.edge_cases.status === "too_few_to_say") {
    lines.push(`   edge_cases: ${r.edge_cases.message}`);
  }
  lines.push(`   homework_edge_cases: total=${r.homework_edge_cases.total} agreed=${r.homework_edge_cases.agreed} differed=${r.homework_edge_cases.differed}${r.homework_edge_cases.differed_keys.length ? ` keys=[${r.homework_edge_cases.differed_keys.join(", ")}]` : ""}`);

  const hw = r.hidden_share.homework_amount;
  const shareText = hw.share === null ? "n/a" : `${hw.hidden}/${hw.total} (${(hw.share * 100).toFixed(1)}%)`;
  const targetText = hw.target === null ? "none" : `${(hw.target * 100).toFixed(1)}%`;
  const sec = r.hidden_share.done_all_solved;
  const secText = sec.share === null ? "n/a" : `${sec.hidden}/${sec.total} (${(sec.share * 100).toFixed(1)}%)`;
  lines.push(`5. hidden_share: by_hand=${r.hidden_share.by_hand} homework_amount=${shareText} target=${targetText} done_all_solved=${secText} on_paper_first_hidden=${hw.on_paper_first_hidden} faults=${r.hidden_share.faults.length}`);
  for (const f of r.hidden_share.faults) {
    lines.push(`   - FAULT ${f.source} ${f.rule}: ${f.count} [${f.keys.join(", ")}]`);
  }

  lines.push(`by_kind: total=${r.by_kind.reduce((s, x) => s + x.total, 0)}`);
  for (const k of r.by_kind) {
    lines.push(`   - ${k.kind}: total=${k.total} basis=${k.with_basis} proposed=${k.by_how.proposed} silent=${k.by_how.silent} unasked=${k.by_how.unasked} nothing=${k.by_how.nothing} none=${k.by_how.none} cut=${k.cut} stale=${k.stale} read_later=${k.read_later} reason=${k.with_reason} hidden=${k.hidden} hidden_equal=${k.hidden_equal}`);
  }

  lines.push(`due_without_outcome: total=${r.due_without_outcome.total}`);
  for (const rule of r.rules) {
    lines.push(`rule ${rule.key}@${rule.version}: state=${rule.state}${rule.fault ? ` fault=${rule.fault}` : ""} week=${rule.cases_week} total=${rule.cases_total} same=${rule.same_total} blind=${rule.blind_total} blind_differ=${rule.blind_differ_total}`);
  }
  return `${lines.join("\n")}\n`;
}

// ---- CLI ---------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]): { opts: LoopReadingOptions; json: boolean } {
  const vals = new Map<string, string>();
  let json = false;
  let byHand = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--json") {
      json = true;
      continue;
    }
    if (a === "--by-hand") {
      byHand = true;
      continue;
    }
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 2) {
      vals.set(a.slice(2, eq), a.slice(eq + 1));
      continue;
    }
    if (a.startsWith("--")) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(`missing value for ${a}`);
      vals.set(a.slice(2), next);
      i++;
      continue;
    }
    throw new Error(`unexpected argument: ${a}`);
  }
  const store = vals.get("store");
  const from = vals.get("from");
  const until = vals.get("until");
  if (!store) throw new Error("--store <file> is required");
  if (!from || !validDay(from)) throw new Error("--from <YYYY-MM-DD> is required");
  if (!until || !validDay(until)) throw new Error("--until <YYYY-MM-DD> is required");
  if (from > until) throw new Error("--from must be <= --until");
  const seedRaw = vals.get("seed") ?? "0";
  const seed = Number(seedRaw);
  if (!Number.isInteger(seed)) throw new Error("--seed must be an integer");
  const teacher = vals.get("teacher");
  return { opts: { store, from, until, seed, by_hand: byHand, ...(teacher !== undefined ? { teacher } : {}) }, json };
}

if (import.meta.main) {
  try {
    const { opts, json } = parseArgs(Bun.argv.slice(2));
    const reading = readLoop(opts);
    process.stdout.write(json ? `${JSON.stringify(reading, null, 2)}\n` : formatPlain(reading));
  } catch (e) {
    console.error(`loop-reading: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}
