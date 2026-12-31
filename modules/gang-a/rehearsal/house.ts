/**
 * The rehearsal house: two real child processes (`service/main.ts` and `runner/main.ts`)
 * over a real `ont` version 7 store — either the invented class shifted to `day` (`kind: "invented"`)
 * or an unshifted full copy of an existing version 7 store (`kind: "copy"`).
 * Opens no network port and touches no `tailscale`.
 *
 * Used by `rehearsal/trial.ts` (the teacher's evening trial) and `rehearsal/effects.ts` (F2 part 2).
 */
import { Database } from "bun:sqlite";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import type { NetworkInterfaceInfo } from "node:os";
import { join, resolve } from "node:path";
import { emptyWorld } from "../contract/fake/edu-ops.ts";
import { SEED, SEED_TIME } from "../contract/invented/class.ts";
import { V7_PATH } from "../contract/schema/build.ts";
import { below, CopyRefusal, notMoved, really } from "../copy/places.ts";
import { dayDelta, shiftData, shiftTimestamp } from "./house-shift.ts";
import {
  checkGuards,
  FAKE_OPS_SOURCE_PATH,
  FAKE_OPS_SOURCE_SHA256,
  GuardError,
  launcherContent,
  MAX_UNIX_SOCKET_BYTES,
  ontLauncherContent,
  sha256Hex,
} from "./house-guards.ts";

const MODULE_ROOT = resolve(import.meta.dir, "..");
const SERVICE_MAIN = join(MODULE_ROOT, "service/main.ts");
const RUNNER_MAIN = join(MODULE_ROOT, "runner/main.ts");
const CLOCK_PRELOAD_PATH = join(import.meta.dir, "clock.ts");
const DAY_MS = 86_400_000;
const DEFAULT_FAKE_ADDRESSES: Record<string, string> = {};
export const DAY_FILE = "day.json";
export const PG_DUMP_FILE = "academy_memory.pg.sql";

/** True when `storeDir` holds either the SQLite store file or a PostgreSQL `backend.json`. */
export const storeExists = (storeDir: string): boolean =>
  existsSync(join(storeDir, "academy_memory.sqlite")) || existsSync(join(storeDir, "backend.json"));

export interface PgBackend {
  backend: "postgresql";
  socket_dir: string;
  port: number;
  database: string;
  user: string;
  scratch?: boolean;
  domains: { name: string; pg_schema: string }[];
}

export function readPgBackend(storeDir: string): PgBackend | null {
  const p = join(storeDir, "backend.json");
  if (!existsSync(p)) return null;
  const parsed = JSON.parse(readFileSync(p, "utf8")) as Partial<PgBackend>;
  return parsed.backend === "postgresql" ? (parsed as PgBackend) : null;
}

export function pgSchemaOf(pg: PgBackend): string {
  const schema = pg.domains.find((d) => d.name === "academy_memory")?.pg_schema ?? "";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("pg_schema_invalid");
  return schema;
}

const REHEARSE_PG_CONTAINER_RE = /^gang-a-rehearse-[A-Za-z0-9_.-]+$/;
const PG_ROLE_RE = /^[a-z_][a-z0-9_]*$/;

export interface PgToolOptions {
  pgBin?: string | undefined;
  pgContainer?: string | undefined;
}

export function pgContainerName(raw = process.env["GANG_A_PG_CONTAINER"]): string | undefined {
  const container = raw?.trim();
  if (!container) return undefined;
  if (!REHEARSE_PG_CONTAINER_RE.test(container)) {
    throw new GuardError("not_throwaway_pg", "pg_container");
  }
  return container;
}

export function pgToolReady(opts: PgToolOptions = {}): boolean {
  const rawContainer = opts.pgContainer ?? process.env["GANG_A_PG_CONTAINER"];
  if (rawContainer?.trim()) {
    pgContainerName(rawContainer);
    return true;
  }
  const pgBin = (opts.pgBin ?? process.env["GANG_A_PG_BIN"])?.trim() ?? "";
  return Boolean(pgBin && existsSync(join(pgBin, "pg_dump")) && existsSync(join(pgBin, "psql")));
}

export function pgToolCommand(pg: PgBackend, tool: "pg_dump" | "psql", opts: PgToolOptions = {}): string[] {
  const container = pgContainerName(opts.pgContainer ?? process.env["GANG_A_PG_CONTAINER"]);
  if (container) {
    return ["docker", "exec", "-i", "--user", "postgres", container, tool, "-U", "postgres", "-d", pg.database];
  }
  const pgBin = (opts.pgBin ?? process.env["GANG_A_PG_BIN"])?.trim() ?? "";
  const bin = pgBinPath(pgBin, tool);
  return [bin, "-h", pg.socket_dir, "-p", String(pg.port), "-U", pg.user, "-d", pg.database];
}

function pgBinPath(pgBin: string, tool: "pg_dump" | "psql"): string {
  if (!pgBin) throw new Error("pg_bin_missing");
  const full = join(pgBin, tool);
  if (!existsSync(full)) throw new Error(`${tool}_missing`);
  return full;
}

export function pgDumpSchema(pg: PgBackend, dumpFile: string, pgBin?: string, pgContainer?: string): void {
  const cmd = pgToolCommand(pg, "pg_dump", { pgBin, pgContainer });
  const schema = pgSchemaOf(pg);
  const p = Bun.spawnSync(
    [...cmd, "-n", schema, "--format=plain", "--no-owner", "--no-privileges"],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env } },
  );
  if (p.exitCode !== 0) throw new Error(`pg_dump_failed_exit_${p.exitCode ?? "unknown"}`);
  writeFileSync(dumpFile, p.stdout, { mode: 0o600 });
}

export function pgRestoreSchema(pg: PgBackend, dumpFile: string, pgBin?: string, pgContainer?: string): void {
  const cmd = pgToolCommand(pg, "psql", { pgBin, pgContainer });
  const schema = pgSchemaOf(pg);
  if (!PG_ROLE_RE.test(pg.user)) throw new Error("pg_user_invalid");
  const head = Buffer.from(
    `SET ROLE "${pg.user}";\nSET lock_timeout = '30s';\nSET idle_in_transaction_session_timeout = '60s';\nDROP SCHEMA IF EXISTS "${schema}" CASCADE;\n`,
  );
  const p = Bun.spawnSync(
    [...cmd, "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", "-"],
    { stdin: Buffer.concat([head, readFileSync(dumpFile)]), stdout: "ignore", stderr: "pipe", env: { ...process.env } },
  );
  if (p.exitCode !== 0) throw new Error(`pg_restore_failed_exit_${p.exitCode ?? "unknown"}`);
}

