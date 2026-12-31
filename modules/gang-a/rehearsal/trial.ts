#!/usr/bin/env bun
/**
 * Keeps a rehearsal house (`invented` or `copy`) behind `rehearsal/front.ts` for the teacher's evening trial.
 * Builds the page (`screen/build.ts`, non-`--one`) into `<out>/page` when `--page=` is not given,
 * listens on one Unix socket (`<out>/f`), opens no network port, touches no `tailscale`,
 * and never prints a login or pupil datum.
 *
 *   bun rehearsal/trial.ts --out=<dir> --day=YYYY-MM-DD --origin=https://... --logins=<file>
 *     [--page=<dir>] [--store=<dir>] [--readings=<dir>] [--other=<url>] [--hours=6] [--fresh]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "../screen/build.ts";
import { startFront, type Front } from "./front.ts";
import { checkPathGuards, startHouse } from "./house.ts";
import { emitLine, GuardError, MAX_UNIX_SOCKET_BYTES } from "./house-guards.ts";

function usage(): never {
  process.stderr.write(
    "usage: bun rehearsal/trial.ts --out=<dir> --day=YYYY-MM-DD --origin=https://... --logins=<file> [--on=YYYY-MM-DD] [--page=<dir>] [--store=<dir>] [--as-if=YYYY-MM-DD] [--readings=<dir>] [--ask=<dir>] [--other=<url>] [--hours=6] [--fresh]\n",
  );
  process.exit(2);
}

function readLogins(file: string): Record<string, string> {
  if (!existsSync(file)) throw new Error("logins_file_missing");
  const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("logins_invalid");
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0 || entries.some(([k, v]) => k.length < 3 || typeof v !== "string" || v.length < 1)) {
    throw new Error("logins_invalid");
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    out: { type: "string" },
    day: { type: "string" },
    on: { type: "string" },
    origin: { type: "string" },
    logins: { type: "string" },
    page: { type: "string" },
    store: { type: "string" },
    "as-if": { type: "string" },
    readings: { type: "string" },
    ask: { type: "string" },
    other: { type: "string" },
    hours: { type: "string", default: "6" },
    fresh: { type: "boolean", default: false },
  },
  strict: true,
});

if (!values.out || !values.day || !values.origin || !values.logins) usage();
const hours = Number(values.hours);
if (!Number.isFinite(hours) || hours <= 0) usage();

// Kind is derived strictly from --store: nobody can label a copy as invented or vice versa.
const kind: "invented" | "copy" = values.store !== undefined ? "copy" : "invented";

if (values["as-if"] !== undefined && kind !== "copy") {
  emitLine({ name: "guard", value: "as_if_only_copy", limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}
if (values.on !== undefined && kind !== "invented") {
  emitLine({ name: "guard", value: "on_only_invented", limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}
if (values.ask !== undefined && kind !== "copy") {
  emitLine({ name: "guard", value: "ask_only_copy", limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}

// Refuse forbidden paths BEFORE creating any directory or building any page.
const earlyPaths = checkPathGuards({
  out: values.out,
  ...(values.store !== undefined ? { store: values.store } : {}),
  ...(values.readings !== undefined ? { readings: values.readings } : {}),
  ...(values.ask !== undefined ? { ask: values.ask } : {}),
});
if (!earlyPaths.ok) {
  emitLine({ name: "guard", value: earlyPaths.code, limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}

let logins: Record<string, string>;
try {
  logins = readLogins(values.logins);
} catch (e) {
  const code = e instanceof Error && (e.message === "logins_file_missing" || e.message === "logins_invalid")
    ? e.message
    : "logins_invalid";
  emitLine({ name: "trial", value: code, limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}

const baseOut = resolve(values.out);
let outDir = baseOut;
if (values.fresh) {
  mkdirSync(dirname(baseOut), { recursive: true, mode: 0o700 });
  outDir = mkdtempSync(join(dirname(baseOut), `${basename(baseOut)}-`));
} else {
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
}

const frontSocket = join(outDir, "f");
if (Buffer.byteLength(frontSocket) > MAX_UNIX_SOCKET_BYTES) {
  emitLine({ name: "guard", value: "socket_path_too_long", limit: "ok", ok: false, engine: "sqlite" });
  process.exit(2);
}

let pageDir: string;
if (values.page !== undefined) {
  pageDir = resolve(values.page);
} else {
  pageDir = join(outDir, "page");
  try {
    await build(pageDir, false);
  } catch {
    emitLine({ name: "trial", value: "build_failed", limit: "ok", ok: false, engine: "sqlite" });
    process.exit(1);
  }
}

let ending = false;
let finishResolve!: (code: number) => void;
const finished = new Promise<number>((r) => { finishResolve = r; });

let house: Awaited<ReturnType<typeof startHouse>> | undefined;
let front: Front | undefined;

const finish = async (why: string, ok: boolean, exitCode: number): Promise<void> => {
  if (ending) return;
  ending = true;
  if (front) await front.stop();
  if (house) await house.stop();
  emitLine({ name: "trial_stopped", value: why, limit: "clean", ok, engine: "sqlite" });
  finishResolve(exitCode);
};

try {
  house = await startHouse({
    out: outDir,
    day: values.day,
    origin: values.origin,
    logins,
    page: pageDir,
    ...(values.store !== undefined ? { store: values.store } : {}),
    ...(values.on !== undefined ? { on: values.on } : {}),
    ...(values["as-if"] !== undefined ? { asIf: values["as-if"] } : {}),
    ...(values.readings !== undefined ? { readings: values.readings } : {}),
    ...(values.ask !== undefined ? { ask: values.ask } : {}),
    onUnexpectedExit: (which) => {
      void finish(`${which}_died`, false, 1);
    },
  });
  front = await startFront({
    socket: frontSocket,
    service: house.socket,
    kind,
    other: values.other,
    ...(house.asIf !== undefined ? { asIf: house.asIf, shiftMs: house.shiftMs } : {}),
  });
} catch (e) {
  if (front) await front.stop();
  if (house) await house.stop();
  if (e instanceof GuardError) {
    emitLine({ name: "guard", value: e.code, limit: "ok", ok: false, engine: "sqlite" });
    process.exit(2);
  }
  emitLine({ name: "trial", value: "start_failed", limit: "ok", ok: false, engine: "sqlite" });
  process.exit(1);
}

const timer = setTimeout(() => { void finish("hours_elapsed", true, 0); }, Math.round(hours * 3_600_000));
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    clearTimeout(timer);
    void finish(`signal_${sig}`, true, 0);
  });
}

// One line when both processes and the front answer; never prints a login or pupil datum.
process.stdout.write(`${JSON.stringify({ ok: true, event: "ready", socket: frontSocket, kind, day: house.day, ...(house.on !== undefined ? { on: house.on } : {}), ...(house.asIf !== undefined ? { asIf: house.asIf } : {}), out: house.out })}\n`);
const code = await finished;
clearTimeout(timer);
process.exit(code);
