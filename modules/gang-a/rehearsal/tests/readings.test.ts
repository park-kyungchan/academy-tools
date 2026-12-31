/**
 * Tests for Requirement 6 (`missed.jsonl` in copy false `edu-ops`) and Requirements 7 & 8 (`rehearsal/readings.ts`).
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPIL_LIST, PUPILS, TEACHER } from "../../contract/invented/class.ts";
import { readingDigest } from "../house.ts";
import { isLessonHoursSeoul, takeReadings, unwriteReadings } from "../readings.ts";
import { bareV7Store, copyOpsOnly } from "./stand-in.ts";

setDefaultTimeout(120_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-rd-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

const LOGIN = "teacher@trial.invalid";
const ORIGIN = "https://trial.invalid";
const LIVE_DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const READINGS_CLI = resolve(import.meta.dir, "../readings.ts");

const RENAME_PUPILS = PUPIL_LIST.map((p, i) => ({
  oldKey: p.key,
  newKey: `p-992000000${i + 1}`,
  oldLms: p.lms,
  newLms: `992000000${i + 1}01`,
  oldName: p.name,
  newName: `SynthRd${i + 1} 리딩${i + 1}`,
}));
const OTHER_ALTAIR = RENAME_PUPILS.find((r) => r.oldKey === PUPILS.altair.key)!;

test("copy false edu-ops records missed reads once (0600, max 5000), skips hits and writes, leaks nothing", async () => {
  const srcStore = makeOut("src-missed");
  bareV7Store(srcStore);
  const readingsDir = makeOut("readings-missed");
  const hitArgv = ["dailyrecord", "get", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, "--for-write"];
  writeFileSync(join(readingsDir, readingDigest(hitArgv)), JSON.stringify({ ok: true, status: "ok", command: "dailyrecord get" }), { mode: 0o600 });

  const out = makeOut("copy-missed");
  const h = await copyOpsOnly({
    out,
    store: srcStore,
    readings: readingsDir,
    day: LIVE_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  {
    const fakeBin = h.edu_ops;
    const missedPath = join(out, "missed.jsonl");

    // 1. Reading hit -> NOT recorded in missed.jsonl.
    expect(Bun.spawnSync([fakeBin, ...hitArgv]).exitCode).toBe(0);
    // 2. Write calls -> NEVER recorded in missed.jsonl.
    expect(Bun.spawnSync([fakeBin, "dailyrecord", "apply", "--plan=/tmp/p.json", `--approve=${"a".repeat(64)}`]).exitCode).toBe(3);
    expect(Bun.spawnSync([fakeBin, "alimtalk", "send", "--plan=/tmp/p.json", `--approve=${"b".repeat(64)}`]).exitCode).toBe(3);
    expect(Bun.spawnSync([fakeBin, "item-bank", "find", "--type=1", "--fill", "--fill-limit=50"]).exitCode).toBe(3);
    expect(Bun.spawnSync([fakeBin, "dailyrecord", "apply", "--dry-run"]).exitCode).toBe(3);

    // 3. Same missed read called twice -> recorded ONCE.
    const missArgv1 = ["brief", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`];
    const missArgv2 = ["student", "list"];
    const r1 = Bun.spawnSync([fakeBin, ...missArgv1]);
    expect(r1.exitCode).toBe(3);
    expect(r1.stdout.toString()).not.toContain(OTHER_ALTAIR.newLms);
    expect(Bun.spawnSync([fakeBin, ...missArgv1]).exitCode).toBe(3);
    expect(Bun.spawnSync([fakeBin, ...missArgv2]).exitCode).toBe(3);

    expect(existsSync(missedPath)).toBe(true);
    expect(statSync(missedPath).mode & 0o777).toBe(0o600);
    const lines = readFileSync(missedPath, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[] });
    const has1 = lines.filter((l) => JSON.stringify(l.argv) === JSON.stringify(missArgv1));
    const has2 = lines.filter((l) => JSON.stringify(l.argv) === JSON.stringify(missArgv2));
    expect(has1.length).toBe(1);
    expect(has2.length).toBe(1);
    expect(lines.some((l) => JSON.stringify(l.argv) === JSON.stringify(hitArgv))).toBe(false);
    expect(lines.some((l) => l.argv.includes("apply") || l.argv.includes("send") || l.argv.includes("--fill"))).toBe(false);

    // Nothing in call log leaks missed argv.
    const logText = existsSync(h.callLog) ? readFileSync(h.callLog, "utf8") : "";
    expect(logText).not.toContain(OTHER_ALTAIR.newLms);

    // 4. Cap at 5000 lines.
    const prefill = Array.from({ length: 4999 }, (_, i) => JSON.stringify({ argv: ["paper", String(100000 + i)] })).join("\n") + "\n";
    writeFileSync(missedPath, prefill, { mode: 0o600 });
    chmodSync(missedPath, 0o600);
    expect(Bun.spawnSync([fakeBin, "paper", "900001"]).exitCode).toBe(3);
    expect(Bun.spawnSync([fakeBin, "paper", "900002"]).exitCode).toBe(3);
    const capped = readFileSync(missedPath, "utf8").trim().split("\n");
    expect(capped.length).toBe(5000);
    expect(capped.some((l) => l.includes("900001"))).toBe(true);
    expect(capped.some((l) => l.includes("900002"))).toBe(false);
  }
});

test("isLessonHoursSeoul blocks Mon-Fri 14:00..22:59 Asia/Seoul and allows outside", () => {
  // 2026-12-21 is Monday. Seoul = UTC+9.
  expect(isLessonHoursSeoul(new Date("2026-12-21T04:59:59Z"))).toBe(false); // Mon 13:59:59 KST
  expect(isLessonHoursSeoul(new Date("2026-12-21T05:00:00Z"))).toBe(true);  // Mon 14:00:00 KST
  expect(isLessonHoursSeoul(new Date("2026-12-21T13:59:59Z"))).toBe(true);  // Mon 22:59:59 KST
  expect(isLessonHoursSeoul(new Date("2026-12-21T14:00:00Z"))).toBe(false); // Mon 23:00:00 KST
  expect(isLessonHoursSeoul(new Date("2026-12-25T07:00:00Z"))).toBe(true);  // Fri 16:00:00 KST
  expect(isLessonHoursSeoul(new Date("2026-12-26T07:00:00Z"))).toBe(false); // Sat 16:00:00 KST
  expect(isLessonHoursSeoul(new Date("2026-12-27T07:00:00Z"))).toBe(false); // Sun 16:00:00 KST
});

test("readings.ts take uses wall.ts, skips drafts/plans/approve/files, keeps exit-0 verbatim (0600/0700), sequential, idempotent, refuses lesson hours", async () => {
  const dir = makeOut("take");
  const missedFile = join(dir, "missed.jsonl");
  const outDir = join(dir, "readings");
  const callFile = join(dir, "invoked.jsonl");
  const lockFile = join(dir, "active.lock");
  const fakeOps = join(dir, "fake-edu-ops.ts");

  // Fake edu-ops that checks strict sequentiality, keeps embedded timestamps untouched, and fails one command.
  writeFileSync(
    fakeOps,
    `#!/usr/bin/env bun
import { appendFileSync, existsSync, unlinkSync, writeFileSync } from "node:fs";
const argv = Bun.argv.slice(2);
const lock = ${JSON.stringify(lockFile)};
const overlap = existsSync(lock);
writeFileSync(lock, String(process.pid));
await Bun.sleep(25);
appendFileSync(${JSON.stringify(callFile)}, JSON.stringify({ argv, overlap }) + "\\n");
try { unlinkSync(lock); } catch {}
if (argv[0] === "paper" && argv[1] === "9999") {
  await Bun.write(Bun.stdout, JSON.stringify({ ok: false, status: "unavailable" }) + "\\n");
  process.exit(3);
}
await Bun.write(Bun.stdout, JSON.stringify({ ok: true, status: "ok", command: argv[0], data: { at: "2026-12-23T09:15:00Z", seen: argv } }) + "\\n");
process.exit(0);
`,
    { mode: 0o700 },
  );
  chmodSync(fakeOps, 0o700);

  const missed = [
    ["student", "list"],
    ["dailyrecord", "get", "992000000101", "--date=2026-12-23", "--for-write"],
    ["paper", "9999"], // fails exit 3 -> not kept, counted as failed
    ["dailyrecord", "draft", "992000000101", "--date=2026-12-23", "--teacher-notes=/tmp/n.txt"], // draft + file -> left
    ["clinic", "plan", "992000000101", "--testing-no=123", "--mode=multiply", "--similar-count=5"], // plan -> left
    ["dailyrecord", "apply", "--plan=/tmp/p.json", `--approve=${"a".repeat(64)}`], // write + approve + file -> left
    ["student", "list", `--approve=${"b".repeat(64)}`], // approve -> left
    ["item-bank", "find", "--type=1", "--fill", "--fill-limit=50"], // --fill -> left
    ["paper", "search", "--query=/tmp/secret"], // file arg -> left
    ["student", "show", "992000000101", "--out=/tmp/x.json"], // --out file arg -> left
    ["student", "list"], // duplicate -> asked only once
  ];
  writeFileSync(missedFile, missed.map((argv) => JSON.stringify({ argv })).join("\n") + "\n", { mode: 0o600 });

  // 1. Refuse during lesson hours (Mon 16:00 KST = 07:00 UTC).
  const blocked = await takeReadings({
    missed: missedFile,
    out: outDir,
    eduOps: fakeOps,
    now: () => new Date("2026-12-21T07:00:00Z"),
  });
  expect(blocked).toEqual({ ok: false, code: "lesson_hours" });
  expect(existsSync(outDir)).toBe(false);
  expect(existsSync(callFile)).toBe(false);

  // 2. Run outside lesson hours (Sun 16:00 KST = 07:00 UTC).
  const first = await takeReadings({
    missed: missedFile,
    out: outDir,
    eduOps: fakeOps,
    now: () => new Date("2026-12-27T07:00:00Z"),
  });
  expect(first).toEqual({ ok: true, total: 10, taken: 2, already: 0, failed: 1, left: 7 });
  expect(statSync(outDir).mode & 0o777).toBe(0o700);
  expect(readdirSync(outDir).filter((f) => f !== "index.jsonl").length).toBe(2);

  // Verify stored answer verbatim (embedded timestamp unchanged!) and mode 0600.
  const digest1 = readingDigest(["dailyrecord", "get", "992000000101", "--date=2026-12-23", "--for-write"]);
  const file1 = join(outDir, digest1);
  expect(statSync(file1).mode & 0o777).toBe(0o600);
  const body1 = JSON.parse(readFileSync(file1, "utf8")) as { data: { at: string } };
  expect(body1.data.at).toBe("2026-12-23T09:15:00Z");
  expect(existsSync(join(outDir, readingDigest(["paper", "9999"])))).toBe(false);

  const calls1 = readFileSync(callFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; overlap: boolean });
  expect(calls1.length).toBe(3); // 2 ok + 1 failed; never draft/plan/approve/fill/file
  expect(calls1.every((c) => !c.overlap)).toBe(true);

  // 3. Second run asks ONLY what is not stored yet (the failed paper 9999, NOT the 2 already kept!).
  const second = await takeReadings({
    missed: missedFile,
    out: outDir,
    eduOps: fakeOps,
    now: () => new Date("2026-12-27T07:00:00Z"),
  });
  expect(second).toEqual({ ok: true, total: 10, taken: 0, already: 2, failed: 1, left: 7 });
  const calls2 = readFileSync(callFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[] });
  expect(calls2.length).toBe(4);
  expect(calls2[3]!.argv).toEqual(["paper", "9999"]);

  // 4. Verify CLI prints one JSON line of numbers and leaks nothing from argv.
  const cliOut = makeOut("cli-out");
  const cli = Bun.spawnSync([process.execPath, READINGS_CLI, "take", `--missed=${missedFile}`, `--out=${cliOut}`, `--edu-ops=${fakeOps}`], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" },
  });
  const cliLine = cli.stdout.toString().trim();
  expect(cliLine.split("\n").length).toBe(1);
  expect(cliLine).not.toContain("992000000101");
  const parsedCli = JSON.parse(cliLine) as { ok: boolean; code?: string; taken?: number };
  // Depends on host wall clock (lesson_hours vs allowed); either way one clean JSON line with no private data.
  expect(typeof parsedCli.ok).toBe("boolean");
  if (parsedCli.ok) expect(parsedCli.taken).toBe(2);
  else expect(parsedCli.code).toBe("lesson_hours");

  // Index file written by take (0600) with sha + argv for every kept exit-0 answer, and no failed/left calls.
  const indexPath = join(outDir, "index.jsonl");
  expect(existsSync(indexPath)).toBe(true);
  expect(statSync(indexPath).mode & 0o777).toBe(0o600);
  const indexRows = readFileSync(indexPath, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { sha: string; argv: string[] });
  expect(indexRows.length).toBe(2);
  expect(indexRows.map((r) => r.sha).sort()).toEqual([
    readingDigest(["student", "list"]),
    digest1,
  ].sort());
});

function makeDailyRecordAnswer(opts: {
  studentKey: string;
  studentName: string;
  records: Record<string, unknown>[];
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    ok: true,
    status: "ok",
    schemaVersion: "academy.edu-ops/4",
    command: "dailyrecord get",
    cache: { tier: "tier2_live", hit: false, source: "lms_live", lmsCalls: 1, latencyMs: 1, watermark: "2026-12-25", stale: false },
    data: {
      student: { studentKey: opts.studentKey, studentName: opts.studentName, onRoster: true, source: "roster" },
      dates: opts.records.map((r) => r["lessonDate"]),
      teacherKey: "990001",
      forWrite: true,
      records: opts.records,
      assessmentCodeLabels: {
        dailyTestAssessment: { "-1": "미확인", "0": "미실시", "8": "일일 테스트 80점" },
        previousHomeworkAssessment: { "-1": "미확인", "0": "미실시", "4": "숙제 수행도 A" },
      },
      totalCount: opts.records.length,
      observedAt: "2026-12-25T09:00:00.000Z",
      ...(opts.extra ?? {}),
    },
  };
}

function makeFullRecord(day: string, opts: {
  reportSeq?: string | null;
  reportState?: string;
  recordStatus?: string;
  attendance?: string;
  attendanceLabel?: string;
  progress?: string;
  homework?: string;
  lessonMemo?: string;
  dt?: string;
  dtLabel?: string;
  hw?: string;
  hwLabel?: string;
  extra?: Record<string, unknown>;
} = {}): Record<string, unknown> {
  return {
    lessonDate: day,
    teacherKey: "990001",
    recordStatus: opts.recordStatus ?? "observed",
    courseKey: "3001",
    membershipKey: "3101",
    recordKey: `rk-${day}`,
    reportSeq: opts.reportSeq === undefined ? "6601" : opts.reportSeq,
    reportState: opts.reportState ?? "created",
    fields: [
      { field: "attendance", present: true, value: opts.attendance ?? "Y", label: opts.attendanceLabel ?? "출석" },
      { field: "progress", present: true, value: opts.progress ?? "- Synthetic progress" },
      { field: "homework", present: true, value: opts.homework ?? "- Synthetic homework" },
      { field: "lessonMemo", present: true, value: opts.lessonMemo ?? "- Synthetic memo" },
      { field: "dailyTestAssessment", present: true, value: opts.dt ?? "8", label: opts.dtLabel ?? "일일 테스트 80점" },
      { field: "previousHomeworkAssessment", present: true, value: opts.hw ?? "4", label: opts.hwLabel ?? "숙제 수행도 A" },
    ],
    ...(opts.extra ?? {}),
  };
}

test("unwrite rewinds records >= as-if and only previousHomeworkAssessment on last record < as-if per pupil, backs up .real (0700), writes unwritten.json, idempotent", () => {
  const dir = makeOut("unwrite-ok");
  const readingsDir = join(dir, "readings");
  mkdirSync(readingsDir, { recursive: true, mode: 0o700 });
  const likeFile = join(dir, "like.json");
  const asIf = "2026-12-22";

  const likeBody = makeDailyRecordAnswer({
    studentKey: "992000000999",
    studentName: "Synth Like",
    records: [
      makeFullRecord("2026-12-29", {
        reportSeq: null,
        reportState: "not_created",
        recordStatus: "observed",
        attendance: " ",
        attendanceLabel: "미입력",
        progress: "",
        homework: "",
        lessonMemo: "",
        dt: "-1",
        dtLabel: "미확인",
        hw: "-1",
        hwLabel: "미확인",
      }),
    ],
  });
  writeFileSync(likeFile, JSON.stringify(likeBody, null, 2), { mode: 0o600 });

  const entries: { argv: string[]; body: unknown }[] = [
    // Pupil A: earlier (untouched), last before as-if (only previousHomeworkAssessment emptied), on as-if (all unwound), after as-if (all unwound).
    {
      argv: ["dailyrecord", "get", "992000000101", "--date=2026-12-18", "--for-write"],
      body: makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-18", { hw: "3", hwLabel: "숙제 수행도 B+" })] }),
    },
    {
      argv: ["dailyrecord", "get", "992000000101", "--date=2026-12-20", "--for-write"],
      body: makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-20", { progress: "- Prev lesson kept", hw: "5", hwLabel: "숙제 수행도 A+" })] }),
    },
    {
      argv: ["dailyrecord", "get", "992000000101", "--date=2026-12-22", "--for-write"],
      body: makeDailyRecordAnswer({
        studentKey: "992000000101",
        studentName: "Synth A",
        extra: { customKeep: "yes" },
        records: [makeFullRecord("2026-12-22", { extra: { recordExtra: 7 } })],
      }),
    },
    {
      argv: ["dailyrecord", "get", "992000000101", "--date=2026-12-24", "--for-write"],
      body: makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-24", { reportSeq: "7702" })] }),
    },
    // Pupil B: last before as-if is 2026-12-19 (independent of Pupil A's 2026-12-20).
    {
      argv: ["dailyrecord", "get", "992000000202", "--date=2026-12-19", "--for-write"],
      body: makeDailyRecordAnswer({ studentKey: "992000000202", studentName: "Synth B", records: [makeFullRecord("2026-12-19", { hw: "4", hwLabel: "숙제 수행도 A" })] }),
    },
    // Brief answer for Pupil A containing embedded dailyRecord.records and assessments.
    {
      argv: ["brief", "992000000101", "--date=2026-12-22"],
      body: {
        ok: true,
        status: "ok",
        schemaVersion: "academy.edu-ops/4",
        command: "brief",
        data: {
          student: { studentKey: "992000000101", studentName: "Synth A", onRoster: true, source: "roster" },
          date: "2026-12-22",
          dailyRecord: makeDailyRecordAnswer({
            studentKey: "992000000101",
            studentName: "Synth A",
            records: [
              makeFullRecord("2026-12-20", { hw: "5", hwLabel: "숙제 수행도 A+" }),
              makeFullRecord("2026-12-22", { reportSeq: "8801" }),
            ],
          })["data"],
          assessments: {
            results: [
              { testing_no: "1001", taken_date: "2026-12-22", score: 90 },
            ],
          },
          observedAt: "2026-12-25T09:00:00.000Z",
        },
      },
    },
    // Assessments answer with a test ON as-if: stays untouched.
    {
      argv: ["assessments", "992000000101", "--since=2026-12-18", "--items"],
      body: {
        ok: true,
        status: "ok",
        command: "assessments",
        data: { results: [{ testing_no: "1001", taken_date: "2026-12-22", score: 90 }] },
      },
    },
    // Student list & student show: stay untouched.
    {
      argv: ["student", "list"],
      body: { ok: true, status: "ok", command: "student", data: { mode: "list", students: [{ user_name: "Synth A", user_key: 1 }], totalCount: 1 } },
    },
  ];

  const originals = new Map<string, string>();
  const indexLines: string[] = [];
  for (const e of entries) {
    const sha = readingDigest(e.argv);
    const raw = JSON.stringify(e.body);
    originals.set(sha, raw);
    writeFileSync(join(readingsDir, sha), raw, { mode: 0o600 });
    indexLines.push(JSON.stringify({ sha, argv: e.argv }));
  }
  writeFileSync(join(readingsDir, "index.jsonl"), `${indexLines.join("\n")}\n`, { mode: 0o600 });

  const res = unwriteReadings({ out: readingsDir, asIf, like: likeFile });
  expect(res).toEqual({ ok: true, as_if: asIf, checked: 6, changed: 5, skipped: 1, already: false });

  // Untouched backup in <dir>.real/ (mode 0700).
  const realDir = `${readingsDir}.real`;
  expect(existsSync(realDir)).toBe(true);
  expect(statSync(realDir).mode & 0o777).toBe(0o700);
  for (const [sha, raw] of originals) {
    expect(readFileSync(join(realDir, sha), "utf8")).toBe(raw);
  }

  // Marker unwritten.json.
  const marker = JSON.parse(readFileSync(join(readingsDir, "unwritten.json"), "utf8")) as { as_if: string; changed: number };
  expect(marker).toEqual({ as_if: asIf, changed: 5 });
  expect(statSync(join(readingsDir, "unwritten.json")).mode & 0o777).toBe(0o600);

  // Check Pupil A 2026-12-18 (earlier than last before as-if): completely unchanged!
  const shaA18 = readingDigest(["dailyrecord", "get", "992000000101", "--date=2026-12-18", "--for-write"]);
  expect(readFileSync(join(readingsDir, shaA18), "utf8")).toBe(originals.get(shaA18)!);

  // Check Pupil A 2026-12-20 (last before as-if): ONLY previousHomeworkAssessment emptied.
  const shaA20 = readingDigest(["dailyrecord", "get", "992000000101", "--date=2026-12-20", "--for-write"]);
  const a20 = JSON.parse(readFileSync(join(readingsDir, shaA20), "utf8")) as { data: { records: [{ reportSeq: string; reportState: string; fields: { field: string; value: string; label?: string }[] }] } };
  expect(a20.data.records[0].reportSeq).toBe("6601");
  expect(a20.data.records[0].reportState).toBe("created");
  expect(a20.data.records[0].fields.find((f) => f.field === "progress")!.value).toBe("- Prev lesson kept");
  expect(a20.data.records[0].fields.find((f) => f.field === "dailyTestAssessment")!.value).toBe("8");
  expect(a20.data.records[0].fields.find((f) => f.field === "previousHomeworkAssessment")).toMatchObject({ value: "-1", label: "미확인" });

  // Check Pupil A 2026-12-22 (on as-if): all fields emptied per like, reportSeq null, reportState & recordStatus per like, extra keys kept!
  const shaA22 = readingDigest(["dailyrecord", "get", "992000000101", "--date=2026-12-22", "--for-write"]);
  const a22 = JSON.parse(readFileSync(join(readingsDir, shaA22), "utf8")) as { data: { customKeep: string; records: [{ reportSeq: null; reportState: string; recordStatus: string; recordExtra: number; recordKey: string; fields: { field: string; present: boolean; value: string; label?: string }[] }] } };
  expect(a22.data.customKeep).toBe("yes");
  const r22 = a22.data.records[0];
  expect(r22.recordExtra).toBe(7);
  expect(r22.recordKey).toBe("rk-2026-12-22");
  expect(r22.reportSeq).toBeNull();
  expect(r22.reportState).toBe("not_created");
  expect(r22.recordStatus).toBe("observed");
  expect(r22.fields.find((f) => f.field === "attendance")).toEqual({ field: "attendance", present: true, value: " ", label: "미입력" });
  expect(r22.fields.find((f) => f.field === "progress")).toEqual({ field: "progress", present: true, value: "" });
  expect(r22.fields.find((f) => f.field === "homework")).toEqual({ field: "homework", present: true, value: "" });
  expect(r22.fields.find((f) => f.field === "lessonMemo")).toEqual({ field: "lessonMemo", present: true, value: "" });
  expect(r22.fields.find((f) => f.field === "dailyTestAssessment")).toEqual({ field: "dailyTestAssessment", present: true, value: "-1", label: "미확인" });
  expect(r22.fields.find((f) => f.field === "previousHomeworkAssessment")).toEqual({ field: "previousHomeworkAssessment", present: true, value: "-1", label: "미확인" });

  // Check Pupil A 2026-12-24 (after as-if): also unwound.
  const shaA24 = readingDigest(["dailyrecord", "get", "992000000101", "--date=2026-12-24", "--for-write"]);
  const a24 = JSON.parse(readFileSync(join(readingsDir, shaA24), "utf8")) as { data: { records: [{ reportSeq: null; reportState: string }] } };
  expect(a24.data.records[0].reportSeq).toBeNull();
  expect(a24.data.records[0].reportState).toBe("not_created");

  // Check Pupil B 2026-12-19: ONLY previousHomeworkAssessment emptied.
  const shaB19 = readingDigest(["dailyrecord", "get", "992000000202", "--date=2026-12-19", "--for-write"]);
  const b19 = JSON.parse(readFileSync(join(readingsDir, shaB19), "utf8")) as { data: { records: [{ fields: { field: string; value: string }[] }] } };
  expect(b19.data.records[0].fields.find((f) => f.field === "progress")!.value).toBe("- Synthetic progress");
  expect(b19.data.records[0].fields.find((f) => f.field === "previousHomeworkAssessment")!.value).toBe("-1");

  // Check brief: embedded dailyRecord unwound, test on as-if stays!
  const shaBrief = readingDigest(["brief", "992000000101", "--date=2026-12-22"]);
  const brief = JSON.parse(readFileSync(join(readingsDir, shaBrief), "utf8")) as {
    data: { dailyRecord: { records: { lessonDate: string; reportSeq: string | null; fields: { field: string; value: string }[] }[] }; assessments: { results: { taken_date: string }[] } };
  };
  const brief20 = brief.data.dailyRecord.records.find((r) => r.lessonDate === "2026-12-20")!;
  const brief22 = brief.data.dailyRecord.records.find((r) => r.lessonDate === "2026-12-22")!;
  expect(brief20.reportSeq).toBe("6601");
  expect(brief20.fields.find((f) => f.field === "previousHomeworkAssessment")!.value).toBe("-1");
  expect(brief22.reportSeq).toBeNull();
  expect(brief22.fields.find((f) => f.field === "progress")!.value).toBe("");
  expect(brief.data.assessments.results[0]?.taken_date).toBe("2026-12-22");

  // Check assessments & student list stay byte-for-byte untouched.
  for (const untouchedArgv of [["assessments", "992000000101", "--since=2026-12-18", "--items"], ["student", "list"]]) {
    const s = readingDigest(untouchedArgv);
    expect(readFileSync(join(readingsDir, s), "utf8")).toBe(originals.get(s)!);
  }

  // Second run changes nothing (neither files, nor .real, nor unwritten.json).
  const snapshotAfterFirst = new Map<string, string>();
  for (const f of readdirSync(readingsDir)) snapshotAfterFirst.set(f, readFileSync(join(readingsDir, f), "utf8"));
  const second = unwriteReadings({ out: readingsDir, asIf, like: likeFile });
  expect(second).toEqual({ ok: true, as_if: asIf, checked: 0, changed: 0, skipped: 0, already: true });
  for (const f of readdirSync(readingsDir)) {
    expect(readFileSync(join(readingsDir, f), "utf8")).toBe(snapshotAfterFirst.get(f)!);
  }

  // CLI prints one JSON line of numbers without private text.
  const cli = Bun.spawnSync([process.execPath, READINGS_CLI, "unwrite", `--out=${readingsDir}`, `--as-if=${asIf}`, `--like=${likeFile}`], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" },
  });
  expect(cli.exitCode).toBe(0);
  const cliLine = cli.stdout.toString().trim();
  expect(cliLine.split("\n").length).toBe(1);
  expect(cliLine).not.toContain("992000000101");
  expect(JSON.parse(cliLine)).toEqual({ ok: true, as_if: asIf, checked: 0, changed: 0, skipped: 0, already: true });
});

test("unwrite stops with reading_unknown_form and changes nothing when any answer has an unknown form", () => {
  const dir = makeOut("unwrite-bad");
  const readingsDir = join(dir, "readings");
  mkdirSync(readingsDir, { recursive: true, mode: 0o700 });
  const likeFile = join(dir, "like.json");
  writeFileSync(
    likeFile,
    JSON.stringify(makeDailyRecordAnswer({ studentKey: "992000000999", studentName: "Synth Like", records: [makeFullRecord("2026-12-29", { reportSeq: null, reportState: "not_created", attendance: "", attendanceLabel: "", progress: "", homework: "", lessonMemo: "", dt: "-1", dtLabel: "미확인", hw: "-1", hwLabel: "미확인" })] })),
    { mode: 0o600 },
  );

  const goodArgv = ["dailyrecord", "get", "992000000101", "--date=2026-12-22", "--for-write"];
  const goodRaw = JSON.stringify(makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-22")] }));
  const badArgv = ["dailyrecord", "get", "992000000202", "--date=2026-12-22", "--for-write"];
  const badRaw = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord get", data: { unexpectedShape: true } });

  writeFileSync(join(readingsDir, readingDigest(goodArgv)), goodRaw, { mode: 0o600 });
  writeFileSync(join(readingsDir, readingDigest(badArgv)), badRaw, { mode: 0o600 });
  writeFileSync(
    join(readingsDir, "index.jsonl"),
    [
      JSON.stringify({ sha: readingDigest(goodArgv), argv: goodArgv }),
      JSON.stringify({ sha: readingDigest(badArgv), argv: badArgv }),
    ].join("\n") + "\n",
    { mode: 0o600 },
  );

  const res = unwriteReadings({ out: readingsDir, asIf: "2026-12-22", like: likeFile });
  expect(res).toEqual({ ok: false, code: "reading_unknown_form" });
  expect(existsSync(`${readingsDir}.real`)).toBe(false);
  expect(existsSync(join(readingsDir, "unwritten.json"))).toBe(false);
  expect(readFileSync(join(readingsDir, readingDigest(goodArgv)), "utf8")).toBe(goodRaw);
  expect(readFileSync(join(readingsDir, readingDigest(badArgv)), "utf8")).toBe(badRaw);
});

test("unwrite handles partial like, no_record_on_date, written like refusal, and different-day rerun refusal", () => {
  const dir = makeOut("unwrite-edge");
  const readingsDir = join(dir, "readings");
  mkdirSync(readingsDir, { recursive: true, mode: 0o700 });

  // Written record as --like must be refused.
  const writtenLike = join(dir, "written-like.json");
  writeFileSync(writtenLike, JSON.stringify(makeDailyRecordAnswer({ studentKey: "992000000999", studentName: "Synth", records: [makeFullRecord("2026-12-29")] })), { mode: 0o600 });
  const argv22 = ["dailyrecord", "get", "992000000101", "--date=2026-12-22", "--for-write"];
  const argv21 = ["dailyrecord", "get", "992000000101", "--date=2026-12-21", "--for-write"];
  const argv20 = ["dailyrecord", "get", "992000000101", "--date=2026-12-20", "--for-write"];
  const rows: [string[], unknown][] = [
    [argv20, makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-20", { hw: "4", hwLabel: "숙제 수행도 A" })] })],
    [argv21, makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [{ lessonDate: "2026-12-21", teacherKey: "990001", recordStatus: "no_record_on_date", causeClass: "no_data", reasonCode: "no_record_on_date", fields: [] }] })],
    [argv22, makeDailyRecordAnswer({ studentKey: "992000000101", studentName: "Synth A", records: [makeFullRecord("2026-12-22")] })],
  ];
  for (const [argv, body] of rows) {
    writeFileSync(join(readingsDir, readingDigest(argv)), JSON.stringify(body), { mode: 0o600 });
  }
  writeFileSync(
    join(readingsDir, "index.jsonl"),
    rows.map(([argv]) => JSON.stringify({ sha: readingDigest(argv), argv })).join("\n") + "\n",
    { mode: 0o600 },
  );
  expect(unwriteReadings({ out: readingsDir, asIf: "2026-12-22", like: writtenLike })).toEqual({ ok: false, code: "reading_unknown_form" });

  // Partial like (only attendance + progress, matching real.json's observed unwritten shape).
  const partialLike = join(dir, "partial-like.json");
  writeFileSync(
    partialLike,
    JSON.stringify(makeDailyRecordAnswer({
      studentKey: "992000000999",
      studentName: "Synth",
      records: [{
        lessonDate: "2026-12-29",
        teacherKey: "990001",
        recordStatus: "observed",
        reportSeq: null,
        reportState: "not_created",
        fields: [
          { field: "attendance", present: true, value: "", label: "미입력" },
          { field: "progress", present: true, value: "" },
        ],
      }],
    })),
    { mode: 0o600 },
  );
  // Trailing slash on out must still create sibling `<dir>.real`.
  const res = unwriteReadings({ out: `${readingsDir}/`, asIf: "2026-12-22", like: partialLike });
  expect(res).toEqual({ ok: true, as_if: "2026-12-22", checked: 3, changed: 2, skipped: 1, already: false });
  expect(existsSync(`${readingsDir}.real`)).toBe(true);
  expect(existsSync(join(readingsDir, ".real"))).toBe(false);

  // no_record_on_date on 2026-12-21 stayed untouched and did not mask 2026-12-20 as the last observed record before as-if.
  const r20 = JSON.parse(readFileSync(join(readingsDir, readingDigest(argv20)), "utf8")) as { data: { records: [{ fields: { field: string; present?: boolean; value: string; label?: string }[] }] } };
  expect(r20.data.records[0].fields.find((f) => f.field === "previousHomeworkAssessment")).toEqual({ field: "previousHomeworkAssessment", present: true, value: "", label: "" });
  const r21 = JSON.parse(readFileSync(join(readingsDir, readingDigest(argv21)), "utf8")) as { data: { records: [{ recordStatus: string }] } };
  expect(r21.data.records[0].recordStatus).toBe("no_record_on_date");
  const r22 = JSON.parse(readFileSync(join(readingsDir, readingDigest(argv22)), "utf8")) as { data: { records: [{ fields: { field: string; present?: boolean; value: string; label?: string }[] }] } };
  expect(r22.data.records[0].fields.find((f) => f.field === "dailyTestAssessment")).toEqual({ field: "dailyTestAssessment", present: true, value: "", label: "" });

  // Rerunning with a different as-if day is refused.
  expect(unwriteReadings({ out: readingsDir, asIf: "2026-12-23", like: partialLike })).toEqual({ ok: false, code: "already_unwritten_for_other_day" });
});
