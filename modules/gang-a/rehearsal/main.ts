/**
 * CLI entrypoint for the rehearsal (`freeze`, `needs`, `run`, and installer `--part=1 --out=<dir> --effects=off`),
 * store leak checks (F2), whole-store version 7 copy/compare for part 1, owned-store cleanup, and safe fault reporting
 * (JSON line `ok: false` + exit 2, no data text ever printed).
 */
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import dailyRecordJob, { calendarRow, composeRecord, dayToldRow, dueNoticesOf, pastRecordRow, reminderRow, testRow, TEXTS as RECORD_TEXTS } from "../contract/job/kinds/daily-record.ts";
import { ABSENT_LINE } from "../screen/jobs/model/daily-record.ts";
import nextTimeJob from "../contract/job/kinds/next-time.ts";
import { decidedBetween, decidedRows, RECORD_FIELDS, rowOf, type RecordField } from "../contract/job/parts.ts";
import { recordKey, sectionStateKey } from "../contract/keys.ts";
import { addDays, codeIsSet, dashed } from "../contract/rules.ts";
import { V7_PATH } from "../contract/schema/build.ts";
import { Books, type Edition } from "../contract/store/books.ts";
import { ownFields, recordContent } from "../contract/store/content.ts";
import { fromResults, type ItemRow, type Known, type TestRow as ResultsTestRow } from "../contract/store/from-results.ts";
import { HOMEWORK_HOWS, RECORD_OWN } from "../contract/vocabulary.ts";
import { asOf, CLOCKED, derive } from "../copy/derive.ts";
import { below, CopyRefusal, outside } from "../copy/places.ts";
import { listAt, pupilKeys } from "../copy/pupils.ts";
import { sources } from "../copy/run.ts";
import { readCache, readMemory, type Cache } from "../copy/sources.ts";
import { DOMAIN, Engine, InMemory, write, type Target } from "../copy/store.ts";
import { Files } from "../runner/files.ts";
import { startService } from "../service/service.ts";
import { serviceSettings } from "../service/settings.ts";
import { OntStore } from "../service/store.ts";
import { diffTrackedAdded, runCopyQuiet, runWayBack, snapshotTrackedKeys, type DayRecordExpected, type WayBackResult } from "./back-check.ts";
import {
  compareRecords,
  contentLines,
  emptyCode,
  emptyRecord,
  recordFieldsFromGet,
  recordFieldsFromStore,
  type AcceptedDiff,
  type ClinicPrintEntry,
  type CountedField,
  type DayCompareInput,
  type RecordFields,
} from "./compare.ts";
import {
  checkFreeze,
  checkFreezeResolutions,
  checkSecondList,
  joinDecisionsAndResolutions,
  parseDecisionsJsonl,
  parseUnsaidJsonl,
  R_EXAMPLES,
  RehearsalRefusal,
  writeFreeze,
  type Decision,
  type DecisionListKind,
  type UnsaidLine,
} from "./decisions.ts";
import { parseJudgeAnswersJsonl, scoreJudges, type JudgeKey, type JudgeScoreResult } from "./judge.ts";
import { draftProposalA, draftRecordT, replayDayDecisions, sanitizeProposal, type PressResult } from "./presses.ts";
import { assertNoPrivateData, buildMetrics, formatMetrics, pressReportLines, writePrivateReport } from "./report.ts";
import { allowedHowsForLine, asDoneCarryoverLine, recordOffersFromView } from "./through.ts";
import { createDefaultWall, ForbiddenCallError, ledgerDigest, rowsDigest } from "./wall.ts";

export const REHEARSAL_MARK = ".gang-a-rehearsal-store";
const MARK_CONTENT = JSON.stringify({ tool: "gang-a/rehearsal", kind: "scratch" });
const MAX_PLANS_PATH_LEN = 100;
const ALLOWED_VAR_LIB_PLANS = "/var/lib/gang-a/install";

function checkPlansPath(p: string): void {
  if (p.length > MAX_PLANS_PATH_LEN) throw new RehearsalRefusal("plans_dir_too_long");
  if (below(p, "/root")) throw new RehearsalRefusal("plans_dir_under_root");
  if (below(p, "/var/lib") && !below(p, ALLOWED_VAR_LIB_PLANS)) {
    throw new RehearsalRefusal("plans_dir_under_var_lib");
  }
}

function defaultPlansBase(varTmpPath = "/var/tmp"): string {
  if (existsSync(varTmpPath)) return varTmpPath;
  const envTmp = process.env["TMPDIR"]?.trim();
  if (envTmp) {
    const resolved = resolve(envTmp);
    const okPlace =
      !below(resolved, "/root") &&
      (!below(resolved, "/var/lib") || below(resolved, ALLOWED_VAR_LIB_PLANS)) &&
      join(resolved, "ga-p-XXXXXXXX").length <= MAX_PLANS_PATH_LEN;
    if (okPlace && existsSync(resolved)) return resolved;
  }
  return "/tmp";
}

/**
 * Validates `--plans=<dir>` (0700, not below `/root`, <=100 chars, refused below `/var/lib` except `/var/lib/gang-a/install`),
 * or creates a temporary 0700 directory below `/var/tmp` (falling back to `$TMPDIR` or `/tmp` when `/var/tmp` is absent)
 * to be removed at the end (also on throw).
 */
