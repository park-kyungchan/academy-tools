import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CopyRefusal } from "../../copy/places.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import { RehearsalRefusal } from "../decisions.ts";
import { judgeRuleDigest } from "../judge.ts";
import { runWayBackSafely } from "../main.ts";
import { buildMetrics } from "../report.ts";

const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const FROZEN_DIGEST = "15278130a50f02524cfbe4464d78574fb9dc02b01530c9c2c133479a9c17e5fb";

const withTmp = (name: string, fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), `ga-f1k-${name}-`));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("F1k: refusal fault.txt and way-back throw handling", () => {
  test("CopyRefusal writes code and message to <out>/fault.txt (0600) without putting message on stdout", () => {
    withTmp("copy-refusal", (dir) => {
      const outDir = join(dir, "out");
      mkdirSync(outDir, { mode: 0o700 });
      const proc = Bun.spawnSync(
        [
          "bun",
          "-e",
          `import { CopyRefusal } from ${JSON.stringify(resolve(import.meta.dir, "../../copy/places.ts"))};
import { reportFault } from ${JSON.stringify(MAIN_PATH)};
process.exit(reportFault(new CopyRefusal("store_refused", "reminder has until_on"), ["--part=1", "--out=${outDir}"]));`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(proc.exitCode).toBe(2);
      const stdout = proc.stdout.toString().trim();
      const stderr = proc.stderr.toString();
      expect(JSON.parse(stdout)).toEqual({ name: "fault", value: "store_refused", limit: "ok", ok: false, engine: "none" });
      expect(stdout).not.toContain("reminder has until_on");
      expect(stderr).not.toContain("reminder has until_on");
      const faultPath = join(outDir, "fault.txt");
      expect(existsSync(faultPath)).toBe(true);
      expect(statSync(faultPath).mode & 0o777).toBe(0o600);
      expect(readFileSync(faultPath, "utf8")).toBe("store_refused: reminder has until_on\n");
    });
  });

  test("RehearsalRefusal writes code and message to <out>/fault.txt (0600) without putting message on stdout", () => {
    withTmp("reh-refusal", (dir) => {
      const outDir = join(dir, "out");
      mkdirSync(outDir, { mode: 0o700 });
      const proc = Bun.spawnSync(
        [
          "bun",
          "-e",
          `import { RehearsalRefusal } from ${JSON.stringify(resolve(import.meta.dir, "../decisions.ts"))};
import { reportFault } from ${JSON.stringify(MAIN_PATH)};
process.exit(reportFault(new RehearsalRefusal("option_missing", "--on"), ["--part=1", "--out=${outDir}"]));`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(proc.exitCode).toBe(2);
      const stdout = proc.stdout.toString().trim();
      expect(JSON.parse(stdout)).toEqual({ name: "fault", value: "option_missing", limit: "ok", ok: false, engine: "none" });
      expect(stdout).not.toContain("--on");
      const faultPath = join(outDir, "fault.txt");
      expect(existsSync(faultPath)).toBe(true);
      expect(statSync(faultPath).mode & 0o777).toBe(0o600);
      expect(readFileSync(faultPath, "utf8")).toBe("option_missing: --on\n");
    });
  });

  test("runWayBackSafely converts CopyRefusal, RehearsalRefusal, and unexpected errors into a red way_back day failure", () => {
    const rCopy = runWayBackSafely(() => {
      throw new CopyRefusal("store_refused", "reminder has until_on");
    }, "2027-01-11", 2);
    expect(rCopy).toEqual({
      ok: 0,
      total: 2,
      differences: -1,
      v6Opened: false,
      failures: [{ day: "2027-01-11", pupilKey: "(day)", reason: "store_refused" }],
    });

    const rReh = runWayBackSafely(() => {
      throw new RehearsalRefusal("store_not_mine", "bad mark");
    }, "2027-01-11", 0);
    expect(rReh).toEqual({
      ok: 0,
      total: 1,
      differences: -1,
      v6Opened: false,
      failures: [{ day: "2027-01-11", pupilKey: "(day)", reason: "store_not_mine" }],
    });

    const rOther = runWayBackSafely(() => {
      throw new Error("boom");
    }, "2027-01-11", 1);
    expect(rOther.failures).toEqual([{ day: "2027-01-11", pupilKey: "(day)", reason: "way_back_failed" }]);

    // Feeding the failed way-back result into buildMetrics makes way_back red and exits 1 (not crash/2).
    const cmp = compareRecords({
      days: [{
        day: "2027-01-11",
        pupil: "990001",
        A: { ...emptyRecord(), attendance: "Y" },
        S: { ...emptyRecord(), attendance: "Y" },
        T: { ...emptyRecord(), attendance: "Y" },
        decisions: [{ id: "d-1", day: "2027-01-11", pupil: "990001", field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
        results: [{ id: "d-1", day: "2027-01-11", pupil: "990001", field: "attendance", kind: "attendance", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "Y" }],
        askedDraft: true,
      }],
    });
    const built = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: rCopy.ok, total: rCopy.total },
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
      judged: { status: "scored", ruleDigest: FROZEN_DIGEST, percent: 100, total: 1, matched: 1, agreement: 100, plantedChecked: 10, extraJudged: 0, notCarriedJudged: 0, noPressTyped: 0 },
    });
    expect(built.metrics.find((m) => m.name === "way_back")).toMatchObject({ value: 0, limit: 2, ok: false });
    expect(built.exitCode).toBe(1);
    expect(judgeRuleDigest()).toBe(FROZEN_DIGEST);
  });
});
