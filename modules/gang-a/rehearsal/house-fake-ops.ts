#!/usr/bin/env bun
/**
 * Rehearsal wrapper around `contract/fake/edu-ops.ts`.
 * Shifts every date in incoming date flags / notes back to the invented term, invokes the real fake `answer()`,
 * persists `world.json` shifted to `GANG_A_DAY`, shifts `stdout` JSON (and `studyreport view` HTML output)
 * to `GANG_A_DAY`, and writes safe call metadata (never names, texts, numbers, or keys) to `GANG_A_CALL_LOG`.
 *
 * Env:
 *   GANG_A_FAKE_DIR   world directory (0700)
 *   GANG_A_DAY        base lesson day YYYY-MM-DD (default: invented TODAY)
 *   GANG_A_ON         current lesson day YYYY-MM-DD when moved forward (default: GANG_A_DAY)
 *   GANG_A_FAKE       default mode spec (overridden by <fakeDir>/mode if present); `draft-for-save=busy` makes only `dailyrecord draft` with `--out=` return busy.
 *   GANG_A_CALL_LOG   optional JSONL log of safe call metadata
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, emptyWorld, modes, type World } from "../contract/fake/edu-ops.ts";
import { PUPIL_LIST } from "../contract/invented/class.ts";
import { dayDelta, OLD_TODAY, shiftArgv, shiftData, shiftDay, shiftString } from "./house-shift.ts";

const EFFECT_COMMANDS = new Set([
  "dailyrecord apply",
  "clinic save",
  "print apply",
  "studyreport save",
  "alimtalk send",
  "cism save",
  "exam save",
  "exam pool-save",
  "exam assign",
  "drive",
  "drive class",
]);

function commandWords(argv: readonly string[]): string {
  const [first = "", second = ""] = argv.filter((a) => !a.startsWith("-"));
  if (first === "paper" && ["pools", "search", "set"].includes(second)) return `paper ${second}`;
  if (["item-bank", "dailyrecord", "clinic", "studyreport", "alimtalk", "exam", "cism", "pdf", "print", "report", "student"].includes(first)) {
    return second ? `${first} ${second}` : first;
  }
  return first;
}

function flagValue(argv: readonly string[], name: string): string {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith(`${name}=`)) return a.slice(name.length + 1);
    if (a === name && i + 1 < argv.length) return argv[i + 1]!;
  }
  return "";
}

function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.new.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600, flush: true });
  renameSync(tmp, path);
}

function appendSafeLog(
  logPath: string,
  entry: { at: string; command: string; approve_sha: string; plan_sha: string; exit: number | null; is_effect: boolean },
): void {
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

function shiftNotesCopy(argv: string[], fakeDir: string, deltaDays: number): { argv: string[]; cleanup: () => void } {
  const noop = { argv, cleanup: () => {} };
  if (deltaDays === 0) return noop;
  let idx = -1;
  let eq = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--teacher-notes=")) { idx = i; eq = true; break; }
    if (a === "--teacher-notes" && i + 1 < argv.length) { idx = i + 1; break; }
  }
  if (idx < 0) return noop;
  const origPath = eq ? argv[idx]!.slice("--teacher-notes=".length) : argv[idx]!;
  if (!existsSync(origPath)) return noop;
  const tmpPath = join(fakeDir, `.notes-${process.pid}-${Date.now()}.txt`);
  writeFileSync(tmpPath, shiftString(readFileSync(origPath, "utf8"), -deltaDays), { mode: 0o600 });
  const next = [...argv];
  next[idx] = eq ? `--teacher-notes=${tmpPath}` : tmpPath;
  return { argv: next, cleanup: () => { try { unlinkSync(tmpPath); } catch { /* already gone */ } } };
}

function shiftViewHtmlIfNeeded(command: string, argv: readonly string[], body: Record<string, unknown>, deltaDays: number): void {
  if (command !== "studyreport view" || deltaDays === 0) return;
  const outPath = flagValue(argv, "--out");
  if (!outPath || !existsSync(outPath)) return;
  const shifted = shiftString(readFileSync(outPath, "utf8"), deltaDays);
  writeFileSync(outPath, shifted, { mode: 0o600 });
  const data = body["data"];
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    d["bytes"] = Buffer.byteLength(shifted);
    d["sha256"] = createHash("sha256").update(shifted).digest("hex");
  }
}

async function maybeSleep(fakeDir: string, argv: readonly string[]): Promise<void> {
  const words = commandWords(argv).split(" ");
  const sub = words[1] ?? words[0] ?? "";
  for (const name of [`hang-${sub}`, `slow-${sub}`]) {
    const p = join(fakeDir, name);
    if (!existsSync(p)) continue;
    const raw = readFileSync(p, "utf8").trim();
    const secs = Number(raw || "0");
    if (!Number.isFinite(secs) || secs <= 0) continue;
    writeFileSync(join(fakeDir, `in-${sub}`), `${process.pid}\n`, { mode: 0o600 });
    await Bun.sleep(secs * 1000);
    return;
  }
}

const DATELESS_DAY_COMMANDS = new Set([
  "clinic plan",
  "print plan",
  "exam pool-save",
  "exam save",
  "exam assign",
  "cism get",
  "cism plan",
  "cism reconcile",
  "brief",
]);