export function resolvePlansDir(
  plansArg: string | undefined,
  opts: { varTmpPath?: string } = {},
): { dir: string; owns: boolean } {
  if (plansArg === undefined || plansArg === "") {
    const base = defaultPlansBase(opts.varTmpPath);
    const dir = mkdtempSync(join(base, "ga-p-"));
    try {
      checkPlansPath(dir);
      chmodSync(dir, 0o700);
      checkPlansPath(realpathSync(dir));
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    return { dir, owns: true };
  }
  const resolved = resolve(plansArg);
  checkPlansPath(resolved);
  const st = lstatSync(resolved, { throwIfNoEntry: false });
  if (st !== undefined) {
    if (st.isSymbolicLink() || !st.isDirectory()) throw new RehearsalRefusal("plans_dir_invalid");
    checkPlansPath(realpathSync(resolved));
    if ((st.mode & 0o077) !== 0) throw new RehearsalRefusal("plans_dir_not_private");
    return { dir: resolved, owns: false };
  }
  mkdirSync(resolved, { recursive: true, mode: 0o700 });
  chmodSync(resolved, 0o700);
  checkPlansPath(realpathSync(resolved));
  return { dir: resolved, owns: false };
}

const decidedHereSchema = z.array(decidedRows.element.extend({ object: z.string().default(""), label: z.string().default("") }));

/**
 * F2 / F1d point 3: puts sittings and answers taken ON `day` (never later, never undated, never from S)
 * from the copied cache into the morning store by `fromResults` (`contract/store/from-results.ts`).
 */
/**
 * Determines the `worker` uid:gid for `Files` ownership so an unprivileged `edu-ops` can read our draft notes.
 * Defaults to `10000:10000` when running as root against the real `edu-ops`; `undefined` for a false one.
 */
export function parseWorker(arg: string | undefined, eduOps: string): { uid: number; gid: number } | undefined {
  if (arg === "none" || arg === "") return undefined;
  if (arg !== undefined) {
    const m = /^(\d+):(\d+)$/.exec(arg.trim());
    if (!m) throw new RehearsalRefusal("worker_invalid");
    return { uid: Number(m[1]), gid: Number(m[2]) };
  }
  const resolved = resolve(eduOps);
  const isReal =
    resolved === "/usr/local/bin/edu-ops" ||
    (basename(resolved) === "edu-ops" && !resolved.toLowerCase().includes("fake"));
  if (process.getuid?.() === 0 && isReal) return { uid: 10000, gid: 10000 };
  return undefined;
}

export interface SavedLine {
  sid: string;
  day: string;
  pupil: string;
  field: CountedField;
  text: string;
}

/**
 * Reads S as the run compares it (F4 of the contract): `attendance`, `dailyTestAssessment`, and text fields from `day`,
 * and `previousHomeworkAssessment` from the lesson before (`prevDay`) when `prevData` holds an observed row there.
 * When the row of the lesson before was not observed, `previousHomeworkAssessment` is NEVER read from the row of `day`
 * (that grade belongs to the lesson after it); it is left empty and flagged in `unknownFields`.
 */
export function savedRecordWithUnknown(
  sData: unknown,
  day: string,
  prevData?: unknown,
  prevDay?: string,
): { record: RecordFields; unknownFields: CountedField[] } {
  const cur = recordFieldsFromGet(sData, day) ?? emptyRecord();
  if (prevData !== undefined && prevDay) {
    const prev = recordFieldsFromGet(prevData, prevDay);
    if (prev !== null) {
      return { record: { ...cur, previousHomeworkAssessment: prev.previousHomeworkAssessment }, unknownFields: [] };
    }
  }
  return { record: { ...cur, previousHomeworkAssessment: "" }, unknownFields: ["previous_homework"] };
}

export function savedRecordOf(sData: unknown, day: string, prevData?: unknown, prevDay?: string): RecordFields {
  return savedRecordWithUnknown(sData, day, prevData, prevDay).record;
}

/** Emits one `{sid, day, pupil, field, text}` entry for every non-empty code and every trimmed line of S. */
export function savedLinesOf(day: string, pupil: string, rec: RecordFields): SavedLine[] {
  const out: SavedLine[] = [];
  const pushCode = (field: CountedField, val: string): void => {
    const v = emptyCode(val);
    if (!v) return;
    out.push({ sid: `s-${day}-${pupil}-${field}-0`, day, pupil, field, text: v });
  };
  const pushLines = (field: CountedField, val: string): void => {
    const lines = contentLines(val);
    for (const [idx, text] of lines.entries()) {
      out.push({ sid: `s-${day}-${pupil}-${field}-${idx}`, day, pupil, field, text });
    }
  };
  pushCode("attendance", rec.attendance);
  pushCode("daily_test", rec.dailyTestAssessment);
  pushCode("previous_homework", rec.previousHomeworkAssessment);
  pushLines("progress", rec.progress);
  pushLines("homework", rec.homework);
  pushLines("memo", rec.lessonMemo);
  return out;
}

const isCodeFieldName = (f: string): boolean => f === "attendance" || f === "daily_test" || f === "previous_homework";

/**
 * F1e point 5: refuses a second list (`saved_line_unnamed`, number only) when any saved line not carried by the first list
 * is neither named by `sid` in the second list nor listed in `unsaid.jsonl` (`{sid, why}`).
 */
export function checkUnnamedSavedLines(
  savedLines: readonly SavedLine[],
  first: readonly Decision[],
  second: readonly Decision[],
  unsaid: readonly UnsaidLine[],
  normalizePupil: (p: string) => string = (p) => p,
): { ok: true } | { ok: false; code: "saved_line_unnamed"; count: number } {
  const firstSids = new Set(first.map((d) => d.sid).filter((x): x is string => Boolean(x)));
  const firstByCode = new Set(
    first.filter((d) => isCodeFieldName(d.field)).map((d) => `${d.day}|${normalizePupil(d.pupil)}|${d.field}`),
  );
  const firstByLine = new Set(
    first.filter((d) => !isCodeFieldName(d.field)).map((d) => `${d.day}|${normalizePupil(d.pupil)}|${d.field}|${d.value.trim()}`),
  );
  const secondSids = new Set(second.map((d) => d.sid).filter((x): x is string => Boolean(x)));
  const unsaidSids = new Set(unsaid.map((u) => u.sid));

  let unnamed = 0;
  for (const s of savedLines) {
    const pNorm = normalizePupil(s.pupil);
    const carriedByFirst =
      firstSids.has(s.sid) ||
      (isCodeFieldName(s.field)
        ? firstByCode.has(`${s.day}|${pNorm}|${s.field}`)
        : firstByLine.has(`${s.day}|${pNorm}|${s.field}|${s.text.trim()}`));
    if (carriedByFirst) continue;
    if (secondSids.has(s.sid) || unsaidSids.has(s.sid)) continue;
    unnamed++;
  }
  return unnamed === 0 ? { ok: true } : { ok: false, code: "saved_line_unnamed", count: unnamed };
}

export function applyDayResultsFromCache(
  eng: Pick<Target, "all" | "fn" | "batch">,
  cache: Cache,
  day: string,
  pupilMap: Readonly<Record<string, string>>,
  nowIso: string,
  booksArg?: Pick<Books, "ofCourse" | "ofPaper">,
): { kept: number; failed: { code: string; failed: string[]; field?: string }[] } {
  const byPupil = new Map<string, Cache["results"]>();
  for (const r of cache.results) {
    if (r.bySection || r.taken !== day || !pupilMap[r.pupil]) continue;
    const arr = byPupil.get(r.pupil) ?? [];
    arr.push(r);
    byPupil.set(r.pupil, arr);
  }
  if (byPupil.size === 0) return { kept: 0, failed: [] };

  let books: Pick<Books, "ofCourse" | "ofPaper"> | null = booksArg ?? null;
  if (!books) {
    try { books = new Books(); } catch { books = null; }
  }
  const studentNames = new Map(eng.all("student").map((s) => [s.key, String(s.props["name"] ?? "")]));
  const objCache = new Map<string, { key: string; revision: string; props: Record<string, unknown> } | null>();
  const unitsCache = new Map<string, ReadonlySet<string>>();
  const lookupAll = (type: string): void => {
    for (const o of eng.all(type)) objCache.set(`${type}:${o.key}`, o);
  };
  lookupAll("book");
  lookupAll("book_edition");
  lookupAll("item_type");
  lookupAll("item");
  lookupAll("sitting");
  lookupAll("section_state");
  const known: Known = {
    find: (type, key) => {
      if (type === "book_unit") {
        const edition = key.split("|", 1)[0]!;
        let set = unitsCache.get(edition);
        if (!set) {
          set = new Set(((eng.fn("sql_book", { edition }) as { key: string }[]) ?? []).map((u) => u.key));
          unitsCache.set(edition, set);
        }
        return set.has(key) ? { key, revision: "", props: {} } : null;
      }
      const id = `${type}:${key}`;
      if (objCache.has(id)) return objCache.get(id)!;
      return null;
    },
    ask: (fn, args) => eng.fn(fn, args),
  };

  const readingNow = nowIso.replace(/\.\d+Z$/, "Z");
  let kept = 0;
  const failed: { code: string; failed: string[]; field?: string }[] = [];
  for (const [lms, dayRes] of [...byPupil.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const studentKey = pupilMap[lms]!;
    const tests: ResultsTestRow[] = dayRes.map((r) => {
      const items: ItemRow[] = cache.answers
        .filter((a) => a.pupil === lms && a.testing === r.testing)
        .map((a) => ({
          ordinal: a.number,
          ...(a.item ? { lectureKey: a.item } : {}),
          ...(a.outer ? { outerLectureKey: a.outer } : {}),
          ...(a.type ? { patNo: a.type } : {}),
          ...(a.typeName ? { patName: a.typeName } : {}),
          ...(a.form ? { type: a.form } : {}),
          difficulty: a.difficulty,
          maxScore: a.points,
          result: a.right ? "O" : "X",
        }));
      return {
        ass_no: r.assNo,
        testing_no: r.testing,
        ...(r.paper ? { paper_no: r.paper } : {}),
        paper_title: r.title,
        taken_date: r.taken,
        score: r.score,
        correct_count: r.correct,
        item_count: r.items,
        wrong_ordinals: r.wrongNumbers,
        items,
      };
    });

    const found = new Map<string, Edition>();
    if (books) {
      for (const c of cache.courses.get(lms) ?? []) {
        const e = books.ofCourse({ courseKey: c.courseKey, name: c.name });
        if (e && !found.has(e.code)) found.set(e.code, e);
      }
      for (const t of tests) {
        const no = String(t.paper_no ?? "").trim();
        if (no !== "" && ![...found.values()].some((e) => e.units.some((u) => u.paper === no))) {
          const e = books.ofPaper(no);
          if (e && !found.has(e.code)) found.set(e.code, e);
        }
      }
    }
    const enrollments = (eng.fn("sql_enrollments", { student: studentKey }) as { from_on?: string }[]) ?? [];
    const daysWithoutGap = enrollments.some((e) => typeof e.from_on === "string" && e.from_on !== "" && e.from_on <= day);
    const name = studentNames.get(studentKey);
    const res = fromResults(
      {
        student: studentKey,
        now: readingNow,
        day,
        ...(name ? { name } : {}),
        tests,
        editions: [...found.values()],
        daysWithoutGap,
      },
      known,
    );
    for (const batch of res.batches) {
      const ans = eng.batch(batch, readingNow);
      if (!ans.ok) {
        failed.push({ code: ans.code, failed: ans.failed, ...(ans.field ? { field: ans.field } : {}) });
        continue;
      }
      if (!ans.again) kept++;
      for (const edit of ans.edits) {
        if (edit.type === "book_unit") {
          unitsCache.delete(edit.key.split("|", 1)[0]!);
        } else {
          objCache.set(`${edit.type}:${edit.key}`, { key: edit.key, revision: edit.revision, props: {} });
        }
      }
    }
  }
  return { kept, failed };
}

/**
 * F4 / F1d point 4: computes A as the screen would show and save after his presses, using `composeRecord`
 * and the sanitized `dailyrecord draft` proposal asked through the wall (without `--out`).
 * Nothing from the saved row (`diff`, `before`, unsourced/row-sourced lines) enters A.
 */
async function composeRecordA(
  store: OntStore,
  wallRun: Parameters<typeof draftProposalA>[0],
  o: { pupil: string; pupilKey: string; day: string; sData: unknown; draftDir: string; files: Files },
): Promise<{ A: RecordFields; askedDraft: boolean; draftErrorA?: string; droppedRowLines: number; recObj: Awaited<ReturnType<OntStore["get"]>> }> {
  const recObj = await store.get("lesson_record", recordKey(o.pupilKey, o.day));
  const enrollments = ((await store.fn("sql_enrollments", { student: o.pupilKey })) as { from_on?: string }[]) ?? [];
  const firstDays = enrollments.map((r) => String(r.from_on ?? "")).filter(Boolean).sort();
  const firstDay = firstDays.length > 0 && firstDays[0] === o.day;
  const dayTold = z.array(dayToldRow).parse((await store.fn("sql_day_told", { student: o.pupilKey, day: o.day })) ?? []);
  const tests = z.array(testRow).parse((await store.fn("sql_tests_of_day", { student: o.pupilKey, day: o.day })) ?? []);
  const reminders = z.array(reminderRow).parse((await store.fn("sql_reminders_due", { students: [o.pupilKey], day: o.day })) ?? []);
  const calendar = z.array(calendarRow).parse((await store.fn("sql_calendar_days", { students: [o.pupilKey], from_on: o.day, until_on: addDays(o.day, 28) })) ?? []);
  const recordsPast = z.array(pastRecordRow).parse((await store.fn("sql_records_past", { student: o.pupilKey, before_day: o.day })) ?? []);
  const decided = decidedHereSchema.parse((await store.fn("sql_decisions_of_day", { student: o.pupilKey, ...decidedBetween(o.day) })) ?? []);

  const input = { student: o.pupilKey, lms: o.pupil, day: o.day, first_day: firstDay };
  const prelim = composeRecord(input, { record: recObj, decided, day_told: dayTold, tests, reminders, calendar, records_past: recordsPast, proposal: null });
  const due = dueNoticesOf(input, reminders, recordsPast);
  const memoryJson = due.length ? JSON.stringify({ lesson_date: o.day, due_notices: due }) : null;

  let proposal: Parameters<typeof composeRecord>[1]["proposal"] = null;
  let askedDraft = false;
  let draftErrorA: string | undefined;
  let droppedRowLines = 0;
  if (o.sData && rowOf(o.sData, o.day).is === "row") {
    const drafted = await draftProposalA(wallRun, {
      pupil: o.pupil,
      day: o.day,
      notes: prelim.notes,
      memoryJson,
      dir: o.draftDir,
      files: o.files,
    });
    if (drafted.ok) {
      askedDraft = true;
      proposal = drafted.proposal;
      droppedRowLines = drafted.droppedRowLines;
    } else {
      draftErrorA = drafted.code;
    }
  }

  const composed = composeRecord(input, { record: recObj, decided, day_told: dayTold, tests, reminders, calendar, records_past: recordsPast, proposal });
  const stored = recordContent(recObj?.props ?? {});
  const own = ownFields(recObj?.props ?? {}).flatMap((n) => RECORD_FIELDS[(RECORD_OWN as readonly string[]).indexOf(n)] ?? []);
  const isHis = (field: RecordField): boolean => own.includes(field);
  const proposalByKey = new Map(composed.proposalLines.map((l) => [l.key, l.text]));

  const c: Record<string, string | undefined> = { ...stored };
  for (const field of RECORD_TEXTS) {
    if (!isHis(field)) c[field] = dashed(proposalByKey.get(field) ?? "");
  }
  for (const field of ["attendance", "previousHomeworkAssessment"] as const) {
    if (!isHis(field)) {
      const val = proposalByKey.get(`code:${field}`);
      if (val && codeIsSet(val)) c[field] = val;
      else delete c[field];
    }
  }
  if (!isHis("dailyTestAssessment")) {
    if (composed.draftSources !== null && composed.dailyTest !== "") c["dailyTestAssessment"] = composed.dailyTest;
    else delete c["dailyTestAssessment"];
  }
  return {
    A: {
      attendance: emptyCode(c["attendance"]),
      dailyTestAssessment: emptyCode(c["dailyTestAssessment"]),
      previousHomeworkAssessment: emptyCode(c["previousHomeworkAssessment"]),
      progress: c["progress"] ?? "",
      homework: c["homework"] ?? "",
      lessonMemo: c["lessonMemo"] ?? "",
    },
    askedDraft,
    ...(draftErrorA !== undefined ? { draftErrorA } : {}),
    droppedRowLines,
    recObj,
  };
}

/**
 * Only deletes a directory below `out` that this tool created (not a symlink, contains our marker file).
 * Else refuses with `store_not_mine`.
 */
export function prepareOwnedDir(out: string, name: string): string {
  if (!/^[a-z0-9-]+$/.test(name)) throw new RehearsalRefusal("store_not_mine");
  const realOut = realpathSync(out);
  const target = join(out, name);
  const st = lstatSync(target, { throwIfNoEntry: false });
  if (st !== undefined) {
    if (st.isSymbolicLink() || !st.isDirectory()) throw new RehearsalRefusal("store_not_mine");
    const realTarget = realpathSync(target);
    if (!realTarget.startsWith(`${realOut}/`)) throw new RehearsalRefusal("store_not_mine");
    const markPath = join(realTarget, REHEARSAL_MARK);
    const markSt = lstatSync(markPath, { throwIfNoEntry: false });
    if (!markSt || markSt.isSymbolicLink() || !markSt.isFile()) throw new RehearsalRefusal("store_not_mine");
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(markPath, "utf8"));
    } catch {
      throw new RehearsalRefusal("store_not_mine");
    }
    const m = parsed as { tool?: unknown; kind?: unknown } | null;
    if (m?.tool !== "gang-a/rehearsal" || m.kind !== "scratch") throw new RehearsalRefusal("store_not_mine");
    rmSync(realTarget, { recursive: true, force: true });
  }
  mkdirSync(target, { recursive: true, mode: 0o700 });
  writeFileSync(join(target, REHEARSAL_MARK), `${MARK_CONTENT}\n`, { mode: 0o600 });
  return target;
}

