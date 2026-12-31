#!/usr/bin/env bun
/**
 * Rehearsal F1, part 2: drives two real processes (`service/main.ts` and `runner/main.ts`)
 * through the invented lesson day over HTTP on the real `ont` engine with the false `edu-ops`.
 *
 * Exports `runEffects(o: { out: string }): Promise<number>`.
 * Prints one JSON line per metric `{ name, value, limit, ok, engine }` (`sqlite` or `postgresql`) and never prints
 * a pupil name, text, number, key, or login.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { approvalDigest } from "../contract/effect/approval.ts";
import { effectFromStore } from "../contract/effect/store.ts";
import { CLOSED_DAY, NEXT_LESSON, PUPIL_LIST, PUPILS, TEACHER, TODAY } from "../contract/invented/class.ts";
import { DAY, DAY_END, type DayStep } from "../contract/invented/day.ts";
import { reportForm } from "../contract/invented/report.ts";
import { inventedPdf } from "../contract/job/conform.ts";
import { JOBS } from "../contract/job/registry.ts";
import { isUnbuilt, UNBUILT } from "../contract/job/unbuilt.ts";
import { decisionKey, effectKey, NAMESPACE, paperKey, recordKey } from "../contract/keys.ts";
import { recordContent } from "../contract/store/content.ts";
import { filledIn, fillOf } from "../contract/tests/fill.ts";
import { jobAnswer, type Board, type JobAnswer, type PressAnswer } from "../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../contract/messages/press.ts";
import { writesOver } from "../contract/messages/saw.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { EFFECT_KINDS, type EffectKind } from "../contract/vocabulary.ts";
import type { World } from "../contract/fake/edu-ops.ts";
import { photoPath } from "../service/photos.ts";
import { RehearsalRefusal } from "./decisions.ts";
import { PG_DUMP_FILE, pgDumpSchema, pgScalar, pgSchemaOf, pgToolReady, readPgBackend, startHouse, type GuardOverrides, type HouseHandle } from "./house.ts";
import { emitLine, GuardError } from "./house-guards.ts";
import { dayDelta, shiftData, shiftDay } from "./house-shift.ts";

type TeacherStep = Extract<DayStep, { by: "teacher" }>;
const LOGIN = "teacher@trial.invalid";
const ORIGIN = "https://trial.invalid";
const REPO_ROOT = resolve(import.meta.dir, "../../..");
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const BOARD_TYPE_TO_PART: Readonly<Record<string, BoardRow["part"]>> = {
  student: "pupil",
  enrollment: "class",
  student_book: "book",
  section_state: "section",
  attempt_item: "item",
  homework: "homework",
  lesson_record: "record",
  paper: "paper",
  stuck_point: "stuck",
  effect: "effect",
  field_note: "note",
  photo: "photo",
  standard_exception: "exception",
  reminder: "reminder",
};
const ENDED_STATES = new Set(["confirmed", "refused", "replaced", "cancelled"]);
export const PRESS_TIME_GOAL_MS = 200;
// A wait ends as soon as the thing happens; on the slow server everything takes longer, and what never happens still fails.
const PATIENCE = 6;

export interface EffectsOptions {
  out: string;
  /** Target lesson day YYYY-MM-DD (default: today in Asia/Seoul). */
  day?: string;
  /** Guard overrides (used by refusal tests only). */
  guards?: GuardOverrides;
  /** Timeout per effect wait in ms (default 95_000 for alimtalk 60s cancel window). */
  effectTimeoutMs?: number;
  /** Test hook: hang calls matching `<subcommand>` so `effects_not_ended` turns red. */
  hangCommand?: { sub: string; seconds: number };
  /** Test hook: inject a duplicate call entry into the fake call log to prove `calls_twice` catches it. */
  injectDuplicateCall?: boolean;
  /** Test hook: plant a wrong ending on the quick-mode effect so `mismatches` becomes 1 and exit is 1. */
  plantWrongEnding?: boolean;
  /** Test hook: throw right after processes start to prove no process is left behind. */
  testThrowAfterStart?: boolean;
  /** Test hook: short mode (only send `tap-save-rigel`, skip rest) for fast fault tests. */
  quickMode?: boolean;
  /** Test hook: short mode (choose Mira's clinic, open clinic gate, make on phone, wait confirmed). */
  clinicMode?: boolean;
  /** Suppress stdout lines (tests can capture via callback). */
  eachLine?: (line: { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: "sqlite" | "postgresql" }) => void;
}

function seoulToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
}

/** Reads `MemoryMax=<n>[K|M|G]` from a systemd unit file, in MB. */
export function readUnitMemoryMaxMb(unitRelPath: string): number {
  const full = join(REPO_ROOT, unitRelPath);
  const text = readFileSync(full, "utf8");
  const m = /^MemoryMax=(\d+)([KMG])?$/m.exec(text);
  if (!m) throw new Error(`MemoryMax missing in ${unitRelPath}`);
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  if (unit === "G") return n * 1024;
  if (unit === "K") return Math.round((n / 1024) * 100) / 100;
  if (unit === "") return Math.round((n / (1024 * 1024)) * 100) / 100;
  return n;
}

function percentile95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Math.round(sorted[idx]! * 100) / 100;
}

export interface PressTimeSample {
  kind: string;
  ms: number;
  duringDraft: boolean;
}

export interface PressTimeSummary {
  count: number;
  p95: number;
  p95WithoutDraft: number;
  p95DuringDraft: number;
  ok: boolean;
  topKinds: { kind: string; p95: number }[];
}

export function summarizePressTimes(samples: readonly PressTimeSample[]): PressTimeSummary {
  const all: number[] = [];
  const withoutDraft: number[] = [];
  const duringDraft: number[] = [];
  const byKind = new Map<string, number[]>();
  for (const s of samples) {
    all.push(s.ms);
    if (s.duringDraft) duringDraft.push(s.ms);
    else withoutDraft.push(s.ms);
    const xs = byKind.get(s.kind) ?? [];
    xs.push(s.ms);
    byKind.set(s.kind, xs);
  }
  const p95 = percentile95(all);
  const p95WithoutDraft = percentile95(withoutDraft);
  const p95DuringDraft = percentile95(duringDraft);
  const topKinds = [...byKind.entries()]
    .map(([kind, xs]) => ({ kind, p95: percentile95(xs) }))
    .sort((a, b) => b.p95 - a.p95 || a.kind.localeCompare(b.kind))
    .slice(0, 5);
  return {
    count: all.length,
    p95,
    p95WithoutDraft,
    p95DuringDraft,
    ok: all.length >= 100,
    topKinds,
  };
}

function splitRef(id: string): [string, string] {
  const i = id.indexOf(":");
  return [id.slice(0, i), id.slice(i + 1)];
}

const SAFE_ANSWER_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** Lets through only a safe machine code from an answer, else `unknown`. */
export function safeAnswerCode(code: unknown): string {
  return typeof code === "string" && SAFE_ANSWER_CODE.test(code) ? code : "unknown";
}

/** Builds a refusal for a missing job press without leaking answer text. */
export function jobNoPress(tap: string, code: unknown): RehearsalRefusal {
  return new RehearsalRefusal("job_no_press", `${tap}:${safeAnswerCode(code)}`);
}

/** Checks `contract/job/unbuilt.ts` (`UNBUILT` / `isUnbuilt`) for every effect kind used in `day.ts`. */
export function unbuiltEffectsForKinds(kinds: readonly EffectKind[]): Record<string, string[]> {
  const missing: Record<string, string[]> = {};
  for (const kind of kinds) {
    const serving = JOBS.filter((j) => j.effects.some((e) => e.kind === kind));
    const bad = serving.filter((j) => isUnbuilt(j)).map((j) => j.id);
    if (serving.length === 0) missing[kind] = ["no_job_registered"];
    else if (bad.length > 0) missing[kind] = bad;
  }
  return missing;
}

function collectDayEffectKinds(): { byTap: Map<string, EffectKind>; expectedByKind: Record<string, number>; allKinds: EffectKind[] } {
  const byTap = new Map<string, EffectKind>();
  for (const s of DAY) {
    if (s.by === "teacher" && (s.press.do === "approve_text" || s.press.do === "request_effect") && s.press.tap in DAY_END) {
      byTap.set(s.press.tap, s.press.kind);
    }
  }
  const expectedByKind: Record<string, number> = {};
  for (const [tap, end] of Object.entries(DAY_END)) {
    const kind = byTap.get(tap);
    if (!kind) continue;
    if (end === "confirmed") expectedByKind[kind] = (expectedByKind[kind] ?? 0) + 1;
  }
  return { byTap, expectedByKind, allKinds: [...new Set(byTap.values())].sort() };
}

