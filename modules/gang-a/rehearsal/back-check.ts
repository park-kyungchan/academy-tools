/**
 * F13: the way back with his presses in the store.
 * Copies the replayed store into a rehearsal-owned directory below `--out`, runs `copy/run.ts back --version-6`,
 * checks every non-`on_lms` record of the day has one notes file matching A, `differences` is 0, the version 6 store
 * opens in the engine and holds every reminder, `lesson_note` and counselling added that day, and `left.json` holds
 * every `field_note` added that day (version 6 has no `field_note` type).
 */
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNotes } from "../contract/fake/edu-ops.ts";
import { main as copyMain } from "../copy/run.ts";
import { Engine, settle } from "../copy/store.ts";
import { contentLines, emptyCode, type RecordFields } from "./compare.ts";

/** Matches `safe()` in `copy/back.ts`. */
const safeWord = (word: string): string => word.replace(/[%/\0]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

export interface AddedByDay {
  reminders: { key: string; pupilKey: string }[];
  lesson_notes: { key: string; pupilKey: string }[];
  counselings: { key: string; pupilKey: string }[];
  field_notes: { key: string; pupilKey: string }[];
}

export interface DayRecordExpected {
  pupilKey: string;
  word: string;
  day: string;
  A: RecordFields;
  onLms: boolean;
}

export interface WayBackFailure {
  day: string;
  pupilKey: string;
  reason: string;
}

export interface WayBackResult {
  ok: number;
  total: number;
  differences: number;
  v6Opened: boolean;
  failures: WayBackFailure[];
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Compares one notes file produced by `copy/back.ts` against A across all six fields. */
export function notesFileMatchesA(text: string, A: RecordFields): boolean {
  const allEmpty =
    contentLines(A.progress).length === 0 &&
    contentLines(A.homework).length === 0 &&
    contentLines(A.lessonMemo).length === 0 &&
    emptyCode(A.attendance) === "" &&
    emptyCode(A.dailyTestAssessment) === "" &&
    emptyCode(A.previousHomeworkAssessment) === "";
  if (text.trim() === "(nothing written yet)") return allEmpty;
  const parsed = parseNotes(text);
  return (
    sameLines(contentLines(parsed["progress"]), contentLines(A.progress)) &&
    sameLines(contentLines(parsed["homework"]), contentLines(A.homework)) &&
    sameLines(contentLines(parsed["lessonMemo"]), contentLines(A.lessonMemo)) &&
    emptyCode(parsed["attendance"]) === emptyCode(A.attendance) &&
    emptyCode(parsed["dailyTestAssessment"]) === emptyCode(A.dailyTestAssessment) &&
    emptyCode(parsed["previousHomeworkAssessment"]) === emptyCode(A.previousHomeworkAssessment)
  );
}

/** Captures stdout around `copyMain` so non-JSONL copy status lines never leak into rehearsal stdout. */
export function runCopyQuiet(argv: string[], given?: Parameters<typeof copyMain>[1]): number {
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    return copyMain(argv, given);
  } finally {
    process.stdout.write = orig;
  }
}

/**
 * Pure verification of a `back/` directory produced by `copy/run.ts back --version-6`.
 * Separated so tests can mutate a notes file and verify `way_back` turns red (F12).
 */
export function verifyWayBackDir(o: {
  day: string;
  backDir: string;
  records: readonly DayRecordExpected[];
  added: AddedByDay;
  openV6?: (dir: string) => { all(type: string): { key: string }[] };
}): WayBackResult {
  const failures: WayBackFailure[] = [];
  const notesDir = join(o.backDir, "notes");
  const diffPath = join(o.backDir, "differences.json");
  let differences = -1;
  if (existsSync(diffPath)) {
    try {
      const parsed = JSON.parse(readFileSync(diffPath, "utf8")) as { differences?: unknown[] };
      differences = Array.isArray(parsed.differences) ? parsed.differences.length : -1;
    } catch {
      differences = -1;
    }
  }
  const diffOk = differences === 0;

  let v6Opened = false;
  const v6Keys = {
    reminder: new Set<string>(),
    lesson_note: new Set<string>(),
    counseling: new Set<string>(),
  };
  const v6Dir = join(o.backDir, "academy");
  if (existsSync(join(v6Dir, "roles.json"))) {
    try {
      const v6 = (o.openV6 ?? ((d: string) => new Engine(d)))(v6Dir);
      v6Opened = true;
      for (const r of v6.all("reminder")) v6Keys.reminder.add(r.key);
      for (const n of v6.all("lesson_note")) v6Keys.lesson_note.add(n.key);
      for (const c of v6.all("counseling")) v6Keys.counseling.add(c.key);
    } catch {
      v6Opened = false;
    }
  }

  const leftFieldNotes = new Set<string>();
  const leftPath = join(o.backDir, "left.json");
  if (existsSync(leftPath)) {
    try {
      const parsed = JSON.parse(readFileSync(leftPath, "utf8")) as { rows?: { type?: string; key?: string }[] };
      for (const row of parsed.rows ?? []) {
        if (row.type === "field_note" && typeof row.key === "string") leftFieldNotes.add(row.key);
      }
    } catch {
      // leave empty so missing check catches it
    }
  }

  // Every pupil-day with a non-on_lms record OR an added reminder, note or counselling counts in the denominator (F13).
  const expectedPupils = new Set<string>();
  const recordByPupil = new Map<string, DayRecordExpected>();
  for (const r of o.records) {
    if (r.onLms) continue;
    expectedPupils.add(r.pupilKey);
    recordByPupil.set(r.pupilKey, r);
  }
  const addItems = (list: readonly { key: string; pupilKey: string }[]): void => {
    for (const item of list) expectedPupils.add(item.pupilKey || "(no_pupil)");
  };
  addItems(o.added.reminders);
  addItems(o.added.lesson_notes);
  addItems(o.added.counselings);
  addItems(o.added.field_notes);

  let okCount = 0;
  for (const pupilKey of [...expectedPupils].sort()) {
    const reasons: string[] = [];
    if (!diffOk) reasons.push(differences < 0 ? "differences_unreadable" : "differences_nonzero");
    if (!v6Opened) reasons.push("v6_unreadable");

    const rec = recordByPupil.get(pupilKey);
    if (rec) {
      const stem = `${safeWord(rec.word)}-${o.day}`;
      const notesPath = join(notesDir, `${stem}.notes`);
      const txtPath = join(notesDir, `${stem}.txt`);
      const hasNotes = existsSync(notesPath);
      const hasTxt = existsSync(txtPath);
      if (hasNotes && hasTxt) {
        reasons.push("notes_file_twice");
      } else if (!hasNotes && !hasTxt) {
        reasons.push("notes_file_missing");
      } else {
        const content = readFileSync(hasNotes ? notesPath : txtPath, "utf8");
        if (!notesFileMatchesA(content, rec.A)) reasons.push("notes_mismatch");
      }
    }

    const matchPupil = (pk: string): boolean => (pk || "(no_pupil)") === pupilKey;
    for (const item of o.added.reminders) {
      if (matchPupil(item.pupilKey) && !v6Keys.reminder.has(item.key)) reasons.push("reminder_missing_in_v6");
    }
    for (const item of o.added.lesson_notes) {
      if (matchPupil(item.pupilKey) && !v6Keys.lesson_note.has(item.key)) reasons.push("lesson_note_missing_in_v6");
    }
    for (const item of o.added.counselings) {
      if (matchPupil(item.pupilKey) && !v6Keys.counseling.has(item.key)) reasons.push("counseling_missing_in_v6");
    }
    for (const item of o.added.field_notes) {
      if (matchPupil(item.pupilKey) && !leftFieldNotes.has(item.key)) reasons.push("field_note_missing_in_left");
    }

    if (reasons.length === 0) {
      okCount++;
    } else {
      failures.push({ day: o.day, pupilKey, reason: [...new Set(reasons)].join(",") });
    }
  }

  return {
    ok: okCount,
    total: expectedPupils.size,
    differences,
    v6Opened,
    failures,
  };
}

/** Collects object keys for types tracked by F13 from a store reader. */
export function snapshotTrackedKeys(store: { all(type: string): { key: string; props: Record<string, unknown> }[] }): {
  reminder: Set<string>;
  lesson_note: Set<string>;
  counseling: Set<string>;
  field_note: Set<string>;
} {
  return {
    reminder: new Set(store.all("reminder").map((o) => o.key)),
    lesson_note: new Set(store.all("lesson_note").map((o) => o.key)),
    counseling: new Set(store.all("counseling").map((o) => o.key)),
    field_note: new Set(store.all("field_note").map((o) => o.key)),
  };
}

/** Computes reminders, lesson_notes, counselings and field_notes added after the morning snapshot. */
export function diffTrackedAdded(
  before: ReturnType<typeof snapshotTrackedKeys>,
  afterStore: { all(type: string): { key: string; props: Record<string, unknown> }[] },
): AddedByDay {
  const pupilOf = (props: Record<string, unknown>): string => {
    const s = props["student"] as { native_key?: string } | undefined;
    return typeof s?.native_key === "string" ? s.native_key : "";
  };
  const addedOf = (type: "reminder" | "lesson_note" | "counseling" | "field_note") =>
    afterStore.all(type)
      .filter((o) => !before[type].has(o.key))
      .map((o) => ({ key: o.key, pupilKey: pupilOf(o.props) }));
  return {
    reminders: addedOf("reminder"),
    lesson_notes: addedOf("lesson_note"),
    counselings: addedOf("counseling"),
    field_notes: addedOf("field_note"),
  };
}

/** Copies the replayed SQLite store into `backOut/sqlite`, runs `copy/run.ts back --version-6`, and verifies F13. */
export function runWayBack(o: {
  day: string;
  storeDir: string;
  backOut: string;
  pupilsPath: string;
  records: readonly DayRecordExpected[];
  added: AddedByDay;
}): WayBackResult {
  const copiedStore = join(o.backOut, "sqlite");
  settle(o.storeDir);
  cpSync(o.storeDir, copiedStore, { recursive: true });
  runCopyQuiet(["back", `--out=${o.backOut}`, `--store=${copiedStore}`, `--pupils=${o.pupilsPath}`, "--version-6"]);
  return verifyWayBackDir({
    day: o.day,
    backDir: join(o.backOut, "back"),
    records: o.records,
    added: o.added,
  });
}
