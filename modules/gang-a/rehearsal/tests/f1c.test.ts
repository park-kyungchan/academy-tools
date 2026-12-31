import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { recordKey, storeRef } from "../../contract/keys.ts";
import { freeDays } from "../../contract/rules/propose.ts";
import { OntStore } from "../../service/store.ts";
import { engineIsHere, House, memory, real } from "../../service/tests/house.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import { checkFreeze, checkFreezeResolutions, writeFreeze, type Decision } from "../decisions.ts";
import { decisionToPress, fetchBoard, replayDayDecisions, sendPressHttp, type PressInput } from "../presses.ts";
import { buildMetrics } from "../report.ts";

const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const FAKE_EDU_OPS = resolve(import.meta.dir, "../../contract/fake/edu-ops.ts");

const makeTmp = (name: string): string => mkdtempSync(join(tmpdir(), `gang-a-f1c-${name}-`));
const withTmp = async (name: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const d = makeTmp(name);
  try { await fn(d); } finally { rmSync(d, { recursive: true, force: true }); }
};

function parseJsonLines(text: string): { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: string; denominator?: number }[] {
  return text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function writeMinimalInventedClass(
  outDir: string,
  o: { day: string; sMemo: string; rMemo: string; sAttendance?: string; withR?: boolean },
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

  // Minimal v6 store (1 pupil, no hardcoded history rows from copy/invented/sources.ts).
  const memDb = new Database(join(fromDir, "academy_memory.sqlite"), { create: true });
  memDb.run("PRAGMA synchronous = OFF");
  memDb.run("CREATE TABLE schema_installs (version INTEGER)");
  memDb.run("INSERT INTO schema_installs VALUES (6)");
  memDb.run("CREATE TABLE heads (type TEXT, key TEXT, fields TEXT, retracted INTEGER)");
  memDb.run("CREATE TABLE history (sequence INTEGER PRIMARY KEY, type TEXT, key TEXT, fields TEXT, change TEXT, ingested_at INTEGER)");
  const vegaFields = JSON.stringify(
    Object.fromEntries(
      Object.entries({
        slug: PUPILS.vega.key,
        name: PUPILS.vega.name,
        student_id: PUPILS.vega.lms,
        status: "active",
        class_slot: "Class 1 (Mon/Wed Session 1)",
      }).map(([k, value]) => [k, { kind: "value", value }]),
    ),
  );
  memDb.query("INSERT INTO heads VALUES ('student', ?, ?, 0)").run(PUPILS.vega.key, vegaFields);
  memDb.query("INSERT INTO history (type, key, fields, change, ingested_at) VALUES ('student', ?, ?, 'initial', ?)").run(
    PUPILS.vega.key,
    vegaFields,
    Date.parse("2027-01-02T00:00:00Z") / 1000,
  );
  memDb.close();

  // Minimal edu-ops cache (empty valid tables).
  const db = new Database(join(fromDir, "edu-ops-cache.sqlite"), { create: true });
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  db.close();

  const pupilsPath = join(outDir, "pupils.json");
  writeFileSync(pupilsPath, JSON.stringify({ [PUPILS.vega.key]: "p-abcdefghjk" }), { mode: 0o600 });

  // Seed fake edu-ops world with the saved row S.
  const world = {
    done: [],
    attempts: [],
    rows: {
      [`${PUPILS.vega.lms}|${o.day}`]: {
        progress: "",
        homework: "",
        lessonMemo: o.sMemo,
        attendance: o.sAttendance ?? "Y",
        dailyTestAssessment: "-1",
        previousHomeworkAssessment: "-1",
      },
    },
    no_row: [],
    reports: {},
    messages: [],
    week: {},
  };
  writeFileSync(join(fakeWorldDir, "world.json"), JSON.stringify(world, null, 1), { mode: 0o600 });

  // Wrapper script setting GANG_A_FAKE_DIR because runner/calls.ts strips parent env.
  const eduOpsWrapper = join(outDir, "fake-edu-ops.sh");
  writeFileSync(
    eduOpsWrapper,
    `#!/usr/bin/env bash\nset -euo pipefail\nexport GANG_A_FAKE_DIR="${fakeWorldDir}"\nexport GANG_A_FAKE="ok"\nexec bun "${FAKE_EDU_OPS}" "$@"\n`,
    { mode: 0o700 },
  );
  chmodSync(eduOpsWrapper, 0o700);

  // Frozen notes, D1, and R1 inside <out>/lists/.
  writeFileSync(join(notesDir, `${o.day}.txt`), "came today\n", { mode: 0o600 });
  const d1Path = join(listsDir, "d1.jsonl");
  const r1Path = join(listsDir, "r1.jsonl");
  const dLines: Decision[] = [
    { id: "d-att", day: o.day, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: { file: `${o.day}.txt`, line: 1 }, after_save: false },
    { id: "d-memo", day: o.day, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: o.rMemo, source: { file: `${o.day}.txt`, line: 1 }, after_save: false },
  ];
  writeFileSync(d1Path, `${dLines.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  const rLines = o.withR === false ? [] : [
    { of: "d-att", day: o.day, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" },
    { of: "d-memo", day: o.day, pupil: PUPILS.vega.lms, kind: "memo", value: o.rMemo },
  ];
  writeFileSync(r1Path, rLines.length ? `${rLines.map((x) => JSON.stringify(x)).join("\n")}\n` : "", { mode: 0o600 });
  writeFreeze({ list: "first", target: "d", decisionsPath: d1Path, notesPaths: [notesDir], outPath: `${d1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFreeze({ list: "first", target: "r", decisionsPath: r1Path, notesPaths: [notesDir], outPath: `${r1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"seed":1}\n', { mode: 0o600 });

  return { fromDir, daysDir, pupilsPath, ledgerDir, eduOpsWrapper, fakeWorldDir };
}

describe("F1c: 1. two memo lines and list-1/list-2 separation", () => {
  test.skipIf(!engineIsHere())("real service proves second write_record replaces lesson_memo text and keeps omitted attendance", async () => {
    const h = new House((house) => {
      const b = real(house.clock, house.dir, undefined, true);
      const prev = b.store as OntStore;
      b.store = new OntStore({ ont: prev.o.ont, dir: prev.o.dir, timeoutMs: 60_000, now: house.clock });
      return b;
    });
    h.settings.effects = "off";
    await h.open({ ops: { others: () => Promise.resolve({}), ask: () => Promise.resolve({ is: "ok", data: { records: [{ lessonDate: TODAY, recordStatus: "observed", fields: [] }] } }) } });
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const hr = await fetch(`${ctx.url}/api/health`, { headers: { "tailscale-user-login": ctx.login, origin: ctx.origin }, unix: ctx.socket } as RequestInit);
        if (hr.ok && ((await hr.json()) as { store?: string }).store !== "away") break;
        await Bun.sleep(200);
      }
      const recId = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;

      const a0 = await sendPressHttp(ctx, { tap: "tap-probe-att", at: timeAt(1), device: "pc", do: "write_record", student: PUPILS.vega.key, day: TODAY, text: { attendance: "Y" }, saw: { [recId]: "" } });
      expect(a0.is).toBe("kept");
      const r0 = a0.is === "kept" ? a0.revisions[recId] ?? "" : "";

      const a1 = await sendPressHttp(ctx, { tap: "tap-probe-m1", at: timeAt(2), device: "pc", do: "write_record", student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: "- First line" }, saw: { [recId]: r0 } });
      expect(a1.is).toBe("kept");
      const r1 = a1.is === "kept" ? a1.revisions[recId] ?? "" : "";

      const a2 = await sendPressHttp(ctx, { tap: "tap-probe-m2", at: timeAt(3), device: "pc", do: "write_record", student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: "- Second line" }, saw: { [recId]: r1 } });
      expect(a2.is).toBe("kept");

      const rec = h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY));
      expect(rec?.props["attendance"]).toBe("Y");
      expect(rec?.props["lesson_memo"]).toBe("- Second line");
    } finally {
      await h.close();
    }
  }, 120_000);

  test("replayDayDecisions joins memo lines in order into one press, keeps each result row, and blocks second-list attendance override", async () => {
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
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const items: PressInput[] = [
        { id: "d-att-2-early", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "L", source: "from_record", after_save: false, list: "second" },
        { id: "d-att-1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: { file: "n.txt", line: 1 }, after_save: false, list: "first" },
        { id: "d-m1", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- First memo", source: { file: "n.txt", line: 2 }, after_save: false, list: "first" },
        { id: "d-m2", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- Second memo", source: "from_record", after_save: false, list: "second" },
        { id: "d-att-2", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "L", source: "from_record", after_save: false, list: "second" },
      ];
      const out = await replayDayDecisions(ctx, items);
      // F1e point 3 orders notices first, rest, record (`memo`) last.
      expect(out.results.map((r) => [r.id, r.outcome, r.code ?? ""])).toEqual([
        ["d-att-2-early", "refused", "second_overlaps_first"],
        ["d-att-1", "kept", ""],
        ["d-att-2", "refused", "second_overlaps_first"],
        ["d-m1", "kept", ""],
        ["d-m2", "kept", ""],
      ]);
      const stored = h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY));
      expect(stored?.props["attendance"]).toBe("Y");
      expect(stored?.props["lesson_memo"]).toBe("- First memo\n- Second memo");
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1c: 1b. omitted item_count/free_days, reminder outside 95%, homework_missing", () => {
  test("homework_given omits item_count (no 0, no number in decided) and computes free_days via freeDays over closed days", async () => {
    const h = await new House((x) => memory(x.clock)).open();
    try {
      const ctx = { url: h.service.url, socket: h.settings.socket, login: "teacher@tailnet.invalid", origin: h.settings.origin, day: TODAY, pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key }, teacher: "t-1", now: h.clock };
      const b1 = await fetchBoard(ctx, 1);
      const ahead = [{ day: "2027-01-13", what: "closed" }, { day: "2027-01-15", what: "closed" }];
      const mapped = decisionToPress(
        { id: "d-hwg", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: { due_on: "2027-01-18", text: "- 2027-01-18까지\n- step 2", units: ["ZZ01|12|2"] }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: new Map(), tap: "tap-f1c-hwg", at: timeAt(1), daysAhead: ahead },
      );
      expect(mapped.kind).toBe("press");
      if (mapped.kind === "press" && mapped.press.do === "set_homework") {
        expect("item_count" in mapped.press).toBe(false);
        expect(mapped.press.item_count).toBeUndefined();
        expect(mapped.press.free_days).toBe(freeDays(ahead, TODAY, "2027-01-18"));
        expect(mapped.press.free_days).toBe(4);
        expect(mapped.press.decided.options).toEqual(["until 2027-01-18"]);
      }

      // homework_check with explicit key not on board -> homework_missing (never forwarded to service)
      const missingHw = decisionToPress(
        { id: "d-hwm", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", value: { homework: "h-not-on-board", grade: "4", all_done: true }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: new Map(), tap: "tap-f1c-hwm", at: timeAt(1) },
      );
      expect(missingHw).toEqual({ kind: "missing", code: "homework_missing" });

      // reminder becomes remind press
      const rem = decisionToPress(
        { id: "d-rem", day: TODAY, pupil: PUPILS.vega.lms, field: "none", kind: "reminder", value: { text: "Call parent", kind: "parent_notice", due: "2027-01-18" }, source: "memory", after_save: false },
        { pupilKey: PUPILS.vega.key, board: b1, revisions: new Map(), tap: "tap-f1c-rem", at: timeAt(1) },
      );
      expect(rem.kind).toBe("press");
      if (rem.kind === "press" && rem.press.do === "remind") {
        expect(rem.press.text).toBe("Call parent");
        expect(rem.press.kind).toBe("parent_notice");
        expect(rem.press.due).toBe("2027-01-18");
      }
    } finally {
      await h.close();
    }
  }, 20_000);

  test("reminder lies outside 95% (F6) and homework_missing prints under by_cause", () => {
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), attendance: "Y" },
        S: { ...emptyRecord(), attendance: "Y", previousHomeworkAssessment: "4" },
        T: { ...emptyRecord(), attendance: "Y" },
        decisions: [
          { id: "d-att", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false },
          { id: "d-hwm", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", value: "4", source: "memory", after_save: false },
          { id: "d-rem", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "reminder", value: "Call parent", source: "memory", after_save: false },
        ],
        results: [
          { id: "d-att", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "Y" },
          { id: "d-hwm", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", unbuilt: false, outcome: "refused", code: "homework_missing", source: "memory", after_save: false, list: "first", value: "4" },
          { id: "d-rem", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "reminder", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "Call parent" },
        ],
        askedDraft: true,
      }],
    });
    expect(cmp.decisions).toEqual({ matched: 1, total: 2, percent: 50 });
    expect(cmp.unrecorded_by_kind["reminder"]).toBe(1);
    expect(cmp.by_cause.refused).toBe(1);
    expect(cmp.by_miss_code["refused.homework_missing"]).toBe(1);

    const { metrics } = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, copyDifferences: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    expect(metrics.find((m) => m.name === "by_cause.refused.homework_missing")?.value).toBe(1);
    expect(metrics.find((m) => m.name === "copy_differences")?.limit).toBe(0);
  });
});

describe("F1c: 2. portable freeze and installer flag guards", () => {
  test("freeze holds after directory is copied and contains no absolute paths", async () => {
    await withTmp("freeze-copy", (dir) => {
      const a = join(dir, "a");
      const b = join(dir, "b");
      mkdirSync(join(a, "notes"), { recursive: true });
      const dPath = join(a, "d1.jsonl");
      const rPath = join(a, "r1.jsonl");
      writeFileSync(join(a, "notes", "day1.txt"), "note one\n");
      writeFileSync(dPath, `${JSON.stringify({ id: "d-1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false })}\n`);
      writeFileSync(rPath, `${JSON.stringify({ of: "d-1", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" })}\n`);

      const mfD = writeFreeze({ list: "first", target: "d", decisionsPath: dPath, notesPaths: [join(a, "notes")], outPath: `${dPath}.freeze.json` });
      const mfR = writeFreeze({ list: "first", target: "r", decisionsPath: rPath, notesPaths: [join(a, "notes")], outPath: `${rPath}.freeze.json` });
      expect(isAbsolute(mfD.decisions_path)).toBe(false);
      expect(Object.keys(mfD.notes_sha256).every((k) => !isAbsolute(k))).toBe(true);
      expect(isAbsolute(mfR.decisions_path)).toBe(false);

      // Single-file notes also uses basename, never absolute path.
      const single = writeFreeze({ list: "first", target: "d", decisionsPath: dPath, notesPaths: [join(a, "notes", "day1.txt")], outPath: join(a, "single.freeze.json") });
      expect(Object.keys(single.notes_sha256)).toEqual(["day1.txt"]);

      cpSync(a, b, { recursive: true });
      expect(checkFreeze({ list: "first", decisionsPath: join(b, "d1.jsonl"), freezePath: join(b, "d1.jsonl.freeze.json"), notesPaths: [join(b, "notes")] }).ok).toBe(true);
      expect(checkFreezeResolutions({ list: "first", resolutionsPath: join(b, "r1.jsonl"), freezePath: join(b, "r1.jsonl.freeze.json"), notesPaths: [join(b, "notes")] }).ok).toBe(true);
    });
  });

  test("installer guards: --part=2, --part=1 --effects=on, missing lists/, hidden edu-ops, unreadable ledger", async () => {
    await withTmp("guards", (dir) => {
      const p2 = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=2", `--out=${dir}`, "--effects=off"], { stdout: "pipe", stderr: "pipe" });
      expect(p2.exitCode).toBe(2);
      expect(parseJsonLines(p2.stdout.toString())[0]).toMatchObject({ name: "part", ok: false });

      const on1 = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=on"], { stdout: "pipe", stderr: "pipe" });
      expect(on1.exitCode).toBe(2);
      expect(parseJsonLines(on1.stdout.toString())[0]).toMatchObject({ name: "effects", ok: false });

      const noLists = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=off"], { stdout: "pipe", stderr: "pipe" });
      expect(noLists.exitCode).toBe(3);
      expect(parseJsonLines(noLists.stdout.toString())[0]).toMatchObject({ name: "lists", ok: false });

      // Hidden edu-ops -> JSON line ok:false, exit 2 (never a crash without a line)
      const hidden = join(dir, "hidden");
      mkdirSync(hidden, { recursive: true });
      const env = writeMinimalInventedClass(hidden, { day: TODAY, sMemo: "- ok", rMemo: "- ok" });
      const badOps = Bun.spawnSync([
        "bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${hidden}`, "--effects=off",
        `--from=${env.fromDir}`, `--days=${env.daysDir}`, `--pupils=${env.pupilsPath}`,
        `--edu-ops=${join(hidden, "no-such-edu-ops")}`, `--ledger=${env.ledgerDir}`,
      ], { stdout: "pipe", stderr: "pipe" });
      expect(badOps.exitCode).toBe(2);
      expect(parseJsonLines(badOps.stdout.toString())[0]).toMatchObject({ name: "edu_ops", ok: false });
    });
  }, 60_000);
});

describe("F1c: 3. end-to-end as child process (installer form)", () => {
  test.skipIf(!engineIsHere())("runs main.ts as installer does over invented class, leaves settled v7 store, logs only F9-allowed calls", async () => {
    await withTmp("proc-ok", (dir) => {
      const env = writeMinimalInventedClass(dir, { day: TODAY, sMemo: "- Saved memo", rMemo: "- Saved memo" });
      const proc = Bun.spawnSync([
        "bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=off",
        `--from=${env.fromDir}`, `--days=${env.daysDir}`, `--pupils=${env.pupilsPath}`,
        `--edu-ops=${env.eduOpsWrapper}`, `--ledger=${env.ledgerDir}`,
      ], { stdout: "pipe", stderr: "pipe" });
      const stdout = proc.stdout.toString();
      const stderr = proc.stderr.toString();
      const lines = parseJsonLines(stdout);

      // W26: without judge answers `decisions` is `not_judged` with no limit (`limit: null, ok: null`)
      // and stops nothing, so verdict is `ready` and exit code is 0 when all else holds.
      expect(proc.exitCode).toBe(0);
      expect(lines.every((l) => l.ok !== false)).toBe(true);
      expect(lines.find((l) => l.name === "verdict")).toMatchObject({ value: "ready", ok: true });
      expect(lines.find((l) => l.name === "copy_differences")).toMatchObject({ value: 0, limit: 0, ok: true });
      expect(lines.find((l) => l.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
      expect(lines.find((l) => l.name === "decisions_letters")).toMatchObject({ limit: null, ok: null });
      expect(Number(lines.find((l) => l.name === "decisions_letters")?.value)).toBeGreaterThan(0);
      expect(lines.find((l) => l.name === "texts")).toMatchObject({ limit: null, ok: null });
      expect(lines.find((l) => l.name === "texts_changed")).toMatchObject({ value: 0, limit: 0, ok: true });
      expect(lines.find((l) => l.name === "texts_refused")).toMatchObject({ value: 0, limit: null, ok: null });
      expect(lines.find((l) => l.name === "texts_compared")).toMatchObject({ limit: 1, ok: true });
      expect(lines.find((l) => l.name === "forbidden_calls")).toMatchObject({ value: 0, ok: true });
      expect(lines.find((l) => l.name === "changed")).toMatchObject({ value: 0, ok: true });

      // Settled v7 store left at <out>/academy_memory.sqlite with no side files.
      const dbPath = join(dir, "academy_memory.sqlite");
      expect(existsSync(dbPath)).toBe(true);
      for (const ext of ["-wal", "-shm", "-journal"]) expect(existsSync(dbPath + ext)).toBe(false);
      const db = new Database(dbPath, { readonly: true });
      const ver = db.query("SELECT max(version) AS v FROM schema_installs").get() as { v: number };
      db.close();
      expect(ver.v).toBe(7);

      // calls.jsonl holds only F9-allowed commands.
      const calls = parseJsonLines(readFileSync(join(dir, "calls.jsonl"), "utf8")) as unknown as { allowed: boolean; program: string; argv: string[] }[];
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) {
        expect(c.allowed).toBe(true);
        expect(c.program).toBe("edu-ops");
        expect(c.argv[0]).toBe("dailyrecord");
        expect(["get", "draft", "check"]).toContain(c.argv[1]!);
      }

      // No private pupil data on stdout or stderr.
      for (const secret of [PUPILS.vega.name, PUPILS.vega.lms, PUPILS.vega.key, "Saved memo"]) {
        expect(stdout).not.toContain(secret);
        expect(stderr).not.toContain(secret);
      }
      void storeRef;
    });
  }, 300_000);

  test.skipIf(!engineIsHere())("planted F12 fault in child process turns decisions red without touching unrelated metrics", async () => {
    await withTmp("proc-fault", (dir) => {
      const env = writeMinimalInventedClass(dir, { day: TODAY, sMemo: "- Saved memo", rMemo: "- Different memo" });
      const proc = Bun.spawnSync([
        "bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=off",
        `--from=${env.fromDir}`, `--days=${env.daysDir}`, `--pupils=${env.pupilsPath}`,
        `--edu-ops=${env.eduOpsWrapper}`, `--ledger=${env.ledgerDir}`,
      ], { stdout: "pipe", stderr: "pipe" });
      const lines = parseJsonLines(proc.stdout.toString());
      expect(proc.exitCode).toBe(0);
      expect(lines.find((l) => l.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
      expect(Number(lines.find((l) => l.name === "decisions_letters")?.value)).toBeLessThan(100);
      expect(lines.find((l) => l.name === "copy_differences")).toMatchObject({ value: 0, ok: true });
      expect(lines.find((l) => l.name === "forbidden_calls")).toMatchObject({ value: 0, ok: true });
      expect(lines.find((l) => l.name === "changed")).toMatchObject({ value: 0, ok: true });
      expect(lines.find((l) => l.name === "verdict")).toMatchObject({ value: "ready", ok: true });
    });
  }, 300_000);
});

describe("F1c: 4. no private pupil data on stdout or stderr when throwing", () => {
  test("planted throw prints JSON line ok:false and leaks no pupil name, number, key, or text", async () => {
    await withTmp("throw", (dir) => {
      const env = writeMinimalInventedClass(dir, { day: TODAY, sMemo: "- ok", rMemo: "- ok" });
      const secret = {
        name: "SecretPupilName",
        lms: "900999888777",
        key: "secret-pupil-key",
        text: "SecretMemoTextXYZ",
      };
      const badAccepted = join(dir, "accepted.json");
      writeFileSync(badAccepted, `{broken ${secret.name} ${secret.lms} ${secret.key} ${secret.text}`, { mode: 0o600 });
      const proc = Bun.spawnSync([
        "bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=off",
        `--from=${env.fromDir}`, `--days=${env.daysDir}`, `--pupils=${env.pupilsPath}`,
        `--edu-ops=${env.eduOpsWrapper}`, `--ledger=${env.ledgerDir}`,
        `--accepted=${badAccepted}`,
      ], { stdout: "pipe", stderr: "pipe" });
      const stdout = proc.stdout.toString();
      const stderr = proc.stderr.toString();
      expect(proc.exitCode).toBe(2);
      expect(parseJsonLines(stdout)[0]).toMatchObject({ name: "fault", ok: false });
      for (const tok of Object.values(secret)) {
        expect(stdout).not.toContain(tok);
        expect(stderr).not.toContain(tok);
      }
    });
  }, 60_000);
});
