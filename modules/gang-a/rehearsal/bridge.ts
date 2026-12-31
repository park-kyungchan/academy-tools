#!/usr/bin/env bun
/**
 * Single-command draft bridge for the copy house (F6).
 * Reads validated questions from `<ask>/q/`, executes only `dailyrecord draft`,
 * strips saved-row fields with `sanitizeProposal`, and writes answers to `<ask>/a/`.
 * Prints only JSON lines with `event`, `code`, and `seconds`.
 *
 *   bun rehearsal/bridge.ts --ask=<dir> --as-if=YYYY-MM-DD --pupils=<file> --edu-ops=<absolute path>
 *     [--worker-uid=10000] [--once]
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { Files } from "../runner/files.ts";
import { checkPathGuards } from "./house.ts";
import { sanitizeProposal } from "./presses.ts";

export const PUPIL_RE = /^[0-9]{1,32}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[0-9a-f]{64}$/;
const REASON_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const MAX_QUESTION_BYTES = 64 * 1024;
const MAX_TEXT_BYTES = 16 * 1024;
const CHILD_TIMEOUT_MS = 95_000;
const POLL_MS = 300;
const ZERO_PLAN_SHA = "0".repeat(64);
const QUESTION_KEYS = ["date", "id", "memory_due", "notes", "pupil"] as const;
const EMPTY_DIFF = [
  { field: "progress", changed: false, before: "", after: "" },
  { field: "homework", changed: false, before: "", after: "" },
  { field: "lessonMemo", changed: false, before: "", after: "" },
  { field: "attendance", changed: false, before: "", after: "" },
  { field: "dailyTestAssessment", changed: false, before: "", after: "" },
  { field: "previousHomeworkAssessment", changed: false, before: "", after: "" },
] as const;
const EMPTY_VALIDATORS = { ok: true, errors: 0, warnings: 0, violations: [] } as const;

export function isValidIsoDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === s;
}

export function questionId(pupil: string, date: string, notes: string, memory_due: string | null): string {
  return createHash("sha256")
    .update(JSON.stringify({ pupil, date, notes, memory_due }))
    .digest("hex");
}

/** Builds the only allowed argument array; no question field can add a word or flag. */
export function buildDraftArgv(o: {
  pupil: string;
  date: string;
  notesPath: string;
  memoryPath?: string | undefined;
}): string[] {
  if (!PUPIL_RE.test(o.pupil)) throw new Error("question_invalid_pupil");
  if (!isValidIsoDate(o.date)) throw new Error("question_invalid_date");
  return [
    "dailyrecord",
    "draft",
    o.pupil,
    `--date=${o.date}`,
    `--teacher-notes=${o.notesPath}`,
    ...(o.memoryPath !== undefined ? [`--memory-due=${o.memoryPath}`] : []),
  ];
}

function refusedEnvelope(reasonCode: string, status: "refused" | "unavailable" | "unverified", exitCode: number): string {
  const safeCode = REASON_CODE_RE.test(reasonCode) ? reasonCode : "draft_refused";
  const safeExit = Number.isInteger(exitCode) && exitCode >= 1 && exitCode <= 125 ? exitCode : 3;
  return `${JSON.stringify({
    ok: false,
    status,
    schemaVersion: "academy.edu-ops/4",
    exitCode: safeExit,
    reasonCode: safeCode,
  })}\n`;
}

/**
 * Keeps only the contract envelope and fields that reveal nothing of the saved row.
 * Uses `sanitizeProposal` for `composed` and `suggestions`, replaces `diff` with an empty row,
 * empties `refusals` / `validators`, sets `planSha256` to zeros, and drops all other fields.
 */
