import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CLOSED_DAY, NEXT_LESSON, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { tmpdir } from "node:os";
import { homeworkKey, recordKey, reminderKey, sectionStateKey, stepKey, storeRef } from "../../contract/keys.ts";
import { PRESS_NAMES } from "../../contract/messages/press.ts";
import { engineIsHere, House, memory, real } from "../../service/tests/house.ts";
import { OntStore } from "../../service/store.ts";
import { Files } from "../../runner/files.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import { checkSecondList, joinDecisionsAndResolutions, parseResolutionsJsonl, writeFreeze, type Decision } from "../decisions.ts";
import { runNeeds } from "../main.ts";
import { draftProposalA, draftRecordT, PRESS_TRANSLATION, replayDayDecisions, type PressInput } from "../presses.ts";
import { buildMetrics } from "../report.ts";
import { pressThroughView, viewJob } from "../through.ts";
import { buildPairs, scoreJudges, type JudgeAnswer } from "../judge.ts";
import { savedLinesOf, savedRecordOf, checkUnnamedSavedLines } from "../main.ts";
import { parseWorker } from "../main.ts";

const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const FAKE_EDU_OPS = resolve(import.meta.dir, "../../contract/fake/edu-ops.ts");

// Use /tmp (mode 0755, o+x) when writable so worker user 10000:10000 can traverse; fallback to tmpdir().
const withVarTmp = async (prefix: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const base = existsSync("/var/tmp") ? "/var/tmp" : "/tmp";
  let dir: string;
  try {
    dir = mkdtempSync(`${base}/ga-f1e-${prefix}-`);
    chmodSync(dir, 0o711);
  } catch {
    dir = mkdtempSync(join(tmpdir(), `ga-f1e-${prefix}-`));
  }
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

function parseJsonLines(text: string): { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: string; denominator?: number }[] {
  return text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function seedWorldAndV6(
  outDir: string,
  o: {
    day: string;
    prevDay?: string;
    sRow?: Partial<{ progress: string; homework: string; lessonMemo: string; attendance: string; dailyTestAssessment: string; previousHomeworkAssessment: string }>;
    prevRow?: Partial<{ progress: string; homework: string; lessonMemo: string; attendance: string; dailyTestAssessment: string; previousHomeworkAssessment: string }>;
    cacheResults?: {
      ass_no: string; testing_no: string; paper_no?: string; paper_title: string; taken_date: string | null;
      score: number; item_count: number; correct_count: number; wrong_ordinals: string | null;
      items?: { ordinal: number; lecture_key: string; pat_no: string; pat_name: string; item_type: string; difficulty: number; result: string; outer_lecture_key: string; max_score: number }[];
    }[];
    extraMemory?: { type: string; key: string; props: Record<string, unknown> }[];
    decisions: Decision[];
    resolutions: Record<string, unknown>[];
    d2?: Decision[];
    r2?: Record<string, unknown>[];
    unsaid?: { sid: string; why: string }[];
  },
) {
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
  putMem("student", PUPILS.vega.key, { slug: PUPILS.vega.key, name: PUPILS.vega.name, student_id: PUPILS.vega.lms, status: "active", class_slot: "Class 1 (Mon/Wed Session 1)" });
  if (o.prevDay) {
    putMem("lesson_record", recordKey(PUPILS.vega.key, o.prevDay), {
      student: { type: "student", native_key: PUPILS.vega.key },
      lesson_on: o.prevDay,
      attendance: "Y",
      progress: "- Prev step",
      homework: "- Prev hw",
      lesson_memo: "",
      state: "on_lms",
    });
  }
  for (const m of o.extraMemory ?? []) putMem(m.type, m.key, m.props);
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

  const rows: Record<string, Record<string, string>> = {};
  if (o.sRow) {
    rows[`${PUPILS.vega.lms}|${o.day}`] = {
      progress: o.sRow.progress ?? "",
      homework: o.sRow.homework ?? "",
      lessonMemo: o.sRow.lessonMemo ?? "",
      attendance: o.sRow.attendance ?? "Y",
      dailyTestAssessment: o.sRow.dailyTestAssessment ?? "-1",
      previousHomeworkAssessment: o.sRow.previousHomeworkAssessment ?? "-1",
    };
  }
  if (o.prevDay && o.prevRow) {
    rows[`${PUPILS.vega.lms}|${o.prevDay}`] = {
      progress: o.prevRow.progress ?? "",
      homework: o.prevRow.homework ?? "",
      lessonMemo: o.prevRow.lessonMemo ?? "",
      attendance: o.prevRow.attendance ?? "Y",
      dailyTestAssessment: o.prevRow.dailyTestAssessment ?? "-1",
      previousHomeworkAssessment: o.prevRow.previousHomeworkAssessment ?? "-1",
    };
  }
  writeFileSync(join(fakeWorldDir, "world.json"), JSON.stringify({ done: [], attempts: [], rows, no_row: [], reports: {}, messages: [], week: {} }, null, 1), { mode: 0o600 });

  const eduOpsWrapper = join(outDir, "fake-edu-ops.sh");
  writeFileSync(eduOpsWrapper, `#!/usr/bin/env bash\nset -euo pipefail\nexport GANG_A_FAKE_DIR="${fakeWorldDir}"\nexport GANG_A_FAKE="ok"\nexec bun "${FAKE_EDU_OPS}" "$@"\n`, { mode: 0o700 });
  chmodSync(eduOpsWrapper, 0o700);

  writeFileSync(join(notesDir, `${o.day}.txt`), "f1e notes\n", { mode: 0o600 });
  const d1Path = join(listsDir, "d1.jsonl");
  const r1Path = join(listsDir, "r1.jsonl");
  writeFileSync(d1Path, `${o.decisions.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  writeFileSync(r1Path, `${o.resolutions.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  writeFreeze({ list: "first", target: "d", decisionsPath: d1Path, notesPaths: [notesDir], outPath: `${d1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFreeze({ list: "first", target: "r", decisionsPath: r1Path, notesPaths: [notesDir], outPath: `${r1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });

  let d2Path: string | undefined;
  let r2Path: string | undefined;
  if (o.d2) {
    d2Path = join(listsDir, "d2.jsonl");
    r2Path = join(listsDir, "r2.jsonl");
    writeFileSync(d2Path, `${o.d2.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
    writeFileSync(r2Path, `${(o.r2 ?? []).map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
    writeFreeze({ list: "second", target: "d", decisionsPath: d2Path, notesPaths: [notesDir], outPath: `${d2Path}.freeze.json`, now: () => new Date("2027-01-11T09:05:00Z") });
    writeFreeze({ list: "second", target: "r", decisionsPath: r2Path, notesPaths: [notesDir], outPath: `${r2Path}.freeze.json`, now: () => new Date("2027-01-11T09:05:00Z") });
  }
  if (o.unsaid) {
    writeFileSync(join(listsDir, "unsaid.jsonl"), `${o.unsaid.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  }
  writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"seed":1}\n', { mode: 0o600 });
  return { fromDir, daysDir, listsDir, notesDir, d1Path, r1Path, d2Path, r2Path, pupilsPath, ledgerDir, eduOpsWrapper, fakeWorldDir };
}

describe("F1e point 1: Files ownership for draft + draft failure in by_cause and trial_reasons", () => {
  test("draftProposalA and draftRecordT write through Files so uid 10000:10000 can read notes and clean up dirs", async () => {
    await withVarTmp("worker", async (dir) => {
      const plansDir = join(dir, "plans");
      const keptDir = join(dir, "kept");
      const worker = parseWorker(process.getuid?.() === 0 ? "10000:10000" : "none", "/usr/local/bin/edu-ops");
      let files: Files;
      let canChown = false;
      try {
        files = new Files(plansDir, keptDir, worker);
        const probe = files.dir("probe");
        files.remove(probe);
        canChown = Boolean(worker);
      } catch (e) {
        // Container user namespaces may reject chown(10000:10000) with EINVAL, and a sandbox may shut the only temporary directory
        // to every other user (0700): there Files must refuse the worker, and only there. Then verify Files calls instead.
        const shut = (d: string): boolean => d !== "/" && (!(statSync(d).mode & 0o001) || shut(dirname(d)));
        const refused = (e as Error)?.message === "plans: the worker of edu-ops cannot come in";
        expect(refused).toBe(Boolean(worker) && shut(dir));
        if (!refused && (e as { code?: string })?.code !== "EINVAL") throw e;
        files = new Files(plansDir, keptDir, undefined);
      }
      const called: string[] = [];
      const origDir = files.dir.bind(files);
      const origWrite = files.write.bind(files);
      const origRemove = files.remove.bind(files);
      files.dir = (of) => { called.push(`dir:${of}`); return origDir(of); };
      files.write = (p, t) => { called.push("write"); origWrite(p, t); };
      files.remove = (d) => { called.push("remove"); origRemove(d); };

      const seenDirs: string[] = [];
      const crossUserRun = async (_prog: string, argv: readonly string[]) => {
        const notesFlag = argv.find((a) => a.startsWith("--teacher-notes="));
        const notesPath = notesFlag?.slice("--teacher-notes=".length) ?? "";
        const parentDir = resolve(notesPath, "..");
        seenDirs.push(parentDir);
        const proc = Bun.spawnSync(["cat", notesPath], {
          ...(canChown && worker ? { uid: worker.uid, gid: worker.gid } : {}),
        } as Parameters<typeof Bun.spawnSync>[1]);
        if (proc.exitCode !== 0) {
          return { exit: 2, stdout: JSON.stringify({ ok: false, reasonCode: "teacher_notes_unreadable" }), stderr: "" };
        }
        return {
          exit: 0,
          stdout: JSON.stringify({
            ok: true,
            data: {
              composed: { progress: [] },
              suggestions: [],
              diff: ["attendance", "dailyTestAssessment", "previousHomeworkAssessment", "progress", "homework", "lessonMemo"].map((f) => ({ field: f, before: "", after: "", changed: false })),
            },
          }),
          stderr: "",
        };
      };

      const a = await draftProposalA(crossUserRun, { pupil: PUPILS.vega.lms, day: TODAY, notes: "[given]\nomit\n", dir: "", files });
      expect(a.ok).toBe(true);
      const t = await draftRecordT(crossUserRun, { pupil: PUPILS.vega.lms, day: TODAY, A: emptyRecord(), dir: "", files });
      expect(t.ok).toBe(true);
      expect(called).toEqual(["dir:draft-a", "write", "remove", "dir:draft-t", "write", "remove"]);
      for (const d of seenDirs) expect(existsSync(d)).toBe(false);
    });
  });

  test("parseWorker defaults to 10000:10000 for real edu-ops as root, none for fake edu-ops", () => {
    const fake = parseWorker(undefined, "/tmp/fake-edu-ops.sh");
    expect(fake).toBeUndefined();
    if (process.getuid?.() === 0) {
      expect(parseWorker(undefined, "/usr/local/bin/edu-ops")).toEqual({ uid: 10000, gid: 10000 });
    }
    expect(parseWorker("10000:10000", "/tmp/any")).toEqual({ uid: 10000, gid: 10000 });
    expect(parseWorker("none", "/usr/local/bin/edu-ops")).toBeUndefined();
  });

  test("failed draft records code in by_cause and forces trial with draft_failed reason", () => {
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), attendance: "Y" },
        S: { ...emptyRecord(), attendance: "Y" },
        T: { ...emptyRecord(), attendance: "Y" },
        draftErrorA: "teacher_notes_unreadable",
        decisions: [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
        results: [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "Y" }],
        askedDraft: false,
      }],
    });
    const m = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: false, draftFailures: 1, hasData: true, engine: "ont" });
    expect(m.metrics.find((x) => x.name === "by_cause.refused.teacher_notes_unreadable")?.value).toBe(1);
    expect(m.verdict).toBe("trial");
    expect(m.exitCode).toBe(3);
    expect(String(m.metrics.find((x) => x.name === "trial_reasons")?.value ?? "")).toContain("draft_failed");
  });
});

describe("F1e point 2: PRESS_TRANSLATION and pressing through views on real engine", () => {
  test("every press in PRESS_NAMES is classified as view, direct, or not_in_record with proof place", () => {
    for (const name of PRESS_NAMES) {
      const entry = PRESS_TRANSLATION[name];
      expect(entry).toBeDefined();
      expect(["view", "direct", "not_in_record"]).toContain(entry.via);
      if (entry.via === "view") {
        expect(entry.job.length).toBeGreaterThan(0);
        expect(entry.screen.startsWith("screen/")).toBe(true);
      } else if (entry.via === "direct") {
        expect(entry.screen.startsWith("screen/") || entry.screen === "none").toBe(true);
      }
    }
    expect(PRESS_TRANSLATION.set_homework.via).toBe("view");
    expect(PRESS_TRANSLATION.check_homework.via).toBe("view");
    expect(PRESS_TRANSLATION.mark_paper.via).toBe("view");
    expect(PRESS_TRANSLATION.mark_answers.via).toBe("view");
    expect(PRESS_TRANSLATION.keep_step.via).toBe("view");
    expect(PRESS_TRANSLATION.choose_clinic.via).toBe("view");
    expect(PRESS_TRANSLATION.judge_section.via).toBe("direct");
    expect(PRESS_TRANSLATION.remind.via).toBe("direct");
    expect(PRESS_TRANSLATION.not_here.via).toBe("direct");
  });

  test.skipIf(!engineIsHere())("presses next_time (writes due line!), homework_check, marks, lesson_steps, clinic, daily_record through POST /api/job/<kind>", async () => {
    const h = new House((house) => {
      const b = real(house.clock, house.dir, undefined, true);
      const prev = b.store as OntStore;
      b.store = new OntStore({ ont: prev.o.ont, dir: prev.o.dir, timeoutMs: 60_000, now: house.clock });
      return b;
    });
    h.settings.effects = "off";
    await h.open({
      beatMs: 600_000,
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
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const hr = await fetch(`${ctx.url}/api/health`, { headers: { "tailscale-user-login": ctx.login, origin: ctx.origin }, unix: ctx.socket } as RequestInit);
        if (hr.ok && ((await hr.json()) as { store?: string }).store === "here") break;
        await Bun.sleep(200);
      }

      // Replay all 6 view kinds (+ 1 stopped closed-day homework) in ONE call to avoid redundant full board reads on the real engine.
      const out = await replayDayDecisions(ctx, [
        {
          id: "d-hw-view", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given",
          value: { due_on: NEXT_LESSON, units: ["ZZ01|12|2"] },
          source: "memory", after_save: false,
        },
        {
          id: "d-hw-closed", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given",
          value: { due_on: CLOSED_DAY, units: ["ZZ01|12|2"] },
          source: "memory", after_save: false,
        },
        {
          id: "d-chk-view", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check",
          value: { homework: "h-invented-2", grade: "A" },
          source: "memory", after_save: false,
        },
        {
          id: "d-step-view", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "blank_test_done",
          value: { unit: "ZZ01|11", done: true },
          source: "memory", after_save: false,
        },
        {
          id: "d-ma-view", day: TODAY, pupil: PUPILS.rigel.lms, field: "daily_test", kind: "mark_answers",
          value: { sitting: "lms:910000000003", answers: [{ attempt_item: "lms:910000000003|7", result: "right" }], final_points: "90" },
          source: "memory", after_save: false,
        },
        {
          id: "d-cl-view", day: TODAY, pupil: PUPILS.vega.lms, field: "other", kind: "choose_clinic",
          value: { title: "Clinic via view", clinic_kind: "similar_items", occasion: "book_or_lesson", unit: "ZZ01|11", items: ["900000004002"] },
          source: "memory", after_save: false,
        },
        {
          id: "d-memo-view", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo",
          value: "- Good focus today",
          source: "memory", after_save: false,
        },
      ], { tapPrefix: "tap-f1e-all" });

      const byId = new Map(out.results.map((r) => [r.id, r]));

      // 1. next_time: units + due_on ONLY (no text edit) -> view writes `- <NEXT_LESSON>까지` due line!
      expect(byId.get("d-hw-view")).toMatchObject({ id: "d-hw-view", outcome: "kept", pressName: "set_homework" });
      const hwRevKeys = Object.keys(byId.get("d-hw-view")?.revisions ?? {}).filter((k) => k.startsWith("homework:"));
      expect(hwRevKeys.length).toBeGreaterThan(0);
      const hwText = String(h.behind.play.get("homework", hwRevKeys[0]!.slice("homework:".length))?.props["text"] ?? "");
      expect(hwText).toContain(`- ${NEXT_LESSON}까지`);

      // 1b. next_time stop (closed day) -> miss with stop code `due_on_closed_day`
      expect(byId.get("d-hw-closed")).toMatchObject({ id: "d-hw-closed", outcome: "refused", code: "due_on_closed_day" });

      // 2. homework_check through view
      expect(byId.get("d-chk-view")).toMatchObject({ id: "d-chk-view", outcome: "kept", pressName: "check_homework" });

      // 3. lesson_steps through view (blank_test, NOT hardcoded preview)
      expect(byId.get("d-step-view")).toMatchObject({ id: "d-step-view", outcome: "kept", pressName: "keep_step" });
      const stepRevKeys = Object.keys(byId.get("d-step-view")?.revisions ?? {}).filter((k) => k.startsWith("lesson_step:"));
      expect(stepRevKeys.length).toBeGreaterThan(0);
      const stepObj = h.behind.play.get("lesson_step", stepRevKeys[0]!.slice("lesson_step:".length));
      expect(stepObj?.props["step"]).toBe("blank_test");
      expect(stepObj?.props["done"]).toBe(true);
      void homeworkKey;
      void stepKey;

      // 4. marks through view (mark_answers)
      expect(byId.get("d-ma-view")).toMatchObject({ id: "d-ma-view", outcome: "kept", pressName: "mark_answers" });

      // 5. clinic through view (choose_clinic ONLY, never request_effect)
      expect(byId.get("d-cl-view")).toMatchObject({ id: "d-cl-view", outcome: "kept", pressName: "choose_clinic" });
      expect(Object.keys(byId.get("d-cl-view")?.revisions ?? {}).some((k) => k.startsWith("effect:"))).toBe(false);

      // 6. daily_record view (memo via write_record, never approve_text)
      expect(byId.get("d-memo-view")).toMatchObject({ id: "d-memo-view", outcome: "kept", pressName: "write_record" });
      expect(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))?.props["lesson_memo"]).toBe("- Good focus today");
      void pressThroughView;
      void viewJob;
    } finally {
      await h.close();
    }
  }, 240_000);
});

describe("F1e point 3: class_notice and take_notice ordered notices first, rest, record last", () => {
  test("class_notice creates one parent_notice per pupil first; take_notice merges into memo last in one press", async () => {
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
      const parsed = parseResolutionsJsonl([
        JSON.stringify({ of: "d-take-vega", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { notice: "d-hol" } }),
        JSON.stringify({ of: "d-memo-vega", day: TODAY, pupil: PUPILS.vega.lms, kind: "memo", value: "- Worked hard" }),
        JSON.stringify({ of: "d-hol", day: TODAY, kind: "class_notice", value: { text: "Holiday Thu to Sat", due_on: NEXT_LESSON, pupils: [PUPILS.vega.lms, PUPILS.rigel.lms] } }),
        JSON.stringify({ of: "d-take-rigel", day: TODAY, pupil: PUPILS.rigel.lms, kind: "take_notice", value: { notice: "d-hol" } }),
      ].join("\n"));
      const ds: Decision[] = [
        { id: "d-hol", day: TODAY, pupil: "class", field: "none", kind: "class_notice", value: "Holiday Thu to Sat", source: "memory", after_save: false },
        { id: "d-take-vega", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "Holiday Thu to Sat", source: "memory", after_save: false },
        { id: "d-memo-vega", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- Worked hard", source: "memory", after_save: false },
        { id: "d-take-rigel", day: TODAY, pupil: PUPILS.rigel.lms, field: "memo", kind: "take_notice", value: "Holiday Thu to Sat", source: "memory", after_save: false },
      ];
      const joined = joinDecisionsAndResolutions(ds, parsed);
      expect(joined.ok).toBe(true);
      if (!joined.ok) return;

      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-hol")).toMatchObject({ outcome: "kept", pressName: "remind" });
      expect(byId.get("d-take-vega")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-memo-vega")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-take-rigel")).toMatchObject({ outcome: "kept", pressName: "write_record" });

      const remKeys = Object.keys(byId.get("d-hol")?.revisions ?? {}).filter((k) => k.startsWith("reminder:"));
      expect(remKeys.length).toBe(2);
      for (const rk of remKeys) {
        expect(h.behind.play.get("reminder", rk.slice("reminder:".length))?.props["kind"]).toBe("parent_notice");
      }
      void reminderKey;
      const vegaMemo = String(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))?.props["lesson_memo"] ?? "");
      expect(vegaMemo).toContain("Holiday Thu to Sat");
      expect(vegaMemo).toContain("Worked hard");
      const rigelMemo = String(h.behind.play.get("lesson_record", recordKey(PUPILS.rigel.key, TODAY))?.props["lesson_memo"] ?? "");
      expect(rigelMemo).toContain("Holiday Thu to Sat");
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1e point 4: needs enriched board + F2 leak check", () => {
  test("needs loads today's results, writes whole book, possible sections, sittings with score/wrong, open & checked hw, reminders, notices, edit_examples", async () => {
    await withVarTmp("needs", (dir) => {
      const env = seedWorldAndV6(dir, {
        day: TODAY,
        cacheResults: [
          {
            ass_no: "1005", testing_no: "990001", paper_no: "5001", paper_title: "DT Basic Today", taken_date: TODAY,
            score: 80, item_count: 5, correct_count: 4, wrong_ordinals: "3",
            items: [
              { ordinal: 1, lecture_key: "71001", pat_no: "81001", pat_name: "P1", item_type: "obj", difficulty: 2, result: "O", outer_lecture_key: "81", max_score: 20 },
              { ordinal: 3, lecture_key: "71003", pat_no: "81001", pat_name: "P1", item_type: "obj", difficulty: 3, result: "X", outer_lecture_key: "83", max_score: 20 },
            ],
          },
          {
            ass_no: "1005", testing_no: "990002", paper_no: "5002", paper_title: "DT Tomorrow Leak", taken_date: "2027-01-12",
            score: 100, item_count: 5, correct_count: 5, wrong_ordinals: null,
          },
        ],
        extraMemory: [
          { type: "reminder", key: "rem-f1e-1", props: { student: { object_type: "student", native_key: PUPILS.vega.key }, text: "Follow up", kind: "follow_up", due: TODAY, status: "open" } },
          { type: "reminder", key: "rem-f1e-2", props: { student: { object_type: "student", native_key: PUPILS.vega.key }, text: "Parent notice", kind: "parent_notice", due: TODAY, status: "open" } },
        ],
        decisions: [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
        resolutions: [{ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }],
      });
      const out = join(dir, "needs-out");
      mkdirSync(out, { recursive: true, mode: 0o700 });
      const code = runNeeds({ dPath: env.d1Path, from: env.fromDir, daysDir: env.daysDir, on: TODAY, out, pupilsPath: env.pupilsPath });
      expect(code).toBe(0);
      const board = JSON.parse(readFileSync(join(out, `board-${TODAY}.json`), "utf8")) as {
        edit_examples: Record<string, unknown>;
        pupils: { sittings: { taken_on: string; score?: unknown; wrong_numbers?: number[] }[]; possible_sections: unknown[]; homework_checked: unknown[]; reminders: unknown[]; notices: unknown[] }[];
      };
      expect(board.edit_examples).toBeDefined();
      for (const k of ["next_time", "homework_check", "marks", "lesson_steps", "clinic", "daily_record"]) {
        expect(board.edit_examples[k]).toBeDefined();
      }
      const p = board.pupils[0]!;
      expect(p.sittings.some((s) => s.taken_on === TODAY && s.wrong_numbers?.includes(3))).toBe(true);
      expect(p.sittings.some((s) => s.taken_on === "2027-01-12")).toBe(false);
      expect(Array.isArray(p.possible_sections)).toBe(true);
      expect(Array.isArray(p.homework_checked)).toBe(true);
      expect(p.reminders.length).toBeGreaterThanOrEqual(1);
      expect(p.notices.length).toBeGreaterThanOrEqual(1);
      void sectionStateKey;
    });
  });

  test("needs refuses with day_leaks when store has a lesson_record of day or later", async () => {
    await withVarTmp("needs-leak", (dir) => {
      const env = seedWorldAndV6(dir, {
        day: TODAY,
        decisions: [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
        resolutions: [{ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" }],
      });
      const out = join(dir, "needs-out");
      mkdirSync(out, { recursive: true, mode: 0o700 });
      const code = runNeeds({
        dPath: env.d1Path,
        from: env.fromDir,
        daysDir: env.daysDir,
        on: TODAY,
        out,
        pupilsPath: env.pupilsPath,
        onStore: (store) => {
          const stuKey = store.all("student")[0]!.key;
          const r = store.batch({
            request_id: "plant-leak-f1e",
            actions: [{
              request_id: "1",
              action_type: "write_record",
              parameters: {
                this: storeRef("lesson_record", recordKey(stuKey, TODAY)),
                student: storeRef("student", stuKey),
                lesson_on: TODAY,
                attendance: "Y",
                progress: "",
                homework: "",
                lesson_memo: "",
                version: 1,
                written_at: `${TODAY}T12:00:00Z`,
              },
            }],
          }, `${TODAY}T12:00:00Z`);
          expect(r.ok).toBe(true);
        },
      });
      expect(code).toBe(1);
      expect(existsSync(join(out, `board-${TODAY}.json`))).toBe(false);
    });
  });
});

describe("F1e point 5: saved verb, homework grade from previous lesson, unsaid.jsonl and saved_line_unnamed", () => {
  test("savedRecordOf reads previousHomeworkAssessment from prevDay (not day)", () => {
    const sDay = { records: [{ lessonDate: "2027-01-11", recordStatus: "observed", fields: [{ field: "attendance", value: "Y" }, { field: "previousHomeworkAssessment", value: "2" }, { field: "progress", value: "- Step 1" }] }] };
    const sPrev = { records: [{ lessonDate: "2027-01-08", recordStatus: "observed", fields: [{ field: "attendance", value: "Y" }, { field: "previousHomeworkAssessment", value: "4" }] }] };
    const rec = savedRecordOf(sDay, "2027-01-11", sPrev, "2027-01-08");
    expect(rec.previousHomeworkAssessment).toBe("4");
    const lines = savedLinesOf("2027-01-11", PUPILS.vega.lms, rec);
    expect(lines.find((l) => l.field === "previous_homework")?.text).toBe("4");
    expect(lines.find((l) => l.field === "progress")?.text).toBe("- Step 1");
  });

  test("checkUnnamedSavedLines refuses with count only when second list omits a sid not in first or unsaid", () => {
    const saved = savedLinesOf(TODAY, PUPILS.vega.lms, { ...emptyRecord(), attendance: "Y", progress: "- A\n- B", homework: "- C" });
    const d1: Decision[] = [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }];
    const bad = checkUnnamedSavedLines(saved, d1, [], []);
    expect(bad).toEqual({ ok: false, code: "saved_line_unnamed", count: 3 });

    const sB = saved.find((s) => s.text === "- B")!;
    const sA = saved.find((s) => s.text === "- A")!;
    const sC = saved.find((s) => s.text === "- C")!;
    const ok = checkUnnamedSavedLines(
      saved,
      d1,
      [{ id: "d2-a", sid: sA.sid, day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- A", source: "from_record", after_save: false }],
      [{ sid: sB.sid, why: "typed_only" }, { sid: sC.sid, why: "not_replayed" }],
    );
    expect(ok).toEqual({ ok: true });
    void checkSecondList;
    void MAIN_PATH;
    void parseJsonLines;
  });
});

describe("F1e points 6, 7, 8: judge.ts pairs/score, planted lines, unfit judge, dual shares, trial_reasons", () => {
  test("pairs omits exact matches, uses neutral X/Y, plants >=10 mutations; score catches unfit judge and keeps no_press typed lines", () => {
    const dayInputs = [{
      day: TODAY,
      pupil: PUPILS.vega.lms,
      A: { ...emptyRecord(), attendance: "Y", dailyTestAssessment: "8", progress: "- Exact line\n- 1단원 기본 DailyTest 80점 완료\n- Typed only line", homework: "- 2027-01-18까지\n- 1단원 8문항" },
      S: { ...emptyRecord(), attendance: "Y", dailyTestAssessment: "8", progress: "- Exact line\n- 1단원 DailyTest 기본 80점\n- Typed only line", homework: "- 2027-01-18까지\n- 1단원 8문항" },
      T: emptyRecord(),
      decisions: [
        { id: "d-t", day: TODAY, pupil: PUPILS.vega.lms, field: "progress" as const, kind: "progress_text", value: "- Typed only line", source: "from_record" as const, after_save: false },
      ],
      results: [
        { id: "d-t", day: TODAY, pupil: PUPILS.vega.lms, field: "progress" as const, kind: "progress_text", unbuilt: false, outcome: "no_press" as const, code: "typed_text_not_a_press", source: "from_record" as const, after_save: false, list: "second" as const, value: "- Typed only line" },
      ],
      askedDraft: true,
    }];
    const cmp = compareRecords({ days: dayInputs });
    const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 42 });
    const planted = Object.entries(key.items).filter(([, v]) => v.planted);
    expect(planted.length).toBeGreaterThanOrEqual(10);
    // Exact line is not shown to judges.
    expect(pairs.some((p) => p.line === "- Exact line")).toBe(false);
    // Typed-only line is counted as no_press for both shares, not shown to judges.
    expect(key.exact_stats.noPressTyped).toBe(1);
    expect(pairs.some((p) => p.line === "- Typed only line")).toBe(false);
    // Neutral labels only: X or Y, never A or S.
    for (const p of pairs) {
      expect(["X", "Y"]).toContain(p.side);
      expect(["X", "Y"]).toContain(p.other_side);
    }

    // Good judges: reject all planted lines, accept the paraphrased DailyTest lines.
    const makeAnswers = (passPlanted: boolean, acceptParaphrase: boolean): JudgeAnswer[] =>
      pairs.map((p) => {
        const meta = key.items[p.id]!;
        if (meta.planted) return { id: p.id, said: passPlanted && meta.mutation === "score", by: [], lacks: passPlanted ? "" : meta.mutation ?? "diff" };
        return { id: p.id, said: acceptParaphrase, by: acceptParaphrase ? p.other_lines.map((o) => o.id) : [], lacks: acceptParaphrase ? "" : "diff" };
      });

    const scored = scoreJudges(key, makeAnswers(false, true), makeAnswers(false, true));
    expect(scored.status).toBe("scored");
    if (scored.status === "scored") {
      expect(scored.agreement).toBe(100);
      // 1 no_press typed line remains a miss in decisions too (Point 7).
      expect(scored.percent).toBeLessThan(100);
    }

    // Unfit judge passes one planted line -> judge_unfit, NO share.
    const unfit = scoreJudges(key, makeAnswers(true, true), makeAnswers(false, true));
    expect(unfit.status).toBe("judge_unfit");

    // Without judges: buildMetrics prints decisions: "not_judged" with no limit; only `texts` (A vs T empty) fails.
    const unjudged = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont" });
    expect(unjudged.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "not_judged", limit: null, ok: null });
    expect(unjudged.metrics.find((m) => m.name === "decisions_letters")).toMatchObject({ limit: null, ok: null });
    expect(unjudged.verdict).toBe("trial");
    expect(unjudged.exitCode).toBe(1);
    expect(String(unjudged.metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toBe("limit_failed:texts_changed");

    // With unfit judge: no share printed, no limit on decisions or judge_unfit; only `texts_changed` fails.
    const unfitMetrics = buildMetrics({ comparison: cmp, undated: 0, forbiddenCalls: 0, changed: 0, wayBack: { ok: 1, total: 1 }, unbuiltJobs: [], allDraftAsked: true, hasData: true, engine: "ont", judged: unfit });
    expect(unfitMetrics.metrics.find((m) => m.name === "decisions")).toMatchObject({ value: "judge_unfit", limit: null, ok: null });
    expect(unfitMetrics.metrics.find((m) => m.name === "judge_unfit")).toMatchObject({ limit: null, ok: null });
    expect(unfitMetrics.verdict).toBe("trial");
    expect(unfitMetrics.exitCode).toBe(1);
    expect(String(unfitMetrics.metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toBe("limit_failed:texts_changed");
  });
});
