import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareRecords, emptyRecord } from "../compare.ts";
import { judgeRuleDigest } from "../judge.ts";
import type { DayContext, PressResult } from "../presses.ts";
import { buildMetrics, formatMetrics, pressReportLines, writePrivateReport } from "../report.ts";
import * as through from "../through.ts";
import { viewJob } from "../through.ts";

const FROZEN_DIGEST = "15278130a50f02524cfbe4464d78574fb9dc02b01530c9c2c133479a9c17e5fb";

function makeStubAnswer(code?: string) {
  return {
    job: "daily_record",
    view: { title: "daily_record", pages: [{ blocks: [] }], presses: [] },
    digest: code === "reading" ? "" : "d-ok",
    base: "",
    content: {},
    recipient: "lms:record",
    ...(code ? { code } : {}),
  };
}

function makeStubServer(settleAfterMs: number): { url: string; socket: string; timestamps: number[]; stop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "ga-f1l-sock-"));
  const socket = join(dir, "s.sock");
  const timestamps: number[] = [];
  let firstAt: number | null = null;
  const server = Bun.serve({
    unix: socket,
    fetch() {
      const now = Date.now();
      if (firstAt === null) firstAt = now;
      timestamps.push(now);
      const reading = now - firstAt < settleAfterMs;
      return Response.json(makeStubAnswer(reading ? "reading" : undefined));
    },
  });
  return {
    url: "http://gang-a",
    socket,
    timestamps,
    stop: () => {
      server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeCtx(url: string, socket: string, onViewWait?: (waitedMs: number) => void): DayContext {
  return {
    url,
    socket,
    login: "teacher@tailnet.invalid",
    origin: "https://gang-a.invalid",
    day: "2027-01-11",
    pupilMap: { "990001": "stu-1" },
    teacher: "t-1",
    now: () => new Date("2027-01-11T12:00:00Z"),
    ...(onViewWait ? { onViewWait } : {}),
  };
}

describe("F1l: viewJob wait/polling, seconds_to_view, and presses report", () => {
  test("exports VIEW_READ_TIMEOUT_MS = 180_000", () => {
    const val = (through as Record<string, unknown>)["VIEW_READ_TIMEOUT_MS"];
    expect(val).toBe(180_000);
  });

  test("viewJob waits out reading until settled and records wait via onViewWait; times out with job_read_timeout past limit", async () => {
    const stubOk = makeStubServer(220);
    try {
      const waits: number[] = [];
      const ans = await viewJob(
        makeCtx(stubOk.url, stubOk.socket, (ms) => waits.push(ms)),
        "daily_record",
        { student: "stu-1", lms: "990001", day: "2027-01-11", first_day: false },
        {},
        { timeoutMs: 2_000 },
      );
      expect(ans.code).toBeUndefined();
      expect(ans.digest).toBe("d-ok");
      expect(waits.length).toBe(1);
      expect(waits[0]!).toBeGreaterThanOrEqual(200);
    } finally {
      stubOk.stop();
    }

    const stubLate = makeStubServer(5_000);
    try {
      const waits: number[] = [];
      const ans = await viewJob(
        makeCtx(stubLate.url, stubLate.socket, (ms) => waits.push(ms)),
        "daily_record",
        { student: "stu-1", lms: "990001", day: "2027-01-11", first_day: false },
        {},
        { timeoutMs: 120 },
      );
      expect(ans.code).toBe("job_read_timeout");
      expect(waits.length).toBe(1);
      expect(waits[0]!).toBeGreaterThanOrEqual(110);
    } finally {
      stubLate.stop();
    }
  });

  test("viewJob polls fast (~40 ms) for the first 2 s and slows to ~250 ms after 2 s", async () => {
    const stub = makeStubServer(2_850);
    try {
      const waits: number[] = [];
      const ans = await viewJob(
        makeCtx(stub.url, stub.socket, (ms) => waits.push(ms)),
        "daily_record",
        { student: "stu-1", lms: "990001", day: "2027-01-11", first_day: false },
        {},
        { timeoutMs: 5_000 },
      );
      expect(ans.code).toBeUndefined();
      expect(waits[0]!).toBeGreaterThanOrEqual(2_800);

      const t0 = stub.timestamps[0]!;
      const fastGaps: number[] = [];
      const slowGaps: number[] = [];
      for (let i = 1; i < stub.timestamps.length; i++) {
        const gap = stub.timestamps[i]! - stub.timestamps[i - 1]!;
        const elapsedBefore = stub.timestamps[i - 1]! - t0;
        if (elapsedBefore < 1_900) fastGaps.push(gap);
        else if (elapsedBefore >= 2_100) slowGaps.push(gap);
      }
      expect(fastGaps.length).toBeGreaterThan(10);
      expect(slowGaps.length).toBeGreaterThanOrEqual(2);
      const fastMedian = [...fastGaps].sort((a, b) => a - b)[Math.floor(fastGaps.length / 2)]!;
      const slowMedian = [...slowGaps].sort((a, b) => a - b)[Math.floor(slowGaps.length / 2)]!;
      expect(fastMedian).toBeLessThan(120);
      expect(slowMedian).toBeGreaterThanOrEqual(200);
    } finally {
      stub.stop();
    }
  });

  test("pressReportLines keeps exact keys without text or pupil name; buildMetrics emits seconds_to_view and presses counts", () => {
    const results: PressResult[] = [
      {
        id: "d-1",
        day: "2027-01-11",
        pupil: "990001",
        field: "progress",
        kind: "homework_given",
        pressName: "set_homework",
        jobId: "next_time",
        unbuilt: false,
        outcome: "kept",
        source: "memory",
        after_save: false,
        list: "first",
        value: { text: "SECRET_PUPIL_TEXT_DO_NOT_LEAK" },
      },
      {
        id: "d-2",
        day: "2027-01-11",
        pupil: "990001",
        field: "memo",
        kind: "memo",
        jobId: "daily_record",
        unbuilt: false,
        outcome: "refused",
        code: "job_read_timeout",
        source: "from_record",
        after_save: false,
        list: "second",
        value: "SECRET_MEMO_TEXT",
      },
      {
        id: "d-3",
        day: "2027-01-11",
        pupil: "990001",
        field: "memo",
        kind: "memo",
        jobId: "daily_record",
        unbuilt: false,
        outcome: "refused",
        code: "job_read_timeout",
        source: "memory",
        after_save: false,
        list: "first",
        value: "SECRET_MEMO_2",
      },
      {
        id: "d-4",
        day: "2027-01-11",
        pupil: "990001",
        field: "none",
        kind: "outside",
        unbuilt: false,
        outcome: "outside",
        code: "not about record SECRET_NAME",
        source: "memory",
        after_save: false,
        list: "first",
        value: "not about record SECRET_NAME",
      },
    ];

    const presses = pressReportLines(results);
    expect(presses).toEqual([
      { of: "d-1", list: "first", day: "2027-01-11", kind: "homework_given", pressName: "set_homework", outcome: "kept", code: null },
      { of: "d-2", list: "second", day: "2027-01-11", kind: "memo", pressName: null, outcome: "refused", code: "job_read_timeout" },
      { of: "d-3", list: "first", day: "2027-01-11", kind: "memo", pressName: null, outcome: "refused", code: "job_read_timeout" },
      { of: "d-4", list: "first", day: "2027-01-11", kind: "outside", pressName: null, outcome: "outside", code: "not about record SECRET_NAME" },
    ]);
    for (const p of presses) {
      expect(Object.keys(p).sort()).toEqual(["code", "day", "kind", "list", "of", "outcome", "pressName"]);
    }
    expect(JSON.stringify(presses)).not.toContain("SECRET_PUPIL_TEXT_DO_NOT_LEAK");
    expect(JSON.stringify(presses)).not.toContain("SECRET_MEMO_TEXT");
    expect(JSON.stringify(presses)).not.toContain("990001");

    const cmp = compareRecords({
      days: [{
        day: "2027-01-11",
        pupil: "990001",
        A: { ...emptyRecord(), attendance: "Y" },
        S: { ...emptyRecord(), attendance: "Y" },
        T: { ...emptyRecord(), attendance: "Y" },
        decisions: [{ id: "d-1", day: "2027-01-11", pupil: "990001", field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
        results,
        askedDraft: true,
      }],
    });
    const built = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 1, total: 1 },
      secondsToView: { "2027-01-11": 31.42 },
      presses,
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
      judged: { status: "scored", ruleDigest: FROZEN_DIGEST, percent: 100, total: 1, matched: 1, agreement: 100, plantedChecked: 10, extraJudged: 0, notCarriedJudged: 0, noPressTyped: 0 },
    });
    const stdout = formatMetrics(built.metrics);
    expect(built.metrics.find((m) => m.name === "seconds_to_view.2027-01-11")).toEqual({
      name: "seconds_to_view.2027-01-11",
      value: 31.42,
      limit: null,
      ok: null,
      engine: "ont",
    });
    expect(built.metrics.find((m) => m.name === "presses.kept.none")).toEqual({
      name: "presses.kept.none",
      value: 1,
      limit: null,
      ok: null,
      engine: "ont",
    });
    expect(built.metrics.find((m) => m.name === "presses.refused.job_read_timeout")).toEqual({
      name: "presses.refused.job_read_timeout",
      value: 2,
      limit: null,
      ok: null,
      engine: "ont",
    });
    expect(built.metrics.find((m) => m.name === "presses.outside.other")).toEqual({
      name: "presses.outside.other",
      value: 1,
      limit: null,
      ok: null,
      engine: "ont",
    });
    expect(stdout).not.toContain("SECRET_NAME");
    expect(stdout).not.toContain("SECRET_PUPIL_TEXT_DO_NOT_LEAK");
    expect(stdout).not.toContain("990001");

    const dir = mkdtempSync(join(tmpdir(), "ga-f1l-"));
    try {
      writePrivateReport(dir, { comparison: cmp, dayInputs: [], presses });
      const written = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as { presses?: unknown };
      expect(written.presses).toEqual(presses);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(judgeRuleDigest()).toBe(FROZEN_DIGEST);
  });
});
