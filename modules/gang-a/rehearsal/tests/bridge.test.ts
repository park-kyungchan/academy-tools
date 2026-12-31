/**
 * Tests for `rehearsal/bridge.ts` (F6: single-command draft bridge for the copy house).
 * Uses invented pupils and a fake `edu-ops` script in the test's temp directory; never touches `/usr/local/bin/edu-ops`.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { proposalAnswer } from "../../contract/job/kinds/daily-record.ts";
import { buildDraftArgv, questionId, sanitizeDraftAnswer } from "../bridge.ts";

setDefaultTimeout(60_000);

const BRIDGE_SCRIPT = resolve(import.meta.dir, "../bridge.ts");
const AS_IF = "2026-12-20";
const PUPIL_1 = "991000000101";
const PUPIL_2 = "991000000201";
const OTHER_PUPIL = "991000000999";
const MARKER = "SAVED_ROW_SECRET_MARKER_X9K2";
const MY_UID = process.getuid?.() ?? 0;

const createdDirs: string[] = [];
const makeDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-br-${prefix}-`));
  chmodSync(d, 0o700);
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

function makeAskDir(): string {
  const dir = makeDir("ask");
  mkdirSync(join(dir, "q"), { mode: 0o700 });
  mkdirSync(join(dir, "a"), { mode: 0o700 });
  return dir;
}

function makePupilsFile(pupils: string[] = [PUPIL_1, PUPIL_2], mode = 0o600): string {
  const dir = makeDir("pupils");
  const file = join(dir, "pupils.json");
  writeFileSync(file, JSON.stringify(pupils), { mode });
  chmodSync(file, mode);
  return file;
}

function makeFakeEduOps(logFile: string, mode: "ok_with_saved" | "refused" | "sleep" | "bad_cmd" = "ok_with_saved"): string {
  const dir = makeDir("fake-ops");
  const script = join(dir, "fake-edu-ops.ts");
  const body = `#!/usr/bin/env bun
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const argv = Bun.argv.slice(2);
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ argv, cwd: process.cwd(), mode: ${JSON.stringify(mode)} }) + "\\n", { mode: 0o600 });

const mode = ${JSON.stringify(mode)};
if (mode === "sleep") {
  await Bun.sleep(30_000);
  process.exit(0);
}
if (mode === "refused") {
  process.stdout.write(JSON.stringify({
    ok: false,
    status: "unavailable",
    schemaVersion: "academy.edu-ops/4",
    exitCode: 3,
    causeClass: "system_error",
    reasonCode: "owner_account_busy",
    checked: ["/secret/${MARKER}"],
    nextAction: "Free text with ${MARKER} and ${PUPIL_1}",
  }) + "\\n");
  process.exit(3);
}
if (mode === "bad_cmd") {
  process.stdout.write(JSON.stringify({
    ok: true,
    status: "ok",
    schemaVersion: "academy.edu-ops/4",
    command: "something else",
    data: { secret: "${MARKER}" },
  }) + "\\n");
  process.exit(0);
}

// Verify notes file is readable and capture whether memory file was passed.
const notesFlag = argv.find((a) => a.startsWith("--teacher-notes="));
const memFlag = argv.find((a) => a.startsWith("--memory-due="));
const notesText = notesFlag ? readFileSync(notesFlag.slice("--teacher-notes=".length), "utf8") : "";
const hasMem = Boolean(memFlag && existsSync(memFlag.slice("--memory-due=".length)));

const answer = {
  ok: true,
  status: "ok",
  schemaVersion: "academy.edu-ops/4",
  command: "dailyrecord draft",
  cache: { source: "lms_live", note: "${MARKER}" },
  data: {
    schema: "edu-ops.dailyrecord-draft/1",
    gate: "G3",
    createdAt: "2026-12-20T09:00:00.000Z",
    expiresAt: "2026-12-20T09:15:00.000Z",
    date: "${AS_IF}",
    student: { studentKey: "${PUPIL_1}", name: "${MARKER}" },
    target: { recordKey: "rec-${MARKER}", courseKey: "1", membershipKey: "2", wireDigest: "abc-${MARKER}", previousRecordKey: "prev-${MARKER}" },
    before: {
      progress: "- ${MARKER} saved progress",
      homework: "- ${MARKER} saved homework",
      lessonMemo: "- ${MARKER} saved memo",
      attendance: "Y",
      dailyTestAssessment: "8",
      previousHomeworkAssessment: "4",
    },
    previousLesson: {
      date: "2026-12-18",
      recordKey: "99",
      attendance: "Y",
      homework: "- ${MARKER} prev hw",
      progress: "- ${MARKER} prev prog",
      lessonMemo: "- ${MARKER} prev memo",
    },
    pairing: { status: "match", lms: { lessonDate: "2026-12-18", recordKey: "${MARKER}" }, computed: { date: "2026-12-18", recordKey: "99" } },
    facts: { note: "${MARKER}" },
    composed: {
      progress: [
        { text: "- Book 1-1 DailyTest 기본 90점", kind: "dailytest", sources: ["attempt:1001"] },
        { text: "- ${MARKER} from row source", kind: "book_section", sources: ["row:123"] },
        { text: "- ${MARKER} from before source", kind: "book_section", sources: ["before:progress"] },
        { text: "- ${MARKER} without source", kind: "book_section", sources: [] },
        { text: hasMem ? "- Memory flag seen" : "- No memory flag", kind: "prestudy", sources: ["prestudy"] },
      ],
      given: [{ text: "- ${MARKER} given", kind: "clinic", sources: ["clinic:1"] }],
      givenPlacement: "homework",
    },
    proposedNotices: [{ id: "n1", text: "${MARKER} notice", included: true }],
    notes: { text: { progress: [notesText.trim()], homework: [], lessonMemo: [] } },
    suggestions: [
      { field: "attendance", current: "Y", value: "Y", rule: "${MARKER}", sources: ["dailyrecord:current"], needsTeacher: false },
      { field: "dailyTestAssessment", current: "8", value: "9", rule: "${MARKER}", sources: ["attempt:1001=90"], needsTeacher: true },
      { field: "previousHomeworkAssessment", current: "4", value: null, rule: "${MARKER}", sources: ["dailyrecord:2026-12-18:homework"], needsTeacher: true },
    ],
    needsTeacher: [{ code: "current_text_replaced", field: "progress", detail: "${MARKER}" }],
    refusals: [{ field: "progress", reasonCode: "existing_text_needs_replace", detail: "${MARKER}" }],
    unmapped: [{ testingNo: "1", title: "${MARKER}", family: "x", reason: "y" }],
    changes: [{ field: "progress", before: "${MARKER}", after: "${MARKER}", effectRecordKey: "1", source: "teacher_notes" }],
    diff: [
      { field: "progress", changed: true, before: "${MARKER} old", after: "${MARKER} new" },
      { field: "homework", changed: true, before: "${MARKER} old hw", after: "${MARKER} new hw" },
      { field: "lessonMemo", changed: true, before: "${MARKER} old memo", after: "${MARKER} new memo" },
      { field: "attendance", changed: false, before: "Y", after: "Y" },
      { field: "dailyTestAssessment", changed: false, before: "8", after: "8" },
      { field: "previousHomeworkAssessment", changed: false, before: "4", after: "4" },
    ],
    validators: { ok: false, errors: 1, warnings: 1, violations: [{ rule: "r", message: "${MARKER}" }] },
    planSha256: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
    approve: "approve ${MARKER}",
    next: ["next ${MARKER}"],
    lmsCalls: 4,
    unavailable: ["${MARKER}"],
    unknownExtraField: "${MARKER}",
  },
};
process.stdout.write(JSON.stringify(answer) + "\\n");
process.exit(0);
`;
  writeFileSync(script, body, { mode: 0o700 });
  chmodSync(script, 0o700);
  return script;
}

function writeQuestion(askDir: string, pupil: string, date: string, notes: string, memory_due: string | null): string {
  const id = questionId(pupil, date, notes, memory_due);
  writeFileSync(join(askDir, "q", `${id}.json`), JSON.stringify({ id, pupil, date, notes, memory_due }), { mode: 0o600 });
  return id;
}

function parseJsonLines(text: string): Record<string, unknown>[] {
  return text
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

function assertSilentLines(lines: Record<string, unknown>[], secrets: string[]): void {
  const allowedKeys = new Set(["event", "code", "seconds"]);
  for (const line of lines) {
    for (const k of Object.keys(line)) {
      expect(allowedKeys.has(k)).toBe(true);
    }
    const raw = JSON.stringify(line);
    for (const s of secrets) {
      expect(raw).not.toContain(s);
    }
  }
}

test("B1 buildDraftArgv builds only the fixed dailyrecord draft argv and refuses malformed pupil/date", () => {
  expect(buildDraftArgv({ pupil: PUPIL_1, date: AS_IF, notesPath: "/var/tmp/x/notes.txt" })).toEqual([
    "dailyrecord",
    "draft",
    PUPIL_1,
    `--date=${AS_IF}`,
    "--teacher-notes=/var/tmp/x/notes.txt",
  ]);
  expect(buildDraftArgv({ pupil: PUPIL_1, date: AS_IF, notesPath: "/var/tmp/x/notes.txt", memoryPath: "/var/tmp/x/memory.json" })).toEqual([
    "dailyrecord",
    "draft",
    PUPIL_1,
    `--date=${AS_IF}`,
    "--teacher-notes=/var/tmp/x/notes.txt",
    "--memory-due=/var/tmp/x/memory.json",
  ]);
  expect(() => buildDraftArgv({ pupil: `${PUPIL_1} --out=/tmp/x`, date: AS_IF, notesPath: "/var/tmp/x/notes.txt" })).toThrow();
  expect(() => buildDraftArgv({ pupil: "--help", date: AS_IF, notesPath: "/var/tmp/x/notes.txt" })).toThrow();
  expect(() => buildDraftArgv({ pupil: PUPIL_1, date: "2026-02-30", notesPath: "/var/tmp/x/notes.txt" })).toThrow();
  expect(() => buildDraftArgv({ pupil: PUPIL_1, date: `${AS_IF} --fill`, notesPath: "/var/tmp/x/notes.txt" })).toThrow();
});

test("B2 sanitizeDraftAnswer strips every saved-row field and unknown field, keeps envelope and sanitized proposal", () => {
  const raw = {
    exit: 0,
    stdout: JSON.stringify({
      ok: true,
      status: "ok",
      schemaVersion: "academy.edu-ops/4",
      command: "dailyrecord draft",
      data: {
        before: { progress: MARKER },
        previousLesson: { progress: MARKER },
        proposedNotices: [{ id: "n1", text: MARKER, included: true }],
        target: { recordKey: MARKER, wireDigest: MARKER },
        pairing: { status: "match", lms: { recordKey: MARKER } },
        composed: {
          progress: [
            { text: "- Clean line", sources: ["attempt:555"] },
            { text: `- ${MARKER} row`, sources: ["row:1"] },
            { text: `- ${MARKER} empty`, sources: [] },
          ],
          given: [{ text: MARKER, sources: ["clinic:1"] }],
        },
        suggestions: [
          { field: "dailyTestAssessment", current: MARKER, value: "9", rule: MARKER, sources: ["attempt:555=90"] },
          { field: "attendance", current: MARKER, value: "Y", rule: MARKER, sources: ["dailyrecord:current"] },
        ],
        diff: [{ field: "progress", changed: true, before: MARKER, after: MARKER }],
        refusals: [{ field: "progress", reasonCode: "existing_text_needs_replace", detail: MARKER }],
        validators: { ok: false, errors: 1, warnings: 0, violations: [{ message: MARKER }] },
        planSha256: "f".repeat(64),
        approve: MARKER,
        next: [MARKER],
        unknownKey: MARKER,
      },
    }),
  };
  const out = sanitizeDraftAnswer(raw);
  expect(out.exit).toBe(0);
  expect(out.stdout).not.toContain(MARKER);
  const env = JSON.parse(out.stdout) as { ok: boolean; status: string; command: string; data: Record<string, unknown> };
  expect(env.ok).toBe(true);
  expect(env.command).toBe("dailyrecord draft");
  expect(proposalAnswer.safeParse(env.data).success).toBe(true);
  expect(env.data["composed"]).toEqual({ progress: [{ text: "- Clean line", sources: ["attempt:555"] }] });
  expect(env.data["suggestions"]).toEqual([{ field: "dailyTestAssessment", sources: ["attempt:555=90"] }]);
  expect(env.data["refusals"]).toEqual([]);
  expect(env.data["validators"]).toEqual({ ok: true, errors: 0, warnings: 0, violations: [] });
  expect(env.data["planSha256"]).toBe("0".repeat(64));
  expect((env.data["diff"] as unknown[]).length).toBe(6);
  expect(env.data["before"]).toBeUndefined();
  expect(env.data["previousLesson"]).toBeUndefined();
  expect(env.data["proposedNotices"]).toBeUndefined();
  expect(env.data["unknownKey"]).toBeUndefined();
});

test("B3 bridge --once answers valid questions oldest-first, removes q files, strips saved-row marker, passes refusal code only, stays silent", () => {
  const askDir = makeAskDir();
  const pupilsFile = makePupilsFile();
  const logFile = join(makeDir("log"), "calls.jsonl");
  const fakeOps = makeFakeEduOps(logFile, "ok_with_saved");

  // Write two valid questions with different mtimes (q2 older than q1).
  const idNew = writeQuestion(askDir, PUPIL_2, AS_IF, "[progress]\n- newer note secret\n", null);
  const idOld = writeQuestion(askDir, PUPIL_1, AS_IF, "[progress]\n- older note secret\n", JSON.stringify({ lesson_date: AS_IF, due_notices: [] }));
  const oldTime = new Date(Date.now() - 5_000);
  const newTime = new Date(Date.now() - 1_000);
  Bun.spawnSync(["touch", "-d", oldTime.toISOString(), join(askDir, "q", `${idOld}.json`)]);
  Bun.spawnSync(["touch", "-d", newTime.toISOString(), join(askDir, "q", `${idNew}.json`)]);

  const res = Bun.spawnSync([
    process.execPath,
    BRIDGE_SCRIPT,
    `--ask=${askDir}`,
    `--as-if=${AS_IF}`,
    `--pupils=${pupilsFile}`,
    `--edu-ops=${fakeOps}`,
    `--worker-uid=${MY_UID}`,
    "--once",
  ]);
  expect(res.exitCode).toBe(0);

  // All question files removed.
  expect(readdirSync(join(askDir, "q"))).toEqual([]);

  // Answered oldest first, exact fixed argv only.
  const calls = parseJsonLines(readFileSync(logFile, "utf8")) as { argv: string[] }[];
  expect(calls.length).toBe(2);
  expect(calls[0]!.argv[0]).toBe("dailyrecord");
  expect(calls[0]!.argv[1]).toBe("draft");
  expect(calls[0]!.argv[2]).toBe(PUPIL_1);
  expect(calls[0]!.argv[3]).toBe(`--date=${AS_IF}`);
  expect(calls[0]!.argv[4]!.startsWith("--teacher-notes=")).toBe(true);
  expect(calls[0]!.argv[5]!.startsWith("--memory-due=")).toBe(true);
  expect(calls[0]!.argv.length).toBe(6);

  expect(calls[1]!.argv[2]).toBe(PUPIL_2);
  expect(calls[1]!.argv.length).toBe(5);

  // Temp directories created by bridge were removed after each call.
  for (const c of calls) {
    const notesPath = c.argv[4]!.slice("--teacher-notes=".length);
    expect(existsSync(notesPath)).toBe(false);
  }

  // Neither answer file holds MARKER.
  for (const id of [idOld, idNew]) {
    const aPath = join(askDir, "a", `${id}.json`);
    expect(existsSync(aPath)).toBe(true);
    expect(statSync(aPath).mode & 0o777).toBe(0o600);
    const raw = readFileSync(aPath, "utf8");
    expect(raw).not.toContain(MARKER);
    const a = JSON.parse(raw) as { id: string; exit: number; stdout: string };
    expect(a.id).toBe(id);
    expect(a.exit).toBe(0);
    const env = JSON.parse(a.stdout) as { ok: boolean; data: { composed: { progress: { text: string }[] } } };
    expect(env.ok).toBe(true);
    expect(env.data.composed.progress.some((p) => p.text.includes("DailyTest"))).toBe(true);
  }

  // Bridge output has only event/code/seconds and no secrets.
  const lines = parseJsonLines(res.stdout.toString());
  expect(lines.length).toBeGreaterThanOrEqual(3);
  assertSilentLines(lines, [MARKER, PUPIL_1, PUPIL_2, "older note secret", "newer note secret", AS_IF]);
  expect(res.stderr.toString()).toBe("");
});

test("B4 bridge refuses symlinks, oversized files, bad fields, wrong date, unlisted pupil, bad id, extra keys, and passes command refusal code only", () => {
  const askDir = makeAskDir();
  const pupilsFile = makePupilsFile();
  const logFile = join(makeDir("log"), "calls.jsonl");
  const fakeOps = makeFakeEduOps(logFile, "refused");

  // 1. Symlink (no a/ file).
  const target = join(makeDir("sym-target"), "t.json");
  writeFileSync(target, "{}", { mode: 0o600 });
  const symId = "a".repeat(64);
  symlinkSync(target, join(askDir, "q", `${symId}.json`));

  // 2. Oversized question (> 64 KB) (no a/ file).
  const bigId = "b".repeat(64);
  writeFileSync(join(askDir, "q", `${bigId}.json`), "x".repeat(65_537), { mode: 0o600 });

  // 3. Wrong date (valid id -> gets a/<id>.json refusal).
  const badDateId = writeQuestion(askDir, PUPIL_1, "2026-12-19", "notes", null);

  // 4. Unlisted pupil (valid id -> gets a/<id>.json refusal).
  const badPupilId = writeQuestion(askDir, OTHER_PUPIL, AS_IF, "notes", null);

  // 5. Wrong id hash (valid hex id form -> gets a/<id>.json refusal).
  const wrongHashId = "c".repeat(64);
  writeFileSync(join(askDir, "q", `${wrongHashId}.json`), JSON.stringify({ id: wrongHashId, pupil: PUPIL_1, date: AS_IF, notes: "notes", memory_due: null }), { mode: 0o600 });

  // 6. Notes > 16 KB (valid id -> gets a/<id>.json refusal).
  const bigNotesId = writeQuestion(askDir, PUPIL_1, AS_IF, "n".repeat(16_385), null);

  // 7. Memory > 16 KB (valid id -> gets a/<id>.json refusal).
  const bigMemId = writeQuestion(askDir, PUPIL_1, AS_IF, "ok", "m".repeat(16_385));

  // 8. Extra key (valid id -> gets a/<id>.json refusal).
  const extraId = questionId(PUPIL_1, AS_IF, "extra", null);
  writeFileSync(join(askDir, "q", `${extraId}.json`), JSON.stringify({ id: extraId, pupil: PUPIL_1, date: AS_IF, notes: "extra", memory_due: null, hack: true }), { mode: 0o600 });

  // 9. Bad id form (no a/ file).
  writeFileSync(join(askDir, "q", "not-an-id.json"), JSON.stringify({ id: "not-an-id", pupil: PUPIL_1, date: AS_IF, notes: "ok", memory_due: null }), { mode: 0o600 });

  // 10. Valid question where fake edu-ops returns refusal with free text containing MARKER.
  const refusedId = writeQuestion(askDir, PUPIL_1, AS_IF, "will refuse", null);

  const res = Bun.spawnSync([
    process.execPath,
    BRIDGE_SCRIPT,
    `--ask=${askDir}`,
    `--as-if=${AS_IF}`,
    `--pupils=${pupilsFile}`,
    `--edu-ops=${fakeOps}`,
    `--worker-uid=${MY_UID}`,
    "--once",
  ]);
  expect(res.exitCode).toBe(0);
  expect(readdirSync(join(askDir, "q"))).toEqual([]);

  // No answer file for symlink, oversized, bad id form.
  expect(existsSync(join(askDir, "a", `${symId}.json`))).toBe(false);
  expect(existsSync(join(askDir, "a", `${bigId}.json`))).toBe(false);
  expect(existsSync(join(askDir, "a", "not-an-id.json"))).toBe(false);

  // Refusal answer files exist for valid-form ids.
  for (const id of [badDateId, badPupilId, wrongHashId, bigNotesId, bigMemId, extraId]) {
    const a = JSON.parse(readFileSync(join(askDir, "a", `${id}.json`), "utf8")) as { id: string; exit: number; stdout: string };
    expect(a.id).toBe(id);
    expect(a.exit).not.toBe(0);
    expect(JSON.parse(a.stdout).ok).toBe(false);
  }

  // Command refusal passes reasonCode only, no MARKER free text.
  const refRaw = readFileSync(join(askDir, "a", `${refusedId}.json`), "utf8");
  expect(refRaw).not.toContain(MARKER);
  expect(refRaw).not.toContain("Free text");
  const refAns = JSON.parse(refRaw) as { exit: number; stdout: string };
  expect(refAns.exit).toBe(3);
  const refEnv = JSON.parse(refAns.stdout) as { ok: boolean; reasonCode: string; nextAction?: string; checked?: unknown };
  expect(refEnv.ok).toBe(false);
  expect(refEnv.reasonCode).toBe("owner_account_busy");
  expect(refEnv.nextAction).toBeUndefined();
  expect(refEnv.checked).toBeUndefined();

  // Only the 1 valid question reached fake edu-ops.
  const calls = parseJsonLines(readFileSync(logFile, "utf8"));
  expect(calls.length).toBe(1);

  assertSilentLines(parseJsonLines(res.stdout.toString()), [MARKER, PUPIL_1, OTHER_PUPIL, AS_IF, "will refuse"]);

  // Pupils file not 0600 is refused at startup.
  const loosePupils = makePupilsFile([PUPIL_1], 0o644);
  const badStart = Bun.spawnSync([
    process.execPath,
    BRIDGE_SCRIPT,
    `--ask=${askDir}`,
    `--as-if=${AS_IF}`,
    `--pupils=${loosePupils}`,
    `--edu-ops=${fakeOps}`,
    `--worker-uid=${MY_UID}`,
    "--once",
  ]);
  expect(badStart.exitCode).toBe(2);
  assertSilentLines(parseJsonLines(badStart.stdout.toString()), [PUPIL_1, loosePupils]);
});

test("B5 SIGTERM stops the running child and exits cleanly", async () => {
  const askDir = makeAskDir();
  const pupilsFile = makePupilsFile();
  const logFile = join(makeDir("log"), "calls.jsonl");
  const fakeOps = makeFakeEduOps(logFile, "sleep");

  writeQuestion(askDir, PUPIL_1, AS_IF, "slow note", null);
  const proc = Bun.spawn([
    process.execPath,
    BRIDGE_SCRIPT,
    `--ask=${askDir}`,
    `--as-if=${AS_IF}`,
    `--pupils=${pupilsFile}`,
    `--edu-ops=${fakeOps}`,
    `--worker-uid=${MY_UID}`,
  ], { stdout: "pipe", stderr: "pipe" });

  // Wait until fake edu-ops starts running.
  const end = Date.now() + 10_000;
  while (!existsSync(logFile) && Date.now() < end) await Bun.sleep(50);
  expect(existsSync(logFile)).toBe(true);

  const calls = parseJsonLines(readFileSync(logFile, "utf8")) as { argv: string[] }[];
  const notesPath = calls[0]!.argv[4]!.slice("--teacher-notes=".length);

  proc.kill("SIGTERM");
  const t0 = Date.now();
  const code = await proc.exited;
  expect(Date.now() - t0).toBeLessThan(8_000);
  expect(code).toBe(0);
  // Temp dir cleaned up and no lingering fake-edu-ops child.
  expect(existsSync(notesPath)).toBe(false);
  expect(Bun.spawnSync(["pgrep", "-f", fakeOps]).exitCode).not.toBe(0);

  const lines = parseJsonLines(await new Response(proc.stdout).text());
  expect(lines.some((l) => l["event"] === "stopped" && l["code"] === "signal_SIGTERM")).toBe(true);
  assertSilentLines(lines, [PUPIL_1, "slow note", AS_IF]);
});