function hasDateFlag(argv: readonly string[]): boolean {
  return argv.some((a) => a === "--date" || a.startsWith("--date="));
}

function mendStudentList(rawArgv: readonly string[], body: Record<string, unknown>, deltaDays: number, onDay: string): void {
  const words = rawArgv.filter((a) => !a.startsWith("-"));
  if (words[0] !== "student" || words[1] !== "list" || body["ok"] !== true) return;
  const data = body["data"];
  if (!data || typeof data !== "object") return;
  const d = data as Record<string, unknown>;
  const existing = d["students"];
  if (!Array.isArray(existing)) return;
  const byKey = new Map<string, Record<string, unknown>>();
  for (const row of existing) {
    if (row && typeof row === "object") {
      byKey.set(String((row as Record<string, unknown>)["user_key"]), row as Record<string, unknown>);
    }
  }
  const template = (existing[0] && typeof existing[0] === "object" ? existing[0] : {}) as Record<string, unknown>;
  const here = PUPIL_LIST.filter((p) => shiftDay(p.from, deltaDays) <= onDay);
  d["students"] = here.map((p) => byKey.get(p.lms) ?? { ...template, user_name: p.name, user_key: Number(p.lms) });
  d["totalCount"] = here.length;
}

if (import.meta.main) {
  const dir = process.env["GANG_A_FAKE_DIR"];
  if (!dir) {
    console.error("GANG_A_FAKE_DIR is not set");
    process.exit(64);
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const targetDay = process.env["GANG_A_DAY"] ?? OLD_TODAY;
  const onDay = process.env["GANG_A_ON"] ?? targetDay;
  const deltaDays = dayDelta(targetDay);
  const modeFile = join(dir, "mode");
  const modeSpec = existsSync(modeFile) ? readFileSync(modeFile, "utf8").trim() : (process.env["GANG_A_FAKE"] ?? "ok");
  const rawArgv = Bun.argv.slice(2);
  const cmd = commandWords(rawArgv);

  await maybeSleep(dir, rawArgv);

  const worldFile = join(dir, "world.json");
  const worldLoaded = existsSync(worldFile) ? (JSON.parse(readFileSync(worldFile, "utf8")) as World) : shiftData(emptyWorld(), deltaDays);
  const internalWorld = shiftData(worldLoaded, -deltaDays);

  const unshiftedBase = shiftArgv(rawArgv, -deltaDays);
  if (onDay !== targetDay && DATELESS_DAY_COMMANDS.has(cmd) && !hasDateFlag(unshiftedBase)) {
    unshiftedBase.push(`--date=${shiftDay(onDay, -deltaDays)}`);
  }
  const { argv: unshiftedArgv, cleanup } = shiftNotesCopy(unshiftedBase, dir, deltaDays);
  const modeParts = modeSpec.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  const draftForSaveBusy = modeParts.includes("draft-for-save=busy");
  const filteredModes = modeParts.filter((s) => s !== "draft-for-save=busy");
  if (draftForSaveBusy && cmd === "dailyrecord draft" && rawArgv.some((a) => a.startsWith("--out="))) {
    filteredModes.push("dailyrecord draft=busy");
  }
  const effectiveModeSpec = filteredModes.length > 0 ? filteredModes.join(",") : "ok";
  let res;
  try {
    res = answer(unshiftedArgv, internalWorld, modes(effectiveModeSpec));
  } finally {
    cleanup();
  }

  const shiftedWorld = shiftData(internalWorld, deltaDays);
  writeJsonAtomic(worldFile, shiftedWorld);

  const approveSha = /^[0-9a-f]{64}$/.test(flagValue(rawArgv, "--approve")) ? flagValue(rawArgv, "--approve") : "";
  let planSha = "";
  let outText = res.stdout;
  if (res.stdout.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(res.stdout) as Record<string, unknown>;
      const shifted = shiftData(parsed, deltaDays);
      if (onDay !== targetDay) mendStudentList(rawArgv, shifted, deltaDays, onDay);
      shiftViewHtmlIfNeeded(cmd, rawArgv, shifted, deltaDays);
      const d = shifted["data"];
      if (d && typeof d === "object" && typeof (d as Record<string, unknown>)["planSha256"] === "string") {
        const s = (d as Record<string, unknown>)["planSha256"] as string;
        if (/^[0-9a-f]{64}$/.test(s)) planSha = s;
      }
      outText = `${JSON.stringify(shifted)}\n`;
    } catch {
      // Keep non-JSON/garbage output intact (e.g. `garbage` fault mode).
    }
  }

  const logPath = process.env["GANG_A_CALL_LOG"];
  if (logPath) {
    appendSafeLog(logPath, {
      at: new Date().toISOString(),
      command: cmd,
      approve_sha: approveSha,
      plan_sha: planSha,
      exit: res.exit,
      is_effect: EFFECT_COMMANDS.has(cmd) && approveSha !== "",
    });
  }

  if (res.exit === null) {
    process.kill(process.pid, "SIGKILL");
    await Bun.sleep(5000);
  }
  await Bun.write(Bun.stdout, outText);
  process.exit(res.exit ?? 1);
}