export function sanitizeDraftAnswer(raw: { exit: number | null; stdout: string }): {
  ok: boolean;
  code: string;
  exit: number;
  stdout: string;
} {
  if (raw.exit === null) {
    return {
      ok: false,
      code: "killed_or_timed_out",
      exit: 3,
      stdout: refusedEnvelope("killed_or_timed_out", "unavailable", 3),
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.stdout);
  } catch {
    return {
      ok: false,
      code: "answer_unreadable",
      exit: 3,
      stdout: refusedEnvelope("answer_unreadable", "unavailable", 3),
    };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "answer_unreadable",
      exit: 3,
      stdout: refusedEnvelope("answer_unreadable", "unavailable", 3),
    };
  }
  const env = parsed as Record<string, unknown>;
  const okFlag = env["ok"];
  const rawStatus = env["status"];
  const rawCommand = env["command"];
  const rawCode = env["reasonCode"];

  if (okFlag !== true || raw.exit !== 0) {
    if (okFlag === true && raw.exit !== 0) {
      return {
        ok: false,
        code: "exit_and_answer_differ",
        exit: 3,
        stdout: refusedEnvelope("exit_and_answer_differ", "unavailable", 3),
      };
    }
    const status: "refused" | "unavailable" | "unverified" =
      rawStatus === "refused" || rawStatus === "unavailable" || rawStatus === "unverified"
        ? rawStatus
        : raw.exit === 3
          ? "unavailable"
          : "refused";
    const exitCode = Number.isInteger(raw.exit) && raw.exit >= 1 && raw.exit <= 125
      ? raw.exit
      : status === "unavailable"
        ? 3
        : 2;
    const code = typeof rawCode === "string" && REASON_CODE_RE.test(rawCode) ? rawCode : "draft_refused";
    return { ok: false, code, exit: exitCode, stdout: refusedEnvelope(code, status, exitCode) };
  }

  if (rawCommand !== "dailyrecord draft") {
    return {
      ok: false,
      code: "answer_to_other_command",
      exit: 3,
      stdout: refusedEnvelope("answer_to_other_command", "unavailable", 3),
    };
  }

  const { proposal } = sanitizeProposal(env["data"]);
  const stdout = `${JSON.stringify({
    ok: true,
    status: "ok",
    schemaVersion: "academy.edu-ops/4",
    command: "dailyrecord draft",
    data: {
      composed: proposal.composed,
      suggestions: proposal.suggestions,
      diff: EMPTY_DIFF,
      refusals: [],
      validators: EMPTY_VALIDATORS,
      planSha256: ZERO_PLAN_SHA,
    },
  })}\n`;
  return { ok: true, code: "ok", exit: 0, stdout };
}

