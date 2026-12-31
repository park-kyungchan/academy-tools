#!/usr/bin/env bun
/**
 * Captures missing read-only `edu-ops` answers listed in `<out>/missed.jsonl` (from copy mode).
 * Reuses `rehearsal/wall.ts` directly for the allowed command list and forbidden flags.
 * Refuses drafts, plans, `--approve`, forbidden flags, and file arguments (counting them as `left`).
 * Refuses to run during Seoul lesson hours (Mon-Fri 14:00..22:59 Asia/Seoul).
 *
 *   bun rehearsal/readings.ts take --missed=<file> --out=<dir> --edu-ops=<path>
 *   bun rehearsal/readings.ts unwrite --out=<dir> --as-if=YYYY-MM-DD --like=<file>
 */
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { describeOp, type OpId } from "../contract/ops/table.ts";
import { stripStudentMemoFromAnswer } from "../contract/student-memo.ts";
import { checkPathGuards, readingDigest } from "./house.ts";
import { ALLOWED_COMMAND_MAP, createDefaultWall, ForbiddenCallError } from "./wall.ts";

const LESSON_WEEKDAYS: ReadonlySet<string> = new Set(["Mon", "Tue", "Wed", "Thu", "Fri"]);
const FILE_FLAGS: ReadonlySet<string> = new Set([
  "--out",
  "--file",
  "--plan",
  "--plan-out",
  "--teacher-notes",
  "--memory-due",
  "--input",
  "--output",
  "--report-input",
  "--pat-list",
  "--draft",
  "--candidates",
  "--targets",
  "--dispatch-out",
  "--get",
]);
const DEFAULT_TIMEOUT_S = 180;

/** Derives read-only, non-draft, non-plan operations strictly from `wall.ts`'s `ALLOWED_COMMAND_MAP`. */
const WALL_READ_OPS: readonly OpId[] = (Object.keys(ALLOWED_COMMAND_MAP) as OpId[]).filter((op) => {
  const words = ALLOWED_COMMAND_MAP[op];
  if (!words) return false;
  return describeOp(op).class === "read" && words[1] !== "draft" && words[1] !== "plan";
});

export interface TakeReadingsOptions {
  missed: string;
  out: string;
  eduOps: string;
  now?: (() => Date) | undefined;
}

export type TakeReadingsResult =
  | { ok: true; total: number; taken: number; already: number; failed: number; left: number }
  | { ok: false; code: string };

export interface UnwriteReadingsOptions {
  out: string;
  asIf: string;
  like: string;
}

export type UnwriteReadingsResult =
  | { ok: true; as_if: string; checked: number; changed: number; skipped: number; already: boolean }
  | { ok: false; code: string };

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const RECORD_STATUSES: ReadonlySet<string> = new Set([
  "observed",
  "no_record_on_date",
  "prior_teacher_scope_forbidden",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isValidIsoDay(day: string): boolean {
  if (!ISO_DAY_RE.test(day)) return false;
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === day;
}

function isEmptyRecordValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && (v.trim() === "" || v === "-1"));
}

/** True between 14:00:00 and 22:59:59 Asia/Seoul on Monday through Friday. */
export function isLessonHoursSeoul(at: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  const rawHour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const hour = rawHour % 24;
  return LESSON_WEEKDAYS.has(weekday) && hour >= 14 && hour < 23;
}

function isFileLikeValue(v: string): boolean {
  return v.startsWith("/") || v.startsWith("./") || v.startsWith("../") || /^file:/i.test(v);
}

function hasFileArg(argv: readonly string[]): boolean {
  for (const a of argv) {
    const eq = a.indexOf("=");
    if (eq > 0) {
      const flag = a.slice(0, eq);
      const val = a.slice(eq + 1);
      if (FILE_FLAGS.has(flag) || isFileLikeValue(val)) return true;
      continue;
    }
    if (FILE_FLAGS.has(a) || isFileLikeValue(a)) return true;
  }
  return false;
}

function readMissedList(file: string): string[][] {
  if (!existsSync(file)) throw new Error("missed_file_missing");
  const seen = new Set<string>();
  const list: string[][] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); } catch { continue; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const argv = (parsed as { argv?: unknown }).argv;
    if (!Array.isArray(argv) || argv.some((x) => typeof x !== "string")) continue;
    const id = JSON.stringify(argv);
    if (seen.has(id)) continue;
    seen.add(id);
    list.push(argv as string[]);
  }
  return list;
}

