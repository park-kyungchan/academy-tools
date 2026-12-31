#!/usr/bin/env bun
/**
 * Advances an invented rehearsal house to the next lesson day of its class (or `--to=YYYY-MM-DD`).
 * Reads `<out>/day.json` and queries `<out>/store` (`sql_next_lessons`) starting at `from + 1`,
 * writes `<out>/day.json` atomically, prints one JSON line `{ ok, from, to }`, and touches nothing else.
 * A running house does not notice until restarted.
 *
 *   bun rehearsal/next-day.ts --out=<dir> [--to=YYYY-MM-DD]
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DAY_FILE, storeExists, type DayState } from "./house.ts";
import { dayDelta, shiftDay } from "./house-shift.ts";

function fail(error: string, exitCode = 2): never {
  process.stdout.write(`${JSON.stringify({ ok: false, error })}\n`);
  process.exit(exitCode);
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    out: { type: "string" },
    to: { type: "string" },
  },
  strict: true,
});

if (!values.out) fail("out_required");
const out = resolve(values.out);

if (existsSync(join(out, "as-if.json"))) {
  fail("on_only_invented");
}

const dayFile = join(out, DAY_FILE);
if (!existsSync(dayFile)) {
  fail("day_file_missing");
}

let state: DayState;
try {
  const parsed = JSON.parse(readFileSync(dayFile, "utf8")) as unknown;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    typeof (parsed as DayState).base !== "string" ||
    typeof (parsed as DayState).on !== "string"
  ) {
    fail("day_file_invalid");
  }
  state = parsed as DayState;
} catch {
  fail("day_file_invalid");
}

const from = state.on;
let to: string;

if (values.to !== undefined) {
  let delta: number;
  try {
    delta = dayDelta(values.to, from);
  } catch {
    fail("invalid_day");
  }
  if (delta < 0) fail("day_goes_back");
  to = values.to;
} else {
  const ont = Bun.which("ont") ?? "/usr/local/bin/ont";
  const storeDir = join(out, "store");
  if (!existsSync(ont) || !storeExists(storeDir)) {
    fail("store_missing", 1);
  }
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, "fn", "sql_next_lessons"], {
    stdin: Buffer.from(JSON.stringify({ parameters: { today: shiftDay(from, 1) } })),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  let rows: { day?: unknown }[] = [];
  try {
    const body = JSON.parse(p.stdout.toString()) as { answer?: unknown };
    if (Array.isArray(body.answer)) rows = body.answer as { day?: unknown }[];
    else fail("next_lesson_query_failed", 1);
  } catch {
    fail("next_lesson_query_failed", 1);
  }
  const days = rows
    .map((r) => (typeof r.day === "string" ? r.day : ""))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (days.length === 0) fail("no_next_lesson_found", 1);
  to = days[0]!;
}

const nextState: DayState = {
  base: state.base,
  on: to,
  clocked: state.clocked === true || to !== state.base,
};
const tmp = `${dayFile}.tmp.${process.pid}`;
writeFileSync(tmp, `${JSON.stringify(nextState, null, 2)}\n`, { mode: 0o600, flush: true });
renameSync(tmp, dayFile);

process.stdout.write(`${JSON.stringify({ ok: true, from, to })}\n`);