export function pgScalar(pg: PgBackend, sql: string, pgBin?: string, pgContainer?: string): string {
  const cmd = pgToolCommand(pg, "psql", { pgBin, pgContainer });
  const p = Bun.spawnSync(
    [...cmd, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-A", "-t", "-c", sql],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env } },
  );
  if (p.exitCode !== 0) throw new Error(`pg_query_failed_exit_${p.exitCode ?? "unknown"}`);
  return p.stdout.toString().trim();
}
export interface DayState {
  base: string;
  on: string;
  clocked?: boolean;
}

/** Current calendar day in `Asia/Seoul` for a Unix epoch millisecond timestamp. */
export const seoulDay = (ms: number): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(ms);

/** Forbidden live host roots for rehearsal `out`, `store`, and `readings` (plus `/var/lib/academy-*`). */
export const FORBIDDEN_ROOTS = [
  "/var/lib/ontology-platform",
  "/var/lib/gang-a",
  "/etc",
  "/opt",
] as const;

const ACADEMY_GLOB_RE = /^\/var\/lib\/academy-[^/]+(?:\/|$)/;
const DEFAULT_REAL_EDU_OPS_CANDIDATES = [
  "/usr/local/bin/edu-ops",
  "/usr/bin/edu-ops",
  "/opt/edu-ops/current/edu-ops.mjs",
  "/opt/edu-ops/current/bin/edu-ops",
] as const;

/** Deterministic digest of an `edu-ops` argument list for looking up pre-captured readings. */
export function readingDigest(argv: readonly string[]): string {
  return sha256Hex(JSON.stringify(argv));
}

function shQuote(s: string): string {
  return `'${s.replaceAll("'", "'\\''")}'`;
}

/**
 * Copy-mode false `edu-ops`: knows NO pupils, never returns an invented answer, and answers
 * "the LMS is away" in the contract's exact words (invented.json:6, exit 3, unavailable).
 * When `GANG_A_READINGS` is set, serves a regular file named `sha256(JSON.stringify(argv))`
 * unchanged ONLY for non-write calls.
 */
const COPY_OPS_SOURCE = `#!/usr/bin/env bun
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_MISSED_LINES = 5000;
const ASK_WAIT_MS = 100_000;
const ASK_POLL_MS = 200;
const ASK_ANSWER_MAX_AGE_MS = 10 * 60_000;
const PUPIL_RE = /^[0-9]{1,32}$/;
const ISO_DATE_RE = /^\\d{4}-\\d{2}-\\d{2}$/;
const KNOWN_TWO = new Set([
  "dailyrecord get", "dailyrecord draft", "dailyrecord check", "dailyrecord apply", "dailyrecord reconcile",
  "clinic plan", "clinic save", "clinic reconcile",
  "pdf merge", "pdf report",
  "print plan", "print apply", "print status", "print printers",
  "studyreport plan", "studyreport save", "studyreport reconcile", "studyreport view",
  "alimtalk plan", "alimtalk send", "alimtalk reconcile", "alimtalk list",
  "exam draft", "exam pool-save", "exam save", "exam assign", "exam reconcile",
  "paper pools", "paper search", "paper set",
  "item-bank lectures", "item-bank find",
  "cism get", "cism plan", "cism save", "cism reconcile",
  "report book", "report formative",
  "student list", "student show",
]);
const KNOWN_ONE = new Set(["paper", "items", "brief", "assessments", "textbook-results", "catalog"]);
const EFFECT_COMMANDS = new Set([
  "dailyrecord apply", "clinic save", "print apply", "studyreport save", "alimtalk send",
  "exam pool-save", "exam save", "exam assign", "cism save", "drive", "drive class",
]);
const WRITE_FLAGS = new Set(["--approve", "--resolve", "--abandon", "--teacher-confirmed", "--fill"]);

function safeCommand(argv) {
  if (argv[0] === "--kind") {
    const idx = argv.indexOf("--kind");
    return idx >= 0 && argv[idx + 1] === "class_pdf" ? "drive class" : "drive";
  }
  const words = argv.filter((a) => !a.startsWith("-"));
  const two = (words[0] ?? "") + " " + (words[1] ?? "");
  if (KNOWN_TWO.has(two)) return two;
  if (KNOWN_ONE.has(words[0] ?? "")) return words[0];
  return "unknown";
}

function approveDigest(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = a.startsWith("--approve=") ? a.slice(10) : a === "--approve" && i + 1 < argv.length ? argv[i + 1] : "";
    if (/^[0-9a-f]{64}$/.test(v)) return v;
  }
  return "";
}

function appendSafeLog(entry) {
  const logPath = process.env["GANG_A_CALL_LOG"];
  if (!logPath) return;
  appendFileSync(logPath, JSON.stringify(entry) + "\\n", { mode: 0o600 });
}

function recordMissed(argv) {
  const missedPath = process.env["GANG_A_MISSED"];
  if (!missedPath) return;
  try {
    const key = JSON.stringify(argv);
    const seen = new Set();
    let count = 0;
    if (existsSync(missedPath)) {
      const lines = readFileSync(missedPath, "utf8").split("\\n");
      for (const line of lines) {
        if (!line.trim()) continue;
        count++;
        try {
          const parsed = JSON.parse(line);
          if (parsed && Array.isArray(parsed.argv)) seen.add(JSON.stringify(parsed.argv));
        } catch {}
      }
    }
    if (count >= MAX_MISSED_LINES || seen.has(key)) return;
    appendFileSync(missedPath, JSON.stringify({ argv }) + "\\n", { mode: 0o600 });
  } catch {}
}

function isValidIsoDate(s) {
  if (!ISO_DATE_RE.test(s)) return false;
  const ms = Date.parse(s + "T00:00:00Z");
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === s;
}

function readRegularUtf8(path) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.isSymbolicLink()) return null;
  return readFileSync(path, "utf8");
}

function parseAskDraft(argv) {
  if (argv.length < 5 || argv.length > 6) return null;
  if (argv[0] !== "dailyrecord" || argv[1] !== "draft") return null;
  const pupil = argv[2];
  if (!PUPIL_RE.test(pupil)) return null;
  let date;
  let notesPath;
  let memoryPath;
  for (let i = 3; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--date=")) {
      if (date !== undefined) return null;
      const v = a.slice(7);
      if (!isValidIsoDate(v)) return null;
      date = v;
    } else if (a.startsWith("--teacher-notes=")) {
      if (notesPath !== undefined) return null;
      const v = a.slice(16);
      if (!v) return null;
      notesPath = v;
    } else if (a.startsWith("--memory-due=")) {
      if (memoryPath !== undefined) return null;
      const v = a.slice(13);
      if (!v) return null;
      memoryPath = v;
    } else {
      return null;
    }
  }
  if (date === undefined || notesPath === undefined) return null;
  try {
    const notes = readRegularUtf8(notesPath);
    if (notes === null) return null;
    let memory_due = null;
    if (memoryPath !== undefined) {
      memory_due = readRegularUtf8(memoryPath);
      if (memory_due === null) return null;
    }
    return { pupil, date, notes, memory_due };
  } catch {
    return null;
  }
}

function readAnswerFile(path, expectedId, maxAgeMs) {
  try {
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink()) return { state: "missing" };
    if (maxAgeMs !== null && Date.now() - st.mtimeMs >= maxAgeMs) return { state: "stale" };
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.id === expectedId &&
      typeof parsed.stdout === "string" &&
      Number.isInteger(parsed.exit) &&
      parsed.exit >= 0 &&
      parsed.exit <= 255
    ) {
      return { state: "ok", exit: parsed.exit, stdout: parsed.stdout };
    }
    return { state: "invalid" };
  } catch {
    return { state: "invalid" };
  }
}

const rawArgv = Bun.argv.slice(2);
const cmd = safeCommand(rawArgv);
const isEffectCmd = EFFECT_COMMANDS.has(cmd);
const hasDryRun = rawArgv.includes("--dry-run");
const hasWriteFlag = rawArgv.some((a) => WRITE_FLAGS.has(a.includes("=") ? a.slice(0, a.indexOf("=")) : a));
const isWrite = (isEffectCmd && !hasDryRun) || hasWriteFlag;
const approveSha = approveDigest(rawArgv);

const readingsDir = process.env["GANG_A_READINGS"];
if (!isWrite && readingsDir) {
  const digest = createHash("sha256").update(JSON.stringify(rawArgv)).digest("hex");
  const candidate = join(readingsDir, digest);
  if (existsSync(candidate)) {
    const st = lstatSync(candidate);
    if (st.isFile() && !st.isSymbolicLink()) {
      const content = readFileSync(candidate);
      appendSafeLog({ at: new Date().toISOString(), command: cmd, approve_sha: "", plan_sha: "", exit: 0, is_effect: false, from_reading: true });
      await Bun.write(Bun.stdout, content);
      process.exit(0);
    }
  }
}

const askDir = process.env["GANG_A_ASK"];
if (askDir && cmd === "dailyrecord draft" && !isWrite) {
  const req = parseAskDraft(rawArgv);
  if (req) {
    const id = createHash("sha256").update(JSON.stringify({ pupil: req.pupil, date: req.date, notes: req.notes, memory_due: req.memory_due })).digest("hex");
    const qDir = join(askDir, "q");
    const aDir = join(askDir, "a");
    const answerPath = join(aDir, id + ".json");
    const cached = readAnswerFile(answerPath, id, ASK_ANSWER_MAX_AGE_MS);
    if (cached.state === "ok") {
      appendSafeLog({ at: new Date().toISOString(), command: cmd, approve_sha: "", plan_sha: "", exit: cached.exit, is_effect: false, from_reading: false });
      await Bun.write(Bun.stdout, cached.stdout);
      process.exit(cached.exit);
    }
    if (cached.state === "stale") {
      try { unlinkSync(answerPath); } catch {}
    }
    try {
      mkdirSync(qDir, { recursive: true, mode: 0o700 });
      mkdirSync(aDir, { recursive: true, mode: 0o700 });
      const tmpPath = join(qDir, "." + id + "." + process.pid + "." + randomBytes(4).toString("hex") + ".tmp");
      writeFileSync(tmpPath, JSON.stringify({ id, pupil: req.pupil, date: req.date, notes: req.notes, memory_due: req.memory_due }), { mode: 0o600 });
      renameSync(tmpPath, join(qDir, id + ".json"));
      const deadline = Date.now() + ASK_WAIT_MS;
      while (Date.now() < deadline) {
        const res = readAnswerFile(answerPath, id, ASK_ANSWER_MAX_AGE_MS);
        if (res.state === "ok") {
          appendSafeLog({ at: new Date().toISOString(), command: cmd, approve_sha: "", plan_sha: "", exit: res.exit, is_effect: false, from_reading: false });
          await Bun.write(Bun.stdout, res.stdout);
          process.exit(res.exit);
        }
        await Bun.sleep(ASK_POLL_MS);
      }
    } catch {}
  }
}

if (!isWrite && !isEffectCmd && !(askDir && cmd === "dailyrecord draft")) {
  recordMissed(rawArgv);
}

const reasonCode = cmd === "print status" && rawArgv.includes("--printer") ? "printer_unreachable" : "academy_transport_failed";
const body = {
  ok: false,
  status: "unavailable",
  schemaVersion: "academy.edu-ops/4",
  exitCode: 3,
  causeClass: "system_error",
  reasonCode,
  checked: ["edu-ops"],
  nextAction: "Inspect edu-ops doctor output and resolve the runtime condition before retrying.",
};
appendSafeLog({ at: new Date().toISOString(), command: cmd, approve_sha: approveSha, plan_sha: "", exit: 3, is_effect: isWrite, from_reading: false });
await Bun.write(Bun.stdout, JSON.stringify(body) + "\\n");
process.exit(3);
`;
const COPY_OPS_SOURCE_SHA256 = sha256Hex(COPY_OPS_SOURCE);

function copyLauncherContent(o: { fakeDir: string; callLog: string; copyOpsPath: string; missedFile: string; readingsDir?: string | undefined; askDir?: string | undefined }): string {
  return [
    "#!/bin/sh",
    `export GANG_A_FAKE_DIR=${shQuote(o.fakeDir)}`,
    `export GANG_A_CALL_LOG=${shQuote(o.callLog)}`,
    `export GANG_A_MISSED=${shQuote(o.missedFile)}`,
    ...(o.readingsDir !== undefined ? [`export GANG_A_READINGS=${shQuote(o.readingsDir)}`] : []),
    ...(o.askDir !== undefined ? [`export GANG_A_ASK=${shQuote(o.askDir)}`] : []),
    `exec ${shQuote(process.execPath)} ${shQuote(o.copyOpsPath)} "$@"`,
    "",
  ].join("\n");
}

export interface GuardOverrides {
  /** The engine's program, for a test of a refusal where none is installed: such a house never starts it. */
  ont?: string;
  /** Override `edu_ops` path written into `runner.json` (for refusal tests). */
  eduOpsPath?: string | undefined;
  /** Override `drive_upload` path written into `runner.json` (for refusal tests). */
  driveUpload?: string | undefined;
  /** Override `runner.addresses` written into `runner.json` (for refusal tests). */
  addresses?: Record<string, string> | undefined;
  /** Extra members injected into `service.json` or `runner.json` (for refusal tests). */
  extraService?: Record<string, unknown> | undefined;
  extraRunner?: Record<string, unknown> | undefined;
  /** Override network interfaces checked by the network guard (for refusal tests). */
  interfaces?: Record<string, NetworkInterfaceInfo[] | undefined> | undefined;
  /** Override expected source digest (for refusal tests). */
  expectedSource?: { path: string; sha256: string } | undefined;
  /** Override forbidden directory list checked for readability in copy mode (for tests). */
  liveRoots?: readonly string[] | undefined;
  /** Override `/var/lib` directories scanned for `academy-*` readability in copy mode (for tests). */
  varLibDirs?: readonly string[] | undefined;
  /** Override candidate paths checked for a reachable real `edu-ops` in copy mode (for tests). */
  realEduOpsPaths?: readonly string[] | undefined;
}

export interface HouseOptions {
  out: string;
  day: string;
  origin: string;
  logins: Record<string, string>;
  /** Optional path to a version 7 store directory. Copied whole into `<out>/store`; never opened where it lies. */
  store?: string | undefined;
  /** Optional past lesson day (`YYYY-MM-DD`, only with `kind: "copy"`). Shifts clock of service, runner, engine, and front. */
  asIf?: string | undefined;
  /** Optional lesson day (`YYYY-MM-DD`, only with `kind: "invented"`). Shifts clock of service, runner, and engine forward without re-shifting data. */
  on?: string | undefined;
  /** Optional directory of pre-captured answers for read calls, named by `readingDigest(argv)`. */
  readings?: string | undefined;
  /** Optional private (0700) question/answer directory for `dailyrecord draft` bridge (only with `kind: "copy"`). */
  ask?: string | undefined;
  /** Optional path to built page directory (`screen/build.ts`, non-`--one`). */
  page?: string | undefined;
  /** `"on"` (default) or `"off"`. */
  effects?: "on" | "off" | undefined;
  /** Initial mode spec written to `<fake>/mode` if provided (default `"ok"`). */
  fakeMode?: string | undefined;
  /** Custom guard test overrides; default runs real strict guards. */
  guards?: GuardOverrides | undefined;
  /** Optional callback fired before `stop()` when either process dies unexpectedly. */
  onUnexpectedExit?: ((which: "service" | "runner", code: number | null) => void) | undefined;
  /** Internal test hook: throw after starting processes (to verify cleanup leaves nothing running). */
  testThrowAfterStart?: boolean | undefined;
}

export interface HouseHandle {
  readonly kind: "invented" | "copy";
  readonly out: string;
  readonly day: string;
  readonly on?: string | undefined;
  readonly asIf?: string | undefined;
  readonly shiftMs: number;
  readonly deltaDays: number;
  readonly socket: string;
  readonly runnerSocket: string;
  readonly storeDir: string;
  readonly stateDir: string;
  readonly runnerStateDir: string;
  readonly plansDir: string;
  readonly fakeDir: string;
  readonly worldFile: string;
  readonly modeFile: string;
  readonly callLog: string;
  readonly missedFile: string;
  readonly pressesFile: string;
  readonly journalFile: string;
  readonly serviceSettingsPath: string;
  readonly runnerSettingsPath: string;
  readonly ont: string;
  readonly servicePid: () => number | null;
  readonly runnerPid: () => number | null;
  setMode(mode: string): void;
  stopRunner(signal?: "SIGTERM" | "SIGKILL"): Promise<void>;
  startRunner(): Promise<void>;
  restartRunner(signal?: "SIGTERM" | "SIGKILL"): Promise<void>;
  stopService(signal?: "SIGTERM" | "SIGKILL"): Promise<void>;
  startService(expectStore?: "here" | "restored"): Promise<void>;
  /** Replaces `store/` with a copy of `backupDir` while both processes are stopped, then restarts both. */
  restoreStoreFrom(backupDir: string): Promise<void>;
  memoryPeakMb(): { service: number; runner: number };
  stop(): Promise<void>;
}

function academyDirsIn(varLibDirs: readonly string[]): string[] {
  const out: string[] = [];
  for (const dir of varLibDirs) {
    try {
      for (const entry of readdirSync(dir)) {
        if (entry.startsWith("academy-")) out.push(join(dir, entry));
      }
    } catch {
      // Missing or unreadable parent directory.
    }
  }
  return out;
}

function defaultVarLibDirs(): string[] {
  const root = process.env["GANG_A_ROOT"];
  return ["/var/lib", ...(root ? [join(resolve(root), "var/lib")] : [])];
}

function defaultLiveRoots(): string[] {
  const root = process.env["GANG_A_ROOT"];
  const fixed = [...FORBIDDEN_ROOTS];
  const prefixed = root ? FORBIDDEN_ROOTS.map((p) => join(resolve(root), p)) : [];
  return [...fixed, ...prefixed];
}

function isWithinPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix === "/" ? "/" : `${prefix}/`);
}

