/**
 * The one door out of the rehearsal (F9), around `runner/calls.ts`.
 * Only `dailyrecord get`, `dailyrecord draft`, `dailyrecord check`, and read-class operations from `contract/ops/table.ts`
 * needed by jobs of D may pass. Any forbidden flag or disallowed command throws `forbidden_call` and logs it.
 * Also provides read-only digests for F10 (`ledgerDigest`, `rowsDigest`).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Run } from "../contract/job/carry-out.ts";
import { describeOp, type OpId } from "../contract/ops/table.ts";
import { stripStudentMemoFromData } from "../contract/student-memo.ts";
import { programs } from "../runner/calls.ts";

export interface CallLogEntry {
  at: string;
  program: string;
  argv: string[];
  allowed: boolean;
  reason?: string;
}

export class ForbiddenCallError extends Error {
  constructor(readonly code: "forbidden_call", readonly detail: string) {
    super(`${code}: ${detail}`);
  }
}

export const FORBIDDEN_FLAGS: readonly string[] = [
  "--approve",
  "--resolve",
  "--abandon",
  "--teacher-confirmed",
  "--fill",
];
const FORBIDDEN_RE = /^--(approve|resolve|abandon|teacher-confirmed|fill)(=|$)/;

export const BASE_ALLOWED_OPS: readonly OpId[] = [
  "dailyrecord.get",
  "dailyrecord.draft",
  "dailyrecord.check",
];

/** Command words (`argv` prefix) for each allowed operation in `contract/ops/table.ts`. */
export const ALLOWED_COMMAND_MAP: Readonly<Partial<Record<OpId, readonly string[]>>> = {
  "dailyrecord.get": ["dailyrecord", "get"],
  "dailyrecord.draft": ["dailyrecord", "draft"],
  "dailyrecord.check": ["dailyrecord", "check"],
  "read.roster": ["student", "list"],
  "read.student": ["student", "show"],
  "read.brief": ["brief"],
  "read.tests": ["assessments"],
  "read.sections": ["textbook-results"],
  "read.catalog": ["catalog"],
  "paper.show": ["paper"],
  "paper.search": ["paper", "search"],
  "paper.set": ["paper", "set"],
  "item.rows": ["item-bank", "lectures"],
  "item.answers": ["items"],
  "item_bank.find": ["item-bank", "find"],
  "clinic.plan": ["clinic", "plan"],
  "clinic.plan_patterns": ["clinic", "plan"],
  "clinic.plan_wrong": ["clinic", "plan"],
};

/** Returns the leading non-flag command words of an `edu-ops` argument list. */
export function commandWordsOf(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (const a of argv) {
    if (a.startsWith("-")) break;
    out.push(a);
    if (out.length >= 2) break;
  }
  return out;
}

/** Returns the forbidden flag if any element of `argv` carries one, else null. */
export function hasForbiddenFlag(argv: readonly string[]): string | null {
  for (const a of argv) {
    const m = FORBIDDEN_RE.exec(a);
    if (m) return `--${m[1]}`;
  }
  return null;
}

function resolveAllowedPrefixes(ops: readonly OpId[]): string[][] {
  const seen = new Set<string>();
  const prefixes: string[][] = [];
  for (const op of ops) {
    const desc = describeOp(op);
    if (op !== "dailyrecord.check" && desc.class !== "read") {
      throw new ForbiddenCallError("forbidden_call", `operation ${op} has class ${desc.class}, not read`);
    }
    const words = ALLOWED_COMMAND_MAP[op];
    if (!words) {
      throw new ForbiddenCallError("forbidden_call", `no command prefix registered for ${op}`);
    }
    const key = words.join(" ");
    if (!seen.has(key)) {
      seen.add(key);
      prefixes.push([...words]);
    }
  }
  return prefixes;
}

function matchesPrefix(argv: readonly string[], prefix: readonly string[]): boolean {
  if (argv.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (argv[i] !== prefix[i]) return false;
  }
  // For single-word commands like `paper <no>`, ensure second word isn't a different subcommand like `pools`.
  if (prefix.length === 1 && prefix[0] === "paper") {
    const next = argv[1];
    return next !== undefined && /^[0-9]+$/.test(next);
  }
  return true;
}