interface CallLogLine {
  at: string;
  command: string;
  approve_sha: string;
  plan_sha: string;
  exit: number | null;
  is_effect: boolean;
}

function readCallLog(callLogPath: string): CallLogLine[] {
  if (!existsSync(callLogPath)) return [];
  return readFileSync(callLogPath, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as CallLogLine);
}

function readWorld(worldFile: string): World {
  return JSON.parse(readFileSync(worldFile, "utf8")) as World;
}

function updateWorld(worldFile: string, fn: (w: World) => void): void {
  const w = readWorld(worldFile);
  fn(w);
  writeFileSync(`${worldFile}.new`, `${JSON.stringify(w, null, 1)}\n`, { mode: 0o600, flush: true });
  renameSync(`${worldFile}.new`, worldFile);
}

function ontGet(ont: string, storeDir: string, type: string, key: string): { revision: string; props: Record<string, unknown> } | null {
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, "get"], {
    stdin: Buffer.from(JSON.stringify({ id: { object_type: type, namespace: NAMESPACE, native_key: key } })),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  try {
    const r = JSON.parse(p.stdout.toString()) as { result?: { objects?: { head: string; observations: { revision: string; fields: Record<string, { kind: string; value: unknown }> }[] }[] } };
    const o = r.result?.objects?.[0];
    if (!o) return null;
    const obs = o.observations.find((x) => x.revision === o.head);
    if (!obs) return null;
    return {
      revision: obs.revision,
      props: Object.fromEntries(Object.entries(obs.fields).filter(([, f]) => f.kind === "value").map(([k, f]) => [k, f.value])),
    };
  } catch {
    return null;
  }
}

function ontFn(ont: string, storeDir: string, name: string, parameters: Record<string, unknown>): unknown {
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, "fn", name], {
    stdin: Buffer.from(JSON.stringify({ parameters })),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  const r = JSON.parse(p.stdout.toString()) as { answer?: unknown };
  return r.answer ?? [];
}

function assertNoSecretLeak(serialized: string, secrets: readonly string[]): void {
  for (const raw of secrets) {
    const s = raw.trim();
    if (s.length < 3) continue;
    if (serialized.includes(s)) {
      throw new Error("private_data_leak_in_effects_output");
    }
  }
}