function matchesAcademyGlob(path: string): boolean {
  if (ACADEMY_GLOB_RE.test(path)) return true;
  const root = process.env["GANG_A_ROOT"];
  if (!root) return false;
  for (const base of [resolve(root), (() => { try { return really(root); } catch { return resolve(root); } })()]) {
    if (isWithinPrefix(path, base)) {
      const rel = path.slice(base === "/" ? 0 : base.length);
      if (ACADEMY_GLOB_RE.test(rel)) return true;
    }
  }
  return false;
}

function isForbiddenPath(rawPath: string): boolean {
  const abs = resolve(rawPath);
  const real = really(rawPath);
  if (matchesAcademyGlob(abs) || matchesAcademyGlob(real)) return true;
  const allRoots = [...FORBIDDEN_ROOTS, ...academyDirsIn(defaultVarLibDirs())];
  for (const root of allRoots) {
    if (below(rawPath, root)) return true;
  }
  // Refuse a directory that contains a forbidden root (e.g. `/` or `/var/lib`).
  const rootEnv = process.env["GANG_A_ROOT"];
  const realRoots = [...FORBIDDEN_ROOTS, ...(rootEnv ? FORBIDDEN_ROOTS.map((p) => join(resolve(rootEnv), p)) : [])];
  if (realRoots.some((r) => isWithinPrefix(r, real))) return true;
  return false;
}

