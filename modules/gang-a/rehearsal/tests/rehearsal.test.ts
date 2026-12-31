import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answer as fakeAnswer, emptyWorld, modes, type World } from "../../contract/fake/edu-ops.ts";
import { HOMEWORK, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import type { Run } from "../../contract/job/carry-out.ts";
import { recordKey, storeRef } from "../../contract/keys.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { books as inventedBooks, writeAll as writeInventedSources } from "../../copy/invented/sources.ts";
import { UNBUILT } from "../../contract/job/unbuilt.ts";
import { Engine } from "../../copy/store.ts";
import { OntStore } from "../../service/store.ts";
import { House, memory, real, engineIsHere } from "../../service/tests/house.ts";
import {
  diffTrackedAdded,
  notesFileMatchesA,
  runWayBack,
  snapshotTrackedKeys,
  verifyWayBackDir,
} from "../back-check.ts";
import {
  compareRecords,
  contentLines,
  emptyCode,
  emptyRecord,
  recordFieldsFromDraft,
  recordFieldsFromGet,
  recordFieldsFromStore,
  type ComparableDecision,
  type RecordFields,
} from "../compare.ts";
import {
  checkFreeze,
  checkFreezeResolutions,
  checkSecondList,
  joinDecisionsAndResolutions,
  parseDecisionsJsonl,
  parseResolutionsJsonl,
  RehearsalRefusal,
  writeFreeze,
  type Decision,
  type ResolvedPress,
} from "../decisions.ts";
import { jobNoPress } from "../effects.ts";
import { checkStoreLeaks, faultOf, main as rehearsalMain, prepareOwnedDir, REHEARSAL_MARK, reportFault, runNeeds } from "../main.ts";
import { decisionToPress, draftRecordT, fetchBoard, replayDayDecisions, sendPressHttp, type PressInput } from "../presses.ts";
import { buildPairs, scoreJudges, type JudgeAnswer, type JudgeScoreResult } from "../judge.ts";
import { assertNoPrivateData, buildMetrics, formatMetrics, writePrivateReport } from "../report.ts";
import { createWall, ForbiddenCallError, ledgerDigest, rowsDigest } from "../wall.ts";

const makeTmp = (name: string): string => mkdtempSync(join(tmpdir(), `gang-a-rehearsal-${name}-`));
const withTmp = async (name: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const d = makeTmp(name);
  try { await fn(d); } finally { rmSync(d, { recursive: true, force: true }); }
};

const rec = (overrides: Partial<RecordFields> = {}): RecordFields => ({ ...emptyRecord(), ...overrides });
const dec = (overrides: Partial<Decision> & Pick<Decision, "id" | "field" | "kind">): Decision => ({
  day: TODAY,
  pupil: PUPILS.vega.lms,
  value: "",
  source: { file: "notes.txt", line: 1 },
  after_save: false,
  ...overrides,
});
const cdec = (overrides: Partial<ComparableDecision> & Pick<ComparableDecision, "id" | "field" | "kind">): ComparableDecision => ({
  day: TODAY,
  pupil: PUPILS.vega.lms,
  value: "",
  source: { file: "notes.txt", line: 1 },
  after_save: false,
  ...overrides,
});
const rpress = (overrides: Partial<ResolvedPress> & Pick<ResolvedPress, "id" | "field" | "kind">): ResolvedPress => ({
  rIndex: 0,
  day: TODAY,
  pupil: PUPILS.vega.lms,
  value: "",
  source: { file: "notes.txt", line: 1 },
  after_save: false,
  list: "first",
  ...overrides,
});

const fakeRunFromWorld = (world: World): Run => async (program, argv) => {
  if (program !== "edu-ops") return { exit: 1, stdout: "", stderr: "not edu-ops" };
  const a = fakeAnswer(argv, world, modes("ok"));
  return { exit: a.exit, stdout: a.stdout, stderr: "" };
};

const seedFakeWorldRow = (world: World, pupilLms: string, day: string, r: RecordFields): void => {
  world.rows[`${pupilLms}|${day}`] = {
    progress: r.progress,
    homework: r.homework,
    lessonMemo: r.lessonMemo,
    attendance: r.attendance || " ",
    dailyTestAssessment: r.dailyTestAssessment || "-1",
    previousHomeworkAssessment: r.previousHomeworkAssessment || "-1",
  };
};

/** Helper: a clean baseline invented day comparison input. */
function cleanBaseline(): { A: RecordFields; S: RecordFields; T: RecordFields; decisions: ComparableDecision[] } {
  const base = rec({
    attendance: "Y",
    dailyTestAssessment: "9",
    previousHomeworkAssessment: "4",
    progress: "- Orrery 1-1, Prime factors 완료\n- Orrery 1-1, Prime factors 개념백지테스트 완료",
    homework: "- 2027-01-18까지\n- Common divisors, step 2, 8문항",
    lessonMemo: "- Focused well today.",
  });
  const decisions: ComparableDecision[] = [
    cdec({ id: "d-att", field: "attendance", kind: "attendance", value: "Y" }),
    cdec({ id: "d-dt", field: "daily_test", kind: "daily_test_points", value: { sitting: SITTINGS.vega_after, final_points: "90" } }),
    cdec({ id: "d-hwc", field: "previous_homework", kind: "homework_check", value: { grade: "4", all_done: true } }),
    cdec({ id: "d-prog1", field: "progress", kind: "section_done", value: { line: "- Orrery 1-1, Prime factors 완료", section: "ZZ01|11|1", verdict: "done" } }),
    cdec({ id: "d-prog2", field: "progress", kind: "blank_test_done", value: { line: "- Orrery 1-1, Prime factors 개념백지테스트 완료", unit: "ZZ01|11", done: true } }),
    cdec({ id: "d-hwg", field: "homework", kind: "homework_given", value: { due_on: "2027-01-18", text: "- 2027-01-18까지\n- Common divisors, step 2, 8문항", units: ["ZZ01|12|2"], item_count: 8, free_days: 4 } }),
    cdec({ id: "d-memo", field: "memo", kind: "memo", value: "- Focused well today." }),
  ];
  return { A: { ...base }, S: { ...base }, T: { ...base }, decisions };
}

function resultsFor(decisions: readonly ComparableDecision[], list: "first" | "second" = "first") {
  return decisions.map((d) => ({
    id: d.id,
    day: d.day,
    pupil: d.pupil,
    field: d.field,
    kind: d.kind,
    outcome: "kept" as const,
    unbuilt: false,
    source: d.source,
    after_save: d.after_save,
    list,
    value: d.value,
  }));
}

describe("F1 decisions and freeze", () => {
  test("F1 accepts cli beside prompt_at, field none, pupil word, string value; faults leak no line text", () => {
    const valid = [
      dec({
        id: "d-real-1",
        pupil: "Vega",
        field: "none",
        kind: "note",
        value: "his words as string",
        source: { prompt_at: "2027-01-11T09:00:00Z", cli: "claude" },
      }),
      dec({ id: "d-real-2", pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y" }),
    ];
    expect(parseDecisionsJsonl(`${valid.map((d) => JSON.stringify(d)).join("\n")}\n`)).toHaveLength(2);

    const secret = "SECRET-PUPIL-TEXT-12345";
    try {
      parseDecisionsJsonl(`${JSON.stringify(valid[0])}\n{broken ${secret}\n`);
      throw new Error("expected throw");
    } catch (e) {
      expect(e).toBeInstanceOf(RehearsalRefusal);
      expect((e as Error).message).toContain("line:2");
      expect((e as Error).message).toContain("invalid_json");
      expect((e as Error).message).not.toContain(secret);
    }

    try {
      parseDecisionsJsonl(`${JSON.stringify({ id: "d-bad", day: TODAY, pupil: secret, field: "attendance", kind: "x", value: { obj: secret }, source: "memory", after_save: false })}\n`);
      throw new Error("expected throw");
    } catch (e) {
      expect(e).toBeInstanceOf(RehearsalRefusal);
      expect((e as Error).message).toContain("line:1");
      expect((e as Error).message).toContain("invalid_decision");
      expect((e as Error).message).not.toContain(secret);
    }
  });

  test("F1 freeze writes digest of D and notes with time, and run enforces not_frozen / changed_after_freeze / seen_before_freeze", async () => {
    await withTmp("f1", (dir) => {
      const dPath = join(dir, "d1.jsonl");
      const nPath = join(dir, "notes.txt");
      const fPath = join(dir, "d1.freeze.json");
      const sPath = join(dir, "s.json");
      writeFileSync(dPath, `${JSON.stringify(dec({ id: "d-1", field: "attendance", kind: "attendance", value: "Y" }))}\n`);
      writeFileSync(nPath, "[codes]\nattendance = Y\n");

      expect(checkFreeze({ list: "first", decisionsPath: dPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: false, code: "not_frozen" });

      const freezeTime = new Date("2027-01-11T09:00:00Z");
      const frozen = writeFreeze({ list: "first", decisionsPath: dPath, notesPaths: [nPath], outPath: fPath, now: () => freezeTime });
      expect(frozen.frozen_at).toBe("2027-01-11T09:00:00.000Z");
      expect(checkFreeze({ list: "first", decisionsPath: dPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: true });

      writeFileSync(sPath, "{}");
      const older = new Date("2027-01-11T08:00:00Z");
      utimesSync(sPath, older, older);
      expect(checkFreeze({ list: "first", decisionsPath: dPath, freezePath: fPath, notesPaths: [nPath], sFiles: [sPath] })).toMatchObject({ ok: false, code: "seen_before_freeze" });

      const newer = new Date("2027-01-11T10:00:00Z");
      utimesSync(sPath, newer, newer);
      expect(checkFreeze({ list: "first", decisionsPath: dPath, freezePath: fPath, notesPaths: [nPath], sFiles: [sPath] })).toMatchObject({ ok: true });

      writeFileSync(dPath, `${JSON.stringify(dec({ id: "d-1", field: "attendance", kind: "attendance", value: "N" }))}\n`);
      expect(checkFreeze({ list: "first", decisionsPath: dPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: false, code: "changed_after_freeze" });
    });
  });

  test("F1 second list must be from_record and may not overlap the first list (normalizes pupil names)", () => {
    const first = [dec({ id: "d-1", pupil: "Vega", field: "attendance", kind: "attendance", value: "Y", source: { prompt_at: "2027-01-11T09:00:00Z", cli: "claude" } })];
    const okSecond = [dec({ id: "d-2", field: "memo", kind: "memo", value: "- line", source: "from_record" })];
    expect(checkSecondList(first, okSecond)).toEqual({ ok: true });
    expect(checkSecondList([dec({ id: "d-0", field: "memo", kind: "memo", value: "- x", source: "from_record" })], okSecond)).toMatchObject({ ok: false, code: "from_record_in_first" });
    expect(checkSecondList(first, [dec({ id: "d-2", field: "memo", kind: "memo", value: "- x", source: "memory" })])).toMatchObject({ ok: false, code: "not_from_record_in_second" });
    expect(checkSecondList(first, [dec({ id: "d-2", pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "from_record" })], (p) => p === "Vega" ? PUPILS.vega.lms : p)).toMatchObject({ ok: false, code: "second_overlaps_first" });
  });
});

describe("F1b resolutions R, freeze, join, multi-R, and needs", () => {
  test("F1b parses valid R lines (press kinds and outside) and rejects bad lines without leaking text", () => {
    const lines = [
      JSON.stringify({ of: "d-1", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }),
      JSON.stringify({ of: "d-2", kind: "outside", why: "talk_note" }),
      JSON.stringify({ of: "d-3", day: TODAY, pupil: PUPILS.vega.lms, kind: "homework_check", value: { grade: "4", all_done: true } }),
    ].join("\n");
    expect(parseResolutionsJsonl(lines)).toHaveLength(3);

    const secret = "SECRET-R-TEXT-999";
    try {
      parseResolutionsJsonl(`${JSON.stringify({ of: "d-bad", day: TODAY, pupil: PUPILS.vega.lms, kind: secret, value: secret })}\n`);
      throw new Error("expected throw");
    } catch (e) {
      expect(e).toBeInstanceOf(RehearsalRefusal);
      expect((e as Error).message).toContain("line:1");
      expect((e as Error).message).not.toContain(secret);
    }
  });

  test("F1b freeze for --r and --r2 verifies target, list, digest and seen_before_freeze", async () => {
    await withTmp("f1b-freeze", (dir) => {
      const rPath = join(dir, "r1.jsonl");
      const nPath = join(dir, "notes.txt");
      const fPath = join(dir, "r1.freeze.json");
      const sPath = join(dir, "s.json");
      writeFileSync(rPath, `${JSON.stringify({ of: "d-1", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" })}\n`);
      writeFileSync(nPath, "notes\n");
      expect(checkFreezeResolutions({ list: "first", resolutionsPath: rPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: false, code: "not_frozen" });

      const t0 = new Date("2027-01-11T09:00:00Z");
      const manifest = writeFreeze({ list: "first", target: "r", decisionsPath: rPath, notesPaths: [nPath], outPath: fPath, now: () => t0 });
      expect(manifest.target).toBe("r");
      expect(checkFreezeResolutions({ list: "first", resolutionsPath: rPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: true });
      // Wrong target (D check against R freeze) -> refused
      expect(checkFreeze({ list: "first", decisionsPath: rPath, freezePath: fPath, notesPaths: [nPath] })).toMatchObject({ ok: false, code: "changed_after_freeze" });

      writeFileSync(sPath, "{}");
      utimesSync(sPath, new Date("2027-01-11T08:00:00Z"), new Date("2027-01-11T08:00:00Z"));
      expect(checkFreezeResolutions({ list: "first", resolutionsPath: rPath, freezePath: fPath, notesPaths: [nPath], sFiles: [sPath] })).toMatchObject({ ok: false, code: "seen_before_freeze" });
    });
  });

  test("F1b join enforces resolved_nothing, not_resolved, outside, and multi-R per D", () => {
    const ds: Decision[] = [
      dec({ id: "d-multi", field: "progress", kind: "p", value: "two steps" }),
      dec({ id: "d-out", field: "none", kind: "c", value: "aside" }),
      dec({ id: "d-miss", field: "memo", kind: "m", value: "forgot R" }),
    ];
    const rs = parseResolutionsJsonl([
      JSON.stringify({ of: "d-multi", day: TODAY, pupil: PUPILS.vega.lms, kind: "section_done", value: { line: "- Step 1", section: "ZZ01|11|1", verdict: "done" } }),
      JSON.stringify({ of: "d-multi", day: TODAY, pupil: PUPILS.vega.lms, kind: "blank_test_done", value: { line: "- Step 2", unit: "ZZ01|11", done: true } }),
      JSON.stringify({ of: "d-out", kind: "outside", why: "clinic_talk" }),
    ].join("\n"));

    const joined = joinDecisionsAndResolutions(ds, rs, "first");
    expect(joined.ok).toBe(true);
    if (joined.ok) {
      expect(joined.presses).toHaveLength(2);
      expect(joined.presses.map((p) => [p.id, p.rIndex, p.kind])).toEqual([
        ["d-multi", 0, "section_done"],
        ["d-multi", 1, "blank_test_done"],
      ]);
      expect(joined.outside).toHaveLength(1);
      expect(joined.outside[0]?.why).toBe("clinic_talk");
      expect(joined.unresolved.map((u) => u.id)).toEqual(["d-miss"]);
    }

    const bad = joinDecisionsAndResolutions(ds, [...rs, { of: "d-ghost", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }], "first");
    expect(bad).toMatchObject({ ok: false, code: "resolved_nothing" });

    // Multi-R: D counts as pressed only when ALL of its R lines were taken.
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: rec({ progress: "- Step 1\n- Step 2" }),
        S: rec({ progress: "- Step 1\n- Step 2" }),
        T: rec({ progress: "- Step 1\n- Step 2" }),
        decisions: [ds[0]!],
        results: [
          { id: "d-multi", rIndex: 0, day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "section_done", unbuilt: false, outcome: "kept", source: ds[0]!.source, after_save: false, list: "first", value: { line: "- Step 1" } },
          { id: "d-multi", rIndex: 1, day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "blank_test_done", unbuilt: false, outcome: "refused", code: "unit_missing", source: ds[0]!.source, after_save: false, list: "first", value: { line: "- Step 2" } },
        ],
        askedDraft: false,
      }],
    });
    expect(cmp.decisions.matched).toBe(0);
    expect(cmp.decisions.total).toBe(2);
    expect(cmp.by_cause.refused).toBe(2);
  });

  test("F1b needs writes morning board (units, open sections, homework, papers) and empty R template without calling edu-ops or reading S", async () => {
    await withTmp("f1b-needs", (dir) => {
      const src = writeInventedSources(dir);
      const out = join(dir, "needs-out");
      const dPath = join(dir, "d.jsonl");
      writeFileSync(dPath, [
        JSON.stringify(dec({ id: "d-n1", day: "2027-01-06", pupil: "Vega 베가", field: "progress", kind: "p", value: "some words" })),
        JSON.stringify(dec({ id: "d-n2", day: "2027-01-06", pupil: PUPILS.vega.lms, field: "previous_homework", kind: "h", value: "checked" })),
      ].join("\n") + "\n");

      const code = runNeeds({ dPath, from: src.from, daysDir: src.days, on: "2027-01-06", out, books: inventedBooks() });
      expect(code).toBe(0);

      const board = JSON.parse(readFileSync(join(out, "board-2027-01-06.json"), "utf8")) as {
        day: string;
        pupils: { lms: string; units: { key: string; title: string }[]; open_sections: unknown[]; homework: unknown[]; papers: unknown[] }[];
      };
      expect(board.day).toBe("2027-01-06");
      expect(board.pupils).toHaveLength(1);
      expect(board.pupils[0]?.lms).toBe(PUPILS.vega.lms);
      expect(board.pupils[0]?.units.length).toBeGreaterThan(0);
      expect(board.pupils[0]?.open_sections.length).toBeGreaterThan(0);
      expect(Array.isArray(board.pupils[0]?.homework)).toBe(true);
      expect(Array.isArray(board.pupils[0]?.papers)).toBe(true);

      const template = readFileSync(join(out, "r-2027-01-06.template.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { of: string; day: string; pupil: string; kind: string; value: unknown });
      expect(template).toEqual([
        { of: "d-n1", day: "2027-01-06", pupil: PUPILS.vega.lms, kind: "", value: null },
        { of: "d-n2", day: "2027-01-06", pupil: PUPILS.vega.lms, kind: "", value: null },
      ]);
      expect(existsSync(join(out, "calls.jsonl"))).toBe(false);
    });
  });
});

describe("F2 store leak checks", () => {
  test("F2 detects lesson_record on or after day and sitting taken after day", () => {
    const clean = { all: (t: string) => t === "lesson_record" ? [{ key: "r1", props: { lesson_on: "2027-01-06" } }] : [{ key: "s1", props: { taken_on: TODAY } }] };
    expect(checkStoreLeaks(clean, TODAY)).toEqual({ ok: true });

    const leakRec = { all: (t: string) => t === "lesson_record" ? [{ key: "r1", props: { lesson_on: TODAY } }] : [] };
    expect(checkStoreLeaks(leakRec, TODAY)).toMatchObject({ ok: false, code: "day_leaks" });

    const leakFutureRec = { all: (t: string) => t === "lesson_record" ? [{ key: "r1", props: { lesson_on: "2027-01-12" } }] : [] };
    expect(checkStoreLeaks(leakFutureRec, TODAY)).toMatchObject({ ok: false, code: "day_leaks" });

    const leakSit = { all: (t: string) => t === "sitting" ? [{ key: "s1", props: { taken_on: "2027-01-12" } }] : [] };
    expect(checkStoreLeaks(leakSit, TODAY)).toMatchObject({ ok: false, code: "day_leaks" });
  });
});

describe("F3 R to presses and HTTP replay through in-process service", () => {
  test("F3 maps every required R kind to its contract press and marks typed progress/homework as no_press", async () => {
    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: "https://gang-a.invalid", day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const b1 = await fetchBoard(ctx, 1);
      const revs = new Map(b1.rows.map((r) => [`${r.part === "homework" ? "homework" : r.part === "section" ? "section_state" : r.part}:${r.key}`, r.revision]));

      const hw = decisionToPress(rpress({ id: "hw", field: "previous_homework", kind: "homework_check", value: { homework: HOMEWORK.vega, grade: "4", all_done: true } }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-hw1", at: timeAt(1) });
      expect(hw.kind).toBe("press");
      if (hw.kind === "press") expect(hw.pressName).toBe("check_homework");

      const att = decisionToPress(rpress({ id: "att", field: "attendance", kind: "attendance", value: "Y" }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-att1", at: timeAt(1) });
      expect(att.kind).toBe("press");
      if (att.kind === "press") expect(att.pressName).toBe("write_record");

      const absent = decisionToPress(rpress({ id: "abs", field: "attendance", kind: "not_here", value: { reason: "ill", homework: HOMEWORK.vega } }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-abs1", at: timeAt(1) });
      expect(absent.kind).toBe("press");
      if (absent.kind === "press") expect(absent.pressName).toBe("not_here");

      const hwg = decisionToPress(rpress({ id: "hwg", field: "homework", kind: "homework_given", value: { due_on: "2027-01-18", text: "- 2027-01-18까지\n- step 2", units: ["ZZ01|12|2"], item_count: 8, free_days: 4 } }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-hwg1", at: timeAt(1) });
      expect(hwg.kind).toBe("press");
      if (hwg.kind === "press") { expect(hwg.pressName).toBe("set_homework"); expect(hwg.unbuilt).toBe(UNBUILT.includes("next_time")); }

      const dt = decisionToPress(rpress({ id: "dt", field: "daily_test", kind: "daily_test_points", value: { sitting: SITTINGS.rigel, answers: [{ attempt_item: `${SITTINGS.rigel}|7`, result: "right" }], final_points: "90" } }), { pupilKey: PUPILS.rigel.key, board: b1, revisions: revs, tap: "tap-rehearsal-dt1", at: timeAt(1) });
      expect(dt.kind).toBe("press");
      if (dt.kind === "press") { expect(dt.pressName).toBe("mark_answers"); expect(dt.unbuilt).toBe(UNBUILT.includes("marks")); }

      const sec = decisionToPress(rpress({ id: "sec", field: "other", kind: "section_done", value: { section_state: `${PUPILS.vega.key}|ZZ01|11|1`, verdict: "done", with_items: [] } }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-sec1", at: timeAt(1) });
      expect(sec.kind).toBe("press");
      if (sec.kind === "press") expect(sec.pressName).toBe("judge_section");

      const blank = decisionToPress(rpress({ id: "blk", field: "progress", kind: "blank_test_done", value: { unit: "ZZ01|11", done: true } }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-blk1", at: timeAt(1) });
      expect(blank.kind).toBe("press");
      if (blank.kind === "press") { expect(blank.pressName).toBe("keep_step"); expect(blank.unbuilt).toBe(UNBUILT.includes("lesson_steps")); }

      const memo = decisionToPress(rpress({ id: "mem", field: "memo", kind: "memo", value: "- Good focus" }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-mem1", at: timeAt(1) });
      expect(memo.kind).toBe("press");
      if (memo.kind === "press") expect(memo.pressName).toBe("write_record");

      expect(decisionToPress(rpress({ id: "pt", field: "progress", kind: "progress_text", value: "- raw" }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-pt1", at: timeAt(1) }).kind).toBe("no_press");
      expect(decisionToPress(rpress({ id: "ht", field: "homework", kind: "homework_text", value: "- raw" }), { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-rehearsal-ht1", at: timeAt(1) }).kind).toBe("no_press");
    } finally {
      await h.close();
    }
  }, 20_000);

  test("F3 replays presses over HTTP with effects off and records refused presses as misses with code", async () => {
    const h = new House((x) => memory(x.clock));
    h.settings.effects = "off";
    await h.open({
      ops: {
        others: () => Promise.resolve({}),
        ask: (c) => {
          if (c.op === "dailyrecord.get") return Promise.resolve({ is: "ok", data: { records: [{ lessonDate: TODAY, recordStatus: "observed", fields: [] }] } });
          if (c.op === "dailyrecord.draft") return Promise.resolve({ is: "ok", data: { composed: { progress: [] }, suggestions: [] } });
          if (c.op === "dailyrecord.check") return Promise.resolve({ is: "ok", data: { errors: 0, warnings: 0, violations: [] } });
          if (c.op === "item_bank.find") return Promise.resolve({ is: "ok", data: { items: [{ key: "900000004002", label: "2", type: "81001", difficulty: "2", form: "obj" }], totalCount: 1, missing: { nothing: true, types: [] } } });
          return Promise.resolve({ is: "refused", code: "unavailable" });
        },
      },
    });
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key }, teacher: "t-1", now: h.clock };
      const ds: PressInput[] = [
        rpress({ id: "d-hw", field: "previous_homework", kind: "homework_check", value: { homework: HOMEWORK.vega, grade: "4", all_done: true } }),
        rpress({ id: "d-memo", field: "memo", kind: "memo", value: "- Checked in rehearsal" }),
        rpress({ id: "d-missing-hw", field: "previous_homework", kind: "homework_check", pupil: PUPILS.rigel.lms, value: { homework: "h-does-not-exist", grade: "4", all_done: true } }),
      ];
      const out = await replayDayDecisions(ctx, ds);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-hw")?.outcome).toBe("kept");
      expect(byId.get("d-memo")?.outcome).toBe("kept");
      expect(byId.get("d-missing-hw")?.outcome).toBe("refused");
      expect(byId.get("d-missing-hw")?.code).toBeTruthy();

      const stored = h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY));
      expect(stored?.props["lesson_memo"]).toBe("- Checked in rehearsal");
      expect(h.behind.play.get("homework", HOMEWORK.vega)?.props["grade"]).toBe("4");
      expect(out.askedDraft).toBe(false);
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F4, F5, F6, F7 pure comparison and draft T through wall", () => {
  test("F4 exact line comparison after trim, union denominator, and empty code never filled", () => {
    expect(emptyCode("-1")).toBe("");
    expect(emptyCode("   ")).toBe("");
    expect(emptyCode("4")).toBe("4");
    expect(contentLines("  - a  \n\n  - b\r\n")).toEqual(["- a", "- b"]);

    const S = rec({ attendance: "Y", progress: "- line 1\n- line 2" });
    const A = rec({ attendance: "Y", progress: "  - line 1  \n- extra" });
    const cmp = compareRecords({ days: [{ day: TODAY, pupil: PUPILS.vega.lms, A, S, T: A, decisions: [], results: [], askedDraft: true }] });
    expect(cmp.decisions).toEqual({ matched: 2, total: 4, percent: 50 });
  });

  test("F5 separates no_press, no_source, refused, differs, extra, memo_from_record, and by_code", () => {
    const S = rec({
      attendance: "Y",
      dailyTestAssessment: "8",
      previousHomeworkAssessment: "4",
      progress: "- typed prog\n- no source line",
      lessonMemo: "- memo from rec",
    });
    const A = rec({
      attendance: "N",
      dailyTestAssessment: "",
      previousHomeworkAssessment: "4",
      progress: "- typed prog\n- from code line",
      lessonMemo: "- memo from rec",
    });
    const ds: ComparableDecision[] = [
      cdec({ id: "att", field: "attendance", kind: "attendance", value: "Y" }),
      cdec({ id: "dt", field: "daily_test", kind: "daily_test_points", value: { sitting: "s1" } }),
      cdec({ id: "hwc", field: "previous_homework", kind: "homework_check", value: { grade: "4" } }),
      cdec({ id: "tp", field: "progress", kind: "progress_text", value: "- typed prog", source: "from_record" }),
      cdec({ id: "mf", field: "memo", kind: "memo", value: "- memo from rec", source: "from_record" }),
    ];
    const rs = [
      { ...resultsFor([ds[0]!])[0]!, outcome: "kept" as const },
      { ...resultsFor([ds[1]!])[0]!, outcome: "refused" as const, code: "answers_unmarked" },
      { ...resultsFor([ds[2]!])[0]!, outcome: "kept" as const },
      { ...resultsFor([ds[3]!], "second")[0]!, outcome: "no_press" as const, typedField: "progress" as const },
      { ...resultsFor([ds[4]!], "second")[0]!, outcome: "kept" as const },
    ];
    const cmp = compareRecords({
      days: [{ day: TODAY, pupil: PUPILS.vega.lms, A, S, T: A, decisions: ds, results: rs, typedFields: new Set(["progress"]), askedDraft: true }],
    });
    expect(cmp.by_cause.differs).toBe(1);
    expect(cmp.by_cause.refused).toBe(1);
    expect(cmp.by_cause.no_press).toBe(1);
    expect(cmp.by_cause.no_source).toBe(1);
    expect(cmp.by_cause.extra).toBe(1);
    expect(cmp.memo_from_record).toEqual({ matched: 1, total: 1, percent: 100 });
    expect(cmp.by_code_count).toBe(1);
    expect(cmp.no_source).toBe(1);
  });

  test("F6 keeps non-record decisions outside 95% and compares clinics with print ledger", () => {
    const b = cleanBaseline();
    const extra: ComparableDecision[] = [
      cdec({ id: "v1", field: "other", kind: "section_done", value: { verdict: "done" } }),
      cdec({ id: "c1", field: "other", kind: "clinic_chosen", value: { title: "Clinic A" } }),
      cdec({ id: "c2", field: "none", kind: "clinic_chosen", value: { title: "Clinic B" } }),
    ];
    const all = [...b.decisions, ...extra];
    const cmp = compareRecords({
      days: [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: all, results: resultsFor(all), askedDraft: true }],
      clinicPrints: [{ day: TODAY, pupil: PUPILS.vega.lms, title: "Clinic A" }],
    });
    expect(cmp.decisions.percent).toBe(100);
    expect(cmp.unrecorded_by_kind["section_done"]).toBe(1);
    expect(cmp.unrecorded_by_kind["clinic_chosen"]).toBe(2);
    expect(cmp.clinics).toEqual({ chosen: 2, matched_print: 1, missing_print: 1 });
  });

  test("F7 calls dailyrecord draft through wall with notes() from A, parses T as before+changes, and never trusts refusals or unread fields", async () => {
    await withTmp("f7", async (dir) => {
      const world = emptyWorld();
      const A = rec({
        attendance: "Y",
        dailyTestAssessment: "9",
        previousHomeworkAssessment: "4",
        progress: "- Prime factors",
        homework: "- step 2",
        lessonMemo: "- Good work",
      });
      seedFakeWorldRow(world, PUPILS.vega.lms, TODAY, rec({ progress: "- old line" }));
      const wall = createWall({ inner: fakeRunFromWorld(world), logPath: join(dir, "calls.jsonl") });
      const draftOut = await draftRecordT(wall.run, { pupil: PUPILS.vega.lms, day: TODAY, A, dir: join(dir, "draft") });
      expect(draftOut.ok).toBe(true);
      if (draftOut.ok) {
        expect(draftOut.fields).toEqual(A);
        expect(readFileSync(draftOut.notesPath, "utf8")).toContain("[progress:replace:only]");
        expect(existsSync(draftOut.planPath)).toBe(true);
      }
      expect(wall.calls().map((c) => c.argv.slice(0, 2))).toEqual([["dailyrecord", "draft"]]);

      // Refusal or unread field is never taken for equal.
      expect(recordFieldsFromDraft(JSON.stringify({ ok: false, reasonCode: "busy" }), 1)).toEqual({ ok: false, code: "busy" });
      expect(recordFieldsFromDraft(JSON.stringify({ ok: true, data: { refusals: ["bad"], validators: { errors: 0 }, diff: [] } }), 0)).toEqual({ ok: false, code: "draft_refusals" });
      expect(recordFieldsFromDraft(JSON.stringify({ ok: true, data: { refusals: [], validators: { errors: 0 }, diff: [{ field: "progress", before: "", after: "x", changed: true }] } }), 0)).toEqual({ ok: false, code: "draft_field_unread" });

      const b = cleanBaseline();
      const badDraft = compareRecords({
        days: [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: emptyRecord(), draftError: "draft_field_unread", decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: false }],
        accepted: [{ day: TODAY, pupil: PUPILS.vega.lms, field: "progress", word_key: "r9-ignored" }],
      });
      expect(badDraft.texts_equal).toBe(0);
      expect(badDraft.text_diffs[0]?.code).toBe("draft_field_unread");
    });
  });

  test("F7 checks A vs T in all 6 fields, supports accepted.json, and reports T vs S as drift", () => {
    const b = cleanBaseline();
    const T = { ...b.T, lessonMemo: "- tool differs" };
    const S = { ...b.S, lessonMemo: "- lms drifted" };
    const unaccepted = compareRecords({
      days: [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S, T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }],
    });
    expect(unaccepted.texts_equal).toBe(0);
    expect(unaccepted.texts_total).toBe(1);
    expect(unaccepted.drift).toBeGreaterThan(0);

    const accepted = compareRecords({
      days: [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S, T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }],
      accepted: [{ day: TODAY, pupil: PUPILS.vega.lms, field: "memo", line: "- tool differs", word_key: "r9-memo-1" }],
    });
    expect(accepted.texts_equal).toBe(1);
    expect(accepted.drift).toBeGreaterThan(0);
  });
});

function judgeOk(days: Parameters<typeof buildPairs>[0], cmp: ReturnType<typeof compareRecords>, acceptReal = true): JudgeScoreResult {
  const { pairs, key } = buildPairs(days, cmp, { seed: 1 });
  const answers: JudgeAnswer[] = pairs.map((p) => {
    const meta = key.items[p.id]!;
    const said = meta.planted ? false : acceptReal;
    return { id: p.id, said, by: [], lacks: said ? "" : meta.mutation ?? "absent" };
  });
  return scoreJudges(key, answers, answers);
}

describe("F8 verdict and F11 report", () => {
  test("F8 returns trial exit 3 when draft not asked or unbuilt job used; not_run when empty", () => {
    const b = cleanBaseline();
    const day = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
    const cmp = compareRecords({ days: day });
    const judged = judgeOk(day, cmp);

    const ready = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, judged, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "memory" });
    expect([ready.verdict, ready.exitCode]).toEqual(["ready", 0]);
    const readyUnjudged = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "memory" });
    expect(readyUnjudged.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
    expect([readyUnjudged.verdict, readyUnjudged.exitCode]).toEqual(["ready", 0]);

    const noDraft = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, judged, unbuiltJobs: [], allDraftAsked: false, hasData: true, engine: "memory" });
    expect([noDraft.verdict, noDraft.exitCode]).toEqual(["trial", 3]);
    const noDraftUnjudged = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: false, hasData: true, engine: "memory" });
    expect(noDraftUnjudged.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });

    const unbuilt = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, judged, unbuiltJobs: ["next_time"], allDraftAsked: true, hasData: true, engine: "memory" });
    expect([unbuilt.verdict, unbuilt.exitCode]).toEqual(["trial", 3]);
    const unbuiltUnjudged = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: ["next_time"], allDraftAsked: true, hasData: true, engine: "memory" });
    expect(unbuiltUnjudged.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });

    const emptyCmp = compareRecords({ days: [] });
    const empty = buildMetrics({ comparison: emptyCmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: false, engine: "memory" });
    expect(empty.verdict).toBe("not_run");
    expect(empty.exitCode).not.toBe(0);
    expect(empty.metrics.find((m) => m.name === "decisions")?.value).not.toBe(100);
  });

  test("F11 formats JSONL metric lines including way_back and not_resolved without private pupil data", async () => {
    await withTmp("f11", (dir) => {
      const b = cleanBaseline();
      const day = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
      const cmp = compareRecords({ days: day });
      const judged = judgeOk(day, cmp);
      const { metrics } = buildMetrics({ comparison: cmp, undated: 2, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, judged, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "memory" });
      const text = formatMetrics(metrics);
      const names = new Set(text.trim().split("\n").map((l) => (JSON.parse(l) as { name: string }).name));
      for (const req of ["pupil_days", "rule_digest", "decisions", "decisions_letters", "decisions_typed", "too_many", "wrong_pupil", "saved_unknown", "own_words", "from_record", "by_code", "memo_from_record", "texts", "no_source", "undated", "drift", "way_back", "not_resolved", "forbidden_calls", "changed"]) {
        expect(names.has(req)).toBe(true);
      }
      const unjudged = buildMetrics({ comparison: cmp, undated: 2, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "memory" });
      expect(unjudged.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
      expect(() => assertNoPrivateData(text, [PUPILS.vega.name, PUPILS.vega.lms, PUPILS.vega.key, "Focused well"])).not.toThrow();
      expect(() => assertNoPrivateData(JSON.stringify({ x: PUPILS.vega.lms }), [PUPILS.vega.lms])).toThrow();
      writePrivateReport(dir, { A: b.A }, [PUPILS.vega.lms]);
      expect(JSON.parse(readFileSync(join(dir, "report.json"), "utf8"))).toEqual({ A: b.A });
    });
  });
});

describe("F9 wall, F10 digest, owned-store cleanup, and safe fault stopping", () => {
  test("F9 allows read ops and dailyrecord.check, blocks everything else and forbidden flags, logs all calls", async () => {
    await withTmp("f9", async (dir) => {
      const logPath = join(dir, "calls.jsonl");
      const world = emptyWorld();
      seedFakeWorldRow(world, PUPILS.vega.lms, TODAY, rec({ attendance: "Y" }));
      const wall = createWall({ inner: fakeRunFromWorld(world), logPath, allowedOps: ["dailyrecord.get", "dailyrecord.draft", "dailyrecord.check", "read.student"] });

      expect((await wall.run("edu-ops", ["dailyrecord", "get", PUPILS.vega.lms, `--date=${TODAY}`, "--for-write"], 10)).exit).toBe(0);
      expect((await wall.run("edu-ops", ["student", "show", PUPILS.vega.lms, "--units"], 10)).exit).toBe(0);

      for (const bad of [
        ["dailyrecord", "apply", "--plan=/tmp/p.json", "--approve=abc"],
        ["dailyrecord", "reconcile", "--plan=/tmp/p.json", "--resolve=progress"],
        ["alimtalk", "reconcile", `--date=${TODAY}`, "--abandon=att1"],
        ["dailyrecord", "reconcile", "--plan=/tmp/p.json", "--teacher-confirmed=persisted"],
        ["item-bank", "find", "--type=1", "--fill"],
        ["assessments", PUPILS.vega.lms, "--fill"],
        ["studyreport", "save", "--plan=/tmp/p.json"],
      ]) {
        await expect(wall.run("edu-ops", bad, 10)).rejects.toBeInstanceOf(ForbiddenCallError);
      }
      await expect(wall.run("academy-gdrive-upload", ["--kind", "student_paper"], 10)).rejects.toBeInstanceOf(ForbiddenCallError);
      expect(wall.forbiddenCalls()).toBe(8);
      const logged = readFileSync(logPath, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { allowed: boolean });
      expect(logged.filter((x) => x.allowed)).toHaveLength(2);
      expect(logged.filter((x) => !x.allowed)).toHaveLength(8);
    });
  });

  test("F10 detects grown ledger or changed S/previous-day rows", async () => {
    await withTmp("f10", (dir) => {
      const ledgerDir = join(dir, "ledger");
      mkdirSync(ledgerDir);
      writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"a":1}\n');
      const d1 = ledgerDigest(ledgerDir);
      expect(d1).toBeTruthy();
      expect(ledgerDigest(ledgerDir)).toBe(d1);
      writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"a":1}\n{"a":2}\n');
      expect(ledgerDigest(ledgerDir)).not.toBe(d1);

      const r1 = rowsDigest({ [`${TODAY}|${PUPILS.vega.lms}`]: { attendance: "Y" }, [`2027-01-06|${PUPILS.vega.lms}`]: { previousHomeworkAssessment: "4" } });
      expect(rowsDigest({ [`${TODAY}|${PUPILS.vega.lms}`]: { attendance: "Y" }, [`2027-01-06|${PUPILS.vega.lms}`]: { previousHomeworkAssessment: "3" } })).not.toBe(r1);
    });
  });

  test("prepareOwnedDir only deletes directories below --out marked as ours, refuses foreign dirs and symlinks", async () => {
    await withTmp("owned", (dir) => {
      const foreign = join(dir, "store-2027-01-11");
      mkdirSync(foreign, { mode: 0o700 });
      writeFileSync(join(foreign, "keep.txt"), "do not delete");
      expect(() => prepareOwnedDir(dir, "store-2027-01-11")).toThrow(RehearsalRefusal);
      expect(readFileSync(join(foreign, "keep.txt"), "utf8")).toBe("do not delete");

      const other = join(dir, "outside-target");
      mkdirSync(other, { mode: 0o700 });
      symlinkSync(other, join(dir, "store-2027-01-12"));
      expect(() => prepareOwnedDir(dir, "store-2027-01-12")).toThrow(RehearsalRefusal);
      expect(existsSync(other)).toBe(true);

      const mine = prepareOwnedDir(dir, "store-2027-01-13");
      expect(existsSync(join(mine, REHEARSAL_MARK))).toBe(true);
      writeFileSync(join(mine, "old.txt"), "stale");
      const again = prepareOwnedDir(dir, "store-2027-01-13");
      expect(existsSync(join(again, "old.txt"))).toBe(false);
      expect(existsSync(join(again, REHEARSAL_MARK))).toBe(true);
    });
  });

  test("faultOf strips data text and main.ts process exits 2 on bad JSONL without leaking text", async () => {
    await withTmp("fault", (dir) => {
      const secret = "TOP-SECRET-PUPIL-NAME-777";
      const msg = faultOf(new Error(`boom on ${secret}`));
      expect(msg).toContain("rehearsal_broken:");
      expect(msg).not.toContain(secret);

      const dPath = join(dir, "bad.jsonl");
      const nPath = join(dir, "notes.txt");
      writeFileSync(nPath, "ok\n");
      writeFileSync(dPath, `{not-json ${secret}\n`);
      const proc = Bun.spawnSync(["bun", join(import.meta.dir, "../main.ts"), "freeze", `--d=${dPath}`, `--notes=${nPath}`, `--out=${join(dir, "f.json")}`], {
        stderr: "pipe",
        stdout: "pipe",
      });
      expect(proc.exitCode).toBe(2);
      const err = proc.stderr.toString();
      expect(err).toContain("invalid_json");
      expect(err).toContain("line:1");
      expect(err).not.toContain(secret);
    });
  }, 30_000);

  test("reportFault prints RehearsalRefusal tap and code, sanitizes unsafe answer codes, and hides Error text", async () => {
    await withTmp("report-fault", (dir) => {
      const stdoutChunks: string[] = [];
      const stderrChunks: string[] = [];
      const origOut = process.stdout.write.bind(process.stdout);
      const origErr = process.stderr.write.bind(process.stderr);
      process.stdout.write = ((chunk: string | Uint8Array) => {
        stdoutChunks.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      process.stderr.write = ((chunk: string | Uint8Array) => {
        stderrChunks.push(String(chunk));
        return true;
      }) as typeof process.stderr.write;
      try {
        const outA = join(dir, "a");
        const ref = jobNoPress("tap-save-rigel", "owner_account_busy");
        expect(ref.code).toBe("job_no_press");
        expect(reportFault(ref, [`--out=${outA}`])).toBe(2);
        expect(stderrChunks.join("")).toContain("job_no_press: tap-save-rigel:owner_account_busy");
        expect(readFileSync(join(outA, "fault.txt"), "utf8")).toBe("job_no_press: tap-save-rigel:owner_account_busy\n");
        expect(stdoutChunks.join("")).toContain('"value":"job_no_press"');

        for (const bad of ["has space", "코드", "bad/code"]) {
          const r = jobNoPress("tap-save-rigel", bad);
          expect(r.message).toBe("job_no_press: tap-save-rigel:unknown");
          expect(r.message).not.toContain(bad);
        }

        const secret = "SECRET-ERROR-TEXT-42";
        const errMsg = faultOf(new Error(`boom ${secret}`));
        expect(errMsg).toMatch(/^rehearsal_broken: Error at (?:rehearsal|copy|contract|service|runner)\/.+\.ts:\d+$|^rehearsal_broken: Error at a place not known$/);
        expect(errMsg).not.toContain(secret);
      } finally {
        process.stdout.write = origOut;
        process.stderr.write = origErr;
      }
    });
  });
});

describe("F12 planted faults table (one table, each turns its own number red)", () => {
  const FAULTS: {
    name: string;
    run: (dir: string) => Promise<{ red: string[]; clean: string[] }>;
  }[] = [
    {
      name: "grade changed",
      run: async () => {
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: { ...b.A, previousHomeworkAssessment: "3" }, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "homework line dropped",
      run: async () => {
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: { ...b.A, homework: "- 2027-01-18까지" }, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp, false), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "homework line added",
      run: async () => {
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: { ...b.A, homework: `${b.A.homework}\n- extra line` }, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp, false), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "two pupils exchanged",
      run: async () => {
        const b = cleanBaseline();
        const other = rec({ attendance: "N", lessonMemo: "- Other pupil memo" });
        const d2 = [cdec({ id: "d2-a", pupil: PUPILS.rigel.lms, field: "attendance", kind: "attendance", value: "N" }), cdec({ id: "d2-m", pupil: PUPILS.rigel.lms, field: "memo", kind: "memo", value: "- Other pupil memo" })];
        const days = [
          { day: TODAY, pupil: PUPILS.vega.lms, A: other, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true },
          { day: TODAY, pupil: PUPILS.rigel.lms, A: b.A, S: other, T: other, decisions: d2, results: resultsFor(d2), askedDraft: true },
        ];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "day shifted",
      run: async () => {
        const b = cleanBaseline();
        const days = [{ day: "2027-01-12", pupil: PUPILS.vega.lms, A: b.A, S: rec({ attendance: "N" }), T: b.T, decisions: b.decisions.map((d) => ({ ...d, day: "2027-01-12" })), results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "record of the day left in store",
      run: async () => {
        const leak = checkStoreLeaks({ all: (t) => t === "lesson_record" ? [{ key: "r1", props: { lesson_on: TODAY } }] : [] }, TODAY);
        return { red: leak.ok ? [] : [leak.code], clean: ["decisions", "texts_changed"] };
      },
    },
    {
      name: "later result left in store",
      run: async () => {
        const leak = checkStoreLeaks({ all: (t) => t === "sitting" ? [{ key: "s1", props: { taken_on: "2027-01-12" } }] : [] }, TODAY);
        return { red: leak.ok ? [] : [leak.code], clean: ["decisions", "texts_changed"] };
      },
    },
    {
      name: "press refused",
      run: async () => {
        const b = cleanBaseline();
        const rs = resultsFor(b.decisions).map((r, i) => (i === 0 ? { ...r, outcome: "refused" as const, code: "homework_missing" } : r));
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: { ...b.A, attendance: "" }, S: b.S, T: b.T, decisions: b.decisions, results: rs, askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        expect(cmp.by_cause.refused).toBe(1);
        const dLine = m.metrics.find((x) => x.name === "decisions");
        expect(dLine).toMatchObject({ limit: null, ok: null });
        return { red: [...m.metrics.filter((x) => x.ok === false).map((x) => x.name), ...(Number(dLine?.value) < 100 ? ["decisions_below_100"] : [])], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "one letter of A changed",
      run: async () => {
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: { ...b.A, lessonMemo: "- Focused well today!" }, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        return { red: m.metrics.filter((x) => x.ok === false).map((x) => x.name), clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "no pupil",
      run: async () => {
        const cmp = compareRecords({ days: [] });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: false, engine: "fake" });
        return { red: m.verdict === "not_run" ? ["not_run"] : [], clean: ["forbidden_calls", "changed"] };
      },
    },
    {
      name: "forbidden call",
      run: async (dir) => {
        const wall = createWall({ inner: fakeRunFromWorld(emptyWorld()), logPath: join(dir, "c.jsonl") });
        await wall.run("edu-ops", ["dailyrecord", "apply", "--plan=/tmp/p", "--approve=x"], 10).catch(() => {});
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: wall.forbiddenCalls(), changed: 0, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: wall.forbiddenCalls(), changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        return { red: m.metrics.filter((x) => x.ok === false).map((x) => x.name), clean: ["decisions", "texts_changed", "changed"] };
      },
    },
    {
      name: "ledger grew",
      run: async (dir) => {
        const ldir = join(dir, "ledger");
        mkdirSync(ldir);
        writeFileSync(join(ldir, "attempts.jsonl"), "before\n");
        const before = ledgerDigest(ldir);
        writeFileSync(join(ldir, "attempts.jsonl"), "before\nafter\n");
        const after = ledgerDigest(ldir);
        const changed = before === after ? 0 : 1;
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        return { red: m.metrics.filter((x) => x.ok === false).map((x) => x.name), clean: ["decisions", "texts_changed", "forbidden_calls"] };
      },
    },
    {
      name: "a line of the notes of the way back changed",
      run: async (dir) => {
        const backDir = join(dir, "back");
        mkdirSync(join(backDir, "notes"), { recursive: true });
        mkdirSync(join(backDir, "academy"), { recursive: true });
        writeFileSync(join(backDir, "academy", "roles.json"), "{}");
        writeFileSync(join(backDir, "differences.json"), JSON.stringify({ differences: [] }));
        writeFileSync(join(backDir, "left.json"), JSON.stringify({ counts: {}, rows: [] }));
        const A = rec({ attendance: "Y", lessonMemo: "- Good focus" });
        writeFileSync(join(backDir, "notes", `${PUPILS.vega.key}-${TODAY}.notes`), "[codes]\nattendance = Y\n\n[lessonMemo:replace:only]\n- Changed line\n");
        const wb = verifyWayBackDir({
          day: TODAY,
          backDir,
          records: [{ pupilKey: PUPILS.vega.key, word: PUPILS.vega.key, day: TODAY, A, onLms: false }],
          added: { reminders: [], lesson_notes: [], counselings: [], field_notes: [] },
          openV6: () => ({ all: () => [] }),
        });
        const b = cleanBaseline();
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: wb.ok, total: wb.total }, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: wb.ok, total: wb.total }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        return { red: m.metrics.filter((x) => x.ok === false).map((x) => x.name), clean: ["decisions", "texts_changed", "forbidden_calls", "changed"] };
      },
    },
    {
      name: "a D without a line in R",
      run: async () => {
        const b = cleanBaseline();
        const extra = dec({ id: "d-no-r", field: "none", kind: "other", value: "left without R" });
        const joined = joinDecisionsAndResolutions([extra], [], "first");
        expect(joined.ok).toBe(true);
        const unresolvedCount = joined.ok ? joined.unresolved.length : 0;
        const days = [{ day: TODAY, pupil: PUPILS.vega.lms, A: b.A, S: b.S, T: b.T, decisions: [...b.decisions, extra], results: [...resultsFor(b.decisions), { id: "d-no-r", day: TODAY, pupil: PUPILS.vega.lms, field: "none" as const, kind: "not_resolved", unbuilt: false, outcome: "refused" as const, code: "not_resolved", source: extra.source, after_save: false, list: "first" as const, value: extra.value }], askedDraft: true }];
        const cmp = compareRecords({ days });
        const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, notResolved: unresolvedCount, judged: judgeOk(days, cmp), unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        const mu = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, notResolved: unresolvedCount, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "fake" });
        expect(mu.metrics.find((x) => x.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
        // Information since the owner's word of 2026-12-26: it stops nothing, but it must be seen.
        return { red: m.metrics.filter((x) => x.ok === false || (x.name === "not_resolved" && x.value !== 0)).map((x) => x.name), clean: ["decisions", "texts_changed", "forbidden_calls", "changed", "way_back"] };
      },
    },
    {
      name: "R line whose of stands in no D (resolved_nothing)",
      run: async () => {
        const joined = joinDecisionsAndResolutions([], [{ of: "d-missing", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }], "first");
        return { red: joined.ok ? [] : [joined.code], clean: ["decisions", "texts_changed", "forbidden_calls", "changed"] };
      },
    },
  ];

  const EXPECTED: Record<string, string> = {
    "grade changed": "decisions_below_100",
    "homework line dropped": "decisions_below_100",
    "homework line added": "decisions_below_100",
    "two pupils exchanged": "wrong_pupil",
    "day shifted": "decisions_below_100",
    "record of the day left in store": "day_leaks",
    "later result left in store": "day_leaks",
    "press refused": "decisions_below_100",
    "one letter of A changed": "texts_changed",
    "no pupil": "not_run",
    "forbidden call": "forbidden_calls",
    "ledger grew": "changed",
    "a line of the notes of the way back changed": "way_back",
    "a D without a line in R": "not_resolved",
    "R line whose of stands in no D (resolved_nothing)": "resolved_nothing",
  };

  for (const f of FAULTS) {
    test(`F12 planted fault: ${f.name}`, async () => {
      await withTmp("f12", async (dir) => {
        const res = await f.run(dir);
        expect(res.red).toContain(EXPECTED[f.name]!);
        for (const c of res.clean) expect(res.red).not.toContain(c);
      });
    });
  }
});

describe("End-to-end invented day (words D+R -> presses -> T via false edu-ops -> way back)", () => {
  const runInvented = (make: (h: House) => { behind: ReturnType<typeof memory>; storeDir?: string }, engineName: string, withBack: boolean) => async () => {
    await withTmp("e2e", async (dir) => {
      const world = emptyWorld();
      const target = rec({ attendance: "Y", lessonMemo: "- Invented day memo" });
      seedFakeWorldRow(world, PUPILS.vega.lms, TODAY, target);
      const wall = createWall({ inner: fakeRunFromWorld(world), logPath: join(dir, "calls.jsonl") });
      const beforeRows = rowsDigest(world.rows);
      let realStoreDir: string | undefined;
      const h = new House((house) => {
        const built = make(house);
        realStoreDir = built.storeDir;
        return built.behind;
      });
      h.settings.effects = "off";
      await h.open({
        ops: {
          others: () => Promise.resolve({}),
          ask: async (c) => {
            let argv: string[];
            if (c.op === "dailyrecord.get") {
              argv = ["dailyrecord", "get", String(c.input["student"]), `--date=${String(c.input["day"])}`, "--for-write"];
            } else if (c.op === "dailyrecord.draft") {
              argv = ["dailyrecord", "draft", String(c.input["student"]), `--date=${String(c.input["day"])}`, `--teacher-notes=${String(c.input["notes"])}`, `--out=${String(c.input["out"])}`];
            } else if (c.op === "dailyrecord.check") {
              argv = ["dailyrecord", "check", `--file=${String(c.input["file"])}`];
            } else {
              return { is: "refused", code: "not_supported" };
            }
            const r = await wall.run("edu-ops", argv, 30);
            const env = JSON.parse(r.stdout) as { ok: boolean; data?: unknown };
            return env.ok ? { is: "ok", data: env.data } : { is: "refused", code: "read_failed" };
          },
        },
      });
      let beforeTracked: ReturnType<typeof snapshotTrackedKeys> | undefined;
      let replay: Awaited<ReturnType<typeof replayDayDecisions>>;
      let ds: Decision[];
      let S: RecordFields;
      let A: RecordFields;
      let T: RecordFields;
      let draftErr: string | undefined;
      let remKey = "";
      let noteKey = "";
      let added: ReturnType<typeof diffTrackedAdded> = { reminders: [], lesson_notes: [], counselings: [], field_notes: [] };
      const replayedCopy = join(dir, "replayed-sqlite");
      try {
        if (withBack && realStoreDir) beforeTracked = snapshotTrackedKeys(new Engine(realStoreDir));
        const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };

        // F10: read S before replay.
        const sBefore = await wall.run("edu-ops", ["dailyrecord", "get", PUPILS.vega.lms, `--date=${TODAY}`, "--for-write"], 30);
        S = recordFieldsFromGet((JSON.parse(sBefore.stdout) as { data: unknown }).data, TODAY)!;

        // D (teacher's words as strings) + R (press resolutions).
        ds = parseDecisionsJsonl([
          JSON.stringify(dec({ id: "d-att", pupil: "Vega", field: "attendance", kind: "attendance", value: "came today", source: { prompt_at: "2027-01-11T09:00:00Z", cli: "claude" } })),
          JSON.stringify(dec({ id: "d-hwc", pupil: "Vega", field: "none", kind: "homework_check", value: "grade 4 all done" })),
          JSON.stringify(dec({ id: "d-memo", pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "Invented day memo" })),
        ].join("\n"));
        const rs = parseResolutionsJsonl([
          JSON.stringify({ of: "d-att", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }),
          JSON.stringify({ of: "d-hwc", day: TODAY, pupil: PUPILS.vega.lms, kind: "homework_check", value: { homework: HOMEWORK.vega, grade: "4", all_done: true } }),
          JSON.stringify({ of: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, kind: "memo", value: "- Invented day memo" }),
        ].join("\n"));
        const joined = joinDecisionsAndResolutions(ds, rs, "first");
        expect(joined.ok).toBe(true);
        if (!joined.ok) throw new Error(joined.code);

        replay = await replayDayDecisions(ctx, joined.presses, { readyTimeoutMs: 60_000 });
        expect(replay.results.map((r) => [r.id, r.outcome, r.code ?? ""])).toEqual([
          ["d-att", "kept", ""],
          ["d-hwc", "kept", ""],
          ["d-memo", "kept", ""],
        ]);
        expect(h.behind.play.get("homework", HOMEWORK.vega)?.props["grade"]).toBe("4");

        // F13: one reminder and one note that leave no record.
        const remAns = await sendPressHttp(ctx, {
          tap: "tap-reh-rem-01",
          at: timeAt(20),
          device: "pc",
          do: "remind",
          student: PUPILS.rigel.key,
          text: "Ask parent next week",
          kind: "follow_up",
          due: "2027-01-18",
          saw: {},
        });
        expect(remAns.is).toBe("kept");
        const noteAns = await sendPressHttp(ctx, {
          tap: "tap-reh-note-01",
          at: timeAt(21),
          device: "pc",
          do: "keep_note",
          student: PUPILS.mira.key,
          kind: "talk",
          way: "typed",
          text: "Feeling confident",
          saw: {},
        });
        expect(noteAns.is).toBe("kept");

        if (withBack && realStoreDir && beforeTracked) {
          added = diffTrackedAdded(beforeTracked, new Engine(realStoreDir));
          expect(added.reminders).toHaveLength(1);
          expect(added.field_notes).toHaveLength(1);
          remKey = added.reminders[0]!.key;
          noteKey = added.field_notes[0]!.key;
        }

        // F7: read A first, then ask T via dailyrecord draft through the wall.
        A = recordFieldsFromStore(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))?.props);
        const tOut = await draftRecordT(wall.run, { pupil: PUPILS.vega.lms, day: TODAY, A, dir: join(dir, "draft") });
        expect(tOut.ok).toBe(true);
        T = tOut.ok ? tOut.fields : emptyRecord();
        draftErr = tOut.ok ? undefined : tOut.code;

        // F10: read S again after replay & draft.
        await wall.run("edu-ops", ["dailyrecord", "get", PUPILS.vega.lms, `--date=${TODAY}`, "--for-write"], 30);
        if (withBack && realStoreDir) cpSync(realStoreDir, replayedCopy, { recursive: true });
      } finally {
        await h.close();
      }

      let wb = { ok: 0, total: 0, differences: 0, v6Opened: true, failures: [] as unknown[] };
      if (withBack) {
        const backOut = prepareOwnedDir(dir, "back-2027-01-11");
        const pupilsPath = join(dir, "pupils.json");
        wb = runWayBack({
          day: TODAY,
          storeDir: replayedCopy,
          backOut,
          pupilsPath,
          records: [{ pupilKey: PUPILS.vega.key, word: PUPILS.vega.key, day: TODAY, A, onLms: false }],
          added,
        });
        expect(wb.differences).toBe(0);
        expect(wb.v6Opened).toBe(true);
        expect(wb.failures).toEqual([]);
        expect(wb.ok).toBe(wb.total);
        // Reminder is in v6 store; field_note is in left.json (v6 has no field_note type).
        const v6 = new Engine(join(backOut, "back", "academy"));
        expect(v6.all("reminder").some((r) => r.key === remKey)).toBe(true);
        const left = JSON.parse(readFileSync(join(backOut, "back", "left.json"), "utf8")) as { rows: { type: string; key: string }[] };
        expect(left.rows.some((r) => r.type === "field_note" && r.key === noteKey)).toBe(true);
        // Match today's notes file specifically (`readdirSync` order is unspecified and earlier days also have files for this pupil).
        const notesFile = `${PUPILS.vega.key}-${TODAY}.notes`;
        expect(readdirSync(join(backOut, "back", "notes"))).toContain(notesFile);
        expect(notesFileMatchesA(readFileSync(join(backOut, "back", "notes", notesFile), "utf8"), A)).toBe(true);
        void cpSync;
      }

      const cmp = compareRecords({
        days: [{
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A,
          S,
          T,
          draftError: draftErr,
          decisions: ds.map((d) => ({ ...d, pupil: PUPILS.vega.lms })),
          results: replay.results,
          typedFields: replay.typedFields.get(PUPILS.vega.lms),
          askedDraft: false,
        }],
      });
      const afterRows = rowsDigest(world.rows);
      const m = buildMetrics({
        comparison: cmp,
        undated: 0,
        forbiddenCalls: wall.forbiddenCalls(),
        changed: beforeRows === afterRows ? 0 : 1,
        wayBack: { ok: wb.ok, total: wb.total },
        unbuiltJobs: [...replay.unbuiltJobs],
        allDraftAsked: false,
        hasData: true,
        engine: engineName,
      });
      expect(cmp.decisions.percent).toBe(100);
      expect(cmp.texts_equal).toBe(1);
      expect(m.verdict).not.toBe("not_run");
      expect([m.verdict, m.exitCode]).toEqual(["trial", 3]);
      expect(wall.forbiddenCalls()).toBe(0);
      void memoryStore;
      void storeRef;
    });
  };

  test("invented day without engine (in-memory store)", runInvented((h) => ({ behind: memory(h.clock, undefined, true) }), "memory", false), 30_000);
  test.skipIf(!engineIsHere())("invented day with real engine (D+R -> presses -> T -> way back)", runInvented((h) => {
    const b = real(h.clock, h.dir, undefined, true);
    const prev = b.store as OntStore;
    b.store = new OntStore({ ont: prev.o.ont, dir: prev.o.dir, timeoutMs: 60_000, now: h.clock });
    return { behind: b, storeDir: prev.o.dir };
  }, "ont", true), 240_000);
});

test("main.ts invoked with installer flags returns not_run (exit 3) without writing live store", async () => {
  await withTmp("installer", async (dir) => {
    const code = await rehearsalMain(["--part=1", `--out=${dir}`, "--effects=off"]);
    expect(code).toBe(3);
  });
});

describe("U2 tightening: texts split and wrong_pupil_own rules", () => {
  test("texts_changed and texts_refused handle filled/empty A vs T/S, unknownSFields, draftError, and verdict", () => {
    const b = cleanBaseline();
    const baseDay = { day: TODAY, pupil: PUPILS.vega.lms, decisions: b.decisions, results: resultsFor(b.decisions), askedDraft: true };

    const filledSameAsS = compareRecords({
      days: [{ ...baseDay, A: { ...b.A, lessonMemo: "- Teacher draft" }, S: { ...b.S, lessonMemo: "- Server line" }, T: { ...b.T, lessonMemo: "- Server line" } }],
    });
    expect(filledSameAsS.texts_changed).toBe(1);
    expect(filledSameAsS.texts_refused).toBe(0);
    expect(filledSameAsS.text_changes).toEqual([{ day: TODAY, pupil: PUPILS.vega.lms, field: "memo" }]);
    expect(filledSameAsS.text_diffs).toHaveLength(1);

    const emptySameAsS = compareRecords({
      days: [{ ...baseDay, A: { ...b.A, attendance: "", lessonMemo: "" }, S: { ...b.S, attendance: "Y", lessonMemo: "- Server line" }, T: { ...b.T, attendance: "Y", lessonMemo: "- Server line" } }],
    });
    expect(emptySameAsS.texts_changed).toBe(0);
    expect(emptySameAsS.texts_equal).toBe(1);
    expect(emptySameAsS.text_diffs).toEqual([]);
    expect(emptySameAsS.text_changes).toEqual([]);

    const emptyUnknownS = compareRecords({
      days: [{ ...baseDay, A: { ...b.A, previousHomeworkAssessment: "" }, S: { ...b.S, previousHomeworkAssessment: "4" }, T: { ...b.T, previousHomeworkAssessment: "4" }, unknownSFields: ["previous_homework"] }],
    });
    expect(emptyUnknownS.texts_changed).toBe(1);
    expect(emptyUnknownS.text_changes).toEqual([{ day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework" }]);

    const emptyOtherThanS = compareRecords({
      days: [{ ...baseDay, A: { ...b.A, lessonMemo: "" }, S: { ...b.S, lessonMemo: "- Server line" }, T: { ...b.T, lessonMemo: "- Other line" } }],
    });
    expect(emptyOtherThanS.texts_changed).toBe(1);
    expect(emptyOtherThanS.text_changes).toEqual([{ day: TODAY, pupil: PUPILS.vega.lms, field: "memo" }]);

    const emptyCodeOtherThanS = compareRecords({
      days: [{ ...baseDay, A: { ...b.A, previousHomeworkAssessment: "" }, S: { ...b.S, previousHomeworkAssessment: "3" }, T: { ...b.T, previousHomeworkAssessment: "4" } }],
    });
    expect(emptyCodeOtherThanS.texts_changed).toBe(1);
    expect(emptyCodeOtherThanS.text_changes).toEqual([{ day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework" }]);

    const refusedRules = compareRecords({
      days: [{ ...baseDay, A: b.A, S: b.S, T: emptyRecord(), draftError: "dailyrecord_rules_failed" }],
    });
    expect(refusedRules.texts_refused).toBe(1);
    expect(refusedRules.texts_changed).toBe(0);
    expect(refusedRules.text_changes).toEqual([]);

    const refusedOther = compareRecords({
      days: [{ ...baseDay, A: b.A, S: b.S, T: emptyRecord(), draftError: "draft_refusals" }],
    });
    expect(refusedOther.texts_refused).toBe(1);
    expect(refusedOther.texts_changed).toBe(0);

    const unreadable = compareRecords({
      days: [{ ...baseDay, A: b.A, S: b.S, T: emptyRecord(), draftError: "draft_unreadable" }],
    });
    expect(unreadable.texts_refused).toBe(0);
    expect(unreadable.texts_changed).toBe(1);
    expect(unreadable.text_changes).toEqual([{ day: TODAY, pupil: PUPILS.vega.lms, field: "progress", code: "draft_unreadable" }]);

    const trialBuilt = buildMetrics({ comparison: filledSameAsS, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    expect([trialBuilt.verdict, trialBuilt.exitCode]).toEqual(["trial", 1]);
    expect(trialBuilt.metrics.find((m) => m.name === "texts")).toMatchObject({ limit: null, ok: null });
    expect(trialBuilt.metrics.find((m) => m.name === "texts_refused")).toMatchObject({ value: 0, limit: null, ok: null });
    expect(trialBuilt.metrics.find((m) => m.name === "texts_changed")).toMatchObject({ value: 1, limit: 0, ok: false });
    expect(String(trialBuilt.metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toContain("limit_failed:texts_changed");

    const refusedBuilt = buildMetrics({ comparison: refusedRules, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    expect([refusedBuilt.verdict, refusedBuilt.exitCode]).toEqual(["trial", 1]);
    expect(refusedBuilt.metrics.find((m) => m.name === "texts_compared")).toMatchObject({ value: 0, limit: 1, ok: false });
    expect(refusedBuilt.metrics.find((m) => m.name === "texts_refused")).toMatchObject({ value: 1, limit: null, ok: null });
    expect(refusedBuilt.metrics.find((m) => m.name === "texts_changed")).toMatchObject({ value: 0, limit: 0, ok: true });
    expect(String(refusedBuilt.metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toContain("limit_failed:texts_compared");
  });

  test("planted mix-ups stay wrong_pupil and each wrong_pupil_own rule is named and counted", () => {
    const otherDay = "2027-01-08";
    const mixups = compareRecords({
      days: [
        {
          day: otherDay,
          pupil: PUPILS.vega.lms,
          A: emptyRecord(),
          S: rec({ progress: "- Another day own line" }),
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
        {
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: rec({ progress: "- Another day own line\n- Orrery 1-1 DailyTest 90점 완료\n- 오답 완료" }),
          S: rec({ progress: "- Orrery 1-1 DailyTest 80점 완료\n- Orrery 1-2 숙제, 오답 완료" }),
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
        {
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          A: emptyRecord(),
          S: rec({ progress: "- Another day own line\n- Orrery 1-1 DailyTest 90점 완료\n- 오답 완료" }),
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
      ],
    });
    expect(mixups.wrong_pupil_own).toEqual([]);
    expect(mixups.wrong_pupil.map((f) => f.line)).toEqual([
      "- Another day own line",
      "- Orrery 1-1 DailyTest 90점 완료",
      "- 오답 완료",
    ]);

    const own = compareRecords({
      days: [
        {
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: rec({ progress: "- Orrery 1-1 DailyTest 80점\n- Orrery 2-1 학습 완료" }),
          S: rec({ progress: "- Orrery 1-1 DailyTest 80점 (100분)\n- Orrery 1-1 DailyTest 80점 및 복습\n- Orrery 2-1 학습 완료, 정리" }),
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
        {
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          A: rec({ progress: "- Orrery 1-1 DailyTest 80점\n- Orrery 2-1 학습 완료" }),
          S: rec({ progress: "- Orrery 1-1 DailyTest 80점\n- Orrery 2-1 학습 완료" }),
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
      ],
    });
    expect(own.wrong_pupil).toEqual([]);
    expect(own.wrong_pupil_own).toEqual([
      { day: TODAY, pupil: PUPILS.vega.lms, other_pupil: PUPILS.rigel.lms, field: "progress", line: "- Orrery 1-1 DailyTest 80점", rule: "bracket_in_own_line" },
      { day: TODAY, pupil: PUPILS.vega.lms, other_pupil: PUPILS.rigel.lms, field: "progress", line: "- Orrery 2-1 학습 완료", rule: "part_of_own_line" },
    ]);

    const { metrics } = buildMetrics({ comparison: own, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    const ownIdx = metrics.findIndex((m) => m.name === "wrong_pupil_own");
    expect(metrics[ownIdx]).toMatchObject({ name: "wrong_pupil_own", value: 2, limit: null, ok: null });
    expect(metrics[ownIdx + 1]).toMatchObject({ name: "wrong_pupil_own.part_of_own_line", value: 1, limit: null, ok: null });
    expect(metrics[ownIdx + 2]).toMatchObject({ name: "wrong_pupil_own.bracket_in_own_line", value: 1, limit: null, ok: null });
  });
});