function writeReadingAtomic(path: string, content: string): void {
  const tmp = `${path}.new.${process.pid}`;
  writeFileSync(tmp, content, { mode: 0o600, flush: true });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}

/** Removes teacher-only `studentMemo` from captured `dailyrecord get` and `brief` answers before writing to disk. */
export function stripStudentMemoFromReading(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  const stripped = stripStudentMemoFromAnswer(parsed);
  return stripped.changed ? JSON.stringify(stripped.value) + (raw.endsWith("\n") ? "\n" : "") : raw;
}

export async function takeReadings(opts: TakeReadingsOptions): Promise<TakeReadingsResult> {
  const now = opts.now ?? (() => new Date());
  if (isLessonHoursSeoul(now())) {
    return { ok: false, code: "lesson_hours" };
  }

  const outGuard = checkPathGuards({ out: opts.out, readings: opts.out });
  if (!outGuard.ok) {
    return { ok: false, code: outGuard.code };
  }

  let items: string[][];
  try {
    items = readMissedList(resolve(opts.missed));
  } catch (e) {
    return { ok: false, code: e instanceof Error && e.message === "missed_file_missing" ? "missed_file_missing" : "missed_invalid" };
  }

  const outDir = resolve(opts.out);
  const eduOpsPath = resolve(opts.eduOps);
  if (!existsSync(eduOpsPath)) {
    return { ok: false, code: "edu_ops_missing" };
  }

  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  chmodSync(outDir, 0o700);

  const tmpWallDir = mkdtempSync(join(tmpdir(), "ga-readings-wall-"));
  chmodSync(tmpWallDir, 0o700);
  const wall = createDefaultWall({
    eduOps: eduOpsPath,
    mark: `readings-${process.pid}`,
    logPath: join(tmpWallDir, "wall.jsonl"),
    allowedOps: WALL_READ_OPS,
  });

  const indexPath = join(outDir, "index.jsonl");
  const indexedShas = new Set<string>();
  if (existsSync(indexPath)) {
    for (const line of readFileSync(indexPath, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as { sha?: unknown };
        if (typeof parsed.sha === "string") indexedShas.add(parsed.sha);
      } catch {
        // Ignore malformed legacy lines during take; unwrite validates strictly.
      }
    }
  }
  const recordIndex = (sha: string, argv: readonly string[]): void => {
    if (indexedShas.has(sha)) return;
    appendFileSync(indexPath, `${JSON.stringify({ sha, argv })}\n`, { mode: 0o600 });
    chmodSync(indexPath, 0o600);
    indexedShas.add(sha);
  };

  let taken = 0;
  let already = 0;
  let failed = 0;
  let left = 0;

  try {
    for (const argv of items) {
      const sha = readingDigest(argv);
      const target = join(outDir, sha);
      if (existsSync(target)) {
        recordIndex(sha, argv);
        already++;
        continue;
      }
      if (hasFileArg(argv)) {
        left++;
        continue;
      }
      try {
        const res = await wall.run("edu-ops", argv, DEFAULT_TIMEOUT_S);
        if (res.exit === 0) {
          writeReadingAtomic(target, stripStudentMemoFromReading(res.stdout));
          recordIndex(sha, argv);
          taken++;
        } else {
          failed++;
        }
      } catch (e) {
        if (e instanceof ForbiddenCallError) {
          left++;
        } else {
          failed++;
        }
      }
    }
  } finally {
    rmSync(tmpWallDir, { recursive: true, force: true });
  }

  return { ok: true, total: items.length, taken, already, failed, left };
}

interface LikeTemplate {
  recordStatus: string;
  reportState?: string | undefined;
  values: Map<string, string | null>;
  labels: Map<string, string | null>;
}

interface IndexEntry {
  sha: string;
  argv: string[];
}

function parseDailyRecordList(raw: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(raw)) return null;
  for (const item of raw) {
    if (!isPlainObject(item)) return null;
    if (typeof item["lessonDate"] !== "string" || !isValidIsoDay(item["lessonDate"])) return null;
    if (typeof item["recordStatus"] !== "string" || !RECORD_STATUSES.has(item["recordStatus"])) return null;
    if (Object.hasOwn(item, "reportState") && item["reportState"] !== undefined && typeof item["reportState"] !== "string") {
      return null;
    }
    if (
      Object.hasOwn(item, "reportSeq") &&
      item["reportSeq"] !== undefined &&
      item["reportSeq"] !== null &&
      typeof item["reportSeq"] !== "string" &&
      typeof item["reportSeq"] !== "number"
    ) {
      return null;
    }
    const fields = item["fields"];
    if (!Array.isArray(fields)) return null;
    for (const f of fields) {
      if (!isPlainObject(f)) return null;
      if (typeof f["field"] !== "string") return null;
      if (f["value"] !== undefined && f["value"] !== null && typeof f["value"] !== "string") return null;
    }
  }
  return raw as Record<string, unknown>[];
}