/**
 * Checks `out`, `store`, `readings`, and `ask` against forbidden live paths (also through symlinks).
 * Never puts the path itself into the error code or detail.
 */
export function checkPathGuards(paths: { out?: string; store?: string; readings?: string; ask?: string }): { ok: true } | { ok: false; code: string; detail: string } {
  for (const [label, value] of Object.entries(paths)) {
    if (value === undefined) continue;
    if (value.trim() === "") return { ok: false, code: "path_empty", detail: label };
    try {
      if (isForbiddenPath(value)) return { ok: false, code: "live_path_refused", detail: label };
    } catch (e) {
      if (e instanceof CopyRefusal) return { ok: false, code: e.code, detail: label };
      return { ok: false, code: "live_path_refused", detail: label };
    }
  }
  return { ok: true };
}

function isReadableDir(dir: string): boolean {
  try {
    readdirSync(dir);
    return true;
  } catch {
    try {
      accessSync(dir, constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }
}

function checkReadableLiveDirs(g?: GuardOverrides): { ok: true } | { ok: false; code: string; detail: string } {
  const roots = g?.liveRoots ?? defaultLiveRoots();
  const varLibs = g?.varLibDirs ?? (g?.liveRoots !== undefined ? [] : defaultVarLibDirs());
  const candidates = [...roots, ...academyDirsIn(varLibs)];
  for (const dir of candidates) {
    if (isReadableDir(dir)) return { ok: false, code: "live_dir_readable", detail: "forbidden_dir_readable" };
  }
  return { ok: true };
}

function defaultRealEduOpsCandidates(): string[] {
  const fromPath = (process.env["PATH"] ?? "")
    .split(":")
    .filter(Boolean)
    .map((dir) => join(resolve(dir), "edu-ops"));
  return [...DEFAULT_REAL_EDU_OPS_CANDIDATES, ...fromPath];
}

function checkRealEduOpsReachable(launcherPath: string, g?: GuardOverrides): { ok: true } | { ok: false; code: string; detail: string } {
  const candidates = g?.realEduOpsPaths ?? defaultRealEduOpsCandidates();
  const ownLauncher = resolve(launcherPath);
  for (const candidate of candidates) {
    if (resolve(candidate) === ownLauncher) continue;
    if (lstatSync(candidate, { throwIfNoEntry: false }) !== undefined || existsSync(candidate)) {
      return { ok: false, code: "real_edu_ops_reachable", detail: "edu_ops_in_reach" };
    }
  }
  return { ok: true };
}

function hasSymlinkInside(dir: string): boolean {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) return true;
    if (st.isDirectory() && hasSymlinkInside(full)) return true;
  }
  return false;
}

