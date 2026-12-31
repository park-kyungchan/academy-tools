import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run } from "../../contract/job/carry-out.ts";
import { compareRecords, emptyRecord, type ComparisonResult, type DayCompareInput } from "../compare.ts";
import { draftRecordT } from "../presses.ts";
import { buildMetrics, writePrivateReport } from "../report.ts";

const DAY = "2026-12-20";
const OTHER_DAY = "2026-12-18";

function dayEntry(o: {
  day?: string;
  pupil: string;
  aProgress?: string;
  sProgress?: string;
  sHomework?: string;
  a?: Partial<ReturnType<typeof emptyRecord>>;
  t?: Partial<ReturnType<typeof emptyRecord>>;
}): DayCompareInput {
  const aRec = { ...emptyRecord(), ...(o.aProgress !== undefined ? { progress: o.aProgress } : {}), ...o.a };
  const sRec = {
    ...emptyRecord(),
    ...(o.sProgress !== undefined ? { progress: o.sProgress } : {}),
    ...(o.sHomework !== undefined ? { homework: o.sHomework } : {}),
  };
  const tRec = { ...sRec, ...o.t };
  return {
    day: o.day ?? DAY,
    pupil: o.pupil,
    A: aRec,
    S: sRec,
    T: tRec,
    decisions: [],
    results: [],
    askedDraft: true,
  };
}

function draftStdout(overrides: Partial<Record<string, string>> = {}): string {
  const fields = ["attendance", "dailyTestAssessment", "previousHomeworkAssessment", "progress", "homework", "lessonMemo"];
  return JSON.stringify({
    ok: true,
    status: "ok",
    command: "dailyrecord draft",
    data: {
      refusals: [],
      validators: { errors: 0 },
      diff: fields.map((field) => ({
        field,
        before: overrides[field] ?? "",
        after: overrides[field] ?? "",
        changed: false,
      })),
    },
  });
}