function parseLikeTemplate(file: string): { ok: true; like: LikeTemplate } | { ok: false; code: string } {
  const likePath = resolve(file);
  if (!existsSync(likePath)) return { ok: false, code: "like_missing" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(likePath, "utf8"));
  } catch {
    return { ok: false, code: "reading_unknown_form" };
  }
  if (!isPlainObject(parsed) || parsed["ok"] !== true || parsed["status"] !== "ok" || parsed["command"] !== "dailyrecord get") {
    return { ok: false, code: "reading_unknown_form" };
  }
  const data = parsed["data"];
  if (!isPlainObject(data)) return { ok: false, code: "reading_unknown_form" };
  const records = parseDailyRecordList(data["records"]);
  if (!records || records.length === 0) return { ok: false, code: "reading_unknown_form" };
  const rec = records[0]!;
  if (rec["recordStatus"] === "prior_teacher_scope_forbidden") return { ok: false, code: "reading_unknown_form" };
  if (rec["reportSeq"] !== null && rec["reportSeq"] !== undefined) return { ok: false, code: "reading_unknown_form" };
  if (rec["reportState"] === "created") return { ok: false, code: "reading_unknown_form" };

  const values = new Map<string, string | null>();
  const labels = new Map<string, string | null>();
  for (const f of rec["fields"] as Record<string, unknown>[]) {
    if (!isEmptyRecordValue(f["value"])) return { ok: false, code: "reading_unknown_form" };
    const name = f["field"] as string;
    values.set(name, (f["value"] === undefined ? "" : f["value"]) as string | null);
    if (Object.hasOwn(f, "label") && (f["label"] === null || typeof f["label"] === "string")) {
      labels.set(name, f["label"] as string | null);
    }
  }
  return {
    ok: true,
    like: {
      recordStatus: rec["recordStatus"] as string,
      ...(typeof rec["reportState"] === "string" ? { reportState: rec["reportState"] } : {}),
      values,
      labels,
    },
  };
}

function readIndex(indexPath: string): { ok: true; entries: IndexEntry[] } | { ok: false; code: string } {
  if (!existsSync(indexPath)) return { ok: false, code: "index_missing" };
  const st = lstatSync(indexPath);
  if (!st.isFile() || st.isSymbolicLink()) return { ok: false, code: "reading_unknown_form" };
  const bySha = new Map<string, IndexEntry>();
  for (const line of readFileSync(indexPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, code: "reading_unknown_form" };
    }
    if (!isPlainObject(parsed)) return { ok: false, code: "reading_unknown_form" };
    const sha = parsed["sha"];
    const argv = parsed["argv"];
    if (typeof sha !== "string" || !SHA256_RE.test(sha)) return { ok: false, code: "reading_unknown_form" };
    if (!Array.isArray(argv) || argv.some((x) => typeof x !== "string")) return { ok: false, code: "reading_unknown_form" };
    const existing = bySha.get(sha);
    if (existing) {
      if (JSON.stringify(existing.argv) !== JSON.stringify(argv)) return { ok: false, code: "reading_unknown_form" };
      continue;
    }
    bySha.set(sha, { sha, argv: argv as string[] });
  }
  return { ok: true, entries: [...bySha.values()] };
}

function emptyFieldFromLike(field: Record<string, unknown>, like: LikeTemplate): boolean {
  let changed = false;
  const name = field["field"] as string;
  const nextVal = like.values.has(name) ? like.values.get(name)! : "";
  if (field["value"] !== nextVal) {
    field["value"] = nextVal;
    changed = true;
  }
  if (Object.hasOwn(field, "label")) {
    const nextLabel = like.labels.has(name) ? like.labels.get(name)! : "";
    if (field["label"] !== nextLabel) {
      field["label"] = nextLabel;
      changed = true;
    }
  }
  return changed;
}

