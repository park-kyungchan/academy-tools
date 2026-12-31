import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { serviceSettings } from "../../service/settings.ts";
import { writeFreeze, type Decision } from "../decisions.ts";

const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const FAKE_EDU_OPS = resolve(import.meta.dir, "../../contract/fake/edu-ops.ts");

function writeMinimalCase(outDir: string): {
  fromDir: string;
  daysDir: string;
  pupilsPath: string;
  ledgerDir: string;
  eduOpsWrapper: string;
} {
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

  const db = new Database(join(fromDir, "edu-ops-cache.sqlite"), { create: true });
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  db.close();

  const pupilsPath = join(outDir, "pupils.json");
  writeFileSync(pupilsPath, JSON.stringify({ [PUPILS.vega.key]: "p-abcdefghjk" }), { mode: 0o600 });

  writeFileSync(
    join(fakeWorldDir, "world.json"),
    JSON.stringify({
      done: [],
      attempts: [],
      rows: {
        [`${PUPILS.vega.lms}|${TODAY}`]: {
          progress: "",
          homework: "",
          lessonMemo: "- Saved memo",
          attendance: "Y",
          dailyTestAssessment: "-1",
          previousHomeworkAssessment: "-1",
        },
      },
      no_row: [],
      reports: {},
      messages: [],
      week: {},
    }),
    { mode: 0o600 },
  );

  const eduOpsWrapper = join(outDir, "fake-edu-ops.sh");
  writeFileSync(
    eduOpsWrapper,
    `#!/usr/bin/env bash\nset -euo pipefail\nexport GANG_A_FAKE_DIR="${fakeWorldDir}"\nexport GANG_A_FAKE="ok"\nexec ${JSON.stringify(process.execPath)} "${FAKE_EDU_OPS}" "$@"\n`,
    { mode: 0o700 },
  );
  chmodSync(eduOpsWrapper, 0o700);

  writeFileSync(join(notesDir, `${TODAY}.txt`), "came today\n", { mode: 0o600 });
  const d1Path = join(listsDir, "d1.jsonl");
  const r1Path = join(listsDir, "r1.jsonl");
  const dLines: Decision[] = [
    { id: "d-att", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: { file: `${TODAY}.txt`, line: 1 }, after_save: false },
    { id: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- Saved memo", source: { file: `${TODAY}.txt`, line: 1 }, after_save: false },
  ];
  writeFileSync(d1Path, `${dLines.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  const rLines = [
    { of: "d-att", day: TODAY, pupil: PUPILS.vega.lms, kind: "attendance", value: "Y" },
    { of: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, kind: "memo", value: "- Saved memo" },
  ];
  writeFileSync(r1Path, `${rLines.map((x) => JSON.stringify(x)).join("\n")}\n`, { mode: 0o600 });
  writeFreeze({ list: "first", target: "d", decisionsPath: d1Path, notesPaths: [notesDir], outPath: `${d1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFreeze({ list: "first", target: "r", decisionsPath: r1Path, notesPaths: [notesDir], outPath: `${r1Path}.freeze.json`, now: () => new Date("2027-01-11T09:00:00Z") });
  writeFileSync(join(ledgerDir, "attempts.jsonl"), '{"seed":1}\n', { mode: 0o600 });

  return { fromDir, daysDir, pupilsPath, ledgerDir, eduOpsWrapper };
}

describe("F1m: service in main.ts uses ont from PATH", () => {
  const realOnt = Bun.which("ont");

  test.skipIf(!realOnt)("child with a link ont in its own PATH dir uses that ont even when service settings default elsewhere", () => {
    const dir = mkdtempSync(join(tmpdir(), "gang-a-f1m-"));
    try {
      // Confirm serviceSettings default points at /usr/local/bin/ont, distinct from our PATH link.
      const defaultOnt = serviceSettings.parse({
        socket: "/s.sock",
        store: "/store",
        state: "/state",
        origin: "https://gang-a.invalid",
        logins: { "t@example.invalid": "t-1" },
        journal: "/journal",
      }).ont;

      const wrapDir = join(dir, "wrap");
      const binDir = join(dir, "ont-bin");
      mkdirSync(wrapDir, { mode: 0o700 });
      mkdirSync(binDir, { mode: 0o700 });
      const logPath = join(dir, "ont-calls.log");
      const wrapper = join(wrapDir, "real-ont-wrapper.sh");
      writeFileSync(
        wrapper,
        `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(logPath)}\nexec ${JSON.stringify(realOnt!)} "$@"\n`,
        { mode: 0o700 },
      );
      chmodSync(wrapper, 0o700);
      const linkOnt = join(binDir, "ont");
      symlinkSync(wrapper, linkOnt);
      expect(linkOnt).not.toBe(defaultOnt);

      const env = writeMinimalCase(dir);
      const proc = Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          MAIN_PATH,
          "--part=1",
          `--out=${dir}`,
          "--effects=off",
          `--from=${env.fromDir}`,
          `--days=${env.daysDir}`,
          `--pupils=${env.pupilsPath}`,
          `--edu-ops=${env.eduOpsWrapper}`,
          `--ledger=${env.ledgerDir}`,
        ],
        {
          stdout: "pipe",
          stderr: "pipe",
          env: {
            ...process.env,
            PATH: `${binDir}:/usr/bin:/bin`,
          },
        },
      );

      const stdout = proc.stdout.toString();
      const stderr = proc.stderr.toString();
      expect(stderr).not.toContain("store_not_found");
      // Nobody judged, and that stops nothing any more.
      expect(proc.exitCode).toBe(0);
      const lines = stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { name: string; value: unknown; ok: boolean | null });
      expect(lines.find((l) => l.name === "copy_differences")).toMatchObject({ value: 0, ok: true });
      expect(lines.find((l) => l.name === "fault")).toBeUndefined();

      expect(existsSync(logPath)).toBe(true);
      const calls = readFileSync(logPath, "utf8").trim().split("\n");
      // OntStore in main.ts passes --now; copy/store.ts does not.
      expect(calls.some((line) => line.includes(" --now "))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