describe("wrong_pupil own-saved checks", () => {
  test("a: content held as a bounded part between separators goes to wrong_pupil_own and too_many", () => {
    const cmp = compareRecords({
      days: [
        dayEntry({
          pupil: "1001",
          sProgress: "- 개념서, 유사클리닉 9문항·하브루타 1문항 완료, DailyTest 기본·발전 35점",
          aProgress: "- 하브루타 1문항 완료",
        }),
        dayEntry({
          pupil: "1002",
          sProgress: "- 하브루타 1문항 완료",
          aProgress: "- 하브루타 1문항 완료",
        }),
      ],
    });
    expect(cmp.wrong_pupil).toHaveLength(0);
    expect(cmp.wrong_pupil_own).toEqual([
      { day: DAY, pupil: "1001", other_pupil: "1002", field: "progress", line: "- 하브루타 1문항 완료", rule: "part_of_own_line" },
    ]);
    expect(cmp.too_many).toEqual([
      { day: DAY, pupil: "1001", field: "progress", line: "- 하브루타 1문항 완료" },
    ]);

    const outDir = mkdtempSync(join(tmpdir(), "gang-a-report-"));
    try {
      writePrivateReport(outDir, {
        too_many: cmp.too_many,
        wrong_pupil: cmp.wrong_pupil,
        wrong_pupil_own: cmp.wrong_pupil_own,
        comparison: cmp,
      });
      const report = JSON.parse(readFileSync(join(outDir, "report.json"), "utf8")) as Record<string, unknown>;
      expect(Object.keys(report).slice(0, 3)).toEqual(["too_many", "wrong_pupil", "wrong_pupil_own"]);
      expect(report["wrong_pupil_own"]).toEqual(cmp.wrong_pupil_own);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  test("b: saved line equal after removing (100분) goes to wrong_pupil_own and too_many", () => {
    const cmp = compareRecords({
      days: [
        dayEntry({
          pupil: "1001",
          sProgress: "- 월말평가(100분)가 진행됨.",
          aProgress: "- 월말평가가 진행됨",
        }),
        dayEntry({
          pupil: "1002",
          sProgress: "- 월말평가가 진행됨",
          aProgress: "- 월말평가가 진행됨",
        }),
      ],
    });
    expect(cmp.wrong_pupil).toHaveLength(0);
    expect(cmp.wrong_pupil_own).toEqual([
      { day: DAY, pupil: "1001", other_pupil: "1002", field: "progress", line: "- 월말평가가 진행됨", rule: "bracket_in_own_line" },
    ]);
    expect(cmp.too_many).toEqual([
      { day: DAY, pupil: "1001", field: "progress", line: "- 월말평가가 진행됨" },
    ]);
  });

  test("c: subset limit allows 6 bracketed pieces in saved line and rejects 7", () => {
    const ok = compareRecords({
      days: [
        dayEntry({ pupil: "1001", sProgress: "- 가(1분)(2분)(3분)(4분)(5분)(6분) 완료", aProgress: "- 가 완료" }),
        dayEntry({ pupil: "1002", sProgress: "- 가 완료", aProgress: "- 가 완료" }),
      ],
    });
    expect(ok.wrong_pupil).toHaveLength(0);
    expect(ok.wrong_pupil_own).toHaveLength(1);

    const tooManyParens = compareRecords({
      days: [
        dayEntry({ pupil: "1001", sProgress: "- 가(1분)(2분)(3분)(4분)(5분)(6분)(7분) 완료", aProgress: "- 가 완료" }),
        dayEntry({ pupil: "1002", sProgress: "- 가 완료", aProgress: "- 가 완료" }),
      ],
    });
    expect(tooManyParens.wrong_pupil).toHaveLength(1);
    expect(tooManyParens.wrong_pupil_own).toHaveLength(0);
  });

  test("c: planted mix-ups still count as wrong_pupil", () => {
    const cases: { name: string; days: DayCompareInput[] }[] = [
      {
        name: "different number 11 vs 1",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 하브루타 11문항 완료", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
      {
        name: "adjacent digit before needle 11문항 vs 1문항",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 하브루타 11문항 완료", aProgress: "- 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 1문항 완료", aProgress: "- 1문항 완료" }),
        ],
      },
      {
        name: "different number 1 vs 11",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 11문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 11문항 완료", aProgress: "- 하브루타 11문항 완료" }),
        ],
      },
      {
        name: "different date in brackets",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 월말평가(2026-12-28) 안내", aProgress: "- 월말평가(2026-12-29) 안내" }),
          dayEntry({ pupil: "1002", sProgress: "- 월말평가(2026-12-29) 안내", aProgress: "- 월말평가(2026-12-29) 안내" }),
        ],
      },
      {
        name: "brackets only in A line",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 월말평가가 진행됨", aProgress: "- 월말평가(100분)가 진행됨" }),
          dayEntry({ pupil: "1002", sProgress: "- 월말평가(100분)가 진행됨", aProgress: "- 월말평가(100분)가 진행됨" }),
        ],
      },
      {
        name: "own saved line on another day only",
        days: [
          dayEntry({ day: OTHER_DAY, pupil: "1001", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ day: DAY, pupil: "1001", sProgress: "- 다른 진도", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ day: DAY, pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
      {
        name: "own saved line in another field only",
        days: [
          dayEntry({ pupil: "1001", sHomework: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
      {
        name: "no own saved line at all",
        days: [
          dayEntry({ pupil: "1001", sProgress: "", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
    ];
    for (const c of cases) {
      const cmp = compareRecords({ days: c.days });
      expect(cmp.wrong_pupil, c.name).toHaveLength(1);
      expect(cmp.wrong_pupil_own, c.name).toHaveLength(0);
    }
  });

  test("reviewer inputs A and B, non-unit brackets, and single-use own line stay wrong_pupil", () => {
    const cases: { name: string; days: DayCompareInput[] }[] = [
      {
        name: "input A: trailing 예정",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 하브루타 1문항 완료 예정", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
      {
        name: "input A: trailing 완료 못 함",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 하브루타 1문항 완료 못 함", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
        ],
      },
      {
        name: "input B: own line already in A excuses nothing",
        days: [
          dayEntry({
            pupil: "1001",
            sProgress: "- 월말평가(100분)가 진행됨",
            aProgress: "- 월말평가(100분)가 진행됨\n- 월말평가가 진행됨",
          }),
          dayEntry({ pupil: "1002", sProgress: "- 월말평가가 진행됨", aProgress: "- 월말평가가 진행됨" }),
        ],
      },
      {
        name: "a line that has moved: its owner has lost it on the screen",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 유사클리닉 9문항·하브루타 1문항 완료, DailyTest 기본·발전 35점", aProgress: "- 하브루타 1문항 완료" }),
          dayEntry({ pupil: "1002", sProgress: "- 하브루타 1문항 완료", aProgress: "" }),
        ],
      },
      {
        name: "non-unit bracket (취소) is never removed",
        days: [
          dayEntry({ pupil: "1001", sProgress: "- 월말평가(취소)가 진행됨", aProgress: "- 월말평가가 진행됨" }),
          dayEntry({ pupil: "1002", sProgress: "- 월말평가가 진행됨", aProgress: "- 월말평가가 진행됨" }),
        ],
      },
    ];
    for (const c of cases) {
      const cmp = compareRecords({ days: c.days });
      expect(cmp.wrong_pupil, c.name).toHaveLength(1);
      expect(cmp.wrong_pupil_own, c.name).toHaveLength(0);
    }

    const reused = compareRecords({
      days: [
        dayEntry({
          pupil: "1001",
          sProgress: "- 개념서 1문항 완료, 하브루타 1문항 완료",
          aProgress: "- 개념서 1문항 완료\n- 하브루타 1문항 완료",
        }),
        dayEntry({
          pupil: "1002",
          sProgress: "- 개념서 1문항 완료\n- 하브루타 1문항 완료",
          aProgress: "- 개념서 1문항 완료\n- 하브루타 1문항 완료",
        }),
      ],
    });
    expect(reused.wrong_pupil_own).toHaveLength(1);
    expect(reused.wrong_pupil).toHaveLength(1);
  });
});

describe("metrics verdict for relaxed limits", () => {
  function makeComparison(o: { wrongPupilCount: number; textsRefused?: number; textsCompared?: number }): ComparisonResult {
    const emptyShare = { matched: 0, total: 0, percent: null };
    return {
      pupil_days: 7,
      decisions: { matched: 1, total: 1, percent: 100 },
      decisions_typed: emptyShare,
      too_many: [],
      wrong_pupil: Array.from({ length: o.wrongPupilCount }, () => ({
        day: DAY,
        pupil: "1001",
        other_pupil: "1002",
        field: "progress" as const,
        line: "- 하브루타 1문항 완료",
      })),
      wrong_pupil_own: [],
      saved_unknown: 0,
      own_words: emptyShare,
      from_record: emptyShare,
      by_code: emptyShare,
      memo_from_record: emptyShare,
      by_day: {},
      by_field: {
        attendance: emptyShare,
        daily_test: emptyShare,
        previous_homework: emptyShare,
        progress: emptyShare,
        homework: emptyShare,
        memo: emptyShare,
      },
      by_cause: { no_press: 0, no_source: 0, refused: 0, differs: 0, extra: 0 },
      by_miss_code: {},
      typed_by_kind: { corrections: 0, havruta: 0, certification: 0, review: 0, section_under_way: 0, other: 0 },
      no_source: 0,
      by_code_count: 0,
      not_resolved: 13,
      draft_failures: 0,
      texts_equal: 0,
      texts_total: 7,
      texts_compared: o.textsCompared ?? 1,
      texts_left: 0,
      text_diffs: [],
      texts_refused: o.textsRefused ?? 6,
      texts_changed: 0,
      text_changes: [],
      drift: 0,
      misses: [],
      unrecorded_by_kind: {},
      outside_by_why: {},
      clinics: { chosen: 0, matched_print: 0, missing_print: 0 },
    };
  }

  test("d: texts 0/7 and not_resolved 13 are ready (exit 0); wrong_pupil 1 is trial (exit 1)", () => {
    const ready = buildMetrics({
      comparison: makeComparison({ wrongPupilCount: 0 }),
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 7, total: 7 },
      copyDifferences: 0,
      notResolved: 13,
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
    });
    expect(ready.verdict).toBe("ready");
    expect(ready.exitCode).toBe(0);
    const wpIdx = ready.metrics.findIndex((m) => m.name === "wrong_pupil");
    expect(ready.metrics[wpIdx + 1]).toEqual({ name: "wrong_pupil_own", value: 0, limit: null, ok: null, engine: "ont" });
    expect(ready.metrics.find((m) => m.name === "texts")).toEqual({
      name: "texts",
      value: 0,
      limit: null,
      ok: null,
      engine: "ont",
      denominator: 7,
    });
    expect(ready.metrics.find((m) => m.name === "not_resolved")).toEqual({
      name: "not_resolved",
      value: 13,
      limit: null,
      ok: null,
      engine: "ont",
    });
    expect(ready.metrics.find((m) => m.name === "trial_reasons")).toBeUndefined();

    const trial = buildMetrics({
      comparison: makeComparison({ wrongPupilCount: 1 }),
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 7, total: 7 },
      copyDifferences: 0,
      notResolved: 13,
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
    });
    expect(trial.verdict).toBe("trial");
    expect(trial.exitCode).toBe(1);
    expect(trial.metrics.find((m) => m.name === "trial_reasons")?.value).toBe("limit_failed:wrong_pupil");
  });

  test("all drafts refused gives verdict trial by texts_compared", () => {
    const cmp = compareRecords({
      days: [
        {
          ...dayEntry({ pupil: "1001", sProgress: "- 하브루타 1문항 완료", aProgress: "- 하브루타 1문항 완료" }),
          draftError: "dailyrecord_rules_failed",
        },
      ],
    });
    expect(cmp.texts_compared).toBe(0);
    expect(cmp.texts_refused).toBe(1);
    expect(cmp.texts_changed).toBe(0);
    const res = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 1, total: 1 },
      copyDifferences: 0,
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
    });
    expect(res.verdict).toBe("trial");
    expect(res.exitCode).toBe(1);
    expect(res.metrics.find((m) => m.name === "texts_compared")).toEqual({
      name: "texts_compared",
      value: 0,
      limit: 1,
      ok: false,
      engine: "ont",
    });
    expect(res.metrics.find((m) => m.name === "trial_reasons")?.value).toBe("limit_failed:texts_compared");
  });

  test("texts_left counts text fields left empty while known server text stays", () => {
    const cmp = compareRecords({
      days: [
        {
          day: DAY,
          pupil: "1001",
          A: emptyRecord(),
          S: { ...emptyRecord(), attendance: "Y", progress: "- 진도", lessonMemo: "- 메모" },
          T: { ...emptyRecord(), attendance: "Y", progress: "- 진도", lessonMemo: "- 메모" },
          decisions: [],
          results: [],
          askedDraft: true,
        },
      ],
    });
    expect(cmp.texts_compared).toBe(1);
    expect(cmp.texts_left).toBe(2);
    expect(cmp.texts_changed).toBe(0);
    const res = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 1, total: 1 },
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
    });
    expect(res.metrics.find((m) => m.name === "texts_compared")).toEqual({
      name: "texts_compared",
      value: 1,
      limit: 1,
      ok: true,
      engine: "ont",
    });
    expect(res.metrics.find((m) => m.name === "texts_left")).toEqual({
      name: "texts_left",
      value: 2,
      limit: null,
      ok: null,
      engine: "ont",
    });
  });
});

describe("draftRecordT empty codes", () => {
  test("e: omits empty codes from notes and keeps non-empty ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gang-a-draft-t-"));
    let capturedNotes = "";
    const wallRun: Run = async (_program, argv) => {
      const notesArg = argv.find((a) => a.startsWith("--teacher-notes="));
      if (notesArg) capturedNotes = readFileSync(notesArg.slice("--teacher-notes=".length), "utf8");
      return { exit: 0, stdout: draftStdout({ dailyTestAssessment: "8" }), stderr: "" };
    };
    try {
      const emptyRes = await draftRecordT(wallRun, {
        pupil: "1001",
        day: DAY,
        A: { ...emptyRecord(), progress: "- 진도", homework: "- 숙제", lessonMemo: "- 메모" },
        dir,
      });
      expect(emptyRes.ok).toBe(true);
      expect(capturedNotes).not.toContain("dailyTestAssessment =");
      expect(capturedNotes).not.toContain("previousHomeworkAssessment =");
      expect(capturedNotes).not.toContain("attendance =");

      const setRes = await draftRecordT(wallRun, {
        pupil: "1001",
        day: DAY,
        A: { ...emptyRecord(), progress: "- 진도", attendance: "Y", dailyTestAssessment: "8" },
        dir,
      });
      expect(setRes.ok).toBe(true);
      expect(capturedNotes).toContain("dailyTestAssessment = 8");
      expect(capturedNotes).toContain("attendance = Y");
      expect(capturedNotes).not.toContain("previousHomeworkAssessment =");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("e: empty code in A does not count as an A-vs-T difference", () => {
    const left = dayEntry({ pupil: "1001", a: { dailyTestAssessment: "" }, t: { dailyTestAssessment: "8" } });
    // The server has "8" and keeps it: no difference. The server has nothing and the tool would write "8" unseen: one.
    const same = compareRecords({ days: [{ ...left, S: { ...emptyRecord(), dailyTestAssessment: "8" } }] });
    expect(same.texts_equal).toBe(1);
    expect(same.text_diffs).toHaveLength(0);
    const unseen = compareRecords({ days: [left] });
    expect(unseen.texts_changed).toBe(1);

    const diff = compareRecords({
      days: [
        dayEntry({
          pupil: "1001",
          a: { dailyTestAssessment: "7" },
          t: { dailyTestAssessment: "8" },
        }),
      ],
    });
    expect(diff.texts_equal).toBe(0);
    expect(diff.text_diffs).toHaveLength(1);
  });
});