function emitEvent(entry: { event: string; code?: string; seconds?: number }): void {
  const out: { event: string; code?: string; seconds?: number } = { event: entry.event };
  if (entry.code !== undefined) out.code = entry.code;
  if (entry.seconds !== undefined) out.seconds = Number(entry.seconds.toFixed(3));
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

function writeAnswerAtomic(aDir: string, id: string, exit: number, stdout: string): void {
  const tmpPath = join(aDir, `.${id}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  writeFileSync(tmpPath, JSON.stringify({ id, exit, stdout }), { mode: 0o600 });
  renameSync(tmpPath, join(aDir, `${id}.json`));
}

export function validateAskDir(askDir: string): { ok: true; qDir: string; aDir: string } | { ok: false; code: string } {
  const pathCheck = checkPathGuards({ ask: askDir });
  if (!pathCheck.ok) return { ok: false, code: pathCheck.code };
  const myUid = process.getuid?.() ?? 0;
  const st = lstatSync(askDir, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return { ok: false, code: "ask_dir_invalid" };
  if (st.uid !== myUid) return { ok: false, code: "ask_dir_wrong_owner" };
  if ((st.mode & 0o777) !== 0o700) return { ok: false, code: "ask_dir_not_private" };
  const qDir = join(askDir, "q");
  const aDir = join(askDir, "a");
  for (const sub of [qDir, aDir]) {
    const subSt = lstatSync(sub, { throwIfNoEntry: false });
    if (subSt === undefined) {
      mkdirSync(sub, { mode: 0o700 });
      chmodSync(sub, 0o700);
    } else {
      if (subSt.isSymbolicLink() || !subSt.isDirectory()) return { ok: false, code: "ask_dir_invalid" };
      if (subSt.uid !== myUid) return { ok: false, code: "ask_dir_wrong_owner" };
      if ((subSt.mode & 0o777) !== 0o700) return { ok: false, code: "ask_dir_not_private" };
    }
  }
  return { ok: true, qDir, aDir };
}

function readPupils(file: string): { ok: true; pupils: Set<string> } | { ok: false; code: string } {
  const myUid = process.getuid?.() ?? 0;
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isFile()) return { ok: false, code: "pupils_invalid" };
  if (st.uid !== myUid) return { ok: false, code: "pupils_wrong_owner" };
  if ((st.mode & 0o777) !== 0o600) return { ok: false, code: "pupils_not_private" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { ok: false, code: "pupils_invalid_json" };
  }
  if (!Array.isArray(parsed)) return { ok: false, code: "pupils_invalid" };
  const out = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== "string" || !PUPIL_RE.test(item)) return { ok: false, code: "pupils_invalid" };
    out.add(item);
  }
  return { ok: true, pupils: out };
}

type QuestionValidation =
  | { ok: true; id: string; pupil: string; date: string; notes: string; memory_due: string | null }
  | { ok: false; code: string; id?: string };

function validateQuestionFile(
  filePath: string,
  fileName: string,
  asIf: string,
  pupils: ReadonlySet<string>,
  myUid: number,
): QuestionValidation {
  const st = lstatSync(filePath, { throwIfNoEntry: false });
  if (!st) return { ok: false, code: "question_missing" };
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, code: "question_not_regular_file" };
  if (st.uid !== myUid) return { ok: false, code: "question_wrong_owner" };
  if (st.size > MAX_QUESTION_BYTES) return { ok: false, code: "question_too_large" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return { ok: false, code: "question_invalid_json" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "question_invalid_form" };
  }
  const obj = parsed as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  if (keys.length !== QUESTION_KEYS.length || keys.some((k, i) => k !== QUESTION_KEYS[i])) {
    const rawId = obj["id"];
    if (typeof rawId === "string" && ID_RE.test(rawId) && fileName === `${rawId}.json`) {
      return { ok: false, code: "question_invalid_fields", id: rawId };
    }
    return { ok: false, code: "question_invalid_fields" };
  }

  const rawId = obj["id"];
  if (typeof rawId !== "string" || !ID_RE.test(rawId) || fileName !== `${rawId}.json`) {
    return { ok: false, code: "question_invalid_id" };
  }
  const id = rawId;
  const pupil = obj["pupil"];
  if (typeof pupil !== "string" || !PUPIL_RE.test(pupil)) {
    return { ok: false, code: "question_invalid_pupil", id };
  }
  const date = obj["date"];
  if (typeof date !== "string" || !isValidIsoDate(date)) {
    return { ok: false, code: "question_invalid_date", id };
  }
  const notes = obj["notes"];
  if (typeof notes !== "string") {
    return { ok: false, code: "question_invalid_notes", id };
  }
  const memory_due = obj["memory_due"];
  if (memory_due !== null && typeof memory_due !== "string") {
    return { ok: false, code: "question_invalid_memory", id };
  }
  if (Buffer.byteLength(notes, "utf8") > MAX_TEXT_BYTES) {
    return { ok: false, code: "notes_too_large", id };
  }
  if (memory_due !== null && Buffer.byteLength(memory_due, "utf8") > MAX_TEXT_BYTES) {
    return { ok: false, code: "memory_too_large", id };
  }
  if (date !== asIf) {
    return { ok: false, code: "date_not_as_if", id };
  }
  if (!pupils.has(pupil)) {
    return { ok: false, code: "pupil_not_allowed", id };
  }
  if (questionId(pupil, date, notes, memory_due) !== id) {
    return { ok: false, code: "id_mismatch", id };
  }
  return { ok: true, id, pupil, date, notes, memory_due };
}

function listQueueOldestFirst(qDir: string): string[] {
  const entries: { name: string; mtimeMs: number }[] = [];
  for (const name of readdirSync(qDir)) {
    if (name.startsWith(".")) continue;
    const st = lstatSync(join(qDir, name), { throwIfNoEntry: false });
    if (!st) continue;
    entries.push({ name, mtimeMs: st.mtimeMs });
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  return entries.map((e) => e.name);
}

async function stopChildGroup(proc: Bun.Subprocess): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { return; } }
  const ended = await Promise.race([proc.exited.then(() => true), Bun.sleep(2_000).then(() => false)]);
  if (!ended && proc.exitCode === null && proc.signalCode === null) {
    try { process.kill(-proc.pid, "SIGKILL"); } catch { try { proc.kill("SIGKILL"); } catch { /* gone */ } }
    await proc.exited.catch(() => {});
  }
}

export interface BridgeOptions {
  askDir: string;
  asIf: string;
  pupilsFile: string;
  eduOpsPath: string;
  workerUid: number;
  once: boolean;
}

export async function runBridge(opts: BridgeOptions): Promise<number> {
  if (!isValidIsoDate(opts.asIf)) {
    emitEvent({ event: "refused", code: "invalid_as_if" });
    return 2;
  }
  if (!isAbsolute(opts.eduOpsPath) || opts.eduOpsPath.includes("\0")) {
    emitEvent({ event: "refused", code: "edu_ops_invalid" });
    return 2;
  }
  try {
    accessSync(opts.eduOpsPath, constants.X_OK);
  } catch {
    emitEvent({ event: "refused", code: "edu_ops_missing" });
    return 2;
  }
  if (!Number.isInteger(opts.workerUid) || opts.workerUid < 0) {
    emitEvent({ event: "refused", code: "worker_uid_invalid" });
    return 2;
  }

  const askCheck = validateAskDir(opts.askDir);
  if (!askCheck.ok) {
    emitEvent({ event: "refused", code: askCheck.code });
    return 2;
  }
  const pupilsCheck = readPupils(opts.pupilsFile);
  if (!pupilsCheck.ok) {
    emitEvent({ event: "refused", code: pupilsCheck.code });
    return 2;
  }

  const myUid = process.getuid?.() ?? 0;
  if (myUid !== 0 && opts.workerUid !== myUid) {
    emitEvent({ event: "refused", code: "worker_uid_requires_root" });
    return 2;
  }
  const worker = myUid === 0 && opts.workerUid !== 0 ? { uid: opts.workerUid, gid: opts.workerUid } : undefined;

  const tempRoot = existsSync("/var/tmp") ? "/var/tmp" : tmpdir();
  const baseDir = mkdtempSync(join(tempRoot, "ga-b-"));
  chmodSync(baseDir, worker ? 0o711 : 0o700);
  const files = new Files(join(baseDir, "plans"), join(baseDir, "kept"), worker);

  let stopping = false;
  let stopCode = "once_done";
  let activeChild: Bun.Subprocess | null = null;
  let stopPromise: Promise<void> | null = null;
  let wake = (): void => {};

  const requestStop = (signalName: string): void => {
    if (stopping) return;
    stopping = true;
    stopCode = `signal_${signalName}`;
    wake();
    if (activeChild) {
      stopPromise = stopChildGroup(activeChild);
    }
  };
  const onTerm = (): void => { requestStop("SIGTERM"); };
  const onInt = (): void => { requestStop("SIGINT"); };
  process.on("SIGTERM", onTerm);
  process.on("SIGINT", onInt);

  const sleepPoll = (): Promise<void> =>
    new Promise((done) => {
      if (stopping) {
        done();
        return;
      }
      const timer = setTimeout(done, POLL_MS);
      wake = () => {
        clearTimeout(timer);
        done();
      };
    });

  const childEnv: Record<string, string> = {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env["HOME"] ?? "/root",
    LANG: "C.UTF-8",
  };

  emitEvent({ event: "started" });
  try {
    while (!stopping) {
      const queue = listQueueOldestFirst(askCheck.qDir);
      if (queue.length === 0) {
        if (opts.once) break;
        await sleepPoll();
        continue;
      }
      for (const name of queue) {
        if (stopping) break;
        const qPath = join(askCheck.qDir, name);
        const t0 = Date.now();
        try {
          const v = validateQuestionFile(qPath, name, opts.asIf, pupilsCheck.pupils, myUid);
          if (!v.ok) {
            if (v.id !== undefined) {
              writeAnswerAtomic(askCheck.aDir, v.id, 2, refusedEnvelope(v.code, "refused", 2));
            }
            emitEvent({ event: "refused", code: v.code });
            continue;
          }

          const workDir = files.dir("bridge");
          try {
            const notesPath = join(workDir, "notes.txt");
            files.write(notesPath, v.notes);
            let memoryPath: string | undefined;
            if (v.memory_due !== null) {
              memoryPath = join(workDir, "memory.json");
              files.write(memoryPath, v.memory_due);
            }
            const argv = buildDraftArgv({ pupil: v.pupil, date: v.date, notesPath, memoryPath });
            const proc = Bun.spawn([opts.eduOpsPath, ...argv], {
              stdin: "ignore",
              stdout: "pipe",
              stderr: "ignore",
              detached: true,
              env: childEnv,
            });
            activeChild = proc;
            const killTimer = setTimeout(() => {
              try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ }
            }, CHILD_TIMEOUT_MS);
            let stdout = "";
            try {
              stdout = await new Response(proc.stdout).text();
              await proc.exited;
            } finally {
              clearTimeout(killTimer);
              if (activeChild === proc) activeChild = null;
            }
            if (stopping) break;
            const exit = proc.signalCode ? null : proc.exitCode;
            const sanitized = sanitizeDraftAnswer({ exit, stdout });
            writeAnswerAtomic(askCheck.aDir, v.id, sanitized.exit, sanitized.stdout);
            emitEvent({
              event: "answered",
              code: sanitized.code,
              seconds: (Date.now() - t0) / 1000,
            });
          } finally {
            files.remove(workDir);
          }
        } catch {
          emitEvent({ event: "refused", code: "bridge_error" });
        } finally {
          if (!stopping) {
            try { unlinkSync(qPath); } catch { /* already gone */ }
          }
        }
      }
      if (opts.once) break;
    }
    if (stopPromise) await stopPromise;
  } finally {
    process.off("SIGTERM", onTerm);
    process.off("SIGINT", onInt);
    rmSync(baseDir, { recursive: true, force: true });
  }

  emitEvent({ event: "stopped", code: stopCode });
  return 0;
}

if (import.meta.main) {
  let parsed;
  try {
    parsed = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        ask: { type: "string" },
        "as-if": { type: "string" },
        pupils: { type: "string" },
        "edu-ops": { type: "string" },
        "worker-uid": { type: "string", default: "10000" },
        once: { type: "boolean", default: false },
      },
      strict: true,
    });
  } catch {
    emitEvent({ event: "refused", code: "usage_invalid" });
    process.exit(2);
  }
  const { values } = parsed;
  if (!values.ask || !values["as-if"] || !values.pupils || !values["edu-ops"]) {
    emitEvent({ event: "refused", code: "usage_invalid" });
    process.exit(2);
  }
  const workerUid = /^\d+$/.test(values["worker-uid"]) ? Number(values["worker-uid"]) : -1;
  process.exit(
    await runBridge({
      askDir: values.ask,
      asIf: values["as-if"],
      pupilsFile: values.pupils,
      eduOpsPath: values["edu-ops"],
      workerUid,
      once: values.once,
    }),
  );
}