/**
 * Rewinds `dailyrecord get` (and embedded `brief.data.dailyRecord`) answers in `<out>` so that
 * records on or after `asIf` match the unwritten `--like` template, and only `previousHomeworkAssessment`
 * is emptied on each pupil's last observed record before `asIf`.
 * Validates everything before copying untouched answers to `<out>.real/` (0700) and writing `unwritten.json`.
 */
export function unwriteReadings(opts: UnwriteReadingsOptions): UnwriteReadingsResult {
  const outGuard = checkPathGuards({ out: opts.out, readings: opts.out });
  if (!outGuard.ok) return { ok: false, code: outGuard.code };
  if (!isValidIsoDay(opts.asIf)) return { ok: false, code: "invalid_as_if" };

  const outDir = resolve(opts.out);
  const realDir = `${outDir}.real`;
  const realGuard = checkPathGuards({ out: realDir, readings: realDir });
  if (!realGuard.ok) return { ok: false, code: realGuard.code };

  if (!existsSync(outDir) || !statSync(outDir).isDirectory()) {
    return { ok: false, code: "readings_missing" };
  }

  const markerPath = join(outDir, "unwritten.json");
  if (existsSync(markerPath)) {
    let saved: { as_if?: unknown } | null = null;
    try {
      saved = JSON.parse(readFileSync(markerPath, "utf8")) as { as_if?: unknown };
    } catch {
      return { ok: false, code: "reading_unknown_form" };
    }
    if (isPlainObject(saved) && saved["as_if"] === opts.asIf) {
      return { ok: true, as_if: opts.asIf, checked: 0, changed: 0, skipped: 0, already: true };
    }
    return { ok: false, code: "already_unwritten_for_other_day" };
  }
  if (existsSync(realDir)) {
    return { ok: false, code: "real_backup_exists" };
  }

  const likeRes = parseLikeTemplate(opts.like);
  if (!likeRes.ok) return likeRes;
  const like = likeRes.like;

  const indexRes = readIndex(join(outDir, "index.jsonl"));
  if (!indexRes.ok) return indexRes;

  interface ParsedTarget {
    path: string;
    trailingNewline: boolean;
    doc: Record<string, unknown>;
    pupil: string;
    records: Record<string, unknown>[];
  }
  const targets: ParsedTarget[] = [];

  // Phase 1: read and validate every record-bearing answer before touching anything on disk.
  for (const entry of indexRes.entries) {
    const isDailyRecord = entry.argv[0] === "dailyrecord" && entry.argv[1] === "get";
    const isBrief = entry.argv[0] === "brief";
    if (!isDailyRecord && !isBrief) continue;

    const targetPath = join(outDir, entry.sha);
    if (!existsSync(targetPath)) return { ok: false, code: "reading_unknown_form" };
    const st = lstatSync(targetPath);
    if (!st.isFile() || st.isSymbolicLink()) return { ok: false, code: "reading_unknown_form" };

    const raw = readFileSync(targetPath, "utf8");
    let doc: unknown;
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ok: false, code: "reading_unknown_form" };
    }
    if (!isPlainObject(doc) || doc["ok"] !== true || doc["status"] !== "ok" || !isPlainObject(doc["data"])) {
      return { ok: false, code: "reading_unknown_form" };
    }
    const data = doc["data"] as Record<string, unknown>;
    if (isDailyRecord) {
      if (doc["command"] !== "dailyrecord get") return { ok: false, code: "reading_unknown_form" };
      const records = parseDailyRecordList(data["records"]);
      if (!records) return { ok: false, code: "reading_unknown_form" };
      const studentObj = isPlainObject(data["student"]) ? data["student"] : undefined;
      const pupil = typeof studentObj?.["studentKey"] === "string" && studentObj["studentKey"] !== ""
        ? studentObj["studentKey"]
        : (entry.argv[2] ?? "");
      if (!pupil) return { ok: false, code: "reading_unknown_form" };
      targets.push({ path: targetPath, trailingNewline: raw.endsWith("\n"), doc, pupil, records });
    } else {
      if (doc["command"] !== "brief") return { ok: false, code: "reading_unknown_form" };
      if (data["dailyRecord"] === undefined || data["dailyRecord"] === null) continue;
      if (!isPlainObject(data["dailyRecord"])) return { ok: false, code: "reading_unknown_form" };
      const dr = data["dailyRecord"] as Record<string, unknown>;
      const records = parseDailyRecordList(dr["records"]);
      if (!records) return { ok: false, code: "reading_unknown_form" };
      const drStudent = isPlainObject(dr["student"]) ? dr["student"] : undefined;
      const topStudent = isPlainObject(data["student"]) ? data["student"] : undefined;
      const pupil = typeof drStudent?.["studentKey"] === "string" && drStudent["studentKey"] !== ""
        ? drStudent["studentKey"]
        : typeof topStudent?.["studentKey"] === "string" && topStudent["studentKey"] !== ""
          ? topStudent["studentKey"]
          : (entry.argv[1] ?? "");
      if (!pupil) return { ok: false, code: "reading_unknown_form" };
      targets.push({ path: targetPath, trailingNewline: raw.endsWith("\n"), doc, pupil, records });
    }
  }

  // Determine each pupil's last observed record strictly before `asIf`.
  const lastBeforeByPupil = new Map<string, string>();
  for (const t of targets) {
    for (const rec of t.records) {
      if (rec["recordStatus"] !== "observed") continue;
      const day = rec["lessonDate"] as string;
      if (day >= opts.asIf) continue;
      const prev = lastBeforeByPupil.get(t.pupil);
      if (prev === undefined || day > prev) lastBeforeByPupil.set(t.pupil, day);
    }
  }

  // Apply changes strictly in memory first.
  const updates: { path: string; content: string }[] = [];
  for (const t of targets) {
    const lastBefore = lastBeforeByPupil.get(t.pupil);
    let dirty = false;
    for (const rec of t.records) {
      if (rec["recordStatus"] !== "observed") continue;
      const day = rec["lessonDate"] as string;
      const fields = rec["fields"] as Record<string, unknown>[];
      if (day >= opts.asIf) {
        for (const f of fields) {
          if (emptyFieldFromLike(f, like)) dirty = true;
        }
        if (rec["reportSeq"] !== null) {
          rec["reportSeq"] = null;
          dirty = true;
        }
        if (like.reportState !== undefined && rec["reportState"] !== like.reportState) {
          rec["reportState"] = like.reportState;
          dirty = true;
        }
        if (rec["recordStatus"] !== like.recordStatus) {
          rec["recordStatus"] = like.recordStatus;
          dirty = true;
        }
      } else if (lastBefore !== undefined && day === lastBefore) {
        for (const f of fields) {
          if (f["field"] === "previousHomeworkAssessment" && emptyFieldFromLike(f, like)) {
            dirty = true;
          }
        }
      }
    }
    if (dirty) {
      updates.push({
        path: t.path,
        content: `${JSON.stringify(t.doc)}${t.trailingNewline ? "\n" : ""}`,
      });
    }
  }

  // Phase 2: back up untouched directory to `<out>.real/` (0700), then commit changed files and marker.
  cpSync(outDir, realDir, { recursive: true, preserveTimestamps: true });
  chmodSync(realDir, 0o700);
  for (const u of updates) {
    writeReadingAtomic(u.path, u.content);
  }
  writeReadingAtomic(markerPath, `${JSON.stringify({ as_if: opts.asIf, changed: updates.length })}\n`);
  chmodSync(outDir, 0o700);

  return {
    ok: true,
    as_if: opts.asIf,
    checked: targets.length,
    changed: updates.length,
    skipped: targets.length - updates.length,
    already: false,
  };
}