/** F2: refuses `day_leaks` when the store holds a `lesson_record` on or after `day`, or a `sitting` taken after `day`. */
export function checkStoreLeaks(
  store: { all(type: string): { key: string; props: Record<string, unknown> }[] },
  day: string,
): { ok: true } | { ok: false; code: "day_leaks"; detail: string } {
  for (const r of store.all("lesson_record")) {
    const lessonOn = String(r.props["lesson_on"] ?? "");
    if (lessonOn !== "" && lessonOn >= day) {
      return { ok: false, code: "day_leaks", detail: `lesson_record on ${lessonOn} >= ${day}` };
    }
  }
  for (const s of store.all("sitting")) {
    const takenOn = String(s.props["taken_on"] ?? "");
    if (takenOn !== "" && takenOn > day) {
      return { ok: false, code: "day_leaks", detail: `sitting taken on ${takenOn} > ${day}` };
    }
  }
  return { ok: true };
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => join(dir, n));
}

function stopLine(name: string, code: string, engine = "ont", limit: string | number = "ok"): string {
  return `${JSON.stringify({ name, value: code, limit, ok: false, engine })}\n`;
}

function eduOpsReachable(bin: string): boolean {
  if (!bin.includes("/")) return Bun.which(bin) !== null;
  try {
    accessSync(bin, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function safeLedgerDigest(ledgerDir: string): { ok: true; digest: string | null } | { ok: false; code: string } {
  try {
    return { ok: true, digest: ledgerDigest(ledgerDir) };
  } catch {
    return { ok: false, code: "ledger_unreadable" };
  }
}

function copySettledFile(src: string, dest: string): void {
  const next = `${dest}.new`;
  copyFileSync(src, next);
  const fd = openSync(next, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(next, dest);
  const dirFd = openSync(resolve(dest, ".."), "r");
  try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
}

function parseCopyDifferences(reportPath: string): number | null {
  if (!existsSync(reportPath)) return null;
  const m = /^Differences: (\d+)$/m.exec(readFileSync(reportPath, "utf8"));
  return m ? Number(m[1]) : null;
}

interface ExecuteOpts {
  from: string;
  daysDir: string;
  out: string;
  dPath: string;
  rPath: string;
  d2Path?: string;
  r2Path?: string;
  freezePath?: string;
  freeze2Path?: string;
  rFreezePath?: string;
  r2FreezePath?: string;
  notes: readonly string[];
  /** Explicit days list (`--on`); omitted in installer form so days come from D. */
  on?: string[];
  pupilsPath?: string;
  eduOps?: string;
  workerArg?: string;
  ledgerDir?: string;
  acceptedPath?: string;
  clinicLedgerPath?: string;
  sDir?: string;
  unsaidPath?: string;
  savedPath?: string;
  judgeKeyPath?: string;
  judge1Path?: string;
  judge2Path?: string;
  plansArg?: string;
  /** Installer part 1 builds the whole v7 store, compares it, and leaves a settled `<out>/academy_memory.sqlite`. */
  wholeStore: boolean;
}

/** Shared execution road for both `run` and the installer `--part=1` form. */
async function executeRehearsal(o: ExecuteOpts): Promise<number> {
  const plans = resolvePlansDir(o.plansArg);
  try {
    return await executeRehearsalWithPlans(o, plans.dir);
  } finally {
    if (plans.owns) rmSync(plans.dir, { recursive: true, force: true });
  }
}

async function executeRehearsalWithPlans(o: ExecuteOpts, plansDir: string): Promise<number> {
  const out = outside(o.out);
  const sDir = o.sDir ?? join(out, "s");
  const sFiles = listFiles(sDir);
  const freeze1 = checkFreeze({
    list: "first",
    decisionsPath: o.dPath,
    freezePath: o.freezePath ?? `${o.dPath}.freeze.json`,
    notesPaths: o.notes,
    sFiles,
  });
  if (!freeze1.ok) {
    process.stdout.write(stopLine("freeze", freeze1.code));
    return 1;
  }

  const freezeR1 = checkFreezeResolutions({
    list: "first",
    resolutionsPath: o.rPath,
    freezePath: o.rFreezePath ?? `${o.rPath}.freeze.json`,
    notesPaths: o.notes,
    sFiles,
  });
  if (!freezeR1.ok) {
    process.stdout.write(stopLine("r_freeze", freezeR1.code));
    return 1;
  }

  let secondDecisions: Decision[] = [];
  if (o.d2Path) {
    const freeze2 = checkFreeze({
      list: "second",
      decisionsPath: o.d2Path,
      freezePath: o.freeze2Path ?? `${o.d2Path}.freeze.json`,
      notesPaths: o.notes,
    });
    if (!freeze2.ok) {
      process.stdout.write(stopLine("freeze2", freeze2.code));
      return 1;
    }
    secondDecisions = freeze2.decisions;
  }

  let secondResolutions = [] as typeof freezeR1.resolutions;
  if (o.r2Path) {
    const freezeR2 = checkFreezeResolutions({
      list: "second",
      resolutionsPath: o.r2Path,
      freezePath: o.r2FreezePath ?? `${o.r2Path}.freeze.json`,
      notesPaths: o.notes,
    });
    if (!freezeR2.ok) {
      process.stdout.write(stopLine("r2_freeze", freezeR2.code));
      return 1;
    }
    secondResolutions = freezeR2.resolutions;
  }

  const allDecisionIds = new Set([...freeze1.decisions.map((d) => d.id), ...secondDecisions.map((d) => d.id)]);
  const joined1 = joinDecisionsAndResolutions(freeze1.decisions, freezeR1.resolutions, "first", allDecisionIds);
  if (!joined1.ok) {
    process.stdout.write(stopLine("join", joined1.code));
    return 1;
  }
  const joined2 = joinDecisionsAndResolutions(secondDecisions, secondResolutions, "second", allDecisionIds);
  if (!joined2.ok) {
    process.stdout.write(stopLine("join2", joined2.code));
    return 1;
  }

  const allDecisions = [...freeze1.decisions, ...secondDecisions];
  const days = o.on && o.on.length > 0
    ? o.on
    : [...new Set(allDecisions.map((d) => d.day))].sort();
  if (allDecisions.length === 0 || days.length === 0) {
    process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "ont" })}\n`);
    return 3;
  }

  const eduOps = o.eduOps ?? "/usr/local/bin/edu-ops";
  if (!eduOpsReachable(eduOps)) {
    process.stdout.write(stopLine("edu_ops", "edu_ops_unreachable", "none", "executable"));
    return 2;
  }

  const ledgerDir = o.ledgerDir ?? "/var/lib/academy-gated-writes";
  const beforeLedgerCheck = safeLedgerDigest(ledgerDir);
  if (!beforeLedgerCheck.ok) {
    process.stdout.write(stopLine("ledger", beforeLedgerCheck.code, "none", "readable"));
    return 2;
  }
  const beforeLedger = beforeLedgerCheck.digest;

  const accepted: AcceptedDiff[] = o.acceptedPath && existsSync(o.acceptedPath)
    ? (JSON.parse(readFileSync(o.acceptedPath, "utf8")) as AcceptedDiff[])
    : [];
  const clinicPrints: ClinicPrintEntry[] = o.clinicLedgerPath && existsSync(o.clinicLedgerPath)
    ? (JSON.parse(readFileSync(o.clinicLedgerPath, "utf8")) as ClinicPrintEntry[])
    : [];

  const pupilsPath = o.pupilsPath ?? join(out, "pupils.json");
  let copyDifferences: number | undefined;
  if (o.wholeStore) {
    const wholeOut = prepareOwnedDir(out, "whole-store");
    runCopyQuiet(["make", `--from=${o.from}`, `--days=${o.daysDir}`, `--out=${wholeOut}`, `--pupils=${pupilsPath}`]);
    runCopyQuiet(["compare", `--from=${o.from}`, `--days=${o.daysDir}`, `--out=${wholeOut}`, `--pupils=${pupilsPath}`]);
    const parsedDiffs = parseCopyDifferences(join(wholeOut, "report-sqlite.md"));
    if (parsedDiffs === null) {
      process.stdout.write(stopLine("copy_differences", "copy_report_unreadable", "ont", 0));
      return 2;
    }
    copyDifferences = parsedDiffs;
    const wholeSqliteDir = join(wholeOut, "sqlite");
    const wholeFile = join(wholeSqliteDir, `${DOMAIN}.sqlite`);
    if (!existsSync(wholeFile)) {
      process.stdout.write(stopLine("copy_differences", "store_missing", "ont", 0));
      return 2;
    }
    // Leave one settled file without side files at `<out>/academy_memory.sqlite`.
    const { settle } = await import("../copy/store.ts");
    settle(wholeSqliteDir);
    const destDb = join(out, `${DOMAIN}.sqlite`);
    copySettledFile(wholeFile, destDb);
    if (["-wal", "-shm", "-journal"].some((ext) => existsSync(destDb + ext))) {
      process.stdout.write(stopLine("store", "side_files_left", "ont", "settled"));
      return 2;
    }
  }

  const allPresses = [...joined1.presses, ...joined2.presses];
  const allOutside = [...joined1.outside, ...joined2.outside];
  const allUnresolved = [
    ...joined1.unresolved.map((d) => ({ d, list: "first" as const })),
    ...joined2.unresolved.map((d) => ({ d, list: "second" as const })),
  ];

  const worker = parseWorker(o.workerArg, eduOps);
  const files = new Files(plansDir, join(plansDir, "kept"), worker);
  const wall = createDefaultWall({
    eduOps,
    mark: `rehearsal-${process.pid}`,
    logPath: join(out, "calls.jsonl"),
  });

  // Build every day's store first (and verify zero leaks before any `dailyrecord get` or replay).
  interface DayPrep {
    day: string;
    storeDir: string;
    eng: Engine;
    lookup: ReturnType<typeof studentLookup>;
    pupilMap: Record<string, string>;
    prevDayByPupil: Map<string, string>;
  }
  const dayPreps: DayPrep[] = [];
  const privateTokens: string[] = [];
  for (const day of days) {
    const storeOut = prepareOwnedDir(out, `store-${day}`);
    runCopyQuiet(["make", `--from=${o.from}`, `--days=${o.daysDir}`, `--out=${storeOut}`, `--pupils=${pupilsPath}`, `--as-of=${day}`]);
    const storeDir = join(storeOut, "sqlite");
    const eng = new Engine(storeDir);
    const leak = checkStoreLeaks(eng, day);
    if (!leak.ok) {
      process.stdout.write(stopLine("store", leak.code));
      return 1;
    }
    const lookup = studentLookup(eng.all("student"));
    const pupilMap: Record<string, string> = {};
    for (const s of lookup.list) {
      if (s.lms) { pupilMap[s.lms] = s.key; privateTokens.push(s.lms); }
      if (s.slug) privateTokens.push(s.slug);
      privateTokens.push(s.key);
      if (s.name) privateTokens.push(s.name);
    }
    const prevDayByPupil = new Map<string, string>();
    for (const rec of eng.all("lesson_record")) {
      const pk = refKey(rec.props["student"]);
      const lessonOn = String(rec.props["lesson_on"] ?? "");
      if (!pk || !lessonOn || lessonOn >= day) continue;
      const prev = prevDayByPupil.get(pk);
      if (!prev || lessonOn > prev) prevDayByPupil.set(pk, lessonOn);
    }
    dayPreps.push({ day, storeDir, eng, lookup, pupilMap, prevDayByPupil });
  }

  // Normalize pupil tokens to LMS numbers across all day lookups before checking second-list separation.
  const resolvePupilLms = (p: string): string | undefined => {
    for (const dp of dayPreps) {
      const hit = dp.lookup.resolveWord(p);
      if (hit?.lms) return hit.lms;
    }
    return undefined;
  };
  const normalizePupil = (p: string): string => resolvePupilLms(p) ?? p;
  const sep = checkSecondList(freeze1.decisions, secondDecisions, normalizePupil);
  if (!sep.ok) {
    process.stdout.write(stopLine("second_list", sep.code));
    return 1;
  }

  const lmsSet = new Set([...allPresses.map((p) => p.pupil).filter((p) => p !== "class")]);
  for (const d of allDecisions) {
    const lms = resolvePupilLms(d.pupil);
    if (lms) lmsSet.add(lms);
  }
  const cache = readCache(join(o.from, "edu-ops-cache.sqlite"), [...lmsSet].sort());
  const undated = cache.results.filter((r) => r.taken === null).length;

  // F10: collect every (pupil, day) and (pupil, prevDay) to read ONCE before all days and ONCE after all days.
  const getPairs = new Map<string, { pupil: string; day: string }>();
  const dayPupilsMap = new Map<string, string[]>();
  for (const dp of dayPreps) {
    const ps = new Set<string>();
    for (const p of allPresses) if (p.day === dp.day && p.pupil !== "class") ps.add(p.pupil);
    for (const x of allOutside) if (x.day === dp.day) {
      const lms = dp.lookup.resolveWord(x.pupil)?.lms;
      if (lms) ps.add(lms);
    }
    for (const u of allUnresolved) if (u.d.day === dp.day) {
      const lms = dp.lookup.resolveWord(u.d.pupil)?.lms;
      if (lms) ps.add(lms);
    }
    const sorted = [...ps].sort();
    dayPupilsMap.set(dp.day, sorted);
    for (const pupil of sorted) {
      getPairs.set(`${dp.day}|${pupil}`, { pupil, day: dp.day });
      const pk = dp.pupilMap[pupil];
      const prevDay = pk ? dp.prevDayByPupil.get(pk) : undefined;
      if (prevDay) getPairs.set(`${prevDay}|${pupil}`, { pupil, day: prevDay });
    }
  }

  const sBeforeRows: Record<string, unknown> = {};
  for (const [k, pair] of [...getPairs.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const got = await wall.run("edu-ops", ["dailyrecord", "get", pair.pupil, `--date=${pair.day}`, "--for-write"], 120);
    const parsed = parseGetData(got.stdout, got.exit);
    sBeforeRows[k] = parsed.ok ? parsed.data : { error: parsed.code };
  }

  // F1e point 5: when a second list is present, refuse `saved_line_unnamed` (number only) if any saved line
  // not carried by the first list is neither named by `sid` in the second list nor listed in `unsaid.jsonl`.
  if (o.d2Path) {
    const allSavedLines = dayPreps.flatMap((dp) =>
      (dayPupilsMap.get(dp.day) ?? []).flatMap((pupil) => {
        const pk = dp.pupilMap[pupil];
        const prevDay = pk ? dp.prevDayByPupil.get(pk) : undefined;
        const rec = savedRecordOf(
          sBeforeRows[`${dp.day}|${pupil}`],
          dp.day,
          prevDay ? sBeforeRows[`${prevDay}|${pupil}`] : undefined,
          prevDay,
        );
        return savedLinesOf(dp.day, pupil, rec);
      }),
    );
    const unsaidPath = o.unsaidPath ?? join(dirname(o.d2Path), "unsaid.jsonl");
    const unsaidLines = existsSync(unsaidPath) ? parseUnsaidJsonl(readFileSync(unsaidPath, "utf8")) : [];
    const unnamedCheck = checkUnnamedSavedLines(allSavedLines, freeze1.decisions, secondDecisions, unsaidLines, normalizePupil);
    if (!unnamedCheck.ok) {
      process.stdout.write(stopLine("second_list", unnamedCheck.code, "ont", unnamedCheck.count));
      return 1;
    }
  }

  let judged: JudgeScoreResult | null = null;
  if (o.judgeKeyPath && o.judge1Path && o.judge2Path) {
    const key = JSON.parse(readFileSync(o.judgeKeyPath, "utf8")) as JudgeKey;
    const j1 = parseJudgeAnswersJsonl(readFileSync(o.judge1Path, "utf8"));
    const j2 = parseJudgeAnswersJsonl(readFileSync(o.judge2Path, "utf8"));
    judged = scoreJudges(key, j1, j2);
  }

  const dayInputs: DayCompareInput[] = [];
  const dayResultsLoad: Record<string, { kept: number; failed: { code: string; failed: string[]; field?: string }[]; cacheDayCount: number }> = {};
  const unbuiltJobs = new Set<string>();
  const secondsToDraft: Record<string, number> = {};
  const secondsToView: Record<string, number> = {};
  const allPressLines: PressResult[] = [];
  let draftLinesOfRow = 0;
  let wayBackOk = 0;
  let wayBackTotal = 0;
  const wayBackFailures: { day: string; pupilKey: string; reason: string }[] = [];

  for (const dp of dayPreps) {
    const { day, storeDir, eng, pupilMap } = dp;
    // F2 / F1d point 3: load today's sittings and answers from the copied cache before the first press.
    const now = () => new Date(`${day}T12:00:00Z`);
    const loaded = applyDayResultsFromCache(eng, cache, day, pupilMap, now().toISOString());
    dayResultsLoad[day] = {
      ...loaded,
      cacheDayCount: cache.results.filter((r) => !r.bySection && r.taken === day).length,
    };
    const beforeTracked = snapshotTrackedKeys(eng);
    const stateDir = prepareOwnedDir(out, `service-${day}`);
    const draftsADir = join(plansDir, `drafts-a-${day}`);
    const draftsTDir = join(plansDir, `drafts-t-${day}`);
    mkdirSync(draftsADir, { recursive: true, mode: 0o700 });
    mkdirSync(draftsTDir, { recursive: true, mode: 0o700 });
    const journalPath = join(stateDir, "journal");
    writeFileSync(journalPath, `${JSON.stringify({ at: now().toISOString(), is: "new" })}\n${JSON.stringify({ at: now().toISOString(), is: "restored", since: "", restore: "" })}\n`, { mode: 0o600 });
    const ont = Bun.which("ont") ?? "/usr/local/bin/ont";
    const settings = serviceSettings.parse({
      socket: join(stateDir, "s.sock"),
      ont,
      store: storeDir,
      state: stateDir,
      origin: "https://gang-a.invalid",
      logins: { "teacher@tailnet.invalid": "t-1" },
      effects: "off",
      journal: journalPath,
    });
    const store = new OntStore({ ont: settings.ont, dir: storeDir, timeoutMs: 60_000, now });
    const ops = {
      others: () => Promise.resolve({}),
      ask: async (c: { op: string; input: Record<string, unknown> }) => {
        if (c.op === "dailyrecord.get") {
          const argv = ["dailyrecord", "get", String(c.input["student"]), `--date=${String(c.input["day"])}`, "--for-write"];
          const r = await wall.run("edu-ops", argv, 120);
          try {
            const env = JSON.parse(r.stdout) as { ok: boolean; data?: { records?: { lessonDate?: string; recordStatus?: string }[] }; reasonCode?: string };
            if (!env.ok) return { is: "refused" as const, code: env.reasonCode ?? "read_failed" };
            // Strip S's field contents so nothing from the saved row ever enters A's view (F4).
            const records = (env.data?.records ?? []).map((row) => ({
              lessonDate: row.lessonDate ?? String(c.input["day"]),
              recordStatus: row.recordStatus ?? "observed",
              fields: [],
            }));
            return { is: "ok" as const, data: { records } };
          } catch {
            return { is: "refused" as const, code: "answer_unreadable" };
          }
        }
        if (c.op === "dailyrecord.draft") {
          const workDir = files.dir("svc-draft");
          try {
            const notesSrc = String(c.input["notes"]);
            const notesDst = join(workDir, "notes.txt");
            files.write(notesDst, existsSync(notesSrc) ? readFileSync(notesSrc, "utf8") : "");
            let memDst: string | undefined;
            if (c.input["memory"]) {
              const memSrc = String(c.input["memory"]);
              if (existsSync(memSrc)) {
                memDst = join(workDir, "memory.json");
                files.write(memDst, readFileSync(memSrc, "utf8"));
              }
            }
            const argv = [
              "dailyrecord",
              "draft",
              String(c.input["student"]),
              `--date=${String(c.input["day"])}`,
              `--teacher-notes=${notesDst}`,
              ...(memDst ? [`--memory-due=${memDst}`] : []),
            ];
            const r = await wall.run("edu-ops", argv, 180);
            try {
              const env = JSON.parse(r.stdout) as { ok: boolean; data?: unknown; reasonCode?: string };
              if (!env.ok) return { is: "refused" as const, code: env.reasonCode ?? "read_failed" };
              const { proposal } = sanitizeProposal(env.data);
              return { is: "ok" as const, data: proposal };
            } catch {
              return { is: "refused" as const, code: "answer_unreadable" };
            }
          } finally {
            files.remove(workDir);
          }
        }
        if (c.op === "dailyrecord.check") {
          const workDir = files.dir("svc-check");
          try {
            const fileSrc = String(c.input["file"]);
            const fileDst = join(workDir, "fields.json");
            files.write(fileDst, existsSync(fileSrc) ? readFileSync(fileSrc, "utf8") : "{}");
            const r = await wall.run("edu-ops", ["dailyrecord", "check", `--file=${fileDst}`], 60);
            try {
              const env = JSON.parse(r.stdout) as { ok: boolean; data?: unknown; reasonCode?: string };
              return env.ok ? { is: "ok" as const, data: env.data } : { is: "refused" as const, code: env.reasonCode ?? "read_failed" };
            } catch {
              return { is: "refused" as const, code: "answer_unreadable" };
            }
          } finally {
            files.remove(workDir);
          }
        }
        return { is: "refused" as const, code: "not_allowed_in_rehearsal" };
      },
    };
    const service = await startService(settings, { store, ops, now });
    const recordsForBack: DayRecordExpected[] = [];
    try {
      const dayPresses = allPresses.filter((p) => p.day === day);
      const dayPupilsForFirst = new Set<string>();
      for (const p of dayPupilsMap.get(day) ?? []) {
        const pk = pupilMap[p];
        if (!pk) continue;
        const enrollments = ((await store.fn("sql_enrollments", { student: pk })) as { from_on?: string }[]) ?? [];
        const firstDays = enrollments.map((r) => String(r.from_on ?? "")).filter(Boolean).sort();
        if (firstDays.length > 0 && firstDays[0] === day) dayPupilsForFirst.add(p);
      }
      let maxViewWaitMs = 0;
      const dayStartMs = performance.now();
      const replay = await replayDayDecisions(
        {
          url: service.url,
          socket: settings.socket,
          login: "teacher@tailnet.invalid",
          origin: settings.origin,
          day,
          pupilMap,
          teacher: "t-1",
          now,
          onViewWait: (ms) => {
            if (ms > maxViewWaitMs) maxViewWaitMs = ms;
          },
        },
        dayPresses,
        {
          firstDayFor: (p, onDay) => onDay === day && dayPupilsForFirst.has(p),
          getRevisions: async (keys) => {
            const outRevs: Record<string, string> = {};
            for (const id of keys) {
              const idx = id.indexOf(":");
              const obj = await store.get(id.slice(0, idx), id.slice(idx + 1));
              if (obj) outRevs[id] = obj.revision;
            }
            return outRevs;
          },
          getDaysAhead: async (pupilKey, onDay) =>
            (await store.fn("sql_days_ahead", { student: pupilKey, today: onDay })) as { day: string; what: string }[],
          getSittingItems: async (sitting) =>
            ((await store.fn("sql_answers_of_sitting", { sitting })) as { key: string; result: string; grading: string }[]) ?? [],
        },
      );
      for (const j of replay.unbuiltJobs) unbuiltJobs.add(j);
      secondsToView[day] = Math.round(maxViewWaitMs) / 1000;

      const dayOutsideResults: PressResult[] = allOutside
        .filter((x) => x.day === day)
        .map((x) => ({
          id: x.id,
          day: x.day,
          pupil: dp.lookup.resolveWord(x.pupil)?.lms ?? x.pupil,
          field: x.field,
          kind: "outside",
          unbuilt: false,
          outcome: "outside",
          code: x.why,
          source: x.source,
          after_save: x.after_save,
          list: x.list,
          value: x.why,
        }));

      const dayUnresolvedResults: PressResult[] = allUnresolved
        .filter((u) => u.d.day === day)
        .map((u) => ({
          id: u.d.id,
          day: u.d.day,
          pupil: dp.lookup.resolveWord(u.d.pupil)?.lms ?? u.d.pupil,
          field: u.d.field,
          kind: "not_resolved",
          unbuilt: false,
          outcome: "refused",
          code: "not_resolved",
          source: u.d.source,
          after_save: u.d.after_save,
          list: u.list,
          value: u.d.value,
        }));

      allPressLines.push(...replay.results, ...dayOutsideResults);
      const allDayResults = [...replay.results, ...dayOutsideResults, ...dayUnresolvedResults];
      const dayDecisionsNorm = allDecisions
        .filter((d) => d.day === day)
        .map((d) => ({ ...d, pupil: dp.lookup.resolveWord(d.pupil)?.lms ?? d.pupil }));

      const dayPupils = dayPupilsMap.get(day) ?? [];
      // F1d points 4 & 12: open all records of the day at once with sanitized draft proposals for A.
      const composedAll = await Promise.all(
        dayPupils.map(async (pupil) => {
          const pupilKey = pupilMap[pupil];
          const sData = sBeforeRows[`${day}|${pupil}`];
          if (!pupilKey) {
            return { pupil, pupilKey: undefined, sData, A: emptyRecord(), askedDraft: false, draftErrorA: undefined as string | undefined, droppedRowLines: 0, recObj: null };
          }
          const res = await composeRecordA(store, wall.run, {
            pupil,
            pupilKey,
            day,
            sData,
            draftDir: join(draftsADir, pupil),
            files,
          });
          return { pupil, pupilKey, sData, ...res };
        }),
      );
      secondsToDraft[day] = Math.round(performance.now() - dayStartMs) / 1000;

      for (const entry of composedAll) {
        const { pupil, pupilKey, sData, A, askedDraft, draftErrorA, droppedRowLines, recObj } = entry;
        draftLinesOfRow += droppedRowLines;
        const prevDay = pupilKey ? dp.prevDayByPupil.get(pupilKey) : undefined;
        const { record: S, unknownFields } = savedRecordWithUnknown(
          sData,
          day,
          prevDay ? sBeforeRows[`${prevDay}|${pupil}`] : undefined,
          prevDay,
        );
        if (pupilKey && recObj) {
          const info = dp.lookup.list.find((x) => x.key === pupilKey);
          recordsForBack.push({
            pupilKey,
            word: info?.slug || pupilKey,
            day,
            A: recordFieldsFromStore(recObj.props),
            onLms: recObj.props["state"] === "on_lms",
          });
        }
        // F7: A is built before T is asked.
        const tDraft = await draftRecordT(wall.run, {
          pupil,
          day,
          A,
          dir: join(draftsTDir, pupil),
          files,
        });
        dayInputs.push({
          day,
          pupil,
          A,
          S,
          T: tDraft.ok ? tDraft.fields : emptyRecord(),
          ...(unknownFields.length > 0 ? { unknownSFields: unknownFields } : {}),
          ...(draftErrorA !== undefined ? { draftErrorA } : {}),
          ...(tDraft.ok ? {} : { draftError: tDraft.code }),
          decisions: dayDecisionsNorm.filter((d) => d.pupil === pupil),
          results: allDayResults.filter((r) => r.pupil === pupil),
          typedFields: replay.typedFields.get(pupil),
          askedDraft,
        });
      }
    } finally {
      await service.stop();
    }

    // F13: the way back over a copy of the replayed store.
    const added = diffTrackedAdded(beforeTracked, eng);
    const wbExpectedCount = Math.max(
      1,
      new Set([
        ...recordsForBack.filter((r) => !r.onLms).map((r) => r.pupilKey),
        ...added.reminders.map((x) => x.pupilKey || "(no_pupil)"),
        ...added.lesson_notes.map((x) => x.pupilKey || "(no_pupil)"),
        ...added.counselings.map((x) => x.pupilKey || "(no_pupil)"),
        ...added.field_notes.map((x) => x.pupilKey || "(no_pupil)"),
      ]).size,
    );
    const wb = runWayBackSafely(
      () => {
        const backOut = prepareOwnedDir(out, `back-${day}`);
        return runWayBack({
          day,
          storeDir,
          backOut,
          pupilsPath,
          records: recordsForBack,
          added,
        });
      },
      day,
      wbExpectedCount,
    );
    wayBackOk += wb.ok;
    wayBackTotal += wb.total;
    wayBackFailures.push(...wb.failures);
  }

  // F10 Phase 3 (AFTER): read every (pupil, day) and (pupil, prevDay) again after all days finished.
  const sAfterRows: Record<string, unknown> = {};
  for (const [k, pair] of [...getPairs.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const got = await wall.run("edu-ops", ["dailyrecord", "get", pair.pupil, `--date=${pair.day}`, "--for-write"], 120);
    const parsed = parseGetData(got.stdout, got.exit);
    sAfterRows[k] = parsed.ok ? parsed.data : { error: parsed.code };
  }
  const afterLedgerCheck = safeLedgerDigest(ledgerDir);
  if (!afterLedgerCheck.ok) {
    process.stdout.write(stopLine("ledger", afterLedgerCheck.code, "none", "readable"));
    return 2;
  }
  const changed = (beforeLedger !== afterLedgerCheck.digest ? 1 : 0) + (rowsDigest(sBeforeRows) !== rowsDigest(sAfterRows) ? 1 : 0);

  const comparison = compareRecords({ days: dayInputs, accepted, clinicPrints });
  const presses = pressReportLines(allPressLines);
  const built = buildMetrics({
    comparison,
    undated,
    forbiddenCalls: wall.forbiddenCalls(),
    changed,
    wayBack: { ok: wayBackOk, total: wayBackTotal },
    ...(copyDifferences !== undefined ? { copyDifferences } : {}),
    notResolved: allUnresolved.length,
    draftLinesOfRow,
    secondsToDraft,
    secondsToView,
    presses,
    judged,
    unbuiltJobs: [...unbuiltJobs],
    allDraftAsked: dayInputs.every((d) => d.askedDraft),
    hasData: dayInputs.length > 0 && allDecisions.length > 0,
    engine: "ont",
  });
  const text = formatMetrics(built.metrics);
  assertNoPrivateData(text, privateTokens);
  writePrivateReport(
    resolve(out),
    {
      too_many: comparison.too_many,
      wrong_pupil: comparison.wrong_pupil,
      wrong_pupil_own: comparison.wrong_pupil_own,
      presses,
      comparison,
      dayInputs,
      pupilTokens: [...new Set(privateTokens)],
      dayResultsLoad,
      wayBack: { ok: wayBackOk, total: wayBackTotal, failures: wayBackFailures },
      calls: wall.calls(),
    },
    privateTokens,
  );
  process.stdout.write(text);
  return built.exitCode;
}

function refKey(v: unknown): string {
  return typeof v === "object" && v !== null ? String((v as { native_key?: unknown }).native_key ?? "") : "";
}

interface StudentInfo {
  key: string;
  lms: string;
  slug: string;
  name: string;
}

function studentLookup(students: readonly { key: string; props: Record<string, unknown> }[]): {
  list: StudentInfo[];
  resolveWord: (word: string) => StudentInfo | undefined;
} {
  const list: StudentInfo[] = students.map((s) => ({
    key: s.key,
    lms: String(s.props["student_id"] ?? ""),
    slug: String(s.props["slug"] ?? ""),
    name: String(s.props["name"] ?? ""),
  }));
  const byToken = new Map<string, StudentInfo>();
  for (const s of list) {
    for (const tok of [s.lms, s.slug, s.name, s.key]) {
      const t = tok.trim();
      if (t !== "" && !byToken.has(t)) byToken.set(t, s);
    }
  }
  return { list, resolveWord: (word: string) => byToken.get(word.trim()) };
}

const nextTimeDraftLine = z.object({
  unit: z.string(),
  label: z.string(),
  source: z.string(),
  items: z.number().nullable(),
  whole: z.number().nullable(),
  wrong: z.number().nullable(),
  came: z.array(z.enum(HOMEWORK_HOWS)),
  beside: z.boolean().optional(),
  alone: z.boolean().optional(),
  again: z.boolean().optional(),
});
const nextTimeDraftContent = z.object({
  next_lesson: z.string(),
  due_choices: z.array(z.unknown()),
  lines: z.array(nextTimeDraftLine),
});

/** Runs one day's way-back check; turns any throw into a day failure so comparison and report are still written. */
export function runWayBackSafely(
  fn: () => WayBackResult,
  day: string,
  expectedTotal: number,
): WayBackResult {
  try {
    return fn();
  } catch (e) {
    const code = e instanceof CopyRefusal || e instanceof RehearsalRefusal
      ? e.code
      : sysErrorCodeOf(e) || "way_back_failed";
    return {
      ok: 0,
      total: Math.max(1, expectedTotal),
      differences: -1,
      v6Opened: false,
      failures: [{ day, pupilKey: "(day)", reason: code }],
    };
  }
}

/** Example edits accepted by each job view kind (F1e point 4). */
const EDIT_EXAMPLES: Readonly<Record<string, Record<string, unknown>>> = {
  next_time: { due_on: "2027-01-18", units: ["<unit_key>"], text: "<optional own text only when he said it>" },
  homework_check: { homework: "<homework_key>", grade: "4" },
  marks: { sitting: "<sitting_key>", answers: [{ attempt_item: "<item_key>", result: "right" }], final_points: "90" },
  lesson_steps: { unit: "<unit_key>", step: "blank_test", done: true },
  clinic: { title: "<title>", clinic_kind: "similar_items", occasion: "book_or_lesson", items: ["<item_key>"] },
  daily_record: { lessonMemo: "- <memo>", taken_notices: ["<reminder_key>"], given_back: [] },
};

/**
 * F1b/F1e `needs`: writes, below `--out`, for each day the board after that day's results (never later days, never S),
 * guarded by F2's `day_leaks` check before and after loading day results from the copied cache.
 * Holds whole-book units, open and possible section states, sittings and papers with title/level/score/wrong numbers,
 * open and checked homework, reminders and notices, and edit examples for every view kind.
 */
export function runNeeds(o: { dPath: string; from: string; daysDir: string; on: string; out: string; pupilsPath?: string; books?: Books; onStore?: (store: Target) => void }): number {
  const out = outside(o.out);
  const days = o.on.split(",").map((x) => x.trim()).filter(Boolean);
  if (days.length === 0) throw new RehearsalRefusal("option_missing", "--on");
  if (!existsSync(o.dPath)) throw new RehearsalRefusal("decisions_missing");
  const allD = parseDecisionsJsonl(readFileSync(o.dPath, "utf8"));
  const list = listAt(o.pupilsPath ?? join(out, "pupils.json"));
  const s = sources(o.from, o.daysDir, list, o.books);
  const memoryPath = join(o.from, `${DOMAIN}.sqlite`);
  const cachePath = join(o.from, "edu-ops-cache.sqlite");
  const pupils = pupilKeys(s.memory, list);
  const schema = JSON.parse(readFileSync(V7_PATH, "utf8")) as unknown;
  const allTemplates: string[] = [];

  for (const day of days) {
    const cutMemory = readMemory(memoryPath, new Date(`${day}T00:00:00+09:00`));
    const derived = derive(asOf(s, day, cutMemory), pupils, day);
    const store = new InMemory(schema);
    write(store, derived.steps, CLOCKED, `${day}T00:00:00Z`);
    o.onStore?.(store);

    // F2 leak check before loading day results.
    const leakBefore = checkStoreLeaks(store, day);
    if (!leakBefore.ok) {
      process.stdout.write(stopLine("store", leakBefore.code));
      return 1;
    }

    const lookup = studentLookup(store.all("student"));
    const dayDs = allD.filter((d) => d.day === day);
    const pupilKeysNeeded = new Set<string>();
    const pupilMap: Record<string, string> = {};
    const templateLines: string[] = [];
    for (const d of dayDs) {
      const hit = lookup.resolveWord(d.pupil);
      if (hit) {
        pupilKeysNeeded.add(hit.key);
        if (hit.lms) pupilMap[hit.lms] = hit.key;
      }
      templateLines.push(JSON.stringify({ of: d.id, day: d.day, pupil: hit?.lms ?? "", kind: "", value: null }));
    }

    // Load results taken ON `day` only (never later, never undated, never S).
    if (existsSync(cachePath) && Object.keys(pupilMap).length > 0) {
      const cache = readCache(cachePath, Object.keys(pupilMap).sort());
      applyDayResultsFromCache(store, cache, day, pupilMap, `${day}T12:00:00Z`, o.books);
    }

    // F2 leak check after loading day results.
    const leakAfter = checkStoreLeaks(store, day);
    if (!leakAfter.ok) {
      process.stdout.write(stopLine("store", leakAfter.code));
      return 1;
    }

    const editionsByKey = new Map(store.all("book_edition").map((e) => [e.key, String(e.props["label"] ?? "")]));
    const unitsAll = store.all("book_unit");
    const unitsByKey = new Map(unitsAll.map((u) => [u.key, u]));
    const unitTitle = (k: string): string => {
      const u = unitsByKey.get(k);
      if (!u) return "";
      const p = u.props["level"] === "section" ? unitsByKey.get(refKey(u.props["parent"])) : undefined;
      return [editionsByKey.get(refKey(u.props["edition"])) ?? "", p ? `${String(p.props["printed_no"] ?? "")} ${String(p.props["title"] ?? "")}`.trim() : "", `${String(u.props["printed_no"] ?? "")} ${String(u.props["title"] ?? "")}`.trim()].filter(Boolean).join(" > ");
    };
    const allBooks = store.all("student_book");
    const allSections = store.all("section_state");
    const allHomework = store.all("homework");
    const allPapers = store.all("paper");
    const allSittings = store.all("sitting");
    const allItems = store.all("attempt_item");
    const allReminders = store.all("reminder");

    const boardPupils = [...pupilKeysNeeded].sort().map((pk) => {
      const info = lookup.list.find((x) => x.key === pk)!;
      const books = allBooks
        .filter((b) => refKey(b.props["student"]) === pk && b.props["state"] === "in_use")
        .map((b) => ({
          key: b.key,
          edition: refKey(b.props["edition"]),
          label: editionsByKey.get(refKey(b.props["edition"])) ?? "",
          role: String(b.props["role"] ?? ""),
          at_unit: refKey(b.props["at_unit"]),
        }));
      const editionSet = new Set(books.map((b) => b.edition));
      const units = unitsAll
        .filter((u) => editionSet.has(refKey(u.props["edition"])))
        .map((u) => ({
          key: u.key,
          edition: refKey(u.props["edition"]),
          parent: refKey(u.props["parent"]),
          level: String(u.props["level"] ?? ""),
          printed_no: String(u.props["printed_no"] ?? ""),
          title: String(u.props["title"] ?? ""),
          full_title: unitTitle(u.key),
        }));
      const stateBySec = new Map(
        allSections
          .filter((x) => refKey(x.props["student"]) === pk)
          .map((x) => [refKey(x.props["section"]), x]),
      );
      const openSections = allSections
        .filter((x) => refKey(x.props["student"]) === pk && (x.props["state"] === "open" || x.props["state"] === "assumed"))
        .map((x) => ({
          section_state: x.key,
          section: refKey(x.props["section"]),
          label: unitTitle(refKey(x.props["section"])),
          state: String(x.props["state"] ?? ""),
          since_on: String(x.props["since_on"] ?? ""),
        }));
      const possibleSections = units
        .filter((u) => u.level === "section")
        .map((u) => {
          const existing = stateBySec.get(u.key);
          return {
            section_state: existing?.key ?? sectionStateKey(pk, u.key),
            section: u.key,
            label: u.full_title,
            state: String(existing?.props["state"] ?? ""),
            since_on: String(existing?.props["since_on"] ?? ""),
          };
        });
      const hwAll = allHomework.filter((h) => refKey(h.props["student"]) === pk);
      const mapHw = (h: (typeof hwAll)[number]) => ({
        key: h.key,
        text: String(h.props["text"] ?? ""),
        state: String(h.props["state"] ?? ""),
        given_on: String(h.props["given_on"] ?? ""),
        due_on: String(h.props["due_on"] ?? ""),
        grade: String(h.props["grade"] ?? ""),
        done_percent: h.props["done_percent"] ?? null,
        item_count: h.props["item_count"] ?? null,
      });
      const homework = hwAll.filter((h) => h.props["state"] === "given").map(mapHw);
      const homeworkChecked = hwAll.filter((h) => h.props["state"] === "checked" || h.props["state"] === "excused").map(mapHw);
      const papers = allPapers
        .filter((p) => refKey(p.props["student"]) === pk && (p.props["made_on"] === day || (p.props["state"] !== "marked" && p.props["state"] !== "waived")))
        .map((p) => ({
          key: p.key,
          title: String(p.props["title"] ?? ""),
          level: String(p.props["level"] ?? ""),
          kind: String(p.props["kind"] ?? ""),
          state: String(p.props["state"] ?? ""),
          made_on: String(p.props["made_on"] ?? ""),
          lms_paper_no: String(p.props["lms_paper_no"] ?? ""),
          item_count: Array.isArray(p.props["items"]) ? p.props["items"].length : 0,
        }));
      const sittings = allSittings
        .filter((t) => refKey(t.props["student"]) === pk && String(t.props["taken_on"] ?? "") <= day)
        .map((t) => {
          const sitItems = allItems.filter((i) => refKey(i.props["sitting"]) === t.key);
          const wrongNumbers = sitItems
            .filter((i) => i.props["result"] === "wrong" || i.props["result"] === "blank")
            .map((i) => Number(i.props["number"] ?? 0))
            .filter((n) => n > 0)
            .sort((a, b) => a - b);
          const scoreRaw = t.props["final_points"] ?? t.props["lms_points"] ?? "";
          return {
            key: t.key,
            label: String(t.props["label"] ?? ""),
            title: String(t.props["label"] ?? ""),
            level: String(t.props["level"] ?? ""),
            kind: String(t.props["kind"] ?? ""),
            taken_on: String(t.props["taken_on"] ?? ""),
            section: refKey(t.props["section"]),
            grading: String(t.props["grading"] ?? ""),
            score: scoreRaw === "" ? null : Number(scoreRaw),
            items_total: Number(t.props["items_total"] ?? 0),
            items_wrong: Number(t.props["items_wrong"] ?? 0),
            wrong_numbers: wrongNumbers,
            items: sitItems
              .filter((i) => i.props["state"] === "open" || i.props["state"] === "assumed" || i.props["grading"] === "ungraded" || i.props["result"] === "wrong" || i.props["result"] === "blank")
              .map((i) => ({
                key: i.key,
                number: Number(i.props["number"] ?? 0),
                label: String(i.props["label"] ?? ""),
                result: String(i.props["result"] ?? ""),
                grading: String(i.props["grading"] ?? ""),
                state: String(i.props["state"] ?? ""),
              })),
          };
        });
      const openRems = allReminders.filter((r) => {
        const stu = refKey(r.props["student"]);
        return (stu === pk || stu === "") && String(r.props["status"] ?? "open") === "open";
      });
      const reminders = openRems
        .filter((r) => r.props["kind"] !== "parent_notice")
        .map((r) => ({ key: r.key, text: String(r.props["text"] ?? ""), kind: String(r.props["kind"] ?? ""), due: String(r.props["due"] ?? ""), scope: refKey(r.props["student"]) === "" ? "class" : "student" }));
      const notices = openRems
        .filter((r) => r.props["kind"] === "parent_notice")
        .map((r) => ({ key: r.key, text: String(r.props["text"] ?? ""), kind: "parent_notice", due: String(r.props["due"] ?? ""), scope: refKey(r.props["student"]) === "" ? "class" : "student" }));

      // F1h rule 5: compute what `next_time` offers (with every reachable `how`) before any press, directly from the store.
      const ntInput = { student: pk, day };
      const ntFacts: Record<string, unknown> = {};
      for (const read of nextTimeJob.reads(ntInput, "", {})) {
        if (read.from === "store") {
          const args = typeof read.args === "function" ? read.args(ntFacts) : read.args;
          ntFacts[read.name] = store.fn(read.fn, args) ?? [];
        } else if (read.from === "object") {
          ntFacts[read.name] = store.store.get(read.type, read.key) ?? null;
        } else if (read.from === "object_of") {
          const key = read.key(ntFacts);
          ntFacts[read.name] = key ? (store.store.get(read.type, key) ?? null) : null;
        }
      }
      const ntDraft = nextTimeJob.derive(ntInput, ntFacts as never, {});
      const ntContent = nextTimeDraftContent.parse(ntDraft.content);
      const nextTimeParts = ntContent.lines.map((l) => ({
        key: l.unit,
        label: l.label,
        source: l.source,
        items: l.items,
        whole: l.whole,
        wrong: l.wrong,
        came: l.came,
        allowed_hows: allowedHowsForLine(l),
        ...(l.beside ? { beside: true } : {}),
        ...(l.alone ? { alone: true } : {}),
        ...(l.again ? { again: true } : {}),
      }));

      // F1h rule 5, F1i point 3: compute what `daily_record` offers BEFORE any press (proposal: null — never reads saved row S!).
      const enrollmentRows = ((store.fn("sql_enrollments", { student: pk }) as { from_on?: string }[]) ?? []);
      const firstDays = enrollmentRows.map((r) => String(r.from_on ?? "")).filter(Boolean).sort();
      const firstDay = firstDays.length > 0 && firstDays[0] === day;
      const dayToldRows = z.array(dayToldRow).parse(store.fn("sql_day_told", { student: pk, day }) ?? []);
      const testRows = z.array(testRow).parse(store.fn("sql_tests_of_day", { student: pk, day }) ?? []);
      const dueRemRows = z.array(reminderRow).parse(store.fn("sql_reminders_due", { students: [pk], day }) ?? []);
      const calRows = z.array(calendarRow).parse(store.fn("sql_calendar_days", { students: [pk], from_on: day, until_on: addDays(day, 28) }) ?? []);
      const pastRecRows = z.array(pastRecordRow).parse(store.fn("sql_records_past", { student: pk, before_day: day }) ?? []);
      const decidedRowsBefore = decidedHereSchema.parse(store.fn("sql_decisions_of_day", { student: pk, ...decidedBetween(day) }) ?? []);
      const drInput = { student: pk, lms: info.lms, day, first_day: firstDay };
      const drFacts = { record: null, decided: decidedRowsBefore, day_told: dayToldRows, tests: testRows, reminders: dueRemRows, calendar: calRows, records_past: pastRecRows, proposal: null };
      const composedBefore = composeRecord(drInput, drFacts);
      const drDraft = dailyRecordJob.derive(drInput, drFacts, {});
      const drView = dailyRecordJob.view(drDraft, "pc");
      const drContent = z.record(z.string(), z.unknown()).parse(drDraft.content);
      const pageOffers = recordOffersFromView(
        { job: "daily_record", view: drView, digest: "", base: "", content: drContent, recipient: drDraft.recipient },
        { pupilKey: pk, day },
      );
      const recordOffers = {
        notices: composedBefore.notices.map((n) => ({ key: n.key, text: n.text })),
        carryover: composedBefore.carryover.map((c) => ({ key: c.key, text: c.text, as_done_text: asDoneCarryoverLine(c.text) })),
        clinics: composedBefore.unmarkedClinics.map((c) => ({ key: c.key, text: c.text, field: "homework" })),
        maybe_told: composedBefore.maybeTold.map((m) => ({ key: m.key, text: m.text, field: "progress" })),
        absent_line: ABSENT_LINE,
        endings: pageOffers.endings,
        fixes: pageOffers.fixes,
      };

      return {
        key: info.key,
        lms: info.lms,
        slug: info.slug,
        name: info.name,
        books,
        units,
        open_sections: openSections,
        possible_sections: possibleSections,
        homework,
        homework_checked: homeworkChecked,
        papers,
        sittings,
        reminders,
        notices,
        next_time_next_lesson: ntContent.next_lesson,
        next_time_due_choices: ntContent.due_choices,
        next_time_parts: nextTimeParts,
        record_offers: recordOffers,
      };
    });

    const calendarDays = z.array(calendarRow).parse(
      store.fn("sql_calendar_days", { students: [...pupilKeysNeeded].sort(), from_on: day, until_on: addDays(day, 28) }) ?? [],
    );
    const classNoticesOpen = allReminders
      .filter((r) => refKey(r.props["student"]) === "" && r.props["kind"] === "parent_notice" && String(r.props["status"] ?? "open") === "open")
      .map((r) => ({ key: r.key, text: String(r.props["text"] ?? ""), due: String(r.props["due"] ?? ""), until_on: String(r.props["until_on"] ?? "") }));

    writeFileSync(
      join(out, `board-${day}.json`),
      `${JSON.stringify({ day, edit_examples: EDIT_EXAMPLES, r_examples: R_EXAMPLES, calendar_days: calendarDays, class_notices: classNoticesOpen, pupils: boardPupils }, null, 2)}\n`,
      { mode: 0o600 },
    );
    writeFileSync(join(out, `r-${day}.template.jsonl`), templateLines.length ? `${templateLines.join("\n")}\n` : "", { mode: 0o600 });
    allTemplates.push(...templateLines);
    process.stdout.write(`${JSON.stringify({ name: `needs.${day}`, value: boardPupils.length, limit: null, ok: true, engine: "memory", denominator: dayDs.length })}\n`);
  }
  writeFileSync(join(out, "r.template.jsonl"), allTemplates.length ? `${allTemplates.join("\n")}\n` : "", { mode: 0o600 });
  return 0;
}

/**
 * F1e point 5 `saved`: writes S as the run compares it into `<out>/saved.jsonl`
 * (`{sid, day, pupil, field, text}`), reading `previousHomeworkAssessment` from the lesson before (`prevDay`).
 */
export async function runSaved(o: {
  from: string;
  daysDir: string;
  on: string;
  out: string;
  pupilsPath?: string;
  dPath?: string;
  eduOps?: string;
  workerArg?: string;
}): Promise<number> {
  const out = outside(o.out);
  const days = o.on.split(",").map((x) => x.trim()).filter(Boolean);
  if (days.length === 0) throw new RehearsalRefusal("option_missing", "--on");
  const eduOps = o.eduOps ?? "/usr/local/bin/edu-ops";
  if (!eduOpsReachable(eduOps)) {
    process.stdout.write(stopLine("edu_ops", "edu_ops_unreachable", "none", "executable"));
    return 2;
  }
  const pupilsPath = o.pupilsPath ?? join(out, "pupils.json");
  const filterD = o.dPath && existsSync(o.dPath) ? parseDecisionsJsonl(readFileSync(o.dPath, "utf8")) : null;
  const wall = createDefaultWall({ eduOps, mark: `rehearsal-saved-${process.pid}`, logPath: join(out, "calls-saved.jsonl") });
  const lines: SavedLine[] = [];

  for (const day of days) {
    const storeOut = prepareOwnedDir(out, `saved-store-${day}`);
    runCopyQuiet(["make", `--from=${o.from}`, `--days=${o.daysDir}`, `--out=${storeOut}`, `--pupils=${pupilsPath}`, `--as-of=${day}`]);
    const eng = new Engine(join(storeOut, "sqlite"));
    const lookup = studentLookup(eng.all("student"));
    const prevDayByPupil = new Map<string, string>();
    for (const rec of eng.all("lesson_record")) {
      const pk = refKey(rec.props["student"]);
      const lessonOn = String(rec.props["lesson_on"] ?? "");
      if (!pk || !lessonOn || lessonOn >= day) continue;
      const prev = prevDayByPupil.get(pk);
      if (!prev || lessonOn > prev) prevDayByPupil.set(pk, lessonOn);
    }
    const pupilList = filterD
      ? [...new Set(filterD.filter((d) => d.day === day).map((d) => lookup.resolveWord(d.pupil)?.lms).filter((x): x is string => Boolean(x)))].sort()
      : lookup.list.map((x) => x.lms).filter(Boolean).sort();

    for (const pupil of pupilList) {
      const pk = lookup.resolveWord(pupil)?.key;
      const prevDay = pk ? prevDayByPupil.get(pk) : undefined;
      const gotDay = await wall.run("edu-ops", ["dailyrecord", "get", pupil, `--date=${day}`, "--for-write"], 120);
      const dayParsed = parseGetData(gotDay.stdout, gotDay.exit);
      let prevData: unknown;
      if (prevDay) {
        const gotPrev = await wall.run("edu-ops", ["dailyrecord", "get", pupil, `--date=${prevDay}`, "--for-write"], 120);
        const prevParsed = parseGetData(gotPrev.stdout, gotPrev.exit);
        if (prevParsed.ok) prevData = prevParsed.data;
      }
      const rec = savedRecordOf(dayParsed.ok ? dayParsed.data : null, day, prevData, prevDay);
      lines.push(...savedLinesOf(day, pupil, rec));
    }
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  writeFileSync(join(out, "saved.jsonl"), lines.length ? `${lines.map((l) => JSON.stringify(l)).join("\n")}\n` : "", { mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ name: "saved", value: lines.length, limit: null, ok: true, engine: "ont" })}\n`);
  return 0;
}

function parseGetData(stdout: string, exit: number | null): { ok: true; data: unknown } | { ok: false; code: string } {
  if (exit !== 0) return { ok: false, code: "get_failed" };
  try {
    const env = JSON.parse(stdout) as { ok?: unknown; data?: unknown };
    if (env.ok !== true) return { ok: false, code: "get_refused" };
    return { ok: true, data: env.data };
  } catch {
    return { ok: false, code: "get_unreadable" };
  }
}

export async function main(
  argv: string[],
  deps: { runEffects?: (o: { out: string }) => Promise<number> } = {},
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      d: { type: "string" },
      d2: { type: "string" },
      r: { type: "string" },
      r2: { type: "string" },
      freeze: { type: "string" },
      freeze2: { type: "string" },
      "r-freeze": { type: "string" },
      "r2-freeze": { type: "string" },
      notes: { type: "string", multiple: true },
      from: { type: "string" },
      days: { type: "string" },
      out: { type: "string" },
      on: { type: "string" },
      pupils: { type: "string" },
      "edu-ops": { type: "string" },
      worker: { type: "string" },
      ledger: { type: "string" },
      accepted: { type: "string" },
      "clinic-ledger": { type: "string" },
      "s-dir": { type: "string" },
      unsaid: { type: "string" },
      saved: { type: "string" },
      "judge-key": { type: "string" },
      judge1: { type: "string" },
      judge2: { type: "string" },
      plans: { type: "string" },
      list: { type: "string" },
      part: { type: "string" },
      effects: { type: "string" },
    },
  });

  const verb = positionals[0] ?? "";
  if (verb === "freeze") {
    const hasD = Boolean(values.d);
    const hasR = Boolean(values.r);
    if (hasD === hasR || !values.notes?.length || !values.out) {
      process.stderr.write("usage: main.ts freeze (--d=<file> | --r=<file>) --notes=<file|dir> --out=<freeze.json> [--list=first|second]\n");
      return 2;
    }
    const list: DecisionListKind = values.list === "second" ? "second" : "first";
    const manifest = writeFreeze({
      list,
      target: hasR ? "r" : "d",
      decisionsPath: (hasR ? values.r : values.d)!,
      notesPaths: values.notes,
      outPath: values.out,
    });
    process.stdout.write(`${JSON.stringify({ name: "freeze", value: manifest.count, limit: null, ok: true, engine: "none" })}\n`);
    return 0;
  }

  if (verb === "saved") {
    if (!values.from || !values.days || !values.on || !values.out) {
      process.stderr.write("usage: main.ts saved --from=<dir> --days=<dir> --on=<day[,day]> --out=<dir> [--d=<file>] [--edu-ops=<bin>]\n");
      return 2;
    }
    return await runSaved({
      from: values.from,
      daysDir: values.days,
      on: values.on,
      out: values.out,
      ...(values.pupils ? { pupilsPath: values.pupils } : {}),
      ...(values.d ? { dPath: values.d } : {}),
      ...(values["edu-ops"] ? { eduOps: values["edu-ops"] } : {}),
      ...(values.worker !== undefined ? { workerArg: values.worker } : {}),
    });
  }

  if (verb === "needs") {
    if (!values.d || !values.from || !values.days || !values.on || !values.out) {
      process.stderr.write("usage: main.ts needs --d=<file> --from=<dir> --days=<dir> --on=<day[,day]> --out=<dir>\n");
      return 2;
    }
    return runNeeds({
      dPath: values.d,
      from: values.from,
      daysDir: values.days,
      on: values.on,
      out: values.out,
      ...(values.pupils ? { pupilsPath: values.pupils } : {}),
    });
  }

  // Guard --part and --effects before dispatching (part 2 runs invented effects only; effects=on with part 1 is refused).
  if (values.part === "2") {
    if (values.effects !== "on") {
      const code = values.effects === "off" ? "effects_off_refused" : "effects_invalid";
      process.stdout.write(stopLine("part", code, "none", "on"));
      return 2;
    }
    if (
      values.from !== undefined ||
      values.days !== undefined ||
      values.pupils !== undefined ||
      values["edu-ops"] !== undefined
    ) {
      process.stdout.write(stopLine("part", "part_2_is_invented", "none", "invented"));
      return 2;
    }
    if (verb !== "") {
      process.stdout.write(stopLine("part", "part_2_unexpected_verb", "none", "none"));
      return 2;
    }
    if (!values.out) {
      process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "none" })}\n`);
      return 3;
    }
    const runPart2 = deps.runEffects ?? (await import("./effects.ts")).runEffects;
    return await runPart2({ out: values.out });
  }
  if (values.part !== undefined && values.part !== "1") {
    process.stdout.write(stopLine("part", "part_invalid", "none", "1"));
    return 2;
  }
  if (values.part === "1" && values.effects === "on") {
    process.stdout.write(stopLine("effects", "effects_on_refused", "none", "off"));
    return 2;
  }
  if (values.effects !== undefined && values.effects !== "off" && values.effects !== "on") {
    process.stdout.write(stopLine("effects", "effects_invalid", "none", "off"));
    return 2;
  }

  // Validate --plans early (before running copy/lists checks) so bad paths always fail fast with exit 2.
  if (values.plans !== undefined) resolvePlansDir(values.plans);

  // Installer form: `main.ts --part=1 --out=<dir> --effects=off [--from=<out>/from --days=<out>/from/days --pupils=<out>/pupils.json]`
  if (verb === "" && values.part === "1") {
    if (!values.out) {
      process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "none" })}\n`);
      return 3;
    }
    const out = outside(values.out);
    const listsDir = join(out, "lists");
    if (!existsSync(listsDir) || !statSync(listsDir).isDirectory()) {
      process.stdout.write(stopLine("lists", "missing", "none", "present"));
      return 3;
    }
    const d1Path = join(listsDir, "d1.jsonl");
    const r1Path = join(listsDir, "r1.jsonl");
    const notesDir = join(listsDir, "notes");
    if (!existsSync(d1Path) || !existsSync(r1Path) || !existsSync(notesDir) || !statSync(notesDir).isDirectory()) {
      process.stdout.write(stopLine("lists", "incomplete", "none", "present"));
      return 3;
    }
    const d2Path = join(listsDir, "d2.jsonl");
    const r2Path = join(listsDir, "r2.jsonl");
    const from = values.from ?? join(out, "from");
    const daysDir = values.days ?? join(from, "days");
    const pupilsPath = values.pupils ?? join(out, "pupils.json");
    if (!existsSync(from) || !existsSync(daysDir)) {
      process.stdout.write(stopLine("sources", "missing", "none", "present"));
      return 3;
    }
    return await executeRehearsal({
      from,
      daysDir,
      out,
      dPath: d1Path,
      rPath: r1Path,
      ...(existsSync(d2Path) ? { d2Path } : {}),
      ...(existsSync(r2Path) ? { r2Path } : {}),
      notes: [notesDir],
      pupilsPath,
      ...(values["edu-ops"] ? { eduOps: values["edu-ops"] } : {}),
      ...(values.worker !== undefined ? { workerArg: values.worker } : {}),
      ...(values.ledger ? { ledgerDir: values.ledger } : {}),
      ...(values.accepted ? { acceptedPath: values.accepted } : {}),
      ...(values["clinic-ledger"] ? { clinicLedgerPath: values["clinic-ledger"] } : {}),
      ...(values["s-dir"] ? { sDir: values["s-dir"] } : {}),
      ...(values.unsaid ? { unsaidPath: values.unsaid } : {}),
      ...(values.saved ? { savedPath: values.saved } : {}),
      ...(values["judge-key"] ? { judgeKeyPath: values["judge-key"] } : {}),
      ...(values.judge1 ? { judge1Path: values.judge1 } : {}),
      ...(values.judge2 ? { judge2Path: values.judge2 } : {}),
      ...(values.plans !== undefined ? { plansArg: values.plans } : {}),
      wholeStore: true,
    });
  }

  if (verb !== "run") {
    process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "none" })}\n`);
    return 3;
  }

  if (!values.from || !values.days || !values.out || !values.d || !values.r || !values.notes?.length || !values.on) {
    process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "none" })}\n`);
    return 3;
  }

  const days = values.on.split(",").map((x) => x.trim()).filter(Boolean);
  if (days.length === 0) {
    process.stdout.write(`${JSON.stringify({ name: "verdict", value: "not_run", limit: "ready", ok: false, engine: "none" })}\n`);
    return 3;
  }

  return await executeRehearsal({
    from: values.from,
    daysDir: values.days,
    out: values.out,
    dPath: values.d,
    rPath: values.r,
    ...(values.d2 ? { d2Path: values.d2 } : {}),
    ...(values.r2 ? { r2Path: values.r2 } : {}),
    ...(values.freeze ? { freezePath: values.freeze } : {}),
    ...(values.freeze2 ? { freeze2Path: values.freeze2 } : {}),
    ...(values["r-freeze"] ? { rFreezePath: values["r-freeze"] } : {}),
    ...(values["r2-freeze"] ? { r2FreezePath: values["r2-freeze"] } : {}),
    notes: values.notes,
    on: days,
    ...(values.pupils ? { pupilsPath: values.pupils } : {}),
    ...(values["edu-ops"] ? { eduOps: values["edu-ops"] } : {}),
    ...(values.worker !== undefined ? { workerArg: values.worker } : {}),
    ...(values.ledger ? { ledgerDir: values.ledger } : {}),
    ...(values.accepted ? { acceptedPath: values.accepted } : {}),
    ...(values["clinic-ledger"] ? { clinicLedgerPath: values["clinic-ledger"] } : {}),
    ...(values["s-dir"] ? { sDir: values["s-dir"] } : {}),
    ...(values.unsaid ? { unsaidPath: values.unsaid } : {}),
    ...(values.saved ? { savedPath: values.saved } : {}),
    ...(values["judge-key"] ? { judgeKeyPath: values["judge-key"] } : {}),
    ...(values.judge1 ? { judge1Path: values.judge1 } : {}),
    ...(values.judge2 ? { judge2Path: values.judge2 } : {}),
    ...(values.plans !== undefined ? { plansArg: values.plans } : {}),
    wholeStore: false,
  });
}

