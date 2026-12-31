/**
 * Tests for `rehearsal/clock.ts` (Bun `--preload` clock shifter).
 */
import { expect, test } from "bun:test";
import { resolve } from "node:path";

const CLOCK_PRELOAD = resolve(import.meta.dir, "../clock.ts");
const DAY_MS = 86_400_000;

function runWithPreload(shiftEnv: string | undefined, script: string): { exitCode: number | null; stdout: string; stderr: string } {
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "/usr/bin:/bin" };
  if (shiftEnv !== undefined) env["GANG_A_CLOCK_SHIFT_MS"] = shiftEnv;
  const p = Bun.spawnSync([process.execPath, "--no-env-file", "--preload", CLOCK_PRELOAD, "-e", script], { env });
  return { exitCode: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

test("clock.ts throws and exits non-zero when GANG_A_CLOCK_SHIFT_MS is missing or not a whole number of days", () => {
  expect(runWithPreload(undefined, "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload("", "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload("1000", "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload(String(DAY_MS + 1), "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload("86400000.5", "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload("abc", "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload(" 86400000", "console.log(Date.now())").exitCode).not.toBe(0);
  expect(runWithPreload("-0", "console.log(Date.now())").exitCode).toBe(0);
  expect(runWithPreload("0", "console.log(Date.now())").exitCode).toBe(0);
});

test("clock.ts shifts Date.now(), new Date(), Date(), and Intl.DateTimeFormat().format() without shifting explicit times, timers, or performance.now()", () => {
  const shiftMs = -3 * DAY_MS;
  const fixedIso = "2025-04-05T06:07:08.000Z";
  const fixedMs = Date.parse(fixedIso);
  const beforeReal = Date.now();
  const res = runWithPreload(
    String(shiftMs),
    `
    const fixedMs = ${fixedMs};
    const fixedIso = ${JSON.stringify(fixedIso)};
    const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const partsFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
    const d0 = new Date();
    const n0 = Date.now();
    const s0 = Date();
    const p0 = performance.now();
    const t0 = Date.now();
    await new Promise((r) => setTimeout(r, 40));
    const p1 = performance.now();
    const n1 = Date.now();
    const out = {
      now: n0,
      nowAfter: n1,
      ctorNoArg: d0.getTime(),
      dateCallParsed: Date.parse(s0),
      instanceofDate: d0 instanceof Date,
      instanceofExplicit: new Date(fixedMs) instanceof Date,
      explicitMs: new Date(fixedMs).getTime(),
      explicitIso: new Date(fixedIso).toISOString(),
      parseVal: Date.parse(fixedIso),
      utcVal: Date.UTC(2025, 3, 5, 6, 7, 8),
      intlNoArg: fmt.format(),
      intlExplicit: fmt.format(new Date(fixedMs)),
      intlPartsDay: partsFmt.formatToParts().filter((p) => ["year","month","day"].includes(p.type)).map((p) => p.value).join("-"),
      perfElapsed: p1 - p0,
      clockAdvanced: n1 - t0,
    };
    console.log(JSON.stringify(out));
    `,
  );
  const afterReal = Date.now();
  expect(res.exitCode).toBe(0);
  const data = JSON.parse(res.stdout.trim()) as {
    now: number;
    nowAfter: number;
    ctorNoArg: number;
    dateCallParsed: number;
    instanceofDate: boolean;
    instanceofExplicit: boolean;
    explicitMs: number;
    explicitIso: string;
    parseVal: number;
    utcVal: number;
    intlNoArg: string;
    intlExplicit: string;
    intlPartsDay: string;
    perfElapsed: number;
    clockAdvanced: number;
  };

  expect(data.now).toBeGreaterThanOrEqual(beforeReal + shiftMs - 100);
  expect(data.now).toBeLessThanOrEqual(afterReal + shiftMs + 100);
  expect(Math.abs(data.ctorNoArg - data.now)).toBeLessThan(100);
  expect(Math.abs(data.dateCallParsed - data.now)).toBeLessThan(2000);
  expect(data.instanceofDate).toBe(true);
  expect(data.instanceofExplicit).toBe(true);

  // Explicit times, parse, and UTC stay untouched.
  expect(data.explicitMs).toBe(fixedMs);
  expect(data.explicitIso).toBe(fixedIso);
  expect(data.parseVal).toBe(fixedMs);
  expect(data.utcVal).toBe(fixedMs);

  // Intl.DateTimeFormat().format() and formatToParts() without argument give the moved time.
  const expectedIntlNoArg = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(data.now);
  const expectedIntlExplicit = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(fixedMs);
  const expectedPartsDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(data.now);
  expect(data.intlNoArg.slice(0, 16)).toBe(expectedIntlNoArg.slice(0, 16));
  expect(data.intlExplicit).toBe(expectedIntlExplicit);
  expect(data.intlPartsDay).toBe(expectedPartsDay);

  // Timers and performance.now() stay on real wall time and clock advances.
  expect(data.perfElapsed).toBeGreaterThanOrEqual(30);
  expect(data.perfElapsed).toBeLessThan(1000);
  expect(data.clockAdvanced).toBeGreaterThanOrEqual(30);
  expect(data.clockAdvanced).toBeLessThan(1000);
});