function usage(): never {
  process.stderr.write(
    "usage:\n" +
    "  bun rehearsal/readings.ts take --missed=<file> --out=<dir> --edu-ops=<path>\n" +
    "  bun rehearsal/readings.ts unwrite --out=<dir> --as-if=YYYY-MM-DD --like=<file>\n",
  );
  process.exit(2);
}

if (import.meta.main) {
  const [sub, ...rest] = Bun.argv.slice(2);
  if (sub === "take") {
    const { values } = parseArgs({
      args: rest,
      options: {
        missed: { type: "string" },
        out: { type: "string" },
        "edu-ops": { type: "string" },
      },
      strict: true,
    });
    if (!values.missed || !values.out || !values["edu-ops"]) usage();
    const result = await takeReadings({
      missed: values.missed,
      out: values.out,
      eduOps: values["edu-ops"],
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exit(result.ok ? 0 : 2);
  }
  if (sub === "unwrite") {
    const { values } = parseArgs({
      args: rest,
      options: {
        out: { type: "string" },
        "as-if": { type: "string" },
        like: { type: "string" },
      },
      strict: true,
    });
    if (!values.out || !values["as-if"] || !values.like) usage();
    const result = unwriteReadings({
      out: values.out,
      asIf: values["as-if"],
      like: values.like,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exit(result.ok ? 0 : 2);
  }
  usage();
}