function outArgOf(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--out=")) return a.slice("--out=".length) || undefined;
    if (a === "--out" && i + 1 < argv.length) return argv[i + 1] || undefined;
  }
  return undefined;
}

function sysErrorCodeOf(e: unknown): string {
  const code = e instanceof Error ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? code : "";
}

/** Formats any thrown error as code and place only, never data text (matches `copy/run.ts` `faultOf`). */
export function faultOf(e: unknown): string {
  if (e instanceof RehearsalRefusal) return e.message;
  if (e instanceof CopyRefusal) return e.code;
  if (e instanceof ForbiddenCallError) return e.code;
  const { name, stack } = (e instanceof Error ? e : {}) as { name?: string; stack?: string };
  const at = /\/(rehearsal|copy|contract|service|runner)\/((?:[\w-]+\/)*[\w-]+\.ts:\d+)/.exec(
    (stack ?? "").split("\n").filter((l) => /^\s*at /.test(l)).join("\n"),
  );
  const safeName = typeof name === "string" && /^\w+$/.test(name) ? name : "";
  const safeCode = sysErrorCodeOf(e);
  return `rehearsal_broken: ${[safeName, safeCode].filter(Boolean).join(" ") || "unknown"} at ${at ? `${at[1]}/${at[2]}` : "a place not known"}`;
}