export function createWall(o: {
  inner: Run;
  logPath: string;
  allowedOps?: readonly OpId[];
  now?: () => Date;
}): { run: Run; forbiddenCalls: () => number; calls: () => CallLogEntry[] } {
  const now = o.now ?? (() => new Date());
  const prefixes = resolveAllowedPrefixes(o.allowedOps ?? BASE_ALLOWED_OPS);
  const log: CallLogEntry[] = [];
  let forbidden = 0;

  mkdirSync(dirname(o.logPath), { recursive: true, mode: 0o700 });
  const record = (entry: CallLogEntry): void => {
    log.push(entry);
    appendFileSync(o.logPath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  };

  const run: Run = async (program, argv, timeoutS) => {
    const at = now().toISOString();
    const copy = [...argv];
    if (program !== "edu-ops") {
      forbidden++;
      const reason = `program_not_allowed:${program}`;
      record({ at, program, argv: copy, allowed: false, reason });
      throw new ForbiddenCallError("forbidden_call", reason);
    }
    const badFlag = hasForbiddenFlag(copy);
    if (badFlag !== null) {
      forbidden++;
      const reason = `forbidden_flag:${badFlag}`;
      record({ at, program, argv: copy, allowed: false, reason });
      throw new ForbiddenCallError("forbidden_call", reason);
    }
    if (!prefixes.some((p) => matchesPrefix(copy, p))) {
      forbidden++;
      const reason = `command_not_allowed:${commandWordsOf(copy).join(" ") || "(empty)"}`;
      record({ at, program, argv: copy, allowed: false, reason });
      throw new ForbiddenCallError("forbidden_call", reason);
    }
    record({ at, program, argv: copy, allowed: true });
    return await o.inner(program, copy, timeoutS);
  };

  return {
    run,
    forbiddenCalls: () => forbidden,
    calls: () => [...log],
  };
}

/** Wraps the real `runner/calls.ts` `programs()` launcher behind the rehearsal wall. Never enables `drive_upload`. */
export function createDefaultWall(o: {
  eduOps: string;
  mark: string;
  logPath: string;
  allowedOps?: readonly OpId[];
  env?: Record<string, string>;
}): ReturnType<typeof createWall> {
  const inner = programs({ edu_ops: o.eduOps, drive_upload: "/nonexistent" }, o.mark, o.env);
  return createWall({ inner, logPath: o.logPath, ...(o.allowedOps ? { allowedOps: o.allowedOps } : {}) });
}

function walkDigest(dir: string, base: string, hash: ReturnType<typeof createHash>): void {
  const entries = readdirSync(dir).sort();
  for (const name of entries) {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    const st = statSync(full);
    if (st.isDirectory()) {
      hash.update(`dir:${rel}\0`);
      walkDigest(full, rel, hash);
    } else if (st.isFile()) {
      hash.update(`file:${rel}:${st.size}\0`);
      hash.update(readFileSync(full));
      hash.update("\0");
    }
  }
}

/** Read-only SHA-256 digest of a ledger directory (e.g., `/var/lib/academy-gated-writes`). Returns null if absent. */
export function ledgerDigest(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const hash = createHash("sha256");
  const st = statSync(dir);
  if (st.isFile()) {
    hash.update(readFileSync(dir));
    return hash.digest("hex");
  }
  walkDigest(dir, "", hash);
  return hash.digest("hex");
}

/**
 * Fields that say only when a reading happened (never row content), stripped before `rowsDigest` (F10).
 * Every other key — values, codes, statuses, reportSeq, recordKey — stays intact so any changed letter yields changed=1.
 */
export const READ_TIME_KEYS: ReadonlySet<string> = new Set([
  "observedAt",
  "latencyMs",
  "readAt",
  "fetchedAt",
  "elapsedMs",
  "durationMs",
  "observed_at",
  "latency_ms",
  "read_at",
]);

/** Recursively removes `READ_TIME_KEYS` and teacher-only `studentMemo` (via shared helper) before digesting rows. */
function stripRowForDigest(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRowForDigest);
  if (typeof value === "object" && value !== null) {
    const cleaned = stripStudentMemoFromData(value).value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(cleaned)) {
      if (READ_TIME_KEYS.has(k)) continue;
      out[k] = stripRowForDigest(v);
    }
    return out;
  }
  return value;
}

/** Deterministic digest of S rows / records for F10 comparison, ignoring read-time metadata and `studentMemo`. */
export const rowsDigest = (rows: unknown): string =>
  createHash("sha256").update(JSON.stringify(stripRowForDigest(rows))).digest("hex");
