import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { recordKey, storeRef } from "../../contract/keys.ts";
import { PRESS_NAMES } from "../../contract/messages/press.ts";
import { engineIsHere, House, memory, real } from "../../service/tests/house.ts";
import { OntStore } from "../../service/store.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import { RESOLUTION_PRESS_KINDS, joinDecisionsAndResolutions, writeFreeze, type Decision } from "../decisions.ts";
import { faultOf, resolvePlansDir } from "../main.ts";
import { decisionToPress, fetchBoard, PRESS_TRANSLATION, replayDayDecisions, sanitizeProposal, type PressInput } from "../presses.ts";
import { buildMetrics } from "../report.ts";
import { rowsDigest } from "../wall.ts";

const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const FAKE_EDU_OPS = resolve(import.meta.dir, "../../contract/fake/edu-ops.ts");

const makeTmp = (prefix: string): string => mkdtempSync(join(tmpdir(), `gang-a-f1d-${prefix}-`));
const withTmp = async (prefix: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const dir = makeTmp(prefix);
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

function parseJsonLines(text: string): { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: string; denominator?: number }[] {
  return text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function seedV6AndCache(
  outDir: string,
  o: {
    day: string;
    cacheResults?: {
      ass_no: string;
      testing_no: string;
      paper_no?: string;
      paper_title: string;
      taken_date: string | null;
      score: number;
      item_count: number;
      correct_count: number;
      wrong_ordinals: string | null;
      items?: { ordinal: number; lecture_key: string; pat_no: string; pat_name: string; item_type: string; difficulty: number; result: string; outer_lecture_key: string; max_score: number }[];
    }[];
    sRow: {
      progress?: string;
      homework?: string;
      lessonMemo?: string;
      attendance?: string;
      dailyTestAssessment?: string;
      previousHomeworkAssessment?: string;
    };
    drafts?: Record<string, unknown>;
    extraMemoryObjects?: { type: string; key: string; props: Record<string, unknown> }[];
    decisions: Decision[];
    resolutions: Record<string, unknown>[];
  },
): { fromDir: string; daysDir: string; pupilsPath: string; ledgerDir: string; eduOpsWrapper: string; fakeWorldDir: string } {
  const fromDir = join(outDir, "from");
  const daysDir = join(fromDir, "days");
  const listsDir = join(outDir, "lists");
  const notesDir = join(listsDir, "notes");
  const ledgerDir = join(outDir, "ledger");
  const fakeWorldDir = join(outDir, "fake-world");
  mkdirSync(daysDir, { recursive: true, mode: 0o700 });
  mkdirSync(notesDir, { recursive: true, mode: 0o700 });
  mkdirSync(ledgerDir, { recursive: true, mode: 0o700 });
  mkdirSync(fakeWorldDir, { recursive: true, mode: 0o700 });

  const memDb = new Database(join(fromDir, "academy_memory.sqlite"), { create: true });
  memDb.run("PRAGMA synchronous = OFF");
  memDb.run("CREATE TABLE schema_installs (version INTEGER)");
  memDb.run("INSERT INTO schema_installs VALUES (6)");
  memDb.run("CREATE TABLE heads (type TEXT, key TEXT, fields TEXT, retracted INTEGER)");
  memDb.run("CREATE TABLE history (sequence INTEGER PRIMARY KEY, type TEXT, key TEXT, fields TEXT, change TEXT, ingested_at INTEGER)");
  const putMem = (type: string, key: string, props: Record<string, unknown>, at = "2027-01-02T00:00:00Z") => {
    const fields = JSON.stringify(Object.fromEntries(Object.entries(props).map(([k, value]) => [k, { kind: "value", value }])));
    memDb.query("INSERT INTO heads VALUES (?, ?, ?, 0)").run(type, key, fields);
    memDb.query("INSERT INTO history (type, key, fields, change, ingested_at) VALUES (?, ?, ?, 'initial', ?)").run(type, key, fields, Date.parse(at) / 1000);
  };
  putMem("student", PUPILS.vega.key, {
    slug: PUPILS.vega.key,
    name: PUPILS.vega.name,
    student_id: PUPILS.vega.lms,
    status: "active",
    class_slot: "Class 1 (Mon/Wed Session 1)",
  });
  for (const obj of o.extraMemoryObjects ?? []) putMem(obj.type, obj.key, obj.props);
  memDb.close();

  const db = new Database(join(fromDir, "edu-ops-cache.sqlite"), { create: true });
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  for (const r of o.cacheResults ?? []) {
    db.query("INSERT INTO object_assessment_result VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      PUPILS.vega.lms, r.ass_no, r.testing_no, r.paper_no ?? "", r.paper_title, r.taken_date, r.score, r.item_count, r.correct_count, r.wrong_ordinals, `${o.day}T10:00:00Z`,
    );
    for (const item of r.items ?? []) {
      db.query("INSERT INTO object_attempt_item VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        PUPILS.vega.lms, r.testing_no, item.ordinal, item.lecture_key, item.pat_no, item.pat_name, item.item_type, item.difficulty, item.result, item.outer_lecture_key, item.max_score,
      );
    }
  }
  db.close();

  const pupilsPath = join(outDir, "pupils.json");
  writeFileSync(pupilsPath, JSON.stringify({ [PUPILS.vega.key]: "p-abcdefghjk" }), { mode: 0o600 });

  const world = {
    done: [],
    attempts: [],
    rows: {
      [`${PUPILS.vega.lms}|${o.day}`]: {
        progress: o.sRow.progress ?? "",
        homework: o.sRow.homework ?? "",
        lessonMemo: o.sRow.lessonMemo ?? "",
        attendance: o.sRow.attendance ?? "Y",
        dailyTestAssessment: o.sRow.dailyTestAssessment ?? "-1",
        previousHomeworkAssessment: o.sRow.previousHomeworkAssessment ?? "-1",
      },
    },
    ...(o.drafts ? { drafts: o.drafts } : {}),
    no_row: [],
    reports: {},
    messages: [],
    week: {},
  };
  writeFileSync(join(fakeWorldDir, "world.json"), JSON.stringify(world, null, 1), { mode: 0o600 });

  const eduOpsWrapper = join(outDir, "fake-edu-ops.sh");
  writeFileSync(
    eduOpsWrapper,
    `#!/usr/bin/env bash\nset -euo pipefail\nexport GANG_A_FAKE_DIR="${fakeWorldDir}"\nexport GANG_A_FAKE="ok"\nexec bun "${FAKE_EDU_OPS}" "$@"\n`,
    { mode: 0o700 },
  );
  chmodSync(eduOpsWrapper, 0o700);

  writeFileSync(join(notesDir, `${o.day}.txt`), "lesson notes\n", { mode: 0o600 });
  const d1Path = join(listsDir, "d1.jsonl");
  const r1Path = join(listsDir, "r1.jsonl");
  writeFileSync(d1Path, `${o.decisions.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  writeFileSync(r1Path, `${o.resolutions.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  writeFreeze({ list: "first", target: "d", decisionsPath: d1Path, notesPaths: [notesDir], outPath: `${d1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFreeze({ list: "first", target: "r", decisionsPath: r1Path, notesPaths: [notesDir], outPath: `${r1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"seed":1}\n', { mode: 0o600 });

  return { fromDir, daysDir, pupilsPath, ledgerDir, eduOpsWrapper, fakeWorldDir };
}

describe("F1d point 1: set_homework (no item_count) and section_done (no open section_state)", () => {
  test("set_homework without item_count and section_done without open section_state are both kept by service", async () => {
    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const items: PressInput[] = [
        {
          id: "d-hw-no-count",
          day: TODAY,
          pupil: PUPILS.vega.lms,
          field: "homework",
          kind: "homework_given",
          value: { due_on: "2027-01-18", text: "- 2027-01-18까지\n- ZZ01 12 step 2", units: ["ZZ01|12|2"] },
          source: "memory",
          after_save: false,
        },
        {
          id: "d-sec-unopened",
          day: TODAY,
          pupil: PUPILS.vega.lms,
          field: "progress",
          kind: "section_done",
          value: { section_state: `${PUPILS.vega.key}|ZZ01|21|2`, verdict: "done", with_items: [] },
          source: "memory",
          after_save: false,
        },
      ];
      const out = await replayDayDecisions(ctx, items);
      expect(out.results[0]).toMatchObject({ id: "d-hw-no-count", outcome: "kept" });
      expect(out.results[1]).toMatchObject({ id: "d-sec-unopened", outcome: "kept" });
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1d point 2: homework_check grade normalization and page-accurate press when only grade is known", () => {
  test("accepts both code and grade label, and never invents all_done/done_percent differently from the page", async () => {
    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const b1 = await fetchBoard(ctx, 1);
      const revs = new Map(b1.rows.map((r) => [`${r.part === "homework" ? "homework" : r.part}:${r.key}`, r.revision]));

      // Letter grade "A" -> pressed as code "4"
      const aLetter = decisionToPress(
        { id: "d-hw-a", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", value: { homework: "h-invented-2", grade: "A" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-hwa", at: timeAt(1) },
      );
      expect(aLetter.kind).toBe("press");
      if (aLetter.kind === "press" && aLetter.press.do === "check_homework") {
        expect(aLetter.press.grade).toBe("4");
        expect(aLetter.press.all_done).toBe(true);
      }

      // "미숙제" (0) with only grade known -> all_done: false, done_percent: 0, not_done = all tabs of homework
      const zeroOnly = decisionToPress(
        { id: "d-hw-0", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", value: { homework: "h-invented-2", grade: "미숙제" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-hw0", at: timeAt(1) },
      );
      expect(zeroOnly.kind).toBe("press");
      if (zeroOnly.kind === "press" && zeroOnly.press.do === "check_homework") {
        expect(zeroOnly.press.grade).toBe("0");
        expect(zeroOnly.press.all_done).toBe(false);
        expect(zeroOnly.press.done_percent).toBe(0);
        expect(zeroOnly.press.not_done.length).toBeGreaterThan(0);
      }
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1d points 3 and 4: evening results in store & sanitized draft proposal in A (real engine + fake edu-ops)", () => {
  test.skipIf(!engineIsHere())("puts today's sitting/answers (never tomorrow's), composes A with sourced draft lines, drops unsourced/row lines and leaks nothing from S", async () => {
    await withTmp("pts34", (dir) => {
      const env = seedV6AndCache(dir, {
        day: TODAY,
        cacheResults: [
          {
            ass_no: "1005",
            testing_no: "990001",
            paper_no: "5001",
            paper_title: "Daily Test Today - Vega 베가",
            taken_date: TODAY,
            score: 80,
            item_count: 5,
            correct_count: 4,
            wrong_ordinals: "3",
            items: [
              { ordinal: 1, lecture_key: "71001", pat_no: "81001", pat_name: "Pattern A", item_type: "obj", difficulty: 2, result: "O", outer_lecture_key: "81", max_score: 20 },
              { ordinal: 3, lecture_key: "71003", pat_no: "81001", pat_name: "Pattern A", item_type: "obj", difficulty: 3, result: "X", outer_lecture_key: "83", max_score: 20 },
            ],
          },
          {
            ass_no: "1005",
            testing_no: "990002",
            paper_no: "5002",
            paper_title: "Daily Test Tomorrow - Vega 베가",
            taken_date: "2027-01-12",
            score: 100,
            item_count: 5,
            correct_count: 5,
            wrong_ordinals: null,
          },
        ],
        sRow: {
          progress: "- Planted S line with no source",
          homework: "- Planted S homework",
          lessonMemo: "- Kept memo",
          attendance: "Y",
          dailyTestAssessment: "8",
        },
        drafts: {
          [`${PUPILS.vega.lms}|${TODAY}`]: {
            progress: [
              { text: "- Sourced draft line, DailyTest 80점", kind: "dailytest", sources: ["attempt:990001"] },
              { text: "- Unsourced draft line", kind: "book_section", sources: [] },
              { text: "- Row sourced draft line", kind: "book_section", sources: ["row:progress"] },
            ],
            dailyTest: { value: "8", sources: ["attempt:990001=80"] },
          },
        },
        decisions: [
          { id: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- Kept memo", source: { file: `${TODAY}.txt`, line: 1 }, after_save: false },
        ],
        resolutions: [
          { of: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, kind: "memo", value: "- Kept memo" },
        ],
      });

      const plansDir = join(dir, "plans");
      mkdirSync(plansDir, { recursive: true, mode: 0o700 });
      const proc = Bun.spawnSync([
        "bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, `--plans=${plansDir}`, "--effects=off",
        `--from=${env.fromDir}`, `--days=${env.daysDir}`, `--pupils=${env.pupilsPath}`,
        `--edu-ops=${env.eduOpsWrapper}`, `--ledger=${env.ledgerDir}`,
      ], { stdout: "pipe", stderr: "pipe" });
      const lines = parseJsonLines(proc.stdout.toString());
      expect(lines.find((l) => l.name === "draft_line_of_the_row")?.value).toBe(2);
      expect(lines.some((l) => l.name === `seconds_to_draft.${TODAY}`)).toBe(true);

      const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as {
        dayInputs: { A: { progress: string; homework: string; dailyTestAssessment: string } }[];
        dayResultsLoad?: unknown;
      };
      const A = report.dayInputs[0]!.A;
      // Sourced line IS in A; planted S line, unsourced line, row-sourced line, and S homework are NOT in A.
      expect(A.progress).toContain("Sourced draft line");
      expect(A.progress).not.toContain("Planted S line");
      expect(A.progress).not.toContain("Unsourced draft line");
      expect(A.progress).not.toContain("Row sourced draft line");
      expect(A.homework).not.toContain("Planted S homework");
      expect(A.dailyTestAssessment).toBe("8");
      expect(report.dayResultsLoad).toEqual({
        [TODAY]: { kept: 2, failed: [], cacheDayCount: 1 },
      });

      // Evening sitting of TODAY IS in replayed store; tomorrow's sitting is NOT.
      const sitDb = new Database(join(dir, `store-${TODAY}`, "sqlite", "academy_memory.sqlite"), { readonly: true });
      const keys = (sitDb.query("SELECT _key FROM object_sitting ORDER BY _key").all() as { _key: string }[]).map((r) => r._key);
      sitDb.close();
      expect(keys).toContain("lms:990001");
      expect(keys).not.toContain("lms:990002");
    });
  }, 300_000);
});

describe("F1d point 5: --plans directory guard", () => {
  test("refuses --plans under /root, >100 chars, or under /var/lib (outside /var/lib/gang-a/install); creates and removes temp dir below /var/tmp", () => {
    for (const bad of ["/root/rehearsal-plans", "/var/lib/other-app/plans", `/var/tmp/${"a".repeat(100)}`]) {
      const proc = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, `--plans=${bad}`, "--part=1", "--out=/var/tmp/ga-unused", "--effects=off"], { stdout: "pipe", stderr: "pipe" });
      expect(proc.exitCode).toBe(2);
      expect(parseJsonLines(proc.stdout.toString())[0]).toMatchObject({ ok: false });
    }
    if (existsSync("/var/tmp")) {
      const auto = resolvePlansDir(undefined);
      expect(auto.owns).toBe(true);
      expect(auto.dir.startsWith("/var/tmp/")).toBe(true);
      expect(statSync(auto.dir).mode & 0o777).toBe(0o700);
      rmSync(auto.dir, { recursive: true, force: true });
    }

    const goodDir = join(tmpdir(), `ga-p-test-${process.pid}`);
    try {
      const explicit = resolvePlansDir(goodDir);
      expect(explicit.owns).toBe(false);
      expect(explicit.dir).toBe(goodDir);
      expect(statSync(goodDir).mode & 0o777).toBe(0o700);
      chmodSync(goodDir, 0o755);
      expect(() => resolvePlansDir(goodDir)).toThrow();
    } finally {
      rmSync(goodDir, { recursive: true, force: true });
    }
  }, 20_000);
});

describe("F1d point 6: translator covers every record-writing press kind", () => {
  test("every press in PRESS_NAMES is classified in PRESS_TRANSLATION (fails naming any new press)", () => {
    const missing = PRESS_NAMES.filter((name) => !Object.hasOwn(PRESS_TRANSLATION, name));
    expect(missing).toEqual([]);
  });

  test("new R kinds are valid and accepted by decisionToPress and replayDayDecisions", async () => {
    const needed = ["take_test", "mark_paper", "mark_answers", "judge_item", "call_marked", "keep_step", "choose_clinic", "uncheck_homework", "with"] as const;
    for (const k of needed) {
      expect((RESOLUTION_PRESS_KINDS as readonly string[]).includes(k)).toBe(true);
    }
    const h = await new House((x) => memory(x.clock)).open({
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
      const b1 = await fetchBoard(ctx, 1);
      const revs = new Map(b1.rows.map((r) => [`${r.part === "item" ? "attempt_item" : r.part}:${r.key}`, r.revision]));

      const take = decisionToPress(
        { id: "d-tk", day: TODAY, pupil: PUPILS.vega.lms, field: "daily_test", kind: "take_test", value: { unit: "ZZ01|11|1", level: "basic", number: "910000009999", title: "DT 1" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-tk", at: timeAt(1) },
      );
      expect(take.kind).toBe("press");
      if (take.kind === "press") expect(take.pressName).toBe("take_test");

      const step = decisionToPress(
        { id: "d-st", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "keep_step", value: { unit: "ZZ01|11", step: "preview", done: true }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-st", at: timeAt(1) },
      );
      expect(step.kind).toBe("press");
      if (step.kind === "press") expect(step.pressName).toBe("keep_step");

      const callM = decisionToPress(
        { id: "d-cm", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "call_marked", value: { paper: "c-paper-1", why: "old_record" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-cm", at: timeAt(1) },
      );
      expect(callM.kind).toBe("press");
      if (callM.kind === "press") expect(callM.pressName).toBe("call_marked");

      const markP = decisionToPress(
        { id: "d-mp", day: TODAY, pupil: PUPILS.vega.lms, field: "daily_test", kind: "mark_paper", value: { papers: ["c-paper-1"], items_total: 4, wrong: [{ number: 2, blank: false }] }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-mp", at: timeAt(1) },
      );
      expect(markP.kind).toBe("press");
      if (markP.kind === "press") expect(markP.pressName).toBe("mark_paper");

      const markA = decisionToPress(
        { id: "d-ma", day: TODAY, pupil: PUPILS.rigel.lms, field: "daily_test", kind: "mark_answers", value: { sitting: "lms:910000000003", answers: [{ attempt_item: "lms:910000000003|7", result: "right" }] }, source: "memory", after_save: false },
        { pupilKey: PUPILS.rigel.key, board: b1, revisions: revs, tap: "tap-f1d-ma", at: timeAt(1) },
      );
      expect(markA.kind).toBe("press");
      if (markA.kind === "press") expect(markA.pressName).toBe("mark_answers");

      // Single judge_item and whole-sitting judge_item
      const ji = decisionToPress(
        { id: "d-ji", day: TODAY, pupil: PUPILS.vega.lms, field: "other", kind: "judge_item", value: { attempt_item: "lms:910000000001|1", verdict: "done" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: revs, tap: "tap-f1d-ji", at: timeAt(1) },
      );
      expect(ji.kind).toBe("press");
      if (ji.kind === "press") expect(ji.pressName).toBe("judge_item");

      // Clinic chosen and marked
      const replay = await replayDayDecisions(ctx, [
        {
          id: "d-cl-mark",
          day: TODAY,
          pupil: PUPILS.vega.lms,
          field: "progress",
          kind: "choose_clinic",
          value: { title: "Clinic Marked", clinic_kind: "similar_items", occasion: "book_or_lesson", items: ["900000004002"], mark: { items_total: 1, wrong: [] } },
          source: "memory",
          after_save: false,
        },
        {
          id: "d-ji-sit",
          day: TODAY,
          pupil: PUPILS.vega.lms,
          field: "other",
          kind: "judge_item",
          value: { sitting: "lms:910000000001", verdict: "waived" },
          source: "memory",
          after_save: false,
        },
      ], {
        getSittingItems: async () => [{ key: "lms:910000000001|1", result: "wrong", grading: "graded" }],
      });
      expect(replay.results[0]).toMatchObject({ id: "d-cl-mark", outcome: "kept" });
      expect(replay.results[1]?.id).toBe("d-ji-sit");
    } finally {
      await h.close();
    }
  }, 30_000);
});

describe("F1d point 4 unit: sanitizeProposal drops diff, before, unsourced and row-sourced lines", () => {
  test("drops diff/before/previousLesson/proposedNotices and counts unsourced & row-sourced progress lines", () => {
    const out = sanitizeProposal({
      diff: [{ field: "homework", before: "- SECRET S HW", after: "- SECRET S HW", changed: false }],
      previousLesson: { progress: "- OLD" },
      proposedNotices: ["notice"],
      composed: {
        progress: [
          { text: "- Keep me", sources: ["attempt:123"] },
          { text: "- Drop empty", sources: [] },
          { text: "- Drop row", sources: ["row:progress"] },
          { text: "- Drop before", sources: ["before:progress"] },
        ],
      },
      suggestions: [
        { field: "dailyTestAssessment", current: "9", value: "8", sources: ["attempt:123=80"] },
        { field: "previousHomeworkAssessment", value: "4", sources: ["row:previousHomeworkAssessment"] },
      ],
    });
    expect(out.droppedRowLines).toBe(3);
    expect(out.proposal.composed?.progress).toEqual([{ text: "- Keep me", sources: ["attempt:123"] }]);
    expect(out.proposal.suggestions).toEqual([{ field: "dailyTestAssessment", sources: ["attempt:123=80"] }]);
    expect("diff" in out.proposal).toBe(false);
    expect("previousLesson" in out.proposal).toBe(false);
    expect("proposedNotices" in out.proposal).toBe(false);
  });
});

describe("F1d point 7: with resolution carries line without sending a second press", () => {
  test("with resolution satisfies when target press kept, sends no second press, and misses when target press failed", async () => {
    const ds: Decision[] = [
      { id: "d-hw-text", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework", value: "- step 2", source: "memory", after_save: false },
      { id: "d-hw-due", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework", value: "- 2027-01-18까지", source: "memory", after_save: false },
      { id: "d-hw-fail", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework", value: "- bad", source: "memory", after_save: false },
      { id: "d-hw-fail-with", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework", value: "- bad2", source: "memory", after_save: false },
    ];
    const joined = joinDecisionsAndResolutions(ds, [
      { of: "d-hw-text", day: TODAY, pupil: PUPILS.vega.lms, kind: "homework_given", value: { due_on: "2027-01-18", text: "- 2027-01-18까지\n- step 2", units: ["ZZ01|12|2"] } },
      { of: "d-hw-due", day: TODAY, pupil: PUPILS.vega.lms, kind: "with", value: { of: "d-hw-text" } },
      { of: "d-hw-fail", day: TODAY, pupil: PUPILS.vega.lms, kind: "homework_given", value: { due_on: "2027-01-01", text: "- bad", units: [] } },
      { of: "d-hw-fail-with", day: TODAY, pupil: PUPILS.vega.lms, kind: "with", value: { of: "d-hw-fail" } },
    ]);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-hw-text")).toMatchObject({ outcome: "kept", pressName: "set_homework" });
      expect(byId.get("d-hw-due")).toMatchObject({ outcome: "kept" });
      expect(byId.get("d-hw-due")?.pressName).toBeUndefined();
      expect(byId.get("d-hw-fail")?.outcome).toBe("refused");
      expect(byId.get("d-hw-fail-with")?.outcome).toBe("refused");
      expect(byId.get("d-hw-fail-with")?.code).toBe(byId.get("d-hw-fail")?.code);
      // Only 1 homework object created (no duplicate press for `with`).
      expect(h.behind.play.fn("sql_homework_on", { student: storeRef("student", PUPILS.vega.key), day: TODAY })).toBe(1);

      const cmp = compareRecords({
        days: [{
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: { ...emptyRecord(), homework: "- 2027-01-18까지\n- step 2" },
          S: { ...emptyRecord(), homework: "- 2027-01-18까지\n- step 2\n- bad2" },
          T: { ...emptyRecord(), homework: "- 2027-01-18까지\n- step 2" },
          decisions: ds,
          results: out.results,
          askedDraft: true,
        }],
      });
      expect(cmp.misses.length).toBe(1);
      expect(cmp.misses[0]).toMatchObject({ field: "homework", expected: "- bad2", cause: "refused" });
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1d point 8: reminder without a day is missing with due_missing", () => {
  test("reminder without due returns due_missing instead of defaulting to lesson day", async () => {
    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const b1 = await fetchBoard(ctx, 1);
      const out = decisionToPress(
        { id: "d-rem-nodue", day: TODAY, pupil: PUPILS.vega.lms, field: "none", kind: "reminder", value: { text: "Check later", kind: "follow_up" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: new Map(), tap: "tap-f1d-rem", at: timeAt(1) },
      );
      expect(out).toEqual({ kind: "missing", code: "due_missing" });
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1d point 9: changed ignores read-time fields only", () => {
  test("rowsDigest ignores observedAt and latencyMs, while a changed letter still changes the digest", () => {
    const r1 = { records: [{ lessonDate: TODAY, fields: [{ field: "progress", value: "- line A" }] }], observedAt: "2027-01-11T09:00:00Z", latencyMs: 12 };
    const r2 = { records: [{ lessonDate: TODAY, fields: [{ field: "progress", value: "- line A" }] }], observedAt: "2027-01-11T09:05:00Z", latencyMs: 99 };
    const r3 = { records: [{ lessonDate: TODAY, fields: [{ field: "progress", value: "- line B" }] }], observedAt: "2027-01-11T09:00:00Z", latencyMs: 12 };
    expect(rowsDigest(r1)).toBe(rowsDigest(r2));
    expect(rowsDigest(r1)).not.toBe(rowsDigest(r3));
  });
});

describe("F1d point 10: board fetch waits for store here and names HTTP status on refusal", () => {
  test("fetchBoard waits for store: here (not restored) and reports HTTP status via faultOf when service refuses", async () => {
    await withTmp("pt10", async (dir) => {
      const sock = join(dir, "s.sock");
      let healthCalls = 0;
      const server = Bun.serve({
        unix: sock,
        fetch(req) {
          if (new URL(req.url).pathname === "/api/health") {
            healthCalls++;
            return Response.json({ store: healthCalls < 3 ? (healthCalls === 1 ? "away" : "restored") : "here" });
          }
          return new Response("forbidden", { status: 403 });
        },
      });
      try {
        const ctx = { url: "http://gang-a.invalid", socket: sock, login: "t@t.invalid", origin: "https://gang-a.invalid", day: TODAY, pupilMap: {}, teacher: "t-1", now: () => new Date() };
        let caught: unknown;
        try { await fetchBoard(ctx, 1, { readyTimeoutMs: 5_000 }); } catch (e) { caught = e; }
        expect(healthCalls).toBe(3);
        expect(caught).toBeTruthy();
        expect(faultOf(caught)).toContain("403");
      } finally {
        await server.stop(true);
      }
    });
  }, 15_000);
});

describe("F1d point 11: typed_by_kind breakdown", () => {
  test("counts typed-only lines by kind beside by_cause", () => {
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), progress: "- 오답 정리\n- 하브루타 진행\n- 인증시험 통과\n- 복습 완료\n- 1-2 진행 중\n- 기타 메모" },
        S: { ...emptyRecord(), progress: "- 오답 정리\n- 하브루타 진행\n- 인증시험 통과\n- 복습 완료\n- 1-2 진행 중\n- 기타 메모" },
        T: { ...emptyRecord(), progress: "- 오답 정리\n- 하브루타 진행\n- 인증시험 통과\n- 복습 완료\n- 1-2 진행 중\n- 기타 메모" },
        decisions: [
          { id: "d-1", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 오답 정리", source: "from_record", after_save: false },
          { id: "d-2", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 하브루타 진행", source: "from_record", after_save: false },
          { id: "d-3", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 인증시험 통과", source: "from_record", after_save: false },
          { id: "d-4", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 복습 완료", source: "from_record", after_save: false },
          { id: "d-5", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 1-2 진행 중", source: "from_record", after_save: false },
          { id: "d-6", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- 기타 메모", source: "from_record", after_save: false },
        ],
        results: [
          { id: "d-1", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 오답 정리" },
          { id: "d-2", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 하브루타 진행" },
          { id: "d-3", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 인증시험 통과" },
          { id: "d-4", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 복습 완료" },
          { id: "d-5", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 1-2 진행 중" },
          { id: "d-6", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- 기타 메모" },
        ],
        askedDraft: true,
      }],
    });
    const { metrics } = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    expect(metrics.find((m) => m.name === "typed_by_kind.corrections")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "typed_by_kind.havruta")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "typed_by_kind.certification")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "typed_by_kind.review")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "typed_by_kind.section_under_way")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "typed_by_kind.other")?.value).toBe(1);
  });
});

void real;
void OntStore;
void statSync;
void existsSync;