/** Reports a caught refusal or unexpected fault safely, writing `<out>/fault.txt` (0600) on `CopyRefusal`, `RehearsalRefusal`, and `rehearsal_broken`. */
export function reportFault(e: unknown, argv: readonly string[]): 2 {
  const isKnown = e instanceof RehearsalRefusal || e instanceof CopyRefusal || e instanceof ForbiddenCallError;
  const sysCode = isKnown ? "" : sysErrorCodeOf(e);
  const code = e instanceof RehearsalRefusal ? e.code
    : e instanceof CopyRefusal ? e.code
      : e instanceof ForbiddenCallError ? e.code
        : sysCode ? `rehearsal_broken:${sysCode}` : "rehearsal_broken";
  const detail = faultOf(e);
  if (!isKnown || e instanceof CopyRefusal || e instanceof RehearsalRefusal) {
    const outArg = outArgOf(argv);
    if (outArg) {
      try {
        const outDir = resolve(outArg);
        mkdirSync(outDir, { recursive: true, mode: 0o700 });
        const faultText = e instanceof CopyRefusal || e instanceof RehearsalRefusal ? e.message : detail;
        writeFileSync(join(outDir, "fault.txt"), `${faultText}\n`, { mode: 0o600 });
      } catch {
        // do not mask the original fault
      }
    }
  }
  process.stdout.write(stopLine("fault", code, "none"));
  process.stderr.write(`${detail}\n`);
  return 2;
}

/** The command as a process: exits 2 on any refusal or fault, emitting a safe JSON line on stdout and no data text. */
export async function asProcess(argv: string[]): Promise<never> {
  try {
    process.exit(await main(argv));
  } catch (e) {
    process.exit(reportFault(e, argv));
  }
}

if (import.meta.main) await asProcess(process.argv.slice(2));