function verifyCopiedStoreVersion7(storeDir: string): void {
  const dbPath = join(storeDir, "academy_memory.sqlite");
  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db.query("SELECT max(version) AS v FROM schema_installs").get() as { v: number | null } | null;
    if (row?.v !== 7) throw new GuardError("store_not_version_7", "store");
  } catch (e) {
    if (e instanceof GuardError) throw e;
    throw new GuardError("store_not_version_7", "store");
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/** Reads `VmHWM` (peak resident set size) in MB from `/proc/<pid>/status`; 0 if unavailable. */
export function readVmHwmMb(pid: number | null): number {
  if (pid === null) return 0;
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const m = /^VmHWM:\s+(\d+)\s+kB$/m.exec(status);
    if (!m) return 0;
    return Number((Number(m[1]) / 1024).toFixed(2));
  } catch {
    return 0;
  }
}

function ontCall(ont: string, storeDir: string, argv: string[], stdin: unknown, now?: string): Record<string, unknown> {
  const nowArgs = now ? ["--now", String(Math.floor(Date.parse(now) / 1000))] : [];
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, ...nowArgs, ...argv], {
    stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  const text = p.stdout.toString() || p.stderr.toString();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`ont_failed_exit_${p.exitCode ?? "unknown"}`);
  }
}

/** Creates and seeds a version 7 store shifted by `deltaDays` (idempotent when already initialized). */
export function seedShiftedStore(ont: string, storeDir: string, deltaDays: number, pgSocket?: string, pgUser?: string): void {
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const uid = `uid:${process.getuid?.() ?? 0}`;
  const roles = ["academy", "academy_runner", "academy_card"];
  const principals: Record<string, string[]> = { [uid]: roles };
  // Cloud run only: `me.so` in LD_PRELOAD makes Bun see uid 1000 while `ont` (spawned without LD_PRELOAD) sees uid 0.
  if (pgSocket && uid !== "uid:0" && process.env["LD_PRELOAD"]) {
    principals["uid:0"] = roles;
  }
  writeFileSync(
    join(storeDir, "roles.json"),
    JSON.stringify({ principals }),
    { mode: 0o600 },
  );
  if (pgSocket) {
    let real: string;
    try {
      real = realpathSync(pgSocket);
    } catch {
      throw new GuardError("not_throwaway_pg", "pg_socket");
    }
    if (/^\/(var\/)?run\//.test(`${real}/`)) {
      throw new GuardError("not_throwaway_pg", "pg_socket");
    }
    pgContainerName();
    const user = (pgUser ?? process.env["GANG_A_PG_USER"])?.trim() || "postgres";
    if (!PG_ROLE_RE.test(user)) {
      throw new GuardError("not_throwaway_pg", "pg_user");
    }
    writeFileSync(
      join(storeDir, "backend.json"),
      JSON.stringify({
        backend: "postgresql",
        socket_dir: pgSocket,
        port: 5432,
        database: "academy",
        user,
        scratch: true,
        domains: [{ name: "academy_memory", pg_schema: "academy_memory" }],
      }),
      { mode: 0o600 },
    );
  }
  const installed = ontCall(ont, storeDir, ["schema", "install", V7_PATH], undefined);
  if (installed["status"] !== "ok") {
    throw new Error("schema_install_failed");
  }
  const seedTime = shiftTimestamp(SEED_TIME, deltaDays);
  for (const batch of SEED) {
    const shiftedActions = shiftData(batch.actions, deltaDays);
    const res = ontCall(
      ont,
      storeDir,
      ["action", "batch"],
      {
        domain: "academy_memory",
        request_id: batch.name,
        actions: shiftedActions.map((a, i) => ({ ...a, request_id: String(i + 1) })),
      },
      seedTime,
    );
    if (res["status"] !== "ok") {
      throw new Error("seed_batch_failed");
    }
  }
}

const HOUSE_START_WAIT_MS = 120_000;

async function waitForHealth(socket: string, login: string, want: readonly string[], timeoutMs = 25_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch("http://gang-a/api/health", {
        unix: socket,
        headers: { "tailscale-user-login": login },
      } as RequestInit);
      if (r.ok) {
        const body = (await r.json()) as { store?: string };
        if (body.store && want.includes(body.store)) return;
      }
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(40);
  }
  throw new Error(`service_health_timeout_${want.join("_")}`);
}

/** Probes whether a process is accepting connections on a Unix socket. */
function probeUnixSocket(socket: string, timeoutMs: number): Promise<boolean> {
  return new Promise((finish) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const client = createConnection({ path: socket });
    const done = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      client.destroy();
      finish(ok);
    };
    timer = setTimeout(() => done(false), timeoutMs);
    timer.unref?.();
    client.once("connect", () => done(true));
    client.once("error", () => done(false));
  });
}

/** Waits until a process accepts connections on `socket` (ignores stale socket files). */
export async function waitForRunnerSocket(socket: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await probeUnixSocket(socket, Math.max(1, end - Date.now()))) return;
    const left = end - Date.now();
    if (left <= 0) break;
    await Bun.sleep(Math.min(40, left));
  }
  throw new Error("runner_socket_timeout");
}

/** Stops a child process; logs one line to stderr when a wait escalates to SIGKILL. */
export async function stopProc(proc: Bun.Subprocess | null, signal: "SIGTERM" | "SIGKILL" = "SIGTERM", waitMs = 5_000, label = "process"): Promise<void> {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const started = Date.now();
  try { proc.kill(signal); } catch { return; }
  if (signal === "SIGKILL") {
    await proc.exited.catch(() => {});
    return;
  }
  const ended = await Promise.race([proc.exited.then(() => true), Bun.sleep(waitMs).then(() => false)]);
  if (!ended && proc.exitCode === null && proc.signalCode === null) {
    let killed = true;
    try { proc.kill("SIGKILL"); } catch { killed = false; }
    if (killed) {
      process.stderr.write(`stopProc: ${label} sent SIGKILL after ${Date.now() - started}ms\n`);
    }
    await proc.exited.catch(() => {});
  }
}

function drainStream(stream: ReadableStream<Uint8Array> | number | null | undefined): void {
  if (!stream || typeof stream === "number") return;
  void new Response(stream).arrayBuffer().catch(() => {});
}

