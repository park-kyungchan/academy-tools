/**
 * Tests for `rehearsal/effects.ts` and `rehearsal/house-guards.ts`.
 * Covers: preflight refusals, hanging effect (`effects_not_ended`), duplicate call (`calls_twice`),
 * throw cleanup (no leftover process), and full `runEffects` child run, however long the evening takes.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPIL_LIST } from "../../contract/invented/class.ts";
import { PRESS_TIME_GOAL_MS, runEffectsWith, summarizePressTimes } from "../effects.ts";
import { engineIsHere, SOME_ONT } from "./stand-in.ts";

setDefaultTimeout(120_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

type Line = { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: "sqlite" | "postgresql" };

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("E1 preflight refuses non-fake edu_ops (path & digest), non-lo network, printer address, LMS address, and real drive_upload", async () => {
  const fakeBad = join(makeOut("badbin"), "edu-ops");
  writeFileSync(fakeBad, "#!/bin/sh\nexit 0\n", { mode: 0o700 });

  const cases: { label: string; guards: Parameters<typeof runEffectsWith>[0]["guards"]; code: string }[] = [
    { label: "wrong edu_ops path", guards: { eduOpsPath: fakeBad }, code: "edu_ops_not_fake" },
    { label: "wrong edu_ops digest", guards: { expectedSource: { path: resolve(import.meta.dir, "../house-fake-ops.ts"), sha256: "0".repeat(64) } }, code: "edu_ops_digest_mismatch" },
    { label: "non-lo interface", guards: { interfaces: { lo: [], eth0: [] as NetworkInterfaceInfo[] } }, code: "network_not_isolated" },
    { label: "printer address", guards: { addresses: { "printer:bench": "192.0.2.10" } }, code: "printer_address_present" },
    { label: "LMS address", guards: { extraRunner: { lms_url: "https://lms.example.com" } }, code: "lms_address_present" },
    { label: "real drive_upload", guards: { driveUpload: "/usr/local/bin/academy-gdrive-upload" }, code: "drive_upload_not_false" },
  ];

  for (const c of cases) {
    const lines: Line[] = [];
    const code = await runEffectsWith({
      out: makeOut("refuse"),
      guards: { ...SOME_ONT, interfaces: { lo: [] }, ...c.guards },
      eachLine: (l) => lines.push(l),
    });
    expect({ case: c.label, code }).toEqual({ case: c.label, code: 2 });
    expect(lines.some((l) => l.ok === false && l.value === c.code)).toBe(true);
  }
});

test.skipIf(!engineIsHere())("E2 hanging effect turns effects_not_ended red and exits non-zero", async () => {
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out: makeOut("hang"),
    quickMode: true,
    hangCommand: { sub: "apply", seconds: 15 },
    effectTimeoutMs: 4_000,
    eachLine: (l) => lines.push(l),
  });
  expect(code).toBe(1);
  const notEnded = lines.find((l) => l.name === "effects_not_ended");
  expect(notEnded).toMatchObject({ name: "effects_not_ended", value: 1, limit: 0, ok: false, engine: "sqlite" });
});

test.skipIf(!engineIsHere())("E3 duplicate call turns calls_twice red and exits non-zero", async () => {
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out: makeOut("twice"),
    quickMode: true,
    injectDuplicateCall: true,
    eachLine: (l) => lines.push(l),
  });
  expect(code).toBe(1);
  const twice = lines.find((l) => l.name === "calls_twice");
  expect(twice).toMatchObject({ name: "calls_twice", value: 1, limit: 0, ok: false, engine: "sqlite" });
});

test.skipIf(!engineIsHere())("E6 planted wrong ending turns mismatches to 1 and exits 1", async () => {
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out: makeOut("wrong-end"),
    quickMode: true,
    plantWrongEnding: true,
    eachLine: (l) => lines.push(l),
  });
  expect(code).toBe(1);
  const mismatches = lines.find((l) => l.name === "mismatches");
  expect(mismatches).toMatchObject({ name: "mismatches", value: 1, limit: 0, ok: false, engine: "sqlite" });
});

test("E4 throw after starting leaves no child process running", async () => {
  const out = makeOut("throw");
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out,
    testThrowAfterStart: true,
    eachLine: (l) => lines.push(l),
  });
  expect(code).toBe(1);
  expect(lines.some((l) => l.ok === false && l.name === "start")).toBe(true);
  // Confirm neither service nor runner stayed alive for this `out`.
  const svcCheck = Bun.spawnSync(["pgrep", "-f", join(out, "service.json")]);
  const runCheck = Bun.spawnSync(["pgrep", "-f", join(out, "runner.json")]);
  const svcPids = svcCheck.stdout.toString().trim().split("\n").filter(Boolean).map(Number).filter((n) => n !== process.pid);
  const runPids = runCheck.stdout.toString().trim().split("\n").filter(Boolean).map(Number).filter((n) => n !== process.pid);
  expect(svcPids.filter(pidAlive)).toEqual([]);
  expect(runPids.filter(pidAlive)).toEqual([]);
  void readFileSync;
});

test.skipIf(!engineIsHere())("E5 full runEffects as a child process ends with all metrics ok and no private data", async () => {
  const out = makeOut("full");
  const script = resolve(import.meta.dir, "../effects.ts");
  const proc = Bun.spawn([process.execPath, script, `--out=${out}`], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exit !== 0) {
    console.error("effects stdout:\n" + stdout);
    console.error("effects stderr:\n" + stderr);
  }
  expect(exit).toBe(0);

  const lines = stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Line);
  const byName = new Map(lines.map((l) => [l.name, l]));
  expect(byName.get("evening_seconds")).toMatchObject({ name: "evening_seconds", limit: null, ok: null, engine: "sqlite" });
  expect(typeof byName.get("evening_seconds")?.value).toBe("number");
  expect(byName.get("evening_seconds.waiting")).toMatchObject({ name: "evening_seconds.waiting", limit: null, ok: null, engine: "sqlite" });
  expect(typeof byName.get("evening_seconds.waiting")?.value).toBe("number");
  expect(Number(byName.get("evening_seconds.waiting")?.value)).toBeGreaterThanOrEqual(0);
  expect(Number(byName.get("evening_seconds.waiting")?.value)).toBeLessThanOrEqual(Number(byName.get("evening_seconds")?.value));
  expect(byName.get("presses")?.ok).toBe(true);
  expect(Number(byName.get("presses")?.value)).toBeGreaterThanOrEqual(100);
  expect(byName.get("presses_refused_as_planned")?.ok).toBe(true);
  expect(byName.get("effects_not_ended")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(byName.get("calls_twice")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(byName.get("calls_unknown")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(byName.get("press_time_p95_ms")).toMatchObject({ limit: null, ok: null, engine: "sqlite" });
  expect(byName.get("press_time_goal_ms")).toMatchObject({ value: 200, limit: null, ok: null, engine: "sqlite" });
  expect(byName.get("press_time_without_draft_p95_ms")).toMatchObject({ limit: null, ok: null, engine: "sqlite" });
  expect(byName.get("press_time_during_draft_p95_ms")).toMatchObject({ limit: null, ok: null, engine: "sqlite" });
  expect(byName.get("memory_peak_mb.service")?.ok).toBe(true);
  expect(byName.get("memory_peak_mb.runner")?.ok).toBe(true);
  expect(byName.get("sigkill_recovered")?.ok).toBe(true);
  expect(byName.get("board_after")?.ok).toBe(true);
  expect(byName.get("jobs_not_built")?.ok).toBe(true);
  for (const kind of ["daily_record", "clinic", "print", "study_report", "alimtalk", "cism"]) {
    expect(byName.get(`effects_confirmed.${kind}`)?.ok).toBe(true);
  }
  for (const p of PUPIL_LIST) {
    expect(stdout).not.toContain(p.name);
    expect(stdout).not.toContain(p.key);
    expect(stdout).not.toContain(p.lms);
  }
}, 1_200_000);

test("E7 summarizePressTimes counts all presses (including duringDraft) in p95, ok, and top 5 kinds", () => {
  expect(summarizePressTimes([])).toEqual({
    count: 0,
    p95: 0,
    p95WithoutDraft: 0,
    p95DuringDraft: 0,
    ok: false,
    topKinds: [],
  });

  // 90 fast non-draft presses and 10 slow draft presses: overall p95 exceeds 150 even though without-draft p95 does not.
  const samples = [
    ...Array.from({ length: 90 }, (_, i) => ({ kind: `fast_${i % 3}`, ms: 40 + (i % 10), duringDraft: false })),
    { kind: "approve_text", ms: 511, duringDraft: true },
    { kind: "approve_text", ms: 520, duringDraft: true },
    { kind: "request_effect", ms: 480, duringDraft: true },
    { kind: "keep_note", ms: 410, duringDraft: true },
    { kind: "write_record", ms: 390, duringDraft: true },
    { kind: "mark_paper", ms: 300, duringDraft: true },
    { kind: "decide", ms: 200, duringDraft: true },
    { kind: "remind", ms: 160, duringDraft: true },
    { kind: "keep_photo", ms: 155, duringDraft: true },
    { kind: "name_first", ms: 151, duringDraft: true },
  ];
  const s = summarizePressTimes(samples);
  expect(PRESS_TIME_GOAL_MS).toBe(200);
  expect(s.count).toBe(100);
  expect(s.p95WithoutDraft).toBe(49);
  expect(s.p95DuringDraft).toBe(520);
  expect(s.p95).toBe(300);
  expect(s.ok).toBe(true);
  expect(s.topKinds.map((x) => x.kind)).toEqual([
    "approve_text",
    "request_effect",
    "keep_note",
    "write_record",
    "mark_paper",
  ]);
  expect(s.topKinds.length).toBe(5);

  // Under 100 presses fails even when p95 is fast.
  const small = summarizePressTimes(Array.from({ length: 99 }, () => ({ kind: "fast", ms: 20, duringDraft: false })));
  expect(small.p95).toBe(20);
  expect(small.ok).toBe(false);

  // 100 presses with p95 of 5,000 ms still passes (duration stops nothing).
  const slow = summarizePressTimes(Array.from({ length: 100 }, () => ({ kind: "slow", ms: 5_000, duringDraft: true })));
  expect(slow.p95).toBe(5_000);
  expect(slow.ok).toBe(true);

  // Exactly 100 presses with p95 150 ms passes.
  const passing = summarizePressTimes(Array.from({ length: 100 }, () => ({ kind: "fast", ms: 150, duringDraft: true })));
  expect(passing.p95).toBe(150);
  expect(passing.ok).toBe(true);
});