const KNOWN_EFFECT_COMMANDS = new Set([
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

export function analyzeCallLog(
  world: World,
  calls: readonly CallLogLine[],
): { callsTwice: number; callsUnknown: number; doneByCommand: Record<string, number> } {
  const doneByCommand: Record<string, number> = {};
  const seenKeys = new Map<string, number>();
  let callsUnknown = 0;
  for (const d of world.done) {
    doneByCommand[d.command] = (doneByCommand[d.command] ?? 0) + 1;
    if (!KNOWN_EFFECT_COMMANDS.has(d.command)) callsUnknown++;
    const k = `${d.command}|${d.plan}`;
    seenKeys.set(k, (seenKeys.get(k) ?? 0) + 1);
  }
  let callsTwice = 0;
  for (const n of seenKeys.values()) if (n > 1) callsTwice += n - 1;
  // Also count duplicate approve_sha effect calls in the call log (excluding retries that never began/failed before taking effect).
  const approveCounts = new Map<string, number>();
  for (const c of calls) {
    if (!c.is_effect) continue;
    if (!KNOWN_EFFECT_COMMANDS.has(c.command)) callsUnknown++;
    const k = `${c.command}|${c.approve_sha}`;
    approveCounts.set(k, (approveCounts.get(k) ?? 0) + 1);
  }
  // If an effect was called with the same approve_sha more than once AND succeeded/exited 0 more than once, count as twice.
  const okApproveCounts = new Map<string, number>();
  for (const c of calls) {
    if (!c.is_effect || c.exit !== 0) continue;
    const k = `${c.command}|${c.approve_sha}`;
    okApproveCounts.set(k, (okApproveCounts.get(k) ?? 0) + 1);
  }
  for (const n of okApproveCounts.values()) if (n > 1) callsTwice = Math.max(callsTwice, n - 1);
  return { callsTwice, callsUnknown, doneByCommand };
}

export async function runEffects(o: { out: string }): Promise<number> {
  return await runEffectsWith({ out: o.out });
}

export async function runEffectsWith(o: EffectsOptions): Promise<number> {
  const eveningStartMs = performance.now();
  let waitingMs = 0;
  const out = resolve(o.out);
  const targetDay = o.day ?? seoulToday();
  const deltaDays = dayDelta(targetDay);
  const shiftedNext = shiftDay(NEXT_LESSON, deltaDays);
  const shiftedClosed = shiftDay(CLOSED_DAY, deltaDays);
  const effectTimeoutMs = o.effectTimeoutMs ?? 95_000;
  const patience = o.effectTimeoutMs === undefined ? PATIENCE : 1;

  const secretTokens = [
    LOGIN,
    ORIGIN,
    ...PUPIL_LIST.flatMap((p) => [p.name, p.key, p.lms]),
    "Lyra",
    "900000000007",
    "Prime factors",
    "Common divisors",
    "Linear equations",
    "Likes puzzles",
    "Shorter homework",
  ];

  const engine: "sqlite" | "postgresql" = process.env["GANG_A_PG_SOCKET"]?.trim() ? "postgresql" : "sqlite";
  const lines: { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: "sqlite" | "postgresql" }[] = [];
  const emit = (name: string, value: unknown, limit: unknown, ok: boolean | null): void => {
    const line = { name, value: value as never, limit: limit as never, ok, engine };
    const text = JSON.stringify(line);
    assertNoSecretLeak(text, secretTokens);
    lines.push(line);
    if (o.eachLine) o.eachLine(line);
    else emitLine(line);
  };

  let house: HouseHandle | null = null;
  let allOk = true;
  const note = (name: string, value: unknown, limit: unknown, ok: boolean | null): void => {
    if (ok === false) allOk = false;
    emit(name, value, limit, ok);
  };

  try {
    const startOpts = {
      out,
      day: targetDay,
      origin: ORIGIN,
      logins: { [LOGIN]: TEACHER },
      effects: "on" as const,
      ...(o.guards ? { guards: o.guards } : {}),
      ...(o.testThrowAfterStart ? { testThrowAfterStart: true } : {}),
    };
    house = await startHouse(startOpts);
  } catch (e) {
    if (e instanceof GuardError) {
      emit("guard", e.code, "ok", false);
      return 2;
    }
    emit("start", e instanceof Error ? e.message.slice(0, 80) : "start_failed", "ok", false);
    return 1;
  }

  const onSig = (): void => {
    if (house) void house.stop().finally(() => process.exit(130));
    else process.exit(130);
  };
  process.once("SIGTERM", onSig);
  process.once("SIGINT", onSig);

  const pressSamples: PressTimeSample[] = [];
  const slowAlone: { tap: string; ms: number }[] = [];
  const slowDraft: { tap: string; ms: number }[] = [];
  let plannedRefusedTotal = 0;
  let plannedRefusedMatched = 0;
  let sigkillRecovered = false;
  let sigkillTested = false;
  const wrong: string[] = [];

  try {
    const h = house;
    const ask = (path: string, body?: unknown): Promise<Response> =>
      fetch(`http://gang-a${path}`, {
        unix: h.socket,
        method: body === undefined ? "GET" : "POST",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      } as RequestInit);

    const fetchBoard = async (part: 1 | 2): Promise<Board> =>
      (await (await ask(`/api/board?day=${targetDay}&part=${part}`)).json()) as Board;

    const boardRevisions = async (): Promise<Map<string, string>> => {
      const map = new Map<string, string>();
      const [b1, b2] = await Promise.all([fetchBoard(1), fetchBoard(2)]);
      for (const r of [...b1.rows, ...b2.rows]) {
        const type = Object.entries(BOARD_TYPE_TO_PART).find(([, p]) => p === r.part)?.[0];
        if (type) map.set(`${type}:${r.key}`, r.revision);
      }
      return map;
    };

    const recordPressTime = (tap: string, kind: string, ms: number, duringDraft: boolean): void => {
      pressSamples.push({ kind, ms, duringDraft });
      if (duringDraft) {
        slowDraft.push({ tap, ms });
      } else {
        slowAlone.push({ tap, ms });
      }
    };

    const getRevision = async (id: string, boardMap?: Map<string, string>): Promise<string> => {
      if (boardMap?.has(id)) return boardMap.get(id)!;
      const [t, k] = splitRef(id);
      const o = ontGet(h.ont, h.storeDir, t, k);
      return o?.revision ?? "";
    };

    const utcNow = (): string => `${new Date().toISOString().slice(0, 19)}Z`;

    const sendPress = async (
      raw: Record<string, unknown>,
      sees: readonly string[] = [],
      customRev?: (id: string) => Promise<string>,
      duringDraft = false,
    ): Promise<PressAnswer> => {
      const revFn = customRev ?? (async (id: string) => getRevision(id));
      const sawEntries: [string, string][] = [];
      for (const id of sees) sawEntries.push([id, await revFn(id)]);
      const parsed = pressSchema.parse({
        at: utcNow(),
        device: "pc",
        saw: Object.fromEntries(sawEntries),
        ...raw,
      });
      const t0 = performance.now();
      const resp = await ask("/api/press", parsed);
      const ans = (await resp.json()) as PressAnswer;
      recordPressTime(parsed.tap, parsed.do, performance.now() - t0, duringDraft);
      return ans;
    };

    const viewJob = async (
      kind: string,
      input: object,
      edits: object = {},
      size: "pc" | "phone" = "pc",
      again = false,
    ): Promise<JobAnswer> => {
      const end = Date.now() + 25_000 * patience;
      // As the page does (screen/job.ts): "read it again" is said once. Said with each ask it would begin a new reading each time.
      for (let first = true; Date.now() < end; first = false) {
        const r = await ask(`/api/job/${kind}`, { input, edits, size, ...(again && first ? { again: true } : {}) });
        const v = jobAnswer.parse(await r.json());
        if (v.code !== "reading") return v;
        await Bun.sleep(250);
      }
      throw new RehearsalRefusal("job_read_timeout", kind);
    };

    /**
     * An earlier save is held back by a busy account, and this view may find no kept answer of the LMS and ask anew. Then drafts pass for this
     * one view, while save drafts (`--out=`) and `apply` stay shut: the held save cannot run or see `plan_differs` meanwhile.
     */
    const viewWhileHeld = async (input: object, edits: object): Promise<JobAnswer> => {
      const v = await viewJob("daily_record", input, edits);
      if (v.code !== "owner_account_busy" || !readFileSync(join(h.fakeDir, "mode"), "utf8").includes("dailyrecord draft=busy")) return v;
      h.setMode("draft-for-save=busy,dailyrecord apply=busy");
      try { return await viewJob("daily_record", input, edits); } finally { h.setMode("dailyrecord draft=busy,dailyrecord apply=busy"); }
    };

    const viewRecordToSave = async (
      tap: string,
      input: { student: string; lms: string; day: string; first_day: boolean },
      edits: object = {},
    ): Promise<JobAnswer> => {
      const v = await viewWhileHeld(input, edits);
      const fill = fillOf(filledIn(v), tap, input.student, input.day);
      if (!fill) return v;
      const kept = await sendPress(
        fill as unknown as Record<string, unknown>,
        [`lesson_record:${recordKey(input.student, input.day)}`],
        undefined,
        true,
      );
      if (kept.is !== "kept") {
        throw new RehearsalRefusal("record_fill_failed", `${tap}:${kept.is}:${safeAnswerCode("code" in kept ? kept.code : "")}`);
      }
      return await viewWhileHeld(input, edits);
    };

    const effectObj = (tap: string) => {
      const raw = ontGet(h.ont, h.storeDir, "effect", effectKey(tap));
      if (!raw) return null;
      return effectFromStore(effectKey(tap), raw.props);
    };

    const waitEffect = async (
      tap: string,
      pred: (e: ReturnType<typeof effectFromStore>) => boolean,
      label: string,
      timeoutMs = effectTimeoutMs,
    ): Promise<ReturnType<typeof effectFromStore> | null> => {
      const end = Date.now() + timeoutMs * patience;
      while (Date.now() < end) {
        const e = effectObj(tap);
        if (e && pred(e)) return e;
        await Bun.sleep(80);
      }
      void label;
      return effectObj(tap);
    };

    const countCalls = (command: string, exit?: number): number =>
      readCallLog(h.callLog).filter((c) => c.command === command && (exit === undefined || c.exit === exit)).length;

    const waitForCall = async (
      pred: (calls: readonly CallLogLine[]) => boolean,
      timeoutMs = 25_000,
    ): Promise<boolean> => {
      const end = Date.now() + timeoutMs * patience;
      while (Date.now() < end) {
        if (pred(readCallLog(h.callLog))) return true;
        await Bun.sleep(40);
      }
      return pred(readCallLog(h.callLog));
    };

    const waitEffectChecked = async (
      tap: string,
      pred: (e: ReturnType<typeof effectFromStore>) => boolean,
      label: string,
      timeoutMs = effectTimeoutMs,
    ): Promise<ReturnType<typeof effectFromStore> | null> => {
      const e = await waitEffect(tap, pred, label, timeoutMs);
      if (!e || !pred(e)) wrong.push(`wait_timeout:${label}:${e?.state ?? "missing"}`);
      return e;
    };

    // Stop the runner before mutating `world.json` so `house-fake-ops.ts` cannot overwrite our change.
    const updateWorldStopped = async (fn: (w: World) => void, restart = true): Promise<void> => {
      await h.stopRunner("SIGTERM");
      updateWorld(h.worldFile, fn);
      if (restart) await h.startRunner();
    };

    // Place the tiny PNG for `tap-photo-1` (`keep_photo` checks file existence).
    const photoDigest = "4".repeat(64);
    const pPath = photoPath(join(h.stateDir, "photos"), photoDigest);
    mkdirSync(join(h.stateDir, "photos", photoDigest.slice(0, 2)), { recursive: true, mode: 0o700 });
    writeFileSync(pPath, TINY_PNG, { mode: 0o600 });

    // Place an invented clinic PDF in runner files if needed later.
    const pdfDir = join(h.out, "pdfs");
    mkdirSync(pdfDir, { recursive: true, mode: 0o700 });
    const fakePdf = inventedPdf(pdfDir, "clinic.pdf", 2);
    mkdirSync(join(h.runnerStateDir, "files"), { recursive: true, mode: 0o700 });
    cpSync(join(pdfDir, fakePdf.name), join(h.runnerStateDir, "files", fakePdf.sha256));

    // Optional hang test mode: hang `dailyrecord apply` and run just `tap-save-rigel`.
    if (o.hangCommand) {
      writeFileSync(join(h.fakeDir, `hang-${o.hangCommand.sub}`), String(o.hangCommand.seconds), { mode: 0o600 });
    }

    // Fast path for targeted fault tests (hanging effect, duplicate call injection).
    if (o.quickMode) {
      const open = await sendPress({ do: "name_first", tap: "tap-first-record", kind: "daily_record", subject: PUPILS.rigel.key });
      if (open.is !== "kept") wrong.push("tap-first-record");
      await sendPress({ do: "write_record", tap: "tap-rec-rigel", student: PUPILS.rigel.key, day: targetDay, text: { progress: "Common divisors, step 1", homework: `- until ${shiftedNext}: step 2`, lesson_memo: "", attendance: "Y" } });
      const v = await viewRecordToSave("tap-save-rigel", { student: PUPILS.rigel.key, lms: PUPILS.rigel.lms, day: targetDay, first_day: false });
      if (!v.press) throw jobNoPress("tap-save-rigel", v.code);
      const saved = await sendPress({ ...v.press, tap: "tap-save-rigel", pages_shown: v.view.pages.length, saw: v.saw, decided: { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } }, [], undefined, true);
      if (saved.is !== "kept") wrong.push("tap-save-rigel");
      const eff = await waitEffect("tap-save-rigel", (e) => ENDED_STATES.has(e.state), "tap-save-rigel", effectTimeoutMs);
      const notEnded = eff && ENDED_STATES.has(eff.state) ? 0 : 1;
      const wantEnd = o.plantWrongEnding ? "refused" : "confirmed";
      if (eff && ENDED_STATES.has(eff.state) && eff.state !== wantEnd) {
        wrong.push(`wrong_end:tap-save-rigel:${eff.state}!=${wantEnd}`);
      }
      if (o.injectDuplicateCall) {
        await updateWorldStopped((w) => {
          if (w.done.length > 0) {
            w.done.push({ ...w.done[0]! });
          } else {
            const planted = { command: "dailyrecord apply", plan: "a".repeat(64), subject: PUPILS.rigel.lms, day: targetDay };
            w.done.push(planted, { ...planted });
          }
        }, false);
      }
      const { callsTwice, callsUnknown } = analyzeCallLog(readWorld(h.worldFile), readCallLog(h.callLog));
      note("effects_not_ended", notEnded, 0, notEnded === 0);
      note("calls_twice", callsTwice, 0, callsTwice === 0);
      note("calls_unknown", callsUnknown, 0, callsUnknown === 0);
      note("effects_confirmed.daily_record", eff?.state === "confirmed" ? 1 : 0, 1, eff?.state === "confirmed");
      if (wrong.length > 0) note("mismatches", wrong.length, 0, false);
      return allOk && wrong.length === 0 ? 0 : 1;
    }

    // ---- Full invented day over real HTTP + real runner -----------------------------------------------
    const morning = await boardRevisions();
    const after = new Map<string, string>();
    const shiftedDaySteps = shiftData(DAY, deltaDays) as readonly DayStep[];

    // Check unbuilt jobs dynamically from `contract/job/unbuilt.ts` (`UNBUILT` / `isUnbuilt`).
    const { expectedByKind, allKinds } = collectDayEffectKinds();
    const missingByKind = unbuiltEffectsForKinds(allKinds);
    note("unbuilt_in_release", [...UNBUILT], null, null);
    note("jobs_not_built", missingByKind, 0, Object.keys(missingByKind).length === 0);

    // Track taps we already drove via special multi-step real-runner flows.
    const SKIP_TAPS = new Set([
      "tap-yes-altair", // Real clock cannot wait 11 minutes inside 120s.
      "tap-stray-1",    // Optional stray note from synthetic journal line in day.ts.
    ]);

    let runnerHeld = false;
    let storeBackupDir = "";
    let restoreAborted = false;
    const pg = readPgBackend(h.storeDir);
    const holdRunner = async (): Promise<void> => {
      if (runnerHeld) return;
      await h.stopRunner("SIGTERM");
      runnerHeld = true;
    };
    const releaseRunner = async (): Promise<void> => {
      if (!runnerHeld) return;
      await h.startRunner();
      runnerHeld = false;
    };

    const watchServiceEffect = async (
      tap: string,
      wantState: string,
      timeoutMs = 25_000,
    ): Promise<() => Promise<boolean>> => {
      const id = effectKey(tap);
      const ctrl = new AbortController();
      const resp = await fetch(`http://gang-a/api/events?day=${targetDay}&part=1`, {
        unix: h.socket,
        signal: ctrl.signal,
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
      } as RequestInit);
      const reader = resp.body?.getReader();
      if (!reader) {
        ctrl.abort();
        return async () => false;
      }
      const decoder = new TextDecoder();
      let buf = "";
      const done = (async (): Promise<boolean> => {
        const timer = setTimeout(() => ctrl.abort(), timeoutMs * patience);
        try {
          while (true) {
            const { value, done: eof } = await reader.read();
            if (eof) return false;
            buf += decoder.decode(value, { stream: true });
            let sep = buf.indexOf("\n\n");
            while (sep >= 0) {
              const block = buf.slice(0, sep);
              buf = buf.slice(sep + 2);
              sep = buf.indexOf("\n\n");
              for (const line of block.split("\n")) {
                if (!line.startsWith("data: ")) continue;
                try {
                  const ev = JSON.parse(line.slice(6)) as { is?: string; line?: { effect?: string; state?: string } };
                  if (ev.is === "effect" && ev.line?.effect === id && ev.line.state === wantState) return true;
                } catch {
                  // Ignore malformed SSE frame.
                }
              }
            }
          }
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
          ctrl.abort();
          try { await reader.cancel(); } catch { /* already closed */ }
        }
      })();
      return () => done;
    };

    const drawAndPress = async (step: TeacherStep, beforeSend?: () => void): Promise<PressAnswer> => {
      const p = step.press as Record<string, unknown> & { tap: string; device: "pc" | "phone"; kind: EffectKind; subject: string; day: string; thing?: string; recipient: string; content: Record<string, unknown> };
      const whoName = (Object.keys(PUPILS) as (keyof typeof PUPILS)[]).find((n) => PUPILS[n].key === p.subject);
      const lms = whoName ? PUPILS[whoName].lms : "";
      let jobKind: string = p.kind;
      let input: object;
      let edits: object = {};

      if (p.kind === "daily_record") {
        input = { student: p.subject, lms, day: p.day, first_day: false };
        if (p.subject === PUPILS.mira.key) edits = { not_told: [decisionKey("tap-mira-2")] };
      } else if (p.kind === "study_report") {
        input = { student: p.subject, lms, day: p.day, sittings: [] };
        edits = { total: String(p.content["total"] ?? "A") };
      } else if (p.kind === "alimtalk") {
        input = { student: p.subject, lms, day: p.day, sittings: [] };
      } else if (p.kind === "clinic") {
        input = { student: p.subject, lms, day: p.day, paper: p.thing };
        edits = { make: p.content };
      } else if (p.kind === "print") {
        // Use the synthetic printer ID returned by fake `edu-ops print printers` so `runner.addresses` stays empty.
        // Without poppler (`pdfseparate`/`pdfunite`), `rest_of` cannot split PDFs; print the full 1-sheet clinic.
        input = { subject: p.subject, student: p.subject, day: p.day, thing: p.thing, paper: p.thing, papers: p["papers"] };
        edits = { printer: "p-0a1b2c3d" };
      } else if (p.kind === "cism") {
        input = { teacher: TEACHER, week: p.day };
        edits = { texts: {} };
      } else {
        throw new Error(`unsupported_effect_kind:${p.kind}`);
      }

      const againRead = p.tap === "tap-msg-altair";
      let v = p.kind === "daily_record"
        ? await viewRecordToSave(p.tap, input as { student: string; lms: string; day: string; first_day: boolean }, edits)
        : await viewJob(jobKind, input, edits, p.device, againRead);
      if (p.kind === "print") {
        const already = (v.beside?.["already"] as { print?: unknown } | undefined)?.print;
        if (typeof already === "string" && already !== "") {
          v = await viewJob(jobKind, input, { ...edits, again: already }, p.device);
        }
      }
      if (!v.press) throw jobNoPress(p.tap, v.code);
      beforeSend?.();
      const decided = p.do === "approve_text"
        ? (p["decided"] ?? { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false })
        : undefined;
      return await sendPress(
        {
          ...v.press,
          tap: p.tap,
          device: p.device,
          pages_shown: v.view.pages.length,
          saw: v.saw,
          ...(decided ? { decided } : {}),
          ...(p["replaces"] ? { replaces: p["replaces"] } : {}),
        },
        [],
        undefined,
        true,
      );
    };

    const getStepRev = (step: TeacherStep) => async (id: string): Promise<string> => {
      if (typeof step.old === "string") return after.get(`${step.old} ${id}`) ?? "";
      if (step.old === true) return morning.get(id) ?? "";
      return await getRevision(id);
    };

    // Helper to settle `tap-save-mira-2` once runner marks `askHim`, clear told attempt, and keep runner clean.
    let mira2Settled = false;
    const settleMira2 = async (): Promise<void> => {
      if (mira2Settled) return;
      mira2Settled = true;
      // Restart runner so it reconciles the uncertain effect immediately rather than waiting out the idle backoff.
      await h.restartRunner("SIGTERM");
      await waitEffectChecked("tap-save-mira-2", (e) => e.state === "uncertain" && e.askHim, "tap-save-mira-2 askHim", 20_000);
      const wAns = await sendPress({ do: "his_word", tap: "tap-word-mira-2", effect: effectKey("tap-save-mira-2"), happened: false });
      if (wAns.is !== "kept") wrong.push("tap-word-mira-2");
      await waitEffectChecked("tap-save-mira-2", (e) => e.state === "refused", "tap-save-mira-2 refused", 25_000);
      // Wait for runner to actually call `dailyrecord reconcile --resolve` and populate `a.told` before clearing (day.test.ts:108).
      const toldEnd = Date.now() + 20_000 * patience;
      let toldSeen = false;
      while (Date.now() < toldEnd) {
        const w = readWorld(h.worldFile);
        if (w.attempts.some((a) => a.command === "dailyrecord apply" && Object.keys(a.told).length > 0)) {
          toldSeen = true;
          break;
        }
        await Bun.sleep(100);
      }
      if (!toldSeen) wrong.push("told_not_seen:tap-save-mira-2");
      await updateWorldStopped((w) => {
        w.attempts = w.attempts.filter((a) => !(a.command === "dailyrecord apply" && a.took === "none" && !a.settled));
      });
    };
    const sentCache = new Map<string, Press>();
    const playStep = async (step: TeacherStep): Promise<PressAnswer> => {
      const tap = step.press.tap;
      const cached = sentCache.get(tap);
      if (cached) {
        const t0 = performance.now();
        const ans = (await (await ask("/api/press", cached)).json()) as PressAnswer;
        recordPressTime(tap, cached.do, performance.now() - t0, false);
        return ans;
      }

      if (step.gives.is === "kept" && (step.press.do === "approve_text" || step.press.do === "request_effect")) {
        const holdDraftBusy = tap === "tap-save-vega-1" || tap === "tap-save-mira-1";
        return await drawAndPress(step, holdDraftBusy ? () => h.setMode("dailyrecord draft=busy") : undefined);
      }

      // Build press payload for non-effect presses and planned refusal/question presses.
      const sees = [...step.sees, ...writesOver(step.press as Press, TEACHER)];
      const revFn = getStepRev(step);
      const sawEntries: [string, string][] = [];
      for (const id of sees) sawEntries.push([id, await revFn(id)]);
      const raw: Record<string, unknown> = { ...(step.press as object), at: utcNow(), saw: Object.fromEntries(sawEntries) };
      let duringDraft = false;
      const applyView = (v: JobAnswer, opts: { decisions?: "merge" | "replace" | "keep"; sittings?: "replace" | "keep" } = {}): void => {
        if (v.code === "owner_account_busy" || v.code === "not_known_yet" || v.code === "reading") {
          throw jobNoPress(tap, v.code);
        }
        if (!v.press) return;
        duringDraft = true;
        raw["digest"] = v.digest;
        raw["base"] = v.base;
        raw["content"] = v.content;
        raw["pages_shown"] = v.view.pages.length;
        raw["saw"] = v.saw;
        const vp = v.press as Record<string, unknown>;
        if (opts.decisions === "replace" && Array.isArray(vp["decisions"])) {
          raw["decisions"] = vp["decisions"];
        } else if (opts.decisions === "merge" && Array.isArray(vp["decisions"])) {
          const prev = Array.isArray(raw["decisions"]) ? (raw["decisions"] as string[]) : [];
          raw["decisions"] = [...new Set([...prev, ...(vp["decisions"] as string[])])];
        }
        if (opts.sittings === "replace" && Array.isArray(vp["sittings"])) {
          raw["sittings"] = vp["sittings"];
        }
      };
      if (raw["do"] === "approve_text" || raw["do"] === "request_effect") {
        raw["pages_shown"] ??= 1;
        raw["digest"] = approvalDigest({ ...(raw as unknown as Parameters<typeof approvalDigest>[0]), thing: raw["do"] === "approve_text" ? "" : String(raw["thing"] ?? "") });
        // Open the real view so `allowed()` checks the draft and planned refusals are reached for their own reason.
        if (tap === "tap-mira-3" || tap === "tap-mira-3b" || tap === "tap-mira-3c") {
          const v = await viewRecordToSave(tap, { student: PUPILS.mira.key, lms: PUPILS.mira.lms, day: targetDay, first_day: false }, tap === "tap-mira-3c" ? { not_told: [decisionKey("tap-mira-2")] } : {});
          applyView(v, { decisions: "keep", sittings: "keep" });
        } else if (tap === "tap-mira-3d") {
          // Keep `Views` empty after restart while matching the draft-filled record in the store
          // so `from-press.ts:465` passes and `allowed()` reaches `draft_missing`.
          raw["content"] = recordContent(ontGet(h.ont, h.storeDir, "lesson_record", recordKey(PUPILS.mira.key, targetDay))?.props ?? {});
          raw["digest"] = approvalDigest({ ...(raw as unknown as Parameters<typeof approvalDigest>[0]), thing: "" });
        } else if (tap === "tap-save-mira-3") {
          const v = await viewRecordToSave(tap, { student: PUPILS.mira.key, lms: PUPILS.mira.lms, day: targetDay, first_day: false }, { not_told: [decisionKey("tap-mira-2")] });
          applyView(v, { decisions: "merge", sittings: "keep" });
        } else if (tap === "tap-rigel-4") {
          const v = await viewRecordToSave(tap, { student: PUPILS.rigel.key, lms: PUPILS.rigel.lms, day: targetDay, first_day: false });
          applyView(v, { decisions: "merge", sittings: "keep" });
        } else if (tap === "tap-save-vega-2") {
          // While `tap-save-vega-1` is held queued, allow view drafts (no `--out=`) only;
          // save drafts (`--out=`) and `dailyrecord apply` stay busy so the runner cannot commit `tap-save-vega-1` or refuse it with `plan_differs`.
          const draftOkBefore = countCalls("dailyrecord draft", 0);
          const applyBefore = countCalls("dailyrecord apply");
          const applyBusyBefore = countCalls("dailyrecord apply", 3);
          const draftBusyBefore = countCalls("dailyrecord draft", 3);
          h.setMode("draft-for-save=busy,dailyrecord apply=busy");
          let v: JobAnswer;
          try {
            v = await viewRecordToSave(tap, { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: targetDay, first_day: false });
          } finally {
            h.setMode("dailyrecord draft=busy,dailyrecord apply=busy");
          }
          if (!v.press) throw jobNoPress(tap, v.code);
          const extraDraft = countCalls("dailyrecord draft", 0) - draftOkBefore - 1;
          const applyRan = countCalls("dailyrecord apply") > applyBefore;
          if (extraDraft > 0 || applyRan || effectObj("tap-save-vega-1")?.state !== "queued") {
            const settled = await waitForCall(
              (calls) =>
                calls.filter((c) => c.command === "dailyrecord apply" && c.exit === 3).length > applyBusyBefore ||
                calls.filter((c) => c.command === "dailyrecord draft" && c.exit === 3).length > draftBusyBefore,
              25_000,
            );
            if (!settled) wrong.push("vega1_not_settled_after_vega2_view");
            await waitEffectChecked("tap-save-vega-1", (e) => e.state === "queued", "tap-save-vega-1 queued", 25_000);
          }
          applyView(v, { decisions: "merge", sittings: "keep" });
        } else if (tap === "tap-print-2") {
          const v = await viewJob("print", { subject: raw["subject"], student: raw["student"], day: raw["day"], thing: raw["thing"], paper: raw["thing"], papers: raw["papers"] }, { printer: "p-0a1b2c3d" });
          applyView(v);
          if (v.press) {
            const vp = v.press as Record<string, unknown>;
            raw["recipient"] = vp["recipient"];
            raw["sheets_total"] = vp["sheets_total"];
            raw["papers"] = vp["papers"];
          }
        } else if (tap === "tap-report-altair-0") {
          const v = await viewJob("study_report", { student: PUPILS.altair.key, lms: PUPILS.altair.lms, day: targetDay, sittings: [] }, { total: "B" });
          applyView(v, { decisions: "merge", sittings: "replace" });
        }
      }
      if (tap === "tap-there-1") {
        const v = await viewJob("daily_record", { student: PUPILS.mira.key, lms: PUPILS.mira.lms, day: shiftedNext, first_day: false });
        duringDraft = true;
        raw["digest"] = v.base;
      }
      if (tap === "tap-see-restore" || step.press.do === "see_restore") {
        const restores = ontFn(h.ont, h.storeDir, "sql_restores", {}) as { key: string; revision?: string }[];
        if (restores.length > 0) {
          const rKey = restores[0]!.key;
          raw["restore"] = rKey;
          const rev = restores[0]!.revision || (ontGet(h.ont, h.storeDir, "store_restore", rKey)?.revision ?? "");
          raw["saw"] = { [`store_restore:${rKey}`]: rev };
        }
      }
      if (tap === "tap-count-0" || tap === "tap-count-1") {
        // With `tap-print-1` at 1 total sheet, count 0 sheets so nothing is falsely marked printed.
        raw["sheets"] = 0;
      }
      const parsed = pressSchema.parse(raw);
      sentCache.set(tap, parsed);
      const t0 = performance.now();
      const ans = (await (await ask("/api/press", parsed)).json()) as PressAnswer;
      recordPressTime(tap, parsed.do, performance.now() - t0, duringDraft);
      return ans;
    };

    if (o.clinicMode) {
      const wanted = ["tap-clinic-mira", "tap-first-clinic", "tap-make-mira"] as const;
      const steps = wanted
        .map((t) => shiftedDaySteps.find((s): s is TeacherStep => s.by === "teacher" && s.press.tap === t))
        .filter((s): s is TeacherStep => s !== undefined);
      for (const s of steps) {
        const ans = await playStep(s);
        if (ans.is !== "kept") {
          wrong.push(`press_${s.press.tap}:${ans.is}:${"code" in ans ? ans.code : ""}`);
          break;
        }
      }
      const eff = wrong.length === 0
        ? await waitEffect("tap-make-mira", (e) => ENDED_STATES.has(e.state), "tap-make-mira", effectTimeoutMs)
        : null;
      const notEnded = eff && ENDED_STATES.has(eff.state) ? 0 : 1;
      const { callsTwice, callsUnknown } = analyzeCallLog(readWorld(h.worldFile), readCallLog(h.callLog));
      note("effects_not_ended", notEnded, 0, notEnded === 0);
      note("calls_twice", callsTwice, 0, callsTwice === 0);
      note("calls_unknown", callsUnknown, 0, callsUnknown === 0);
      note("effects_confirmed.clinic", eff?.state === "confirmed" ? 1 : 0, 1, eff?.state === "confirmed");
      if (wrong.length > 0) {
        note("mismatches", wrong.length, 0, false);
        if (process.env["GA_DIAG"]) process.stderr.write(`DIAG wrong: ${wrong.join(", ")}\n`);
      }
      if (process.env["GA_DIAG"]) {
        const calls = readCallLog(h.callLog).map((c) => `${c.command}:${c.exit}`).join(", ");
        process.stderr.write(`DIAG clinic: state=${eff?.state ?? "missing"} reason=${eff?.reason ?? ""} held=${eff?.held ?? false} askHim=${eff?.askHim ?? false} calls=[${calls}]\n`);
      }
      return allOk && wrong.length === 0 ? 0 : 1;
    }

    // Overlap the two 60s contract waits (`PRINTER_RESTS_MS` for `tap-print-1`, `cancelSeconds` for `tap-msg-vega-2`).
    // Because `alimtalk` holds the `lms` resource during its 60s cancel window, run `tap-save-spica-*` and `tap-cism-2`
    // before `tap-msg-vega-2`, then let `tap-print-1` and `tap-msg-vega-2` wait side by side, then run the restore scenario.
    const DEFER_PRINT = new Set(["tap-count-1", "tap-print-3", "tap-mark-1", "tap-open-print", "tap-mark-2"]);
    const DEFER_MSG_START = new Set(["tap-msg-vega-2"]);
    const DEFER_MSG_END = new Set(["tap-cancel-2", "tap-open-message"]);
    // A whole week is pressed within minutes of one real day, and a homework check counts to the day of its tap: Vega's next lesson pressed
    // while `tap-msg-vega-2` still waits would be a check of the day that the message tells of, and rightly stop it (`decision_changed`).
    const DEFER_NEXT_LESSON = new Set(["tap-absent-1", "tap-absent-2", "tap-hw-after"]);
    const DEFER_RESTORE = new Set([
      "tap-report-altair", "tap-msg-altair", "tap-print-4", "tap-make-rigel",
      "tap-word-2", "tap-report-altair-0", "tap-restore-1", "tap-report-altair-2", "tap-leave-1",
    ]);
    const deferredPrint: TeacherStep[] = [];
    const deferredMsgStart: TeacherStep[] = [];
    const deferredMsgEnd: TeacherStep[] = [];
    const deferredNextLesson: TeacherStep[] = [];
    const deferredRestore: TeacherStep[] = [];
    let print1UncertainAt = 0;

    const runStep = async (rawStep: TeacherStep): Promise<void> => {
      const tap = rawStep.press.tap;
      if (process.env["GA_DIAG"] && (rawStep.press.do === "approve_text" || rawStep.press.do === "request_effect" || rawStep.press.do === "his_word" || rawStep.press.do === "see_restore" || rawStep.press.do === "count_sheets" || rawStep.press.do === "cancel")) {
        process.stderr.write(`[${Math.round(process.uptime())}s] ${tap}\n`);
      }

      // ---- Pre-press setup for multi-step real-runner scenarios ----------------------------------------
      if (tap === "tap-mira-3d") {
        // Restart service so its in-memory Views cache (service/views.ts:3) no longer holds the draft.
        await h.stopService("SIGTERM");
        await h.startService("here");
      }
      if (tap === "tap-start-rule") {
        // `service/service.ts:104` runs `rules.after(p)` asynchronously after `tap-outcome-2` responds.
        const end = Date.now() + 10_000;
        let stopped = false;
        while (Date.now() < end) {
          if (ontGet(h.ont, h.storeDir, "proposing_rule", "done_all_solved")?.props["state"] === "stopped") {
            stopped = true;
            break;
          }
          await Bun.sleep(50);
        }
        if (!stopped) wrong.push("rule_not_stopped:done_all_solved");
      }
      if (tap === "tap-there-1") {
        await updateWorldStopped((w) => {
          w.rows[`${PUPILS.mira.lms}|${shiftedNext}`] = { progress: "Written in the office" };
        });
      }
      let draftBusyBefore = 0;
      if (tap === "tap-save-vega-1" || tap === "tap-save-mira-1") {
        draftBusyBefore = countCalls("dailyrecord draft", 3);
      }
      if (tap === "tap-save-mira-4") {
        await settleMira2();
      }
      if (tap === "tap-save-mira-2") h.setMode("dailyrecord apply=die_before");
      if (tap === "tap-save-deneb") {
        writeFileSync(join(h.fakeDir, "slow-apply"), "2", { mode: 0o600 });
      }
      if (tap === "tap-print-1") {
        h.setMode("print apply=unverified");
        await updateWorldStopped((w) => { w.printer = { still: 1000 }; });
      }
      if (tap === "tap-cism-2") h.setMode("cism save=unverified_absent");
      if (tap === "tap-make-rigel") {
        // Keep runner alive to answer viewJob reads, while busy modes prevent sending any of the 4 effects yet.
        h.setMode("studyreport save=busy,print apply=busy,clinic save=busy");
      }
      if (tap === "tap-report-altair") {
        // Keep runner alive to answer viewJob reads.
      }
      if (tap === "tap-msg-altair") {
        // Same as day.test.ts:95: temporarily mark altair's report present so the alimtalk view can be drafted.
        await updateWorldStopped((w) => {
          const row = w.rows[`${PUPILS.altair.lms}|${targetDay}`] ?? { progress: "Linear equations, step 1", attendance: "Y" };
          w.reports[`${PUPILS.altair.lms}|${targetDay}`] = reportForm(PUPILS.altair.lms, row, "B", {}, targetDay);
        });
      }
      if (tap === "tap-report-altair-2") {
        await releaseRunner();
      }

      let waitVegaReportSeen: (() => Promise<boolean>) | null = null;
      if (tap === "tap-report-vega") {
        // Watch SSE before pressing so we wait until `service/effects.ts:80-81` observes `confirmed`
        // and runs `jobs.changed(e)` -> `answers.empty(vega)` before `tap-msg-vega-1` views `alimtalk`.
        waitVegaReportSeen = await watchServiceEffect("tap-report-vega", "confirmed", 25_000);
      }

      const ans = await playStep(rawStep);
      const wantCode = rawStep.gives.code;
      if (rawStep.gives.is === "refused" || rawStep.gives.is === "question") {
        plannedRefusedTotal++;
        if (ans.is === rawStep.gives.is && (wantCode === undefined || ("code" in ans && ans.code === wantCode))) {
          plannedRefusedMatched++;
        } else {
          wrong.push(`planned_${tap}:${ans.is}:${"code" in ans ? ans.code : ""}!=${rawStep.gives.is}:${wantCode ?? ""}`);
        }
      } else if (ans.is !== "kept") {
        wrong.push(`press_${tap}:${ans.is}:${"code" in ans ? ans.code : ""}`);
      }

      // Snapshot `after` revisions for any later step with `old: tap`.
      const neededLater = shiftedDaySteps.some((x) => x.by === "teacher" && x.old === tap);
      if (neededLater) {
        for (const x of shiftedDaySteps) {
          if (x.by === "teacher" && x.old === tap) {
            for (const id of x.sees) after.set(`${tap} ${id}`, await getRevision(id));
          }
        }
      }

      // ---- Post-press actions for real-runner scenarios -----------------------------------------------
      if ((tap === "tap-save-vega-1" || tap === "tap-save-mira-1") && ans.is === "kept") {
        // Wait until the runner actually hits `owner_account_busy` and leaves the effect queued.
        const sawBusy = await waitForCall(
          (calls) => calls.filter((c) => c.command === "dailyrecord draft" && c.exit === 3).length > draftBusyBefore,
          25_000,
        );
        if (!sawBusy) wrong.push(`draft_busy_not_seen:${tap}`);
        await waitEffectChecked(tap, (e) => e.state === "queued", `${tap} queued`, 25_000);
      }
      if (tap === "tap-save-rigel") {
        await waitEffectChecked("tap-save-rigel", (e) => e.state === "confirmed", "tap-save-rigel", 25_000);
      }
      if (tap === "tap-save-vega-3") {
        // Somebody typed into Vega's row before runner began tap-save-vega-3 -> dailyrecord_drift!
        await h.stopRunner("SIGTERM");
        updateWorld(h.worldFile, (w) => {
          w.rows[`${PUPILS.vega.lms}|${targetDay}`] = { progress: "Typed by hand" };
        });
        h.setMode("ok");
        await h.startRunner();
        await waitEffectChecked("tap-save-vega-3", (e) => e.state === "refused", "tap-save-vega-3", 25_000);
      }
      if (tap === "tap-msg-altair") {
        await updateWorldStopped((w) => {
          delete w.reports[`${PUPILS.altair.lms}|${targetDay}`];
        });
      }
      if (tap === "tap-save-vega-4") {
        // No serial wait needed here; checked in DAY_END sweep.
      }
      if (tap === "tap-mira-4") {
        // Decision behind tap-save-mira-1 changed while queued -> runner refuses with decision_changed!
        h.setMode("ok");
        await waitEffectChecked("tap-save-mira-1", (e) => e.state === "refused", "tap-save-mira-1", 25_000);
      }
      if (tap === "tap-save-mira-2") {
        // Wait only until `uncertain` (~2s), reset mode to ok right away so later effects aren't killed.
        await waitEffectChecked("tap-save-mira-2", (e) => e.state === "uncertain", "tap-save-mira-2 uncertain", 25_000);
        h.setMode("ok");
      }
      if (tap === "tap-save-mira-4") {
        // No serial wait needed here; checked in DAY_END sweep.
      }
      if (tap === "tap-save-deneb") {
        // SIGKILL the runner mid-call, then restart it (point 6).
        const endWait = Date.now() + 20_000;
        let sawInApply = false;
        while (Date.now() < endWait) {
          if (existsSync(join(h.fakeDir, "in-apply"))) {
            sawInApply = true;
            break;
          }
          await Bun.sleep(40);
        }
        if (!sawInApply) wrong.push("in_apply_not_seen:tap-save-deneb");
        sigkillTested = true;
        await h.stopRunner("SIGKILL");
        rmSync(join(h.fakeDir, "slow-apply"), { force: true });
        rmSync(join(h.fakeDir, "in-apply"), { force: true });
        await h.startRunner();
        const afterKill = await waitEffect("tap-save-deneb", (e) => e.state === "confirmed", "tap-save-deneb", 35_000);
        sigkillRecovered = afterKill?.state === "confirmed";
      }
      if (tap === "tap-save-altair") {
        // No serial wait needed here; checked in DAY_END sweep.
      }
      if (tap === "tap-make-mira") {
        await waitEffect("tap-make-mira", (e) => e.state === "confirmed", "tap-make-mira", 25_000);
      }
      if (tap === "tap-print-1") {
        await waitEffectChecked("tap-print-1", (e) => e.state === "uncertain", "tap-print-1 uncertain", 25_000);
        print1UncertainAt = Date.now();
        h.setMode("ok");
        await updateWorldStopped((w) => { w.printer = {}; });
      }
      if (tap === "tap-count-1") {
        await waitEffect("tap-print-1", (e) => e.state === "refused", "tap-print-1 refused", 20_000);
      }
      if (tap === "tap-print-3") {
        await waitEffect("tap-print-3", (e) => e.state === "confirmed", "tap-print-3", 25_000);
      }
      if (tap === "tap-report-vega") {
        await waitEffect("tap-report-vega", (e) => e.state === "confirmed", "tap-report-vega", 25_000);
        if (waitVegaReportSeen && !(await waitVegaReportSeen())) {
          wrong.push("service_effect_not_seen:tap-report-vega");
        }
      }
      if (tap === "tap-msg-vega-1") {
        await waitEffect("tap-msg-vega-1", (e) => e.state === "queued", "tap-msg-vega-1 queued", 10_000);
      }
      if (tap === "tap-cancel-1") {
        await waitEffect("tap-msg-vega-1", (e) => e.state === "cancelled", "tap-msg-vega-1 cancelled", 10_000);
      }
      if (tap === "tap-save-spica-1") {
        await waitEffect("tap-save-spica-1", (e) => e.state === "waiting", "tap-save-spica-1 waiting", 20_000);
      }
      if (tap === "tap-cism-2") {
        await waitEffectChecked("tap-cism-2", (e) => e.state === "uncertain", "tap-cism-2 uncertain", 25_000);
        h.setMode("ok");
      }
      if (tap === "tap-word-0") {
        await h.restartRunner("SIGTERM");
        await waitEffectChecked("tap-cism-2", (e) => e.state === "uncertain" && e.askHim, "tap-cism-2 askHim", 20_000);
      }
      if (tap === "tap-word-1") {
        await waitEffectChecked("tap-cism-2", (e) => e.state === "confirmed", "tap-cism-2 confirmed", 20_000);
        // Office puts Spica in the class on the LMS now; restart runner so it re-checks the row immediately instead of waiting 900s.
        await updateWorldStopped((w) => { w.no_row = []; });
        await waitEffectChecked("tap-save-spica-2", (e) => e.state === "confirmed", "tap-save-spica-2 confirmed", 20_000);
        // Now that no other `lms` effect waits ahead, start `tap-msg-vega-2`'s 60s window alongside `tap-print-1`.
        for (const s of deferredMsgStart.splice(0)) await runStep(s);
      }
      if (tap === "tap-print-4") {
        // All 4 restore-scenario effects are now queued (`tap-make-rigel` first).
        // Snapshot the store, run `tap-make-rigel` alone with `die_before`, add one lost press, and restore!
        if (pg && !pgToolReady()) {
          note("restore_scene", "not_run", "run", false);
          restoreAborted = true;
          return;
        }
        await holdRunner();
        storeBackupDir = join(h.out, "store-backup");
        await h.stopService("SIGTERM");
        rmSync(storeBackupDir, { recursive: true, force: true });
        cpSync(h.storeDir, storeBackupDir, { recursive: true });
        if (pg) {
          try {
            pgDumpSchema(pg, join(storeBackupDir, PG_DUMP_FILE));
          } catch {
            note("restore_scene", "not_run", "run", false);
            restoreAborted = true;
            return;
          }
        }
        chmodSync(storeBackupDir, 0o700);
        await h.startService("here");

        const lostAns = await sendPress({ do: "remind", tap: "tap-lost-after-backup", student: PUPILS.vega.key, text: "Lost note", kind: "follow_up", due: shiftedNext });
        if (lostAns.is !== "kept") wrong.push("tap-lost-after-backup");

        h.setMode("clinic save=die_before,print plan=busy,studyreport plan=busy,alimtalk plan=busy");
        await releaseRunner();
        await waitEffectChecked("tap-make-rigel", (e) => e.state === "uncertain", "tap-make-rigel uncertain", 20_000);
        h.setMode("ok");
        try {
          await h.restoreStoreFrom(storeBackupDir);
        } catch {
          note("restore_scene", "not_run", "run", false);
          restoreAborted = true;
          return;
        }
        const showRestore = () => {
          if (!process.env["GA_DIAG"]) return;
          for (const t of ["tap-report-altair", "tap-msg-altair", "tap-print-4", "tap-make-rigel"]) {
            const e = effectObj(t);
            process.stderr.write(`  [${Math.round(process.uptime())}s] ${t}: state=${e?.state} reason=${e?.reason} held=${e?.held} askHim=${e?.askHim} askWhy=${e?.askWhy}\n`);
          }
        };
        await waitEffect("tap-report-altair", (e) => e.state === "refused" && e.reason === "restored", "tap-report-altair restored", 15_000);
        await waitEffect("tap-msg-altair", (e) => e.state === "refused" && e.reason === "restored", "tap-msg-altair restored", 15_000);
        await waitEffect("tap-print-4", (e) => e.state === "refused" && e.reason === "restored", "tap-print-4 restored", 15_000);
        await waitEffect("tap-make-rigel", (e) => e.state === "uncertain" && e.askHim, "tap-make-rigel askHim", 15_000);
        showRestore();
      }
      if (tap === "tap-word-2") {
        await waitEffect("tap-make-rigel", (e) => e.state === "refused", "tap-make-rigel refused", 20_000);
      }
      if (tap === "tap-report-altair-2") {
        const res = await waitEffect("tap-report-altair-2", (e) => e.state === "confirmed", "tap-report-altair-2", 12_000);
        if (process.env["GA_DIAG"]) process.stderr.write(`  [${Math.round(process.uptime())}s] tap-report-altair-2: state=${res?.state} reason=${res?.reason} held=${res?.held} askHim=${res?.askHim}\n`);
      }
    };

    for (const rawStep of shiftedDaySteps) {
      if (rawStep.by !== "teacher") continue;
      const tap = rawStep.press.tap;
      if (SKIP_TAPS.has(tap)) continue;
      if (DEFER_PRINT.has(tap)) { deferredPrint.push(rawStep); continue; }
      if (DEFER_MSG_START.has(tap)) { deferredMsgStart.push(rawStep); continue; }
      if (DEFER_MSG_END.has(tap)) { deferredMsgEnd.push(rawStep); continue; }
      if (DEFER_NEXT_LESSON.has(tap)) { deferredNextLesson.push(rawStep); continue; }
      if (DEFER_RESTORE.has(tap)) { deferredRestore.push(rawStep); continue; }
      await runStep(rawStep);
    }

    // Wait out the shared 60s window for `tap-print-1` (PRINTER_RESTS_MS) and `tap-msg-vega-2` (cancelSeconds).
    if (print1UncertainAt > 0) {
      const waitMs = print1UncertainAt + 61_000 - Date.now();
      if (waitMs > 0) {
        const w0 = performance.now();
        await Bun.sleep(waitMs);
        waitingMs += performance.now() - w0;
      }
      await h.restartRunner("SIGTERM");
      await waitEffect("tap-print-1", (e) => e.state === "uncertain" && e.askHim, "tap-print-1 askHim", 20_000);
    }
    for (const s of deferredPrint) await runStep(s);

    const msg2WaitStart = performance.now();
    await waitEffect("tap-msg-vega-2", (e) => e.state === "confirmed", "tap-msg-vega-2", 75_000);
    waitingMs += performance.now() - msg2WaitStart;
    for (const s of deferredMsgEnd) await runStep(s);
    for (const s of deferredNextLesson) await runStep(s);

    // Queue `tap-make-rigel` ahead of the other three restore-scenario effects so it hits `die_before`
    // immediately without being blocked behind `studyreport plan=busy` on the shared `lms` resource.
    const restoreOrder = ["tap-make-rigel", "tap-report-altair", "tap-msg-altair", "tap-print-4"];
    const orderedRestore = [
      ...restoreOrder.map((t) => deferredRestore.find((s) => s.press.tap === t)).filter((s): s is TeacherStep => s !== undefined),
      ...deferredRestore.filter((s) => !restoreOrder.includes(s.press.tap)),
    ];
    for (const s of orderedRestore) {
      await runStep(s);
      if (restoreAborted) return 1;
    }

    // Ensure every effect in DAY_END reaches an end state. (Individual steps already waited for their effects.)
    let notEnded = 0;
    const confirmedByKind: Record<string, number> = {};
    const endWait = Date.now() + (o.effectTimeoutMs ? Math.min(o.effectTimeoutMs, 10_000) : 10_000);
    for (const [tap, wantEnd] of Object.entries(DAY_END)) {
      let e = effectObj(tap);
      while ((!e || !ENDED_STATES.has(e.state)) && Date.now() < endWait) {
        await Bun.sleep(100);
        e = effectObj(tap);
      }
      if (!e || !ENDED_STATES.has(e.state)) {
        notEnded++;
        wrong.push(`not_ended:${tap}:${e?.state ?? "missing"}`);
      } else {
        if (e.state !== wantEnd) wrong.push(`wrong_end:${tap}:${e.state}!=${wantEnd}${e.reason ? `:${e.reason}` : ""}`);
        if (e.state === "confirmed") {
          confirmedByKind[e.kind] = (confirmedByKind[e.kind] ?? 0) + 1;
        }
      }
    }

    const { callsTwice, callsUnknown } = analyzeCallLog(readWorld(h.worldFile), readCallLog(h.callLog));
    const peaks = h.memoryPeakMb();
    const serviceLimitMb = readUnitMemoryMaxMb("deploy/gang-a/gang-a.service");
    const runnerLimitMb = readUnitMemoryMaxMb("deploy/gang-a/gang-a-runner.service");
    const pressSummary = summarizePressTimes(pressSamples);
    const pressesTotal = pressSummary.count;
    if (process.env["GA_DIAG"]) {
      const top = (xs: { tap: string; ms: number }[]) =>
        [...xs].sort((a, b) => b.ms - a.ms).slice(0, 8).map((x) => `${x.tap}:${x.ms.toFixed(1)}ms`).join(", ");
      process.stderr.write(`DIAG slow alone (${slowAlone.length}): ${top(slowAlone)}\n`);
      process.stderr.write(`DIAG slow draft (${slowDraft.length}): ${top(slowDraft)}\n`);
    }
    const [finalB1, finalB2] = await Promise.all([fetchBoard(1), fetchBoard(2)]);
    const boardAfter = {
      part1_rows: finalB1.rows.length,
      part2_rows: finalB2.rows.length,
      open_effects: [...finalB1.rows, ...finalB2.rows].filter((r) => r.part === "effect" && !ENDED_STATES.has(r.state)).length,
      store: finalB1.store,
      lms: finalB1.lms,
    };
    const notInDay = EFFECT_KINDS.filter((k) => !(k in expectedByKind));
    const eveningSeconds = Math.round(((performance.now() - eveningStartMs) / 1000) * 100) / 100;
    const waitingSeconds = Math.round((waitingMs / 1000) * 100) / 100;

    note("evening_seconds", eveningSeconds, null, null);
    note("evening_seconds.waiting", waitingSeconds, null, null);
    note("presses", pressesTotal, ">=100", pressesTotal >= 100);
    note("presses_refused_as_planned", plannedRefusedMatched, plannedRefusedTotal, plannedRefusedMatched === plannedRefusedTotal && wrong.filter((x) => x.startsWith("planned_")).length === 0);
    for (const [kind, want] of Object.entries(expectedByKind).sort(([a], [b]) => a.localeCompare(b))) {
      const got = confirmedByKind[kind] ?? 0;
      const blocked = kind in missingByKind;
      note(`effects_confirmed.${kind}`, got, want, !blocked && got === want);
    }
    note("effects_not_in_day", notInDay, null, null);
    note("effects_not_ended", notEnded, 0, notEnded === 0);
    note("calls_twice", callsTwice, 0, callsTwice === 0);
    note("calls_unknown", callsUnknown, 0, callsUnknown === 0);
    note("press_time_p95_ms", pressSummary.p95, null, null);
    note("press_time_goal_ms", PRESS_TIME_GOAL_MS, null, null);
    if (pressSummary.p95 > PRESS_TIME_GOAL_MS) {
      for (const { kind, p95: kp95 } of pressSummary.topKinds) {
        note(`press_time_p95_ms.${kind}`, kp95, null, null);
      }
    }
    note("press_time_without_draft_p95_ms", pressSummary.p95WithoutDraft, null, null);
    note("press_time_during_draft_p95_ms", pressSummary.p95DuringDraft, null, null);
    note("press_time_all_p95_ms", pressSummary.p95, null, null);
    note("memory_peak_mb.service", peaks.service, serviceLimitMb, peaks.service <= serviceLimitMb);
    note("memory_peak_mb.runner", peaks.runner, runnerLimitMb, peaks.runner <= runnerLimitMb);
    note("sigkill_recovered", sigkillTested && sigkillRecovered, "true", sigkillTested && sigkillRecovered);
    note("board_after", boardAfter, "open_effects=0", boardAfter.open_effects === 0 && boardAfter.store === "here");
    void shiftedClosed;
    if (wrong.length > 0) {
      if (process.env["GA_DIAG"]) process.stderr.write(`DIAG wrong: ${wrong.join(", ")}\n`);
      note("mismatches", wrong.length, 0, false);
    }
    if (pg) {
      const sqliteFile = existsSync(join(h.storeDir, "academy_memory.sqlite"));
      const schema = pgSchemaOf(pg);
      let pgHeads: number | null = null;
      let pgEffects: number | null = null;
      try {
        const hRaw = pgScalar(pg, `SELECT count(*) FROM "${schema}".heads`);
        const eRaw = pgScalar(pg, `SELECT count(*) FROM "${schema}".heads WHERE type = 'effect'`);
        pgHeads = /^\d+$/.test(hRaw) ? Number(hRaw) : null;
        pgEffects = /^\d+$/.test(eRaw) ? Number(eRaw) : null;
      } catch {
        // Keep null so store_behind reports ok: false.
      }
      note(
        "store_behind",
        { pg_heads: pgHeads, pg_effects: pgEffects, sqlite_file: sqliteFile },
        "pg_effects>0,sqlite_file=false",
        pgHeads !== null && pgEffects !== null && pgEffects > 0 && !sqliteFile,
      );
    }
    return allOk && wrong.length === 0 ? 0 : 1;
  } finally {
    process.off("SIGTERM", onSig);
    process.off("SIGINT", onSig);
    await house.stop();
  }
}

if (import.meta.main) {
  const outArg = Bun.argv.find((a) => a.startsWith("--out="))?.slice("--out=".length);
  if (!outArg) {
    process.stderr.write("usage: bun rehearsal/effects.ts --out=<dir>\n");
    process.exit(2);
  }
  process.exit(await runEffects({ out: outArg }));
}