export async function startHouse(o: HouseOptions): Promise<HouseHandle> {
  const kind: "invented" | "copy" = o.store !== undefined ? "copy" : "invented";
  const pathCheck = checkPathGuards({
    out: o.out,
    ...(o.store !== undefined ? { store: o.store } : {}),
    ...(o.readings !== undefined ? { readings: o.readings } : {}),
    ...(o.ask !== undefined ? { ask: o.ask } : {}),
  });
  if (!pathCheck.ok) {
    throw new GuardError(pathCheck.code, pathCheck.detail);
  }

  const out = resolve(o.out);
  if (o.asIf !== undefined && kind !== "copy") {
    throw new GuardError("as_if_only_copy", "as_if");
  }
  if (o.on !== undefined && kind !== "invented") {
    throw new GuardError("on_only_invented", "on");
  }
  if (o.ask !== undefined && kind !== "copy") {
    throw new GuardError("ask_only_copy", "ask");
  }
  let shiftMs = 0;
  if (o.asIf !== undefined) {
    let shiftDays: number;
    try {
      shiftDays = dayDelta(o.asIf, seoulDay(Date.now()));
    } catch {
      throw new GuardError("invalid_as_if", "as_if");
    }
    if (shiftDays > 0) {
      throw new GuardError("as_if_in_the_future", "as_if");
    }
    shiftMs = shiftDays === 0 ? 0 : shiftDays * DAY_MS;
  }

  const deltaDays = kind === "copy" ? 0 : dayDelta(o.day);
  const socket = join(out, "s");
  const runnerSocket = join(out, "r");
  const storeDir = join(out, "store");
  const stateDir = join(out, "state");
  const runnerStateDir = join(out, "runner");
  const plansDir = join(out, "plans");
  const fakeDir = join(out, "fake");
  const binDir = join(out, "bin");
  const worldFile = join(fakeDir, "world.json");
  const modeFile = join(fakeDir, "mode");
  const callLog = join(fakeDir, "calls.jsonl");
  const missedFile = join(out, "missed.jsonl");
  const asIfFile = join(out, "as-if.json");
  const dayFile = join(out, DAY_FILE);
  const pressesFile = join(out, "presses");
  const journalFile = join(runnerStateDir, "journal");
  const saysFile = join(out, "says.json");
  const launcherPath = join(binDir, "edu-ops");
  const ontLauncherPath = join(binDir, "ont");
  const copyOpsPath = join(binDir, "edu-ops-copy.ts");
  const serviceSettingsPath = join(out, "service.json");
  const runnerSettingsPath = join(out, "runner.json");

  // Enforce fixed base day and forward-only `on` day for invented houses BEFORE touching store, settings, or processes.
  let savedDayState: DayState | undefined;
  let effectiveOn = o.day;
  let inventedClocked = false;
  if (kind === "invented") {
    if (o.on !== undefined) {
      try {
        dayDelta(o.on, o.day);
      } catch {
        throw new GuardError("invalid_on", "on");
      }
    }
    if (existsSync(dayFile)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(dayFile, "utf8"));
      } catch {
        throw new GuardError("day_mismatch", "day");
      }
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        typeof (parsed as DayState).base !== "string" ||
        typeof (parsed as DayState).on !== "string"
      ) {
        throw new GuardError("day_mismatch", "day");
      }
      savedDayState = parsed as DayState;
      if (savedDayState.base !== o.day) {
        throw new GuardError("day_mismatch", "day");
      }
      if (o.on !== undefined) {
        if (dayDelta(o.on, savedDayState.on) < 0) {
          throw new GuardError("day_goes_back", "on");
        }
        effectiveOn = o.on;
        inventedClocked = true;
      } else {
        effectiveOn = savedDayState.on;
        inventedClocked = savedDayState.clocked === true || effectiveOn !== savedDayState.base;
      }
    } else if (
      storeExists(storeDir) ||
      existsSync(serviceSettingsPath) ||
      existsSync(journalFile)
    ) {
      throw new GuardError("day_mismatch", "day");
    } else {
      if (o.on !== undefined) {
        if (dayDelta(o.on, o.day) < 0) {
          throw new GuardError("day_goes_back", "on");
        }
        effectiveOn = o.on;
        inventedClocked = true;
      }
    }
    if (inventedClocked) {
      const shiftDays = dayDelta(effectiveOn, seoulDay(Date.now()));
      shiftMs = shiftDays === 0 ? 0 : shiftDays * DAY_MS;
    }
  }
  const useClockShift = o.asIf !== undefined || inventedClocked;

  // Enforce fixed clock for the life of `out` BEFORE touching store, settings, or processes.
  if (existsSync(asIfFile)) {
    let saved: { day?: unknown; shift_ms?: unknown } | null = null;
    try {
      saved = JSON.parse(readFileSync(asIfFile, "utf8")) as { day?: unknown; shift_ms?: unknown };
    } catch {
      throw new GuardError("opened_with_another_clock", "as_if");
    }
    if (
      o.asIf === undefined ||
      !saved ||
      saved.day !== o.asIf ||
      saved.shift_ms !== shiftMs
    ) {
      throw new GuardError("opened_with_another_clock", "as_if");
    }
  } else if (
    o.asIf !== undefined &&
    (storeExists(storeDir) || existsSync(serviceSettingsPath) || existsSync(journalFile))
  ) {
    throw new GuardError("opened_with_another_clock", "as_if");
  }

  if (Buffer.byteLength(socket) > MAX_UNIX_SOCKET_BYTES || Buffer.byteLength(runnerSocket) > MAX_UNIX_SOCKET_BYTES) {
    throw new GuardError("socket_path_too_long", "unix_socket_exceeds_107_bytes");
  }
  if (plansDir.startsWith("/root") || !/^[A-Za-z0-9._/-]{1,100}$/.test(plansDir)) {
    throw new GuardError("plans_path_invalid", "plans_must_not_be_under_root_and_max_100_chars");
  }

  const g = o.guards;
  if (kind === "copy") {
    const readCheck = checkReadableLiveDirs(g);
    if (!readCheck.ok) throw new GuardError(readCheck.code, readCheck.detail);
    const opsCheck = checkRealEduOpsReachable(launcherPath, g);
    if (!opsCheck.ok) throw new GuardError(opsCheck.code, opsCheck.detail);
  }

  let srcStore: string | undefined;
  let resolvedReadings: string | undefined;
  let resolvedAsk: string | undefined;
  if (o.store !== undefined) {
    try {
      srcStore = really(o.store);
    } catch (e) {
      if (e instanceof CopyRefusal) throw new GuardError(e.code, "store");
      throw new GuardError("store_missing", "store");
    }
    if (!existsSync(srcStore) || !statSync(srcStore).isDirectory()) {
      throw new GuardError("store_missing", "store");
    }
    try {
      notMoved(srcStore);
    } catch (e) {
      if (e instanceof CopyRefusal) throw new GuardError(e.code, "store");
      throw new GuardError("store_lies_elsewhere", "store");
    }
    if (!existsSync(join(srcStore, "academy_memory.sqlite"))) {
      throw new GuardError("store_not_version_7", "store");
    }
    if (hasSymlinkInside(srcStore)) {
      throw new GuardError("live_path_refused", "store");
    }
  }
  if (o.readings !== undefined) {
    try {
      resolvedReadings = really(o.readings);
    } catch (e) {
      if (e instanceof CopyRefusal) throw new GuardError(e.code, "readings");
      throw new GuardError("readings_missing", "readings");
    }
    if (!existsSync(resolvedReadings) || !statSync(resolvedReadings).isDirectory()) {
      throw new GuardError("readings_missing", "readings");
    }
    if (o.asIf !== undefined) {
      const markerPath = join(resolvedReadings, "unwritten.json");
      const markerStat = lstatSync(markerPath, { throwIfNoEntry: false });
      if (!markerStat || !markerStat.isFile() || markerStat.isSymbolicLink()) {
        throw new GuardError("readings_not_unwritten", "readings");
      }
      let marker: { as_if?: unknown } | null = null;
      try {
        marker = JSON.parse(readFileSync(markerPath, "utf8")) as { as_if?: unknown };
      } catch {
        throw new GuardError("readings_not_unwritten", "readings");
      }
      if (!marker || typeof marker !== "object" || Array.isArray(marker) || marker.as_if !== o.asIf) {
        throw new GuardError("readings_not_unwritten", "readings");
      }
    }
  }
  if (o.ask !== undefined) {
    try {
      resolvedAsk = really(o.ask);
    } catch (e) {
      if (e instanceof CopyRefusal) throw new GuardError(e.code, "ask");
      throw new GuardError("ask_dir_invalid", "ask");
    }
    const existing = lstatSync(resolvedAsk, { throwIfNoEntry: false });
    const myUid = process.getuid?.() ?? 0;
    if (existing !== undefined) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new GuardError("ask_dir_invalid", "ask");
      }
      if (existing.uid !== myUid) {
        throw new GuardError("ask_dir_wrong_owner", "ask");
      }
      if ((existing.mode & 0o777) !== 0o700) {
        throw new GuardError("ask_dir_not_private", "ask");
      }
    } else {
      mkdirSync(resolvedAsk, { recursive: true, mode: 0o700 });
      chmodSync(resolvedAsk, 0o700);
    }
    for (const sub of ["q", "a"]) {
      const subDir = join(resolvedAsk, sub);
      const subSt = lstatSync(subDir, { throwIfNoEntry: false });
      if (subSt !== undefined) {
        if (subSt.isSymbolicLink() || !subSt.isDirectory()) {
          throw new GuardError("ask_dir_invalid", "ask");
        }
        if (subSt.uid !== myUid) {
          throw new GuardError("ask_dir_wrong_owner", "ask");
        }
        if ((subSt.mode & 0o777) !== 0o700) {
          throw new GuardError("ask_dir_not_private", "ask");
        }
      } else {
        mkdirSync(subDir, { mode: 0o700 });
        chmodSync(subDir, 0o700);
      }
    }
  }

  const ont = g?.ont ?? Bun.which("ont") ?? "/usr/local/bin/ont";
  if (!existsSync(ont)) throw new Error("ont_missing");

  const firstLogin = Object.keys(o.logins)[0];
  if (!firstLogin) throw new Error("logins_empty");

  const effectsMode = o.effects ?? "on";
  const effectiveOnt = useClockShift ? ontLauncherPath : ont;
  const serviceCfg: Record<string, unknown> = {
    socket,
    ont: effectiveOnt,
    store: storeDir,
    state: stateDir,
    ...(o.page ? { page: resolve(o.page) } : {}),
    origin: o.origin,
    logins: o.logins,
    effects: effectsMode,
    journal: journalFile,
    presses: pressesFile,
    runner: runnerSocket,
    runner_says: saysFile,
    ...(g?.extraService ?? {}),
  };
  const runnerCfg: Record<string, unknown> = {
    ont: effectiveOnt,
    store: storeDir,
    state: runnerStateDir,
    plans: plansDir,
    edu_ops: g?.eduOpsPath ?? launcherPath,
    drive_upload: g?.driveUpload ?? "/bin/false",
    effects: effectsMode,
    presses: pressesFile,
    addresses: g?.addresses ?? DEFAULT_FAKE_ADDRESSES,
    socket: runnerSocket,
    runner_says: saysFile,
    ...(g?.extraRunner ?? {}),
  };

  mkdirSync(out, { recursive: true, mode: 0o700 });
  chmodSync(out, 0o700);
  for (const d of [stateDir, runnerStateDir, plansDir, fakeDir, binDir]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    chmodSync(d, 0o700);
  }

  // Write the deterministic launcher for this release's false edu-ops (invented or copy).
  let expectedScript: string;
  let expectedSource: { path: string; sha256: string };
  if (kind === "copy") {
    writeFileSync(copyOpsPath, COPY_OPS_SOURCE, { mode: 0o700 });
    chmodSync(copyOpsPath, 0o700);
    expectedScript = copyLauncherContent({ fakeDir, callLog, copyOpsPath, missedFile, readingsDir: resolvedReadings, askDir: resolvedAsk });
    expectedSource = g?.expectedSource ?? { path: copyOpsPath, sha256: COPY_OPS_SOURCE_SHA256 };
  } else {
    expectedScript = launcherContent({
      fakeDir,
      day: o.day,
      callLog,
      ...(inventedClocked ? { on: effectiveOn } : {}),
    });
    expectedSource = g?.expectedSource ?? { path: FAKE_OPS_SOURCE_PATH, sha256: FAKE_OPS_SOURCE_SHA256 };
  }
  const expectedLauncherSha = sha256Hex(expectedScript);
  writeFileSync(launcherPath, expectedScript, { mode: 0o700 });
  chmodSync(launcherPath, 0o700);

  // When clock shifting is enabled (`asIf` on copy or `on` on invented), write the shifted `ont` launcher and check its digest before start.
  let expectedOnt: { path: string; sha256: string } | undefined;
  if (useClockShift) {
    const ontScript = ontLauncherContent({ ont, shiftSec: shiftMs / 1000 });
    writeFileSync(ontLauncherPath, ontScript, { mode: 0o700 });
    chmodSync(ontLauncherPath, 0o700);
    expectedOnt = { path: ontLauncherPath, sha256: sha256Hex(ontScript) };
  }

  // Run ALL preflight guards BEFORE copying/seeding store or starting any process.
  const guardRes = checkGuards({
    service: serviceCfg,
    runner: runnerCfg,
    expectedLauncher: { path: launcherPath, sha256: expectedLauncherSha },
    expectedSource,
    ...(expectedOnt ? { expectedOnt } : {}),
    ...(g?.interfaces ? { interfaces: g.interfaces } : {}),
  });
  if (!guardRes.ok) {
    throw new GuardError(guardRes.code, guardRes.detail);
  }

  if (o.asIf !== undefined && !existsSync(asIfFile)) {
    writeFileSync(asIfFile, `${JSON.stringify({ day: o.asIf, shift_ms: shiftMs }, null, 2)}\n`, { mode: 0o600 });
  }
  if (
    kind === "invented" &&
    (!savedDayState || savedDayState.on !== effectiveOn || (savedDayState.clocked === true) !== inventedClocked)
  ) {
    const tmpDay = `${dayFile}.tmp.${process.pid}`;
    writeFileSync(tmpDay, `${JSON.stringify({ base: o.day, on: effectiveOn, clocked: inventedClocked }, null, 2)}\n`, { mode: 0o600, flush: true });
    renameSync(tmpDay, dayFile);
  }
  writeFileSync(serviceSettingsPath, `${JSON.stringify(serviceCfg, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(runnerSettingsPath, `${JSON.stringify(runnerCfg, null, 2)}\n`, { mode: 0o600 });

  // Copy/seed store and fake world ONLY on first creation so restarting on the same `out` resumes cleanly.
  if (!storeExists(storeDir)) {
    if (kind === "copy" && srcStore !== undefined) {
      try {
        cpSync(srcStore, storeDir, { recursive: true, verbatimSymlinks: true });
        chmodSync(storeDir, 0o700);
        verifyCopiedStoreVersion7(storeDir);
      } catch (e) {
        rmSync(storeDir, { recursive: true, force: true });
        if (e instanceof GuardError) throw e;
        throw new GuardError("store_copy_failed", "store");
      }
    } else {
      const pgSocket = kind === "invented" ? process.env["GANG_A_PG_SOCKET"]?.trim() || undefined : undefined;
      seedShiftedStore(ont, storeDir, deltaDays, pgSocket);
    }
  }
  if (!existsSync(worldFile)) {
    const initialWorld = kind === "copy"
      ? { done: [], attempts: [], rows: {}, no_row: [], reports: {}, messages: [], week: {} }
      : shiftData(emptyWorld(), deltaDays);
    writeFileSync(worldFile, `${JSON.stringify(initialWorld, null, 1)}\n`, { mode: 0o600 });
  }
  if (o.fakeMode !== undefined) {
    writeFileSync(modeFile, `${o.fakeMode}\n`, { mode: 0o600 });
  } else if (!existsSync(modeFile)) {
    writeFileSync(modeFile, "ok\n", { mode: 0o600 });
  }

  let serviceProc: Bun.Subprocess | null = null;
  let runnerProc: Bun.Subprocess | null = null;
  let stopping = false;
  let stopped = false;
  let peakServiceMb = 0;
  let peakRunnerMb = 0;

  const samplePeaks = (): void => {
    const s = readVmHwmMb(serviceProc?.exitCode === null ? serviceProc.pid : null);
    const r = readVmHwmMb(runnerProc?.exitCode === null ? runnerProc.pid : null);
    if (s > peakServiceMb) peakServiceMb = s;
    if (r > peakRunnerMb) peakRunnerMb = r;
  };
  const peakTimer = setInterval(samplePeaks, 250);
  peakTimer.unref();

  const forceKillAllSync = (): void => {
    for (const p of [runnerProc, serviceProc]) {
      if (p && p.exitCode === null && p.signalCode === null) {
        try { p.kill("SIGKILL"); } catch { /* gone */ }
      }
    }
  };
  const onExitHook = (): void => { forceKillAllSync(); };
  process.on("exit", onExitHook);

  const preloadArgs = useClockShift ? ["--preload", CLOCK_PRELOAD_PATH] : [];
  const childEnv = useClockShift
    ? { ...process.env, GANG_A_CLOCK_SHIFT_MS: String(shiftMs) }
    : undefined;

  const spawnService = (): void => {
    const p = Bun.spawn([process.execPath, "--no-env-file", ...preloadArgs, SERVICE_MAIN, serviceSettingsPath], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ...(childEnv ? { env: childEnv } : {}),
    });
    drainStream(p.stdout);
    drainStream(p.stderr);
    serviceProc = p;
    void p.exited.then((code) => {
      if (!stopping && serviceProc === p) o.onUnexpectedExit?.("service", code);
    });
  };

  const spawnRunner = (): void => {
    const p = Bun.spawn([process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ...(childEnv ? { env: childEnv } : {}),
    });
    drainStream(p.stdout);
    drainStream(p.stderr);
    runnerProc = p;
    void p.exited.then((code) => {
      if (!stopping && runnerProc === p) o.onUnexpectedExit?.("runner", code);
    });
  };

  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    stopping = true;
    samplePeaks();
    clearInterval(peakTimer);
    process.off("exit", onExitHook);
    await stopProc(runnerProc, "SIGTERM", 5_000, "runner");
    await stopProc(serviceProc, "SIGTERM", 5_000, "service");
  };

  try {
    const isFreshJournal = !existsSync(journalFile);
    spawnService();
    await waitForHealth(socket, firstLogin, isFreshJournal ? ["restored", "here"] : ["here"], HOUSE_START_WAIT_MS);

    if (isFreshJournal) {
      const first = Bun.spawnSync([process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath, "--first"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        ...(childEnv ? { env: childEnv } : {}),
      });
      if (first.exitCode !== 0) {
        throw new Error("runner_first_failed");
      }
    }

    rmSync(runnerSocket, { force: true });
    spawnRunner();
    await waitForHealth(socket, firstLogin, ["here"], HOUSE_START_WAIT_MS);
    await waitForRunnerSocket(runnerSocket, HOUSE_START_WAIT_MS);
    samplePeaks();

    if (o.testThrowAfterStart) {
      throw new Error("planted_throw_after_start");
    }
  } catch (e) {
    await stop();
    throw e;
  }

  const handle: HouseHandle = {
    kind,
    out,
    day: o.day,
    ...(inventedClocked ? { on: effectiveOn } : {}),
    ...(o.asIf !== undefined ? { asIf: o.asIf } : {}),
    shiftMs,
    deltaDays,
    socket,
    runnerSocket,
    storeDir,
    stateDir,
    runnerStateDir,
    plansDir,
    fakeDir,
    worldFile,
    modeFile,
    callLog,
    missedFile,
    pressesFile,
    journalFile,
    serviceSettingsPath,
    runnerSettingsPath,
    ont,
    servicePid: () => (serviceProc && serviceProc.exitCode === null ? serviceProc.pid : null),
    runnerPid: () => (runnerProc && runnerProc.exitCode === null ? runnerProc.pid : null),
    setMode(mode: string): void {
      writeFileSync(modeFile, `${mode}\n`, { mode: 0o600 });
    },
    async stopRunner(signal: "SIGTERM" | "SIGKILL" = "SIGTERM"): Promise<void> {
      samplePeaks();
      const prevStopping = stopping;
      stopping = true;
      await stopProc(runnerProc, signal, 5_000, "runner");
      stopping = prevStopping;
    },
    async startRunner(): Promise<void> {
      rmSync(runnerSocket, { force: true });
      spawnRunner();
      await waitForRunnerSocket(runnerSocket, 15_000);
      samplePeaks();
    },
    async restartRunner(signal: "SIGTERM" | "SIGKILL" = "SIGTERM"): Promise<void> {
      await handle.stopRunner(signal);
      await handle.startRunner();
    },
    async stopService(signal: "SIGTERM" | "SIGKILL" = "SIGTERM"): Promise<void> {
      samplePeaks();
      const prevStopping = stopping;
      stopping = true;
      await stopProc(serviceProc, signal, 5_000, "service");
      stopping = prevStopping;
    },
    async startService(expectStore: "here" | "restored" = "here"): Promise<void> {
      spawnService();
      await waitForHealth(socket, firstLogin, [expectStore, "here"], HOUSE_START_WAIT_MS);
      samplePeaks();
    },
    async restoreStoreFrom(backupDir: string): Promise<void> {
      const prevStopping = stopping;
      stopping = true;
      await stopProc(runnerProc, "SIGTERM", 5_000, "runner");
      await stopProc(serviceProc, "SIGTERM", 5_000, "service");
      const pg = readPgBackend(storeDir);
      if (pg) {
        pgRestoreSchema(pg, join(backupDir, PG_DUMP_FILE));
        rmSync(storeDir, { recursive: true, force: true });
        cpSync(backupDir, storeDir, { recursive: true });
        rmSync(join(storeDir, PG_DUMP_FILE), { force: true });
        chmodSync(storeDir, 0o700);
      } else {
        rmSync(storeDir, { recursive: true, force: true });
        cpSync(backupDir, storeDir, { recursive: true });
        chmodSync(storeDir, 0o700);
      }
      stopping = prevStopping;
      spawnService();
      await waitForHealth(socket, firstLogin, ["restored", "here"], HOUSE_START_WAIT_MS);
      spawnRunner();
      await waitForHealth(socket, firstLogin, ["here"], HOUSE_START_WAIT_MS);
      samplePeaks();
    },
    memoryPeakMb: () => {
      samplePeaks();
      return { service: peakServiceMb, runner: peakRunnerMb };
    },
    stop,
  };
  return handle;
}
