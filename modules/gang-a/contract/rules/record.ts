/** What of the day goes into the record, and which tests its text rests on (R48; R23 of jobs.md). */
import type { ClinicKind, TestLevel } from "../vocabulary.ts";
import { HOMEWORK_GRADES } from "./propose.ts";

/** One form for one word: width, case, spaces and dots differ between his text and the LMS. */
const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s.,·~]/g, "");
const SCORE = /\d+(?:\.\d+)?\s*(?:점|%)|문항\s*정답/;
export interface NamedTest { key: string; daily: boolean; /** Taken on the lesson day, or of unknown day and read in that time. */ of_day: boolean; unmarked: boolean; /** Test, section and unit in words. */ names: readonly string[] }
/** Codes that say nothing: the LMS has "-1" where nobody chose. */
export const codeIsSet = (code: string | undefined): boolean => code !== undefined && code !== "" && code !== "-1";
/**
 * The tests whose score or result this text tells: those must be marked before it goes out. All others stand beside the text and stop
 * nothing. A score that names no test could be that of any, so it counts for each unmarked one of the day.
 */
export function namesResult(r: { texts: readonly string[]; daily_test?: string | undefined }, tests: readonly NamedTest[]): string[] {
  const told = new Set<string>();
  if (codeIsSet(r.daily_test)) for (const t of tests) if (t.daily && t.of_day) told.add(t.key);
  for (const line of r.texts.flatMap((t) => t.normalize("NFKC").split("\n")).filter((l) => SCORE.test(l))) {
    const words = plain(line), named = tests.filter((t) => [...t.names, ...(t.daily ? ["DailyTest", "데일리테스트"] : [])].some((n) => plain(n).length > 1 && words.includes(plain(n))));
    for (const t of named.length ? named : tests.filter((x) => x.unmarked && x.of_day)) told.add(t.key);
  }
  return tests.filter((t) => told.has(t.key)).map((t) => t.key);
}

/** One DailyTest that was given, worked, marked or first read today. */
export interface DailyTest {
  key: string; /** The paper by its number on the LMS, else its key: two readings of one paper count once. */ paper: string;
  /** Empty when the LMS does not say on which day it was worked. */ taken_on: string; marked: boolean;
  /** His own points. */ final_points?: string | undefined; lms_points?: string | undefined;
  /** He marked a written answer of it wrong or blank: the LMS still counts it as right. */ written_wrong: boolean;
  /** Marked on paper only: the share right of so many items. */ on_paper?: { items: number; wrong: number } | undefined;
}
/** `null`: no points that anybody could stand for. */
export function pointsOf(t: DailyTest): number | null {
  if (!t.marked) return null;
  if (t.final_points !== undefined) return Number(t.final_points);
  if (t.lms_points !== undefined) return t.written_wrong ? null : Number(t.lms_points);
  return t.on_paper && t.on_paper.items > 0 ? (100 * (t.on_paper.items - t.on_paper.wrong)) / t.on_paper.items : null;
}
/** An attempt that was handed in on the LMS, and the paper that he marked himself. */
const onLms = (key: string): boolean => key.startsWith("lms:");
const byHim = (key: string): boolean => key.startsWith("own:");
/**
 * Who speaks for one paper (`same`: all its readings), for the code of the daily test and for the points in a line alike: a reading with
 * his final points; else the paper that he marked himself, also when the LMS counts more; else the one attempt of the LMS. Two attempts
 * of the LMS are two tests, and neither speaks for the other. `of`: the readings for which it speaks.
 */
export function speakers<T extends Pick<DailyTest, "key" | "final_points" | "marked" | "written_wrong">>(same: readonly T[]): { speaks: T; of: readonly T[] }[] {
  const attempts = same.filter((t) => onLms(t.key)), own = same.find((t) => byHim(t.key) && t.marked);
  if (attempts.length > 1) return [...attempts, ...(own ? [own] : [])].map((t) => ({ speaks: t, of: [t] }));
  const his = same.find((t) => t.final_points !== undefined) ?? own;
  if (his) return [{ speaks: his, of: same }];
  // A written answer that he marked wrong counts against the attempt, at whichever reading it was noted.
  return [{ speaks: { ...(attempts[0] ?? same[0]!), written_wrong: same.some((t) => t.written_wrong) }, of: same }];
}
/**
 * The code of the daily test: the mean of the points in tens, or "" wherever somebody could still know better, for a wrong number
 * would go to a parent; also where one paper was taken twice, for he knows which counts. `0` says "no DailyTest", so it needs a day
 * of which that is known. `draft`: the tests that the draft's own suggestion names (`sources`), by their key in our store; null while
 * there is no draft.
 */
export function dailyTestCode(_today: string, tests: readonly DailyTest[], draft: readonly string[] | null): string {
  if (draft === null || draft.some((k) => !tests.some((t) => t.key === k))) return "";
  if (tests.some((t) => t.taken_on === "")) return "";
  const each = [...Map.groupBy(tests, (t) => t.paper).values()].flatMap((same) => { const s = speakers(same); return s.length > 1 ? [null] : [pointsOf(s[0]!.speaks)]; });
  if (each.length === 0) return "0";
  if (each.some((p) => p === null)) return "";
  return String(Math.max(0, Math.min(10, Math.round((each as number[]).reduce((a, b) => a + b, 0) / each.length / 10))));
}

/** Marks of today and steps of today, as they stand in the progress. `title`: the book, `unit`: its small unit. */
export type DoneToday =
  | { is: "section"; title: string; unit: string; corrected?: boolean | undefined }
  | { is: "clinic"; title: string; kind: ClinicKind | ""; items: number; corrected?: boolean | undefined }
  | { is: "daily_test"; title: string; unit: string; level?: TestLevel | ""; points: number | null; corrected?: boolean | undefined }
  | { is: "unit_test"; title: string; unit: string; points?: number | null | undefined; corrected?: boolean | undefined }
  | { is: "blank_test"; title: string; unit: string }
  | { is: "corrections"; title: string; unit: string; what: string };
export const CLINIC_LABELS: Readonly<Record<ClinicKind, string>> = { wrong_items: "오답클리닉", similar_items: "유사클리닉", retest: "재시험클리닉" };
const HW_GRADE_CODE: Readonly<Record<string, string>> = Object.fromEntries(HOMEWORK_GRADES.map(([code, label]) => [label, code]));
export const DONE_VERDICTS: ReadonlySet<string> = new Set(["done", "done_no_working", "checked_on_paper"]);
export const isClinicKind = (s: string): s is ClinicKind => s === "wrong_items" || s === "similar_items" || s === "retest";
export const hwGradeCode = (raw: string): string | undefined => (/^[0-5]$/.test(raw) ? raw : HW_GRADE_CODE[raw]);
const LEVEL = { basic: "기본", advanced: "발전" } as const;
const UNIT_TEST_WORD = /단원\s*평가|대단원\s*총괄/;
const joined = (parts: readonly string[], by: string): string => parts.filter((p) => p !== "").join(by);
/**
 * 완료: done. 점: points. 개념백지테스트: blank test on the concept. A test whose points nobody knows stands without a score, one whose
 * level nobody knows without a level. A missing book or title is left out with its comma.
 */
export function progressLine(d: DoneToday): string {
  if (d.is === "corrections") {
    return joined([d.title, joined([d.unit, d.what, "오답풀이 완료"], " ")], ", ");
  }
  const what = d.is === "section" ? [d.unit, "완료"]
    : d.is === "clinic" ? [d.kind ? CLINIC_LABELS[d.kind] : "클리닉", d.items > 0 ? `${d.items}문항` : "", "완료"]
      : d.is === "blank_test" ? [d.unit, "개념백지테스트 완료"]
        : d.is === "unit_test" ? [d.unit, UNIT_TEST_WORD.test(d.unit) ? "" : "단원평가", d.points != null ? `${Math.round(d.points)}점` : "완료"]
          : [d.unit, "DailyTest", d.level ? LEVEL[d.level] : "", d.points === null ? "" : `${Math.round(d.points)}점`];
  const base = joined([d.title, joined(what, " ")], ", ");
  return "corrected" in d && d.corrected ? `${base}, 오답풀이까지 완료` : base;
}
/** `Y` once he pressed anything for the pupil today, `N` from "Not here", else empty: nobody said it. */
export const attendanceCode = (pressed: boolean, not_here: boolean): string => (not_here ? "N" : pressed ? "Y" : "");

export interface DayFacts {
  daily_test: string; /** The grade he pressed; undefined when nothing was checked. */ previous_homework?: string | undefined; first_day: boolean;
  /** The homework he gave, word for word. */ homework?: string | undefined; done: readonly DoneToday[];
  /** The lines the draft of edu-ops writes itself: what stands there already is not told twice. */ draft_progress: readonly string[];
}

/** One row returned by `sql_day_told` (raw SQL strings or coerced numbers). */
export interface DayToldInput {
  what: string;
  key: string;
  unit: string;
  text: string;
  state: string;
  n: number | string;
  copied?: number | undefined;
  title: string;
  book: string;
  level: string;
  unit_title?: string | undefined;
  paper_no?: string | undefined;
  wrong?: string | undefined;
  old?: string | undefined;
  corrected?: string | undefined;
}

/** One row returned by `sql_tests_of_day`. */
export interface DayTestInput {
  key: string;
  kind: string;
  section: string;
  paper_no: string;
  day_known: number;
  ungraded: number;
  points: string;
  lms_points: string;
  marked_wrong: number;
  items: number;
  wrong: number;
  paper_only: number;
}

export interface DayFactsOptions {
  first_day?: boolean | undefined;
  tests?: readonly DayTestInput[] | undefined;
  /** Tests named by the draft's `dailyTestAssessment` suggestion (`sources`), by store key; null while no draft exists. */
  draft_sources?: readonly string[] | null | undefined;
  /** Lines the draft of edu-ops writes itself. */
  draft_progress?: readonly string[] | undefined;
}

export interface DayWorkEntry<R extends DayToldInput = DayToldInput> {
  row: R;
  done: DoneToday;
  rests: string[];
}

export interface DayTestIndex {
  of: (t: DayTestInput) => DailyTest;
  byKey: Map<string, DayTestInput>;
  spokenBy: (t: DayTestInput) => { speaks: DailyTest; of: readonly DailyTest[] };
  points: (t: DayTestInput) => number | null;
}

const levelOf = (r: DayToldInput): TestLevel | "" => (r.level === "basic" || r.level === "advanced" ? r.level : "");
const numOf = (v: number | string): number => (typeof v === "number" ? (Number.isFinite(v) ? v : 0) : v === "" ? 0 : Number(v) || 0);

function testInputFromTold(r: DayToldInput): DayTestInput {
  const isLms = onLms(r.key), isOwn = byHim(r.key);
  const items = numOf(r.n), wrong = r.wrong !== undefined && r.wrong !== "" ? Number(r.wrong) || 0 : 0;
  const ungraded = r.state === "ungraded" || (!isLms && !isOwn && r.state !== "marked") ? 1 : 0;
  return {
    key: r.key,
    kind: r.what === "daily_test" ? "daily_test" : r.what,
    section: r.unit,
    paper_no: r.paper_no ?? "",
    day_known: r.state === "no_day" ? 0 : 1,
    ungraded,
    points: isOwn ? r.text : "",
    lms_points: isLms ? r.text : "",
    marked_wrong: isLms && r.state === "marked" && r.text === "" ? 1 : 0,
    items,
    wrong,
    paper_only: isOwn && r.text === "" && items > 0 && r.wrong !== undefined && r.wrong !== "" ? 1 : 0,
  };
}

/** The tests of the day as the rule of the code reads them, and who speaks for each paper. */
export function testsOfDay(day: string, rows: readonly DayTestInput[]): DayTestIndex {
  const of = (t: DayTestInput): DailyTest => ({
    key: t.key, paper: t.paper_no || t.key, taken_on: t.day_known ? day : "", marked: !t.ungraded,
    final_points: t.points || undefined, lms_points: t.lms_points || undefined, written_wrong: t.marked_wrong === 1,
    on_paper: t.paper_only ? { items: t.items, wrong: t.wrong } : undefined,
  });
  const byKey = new Map(rows.map((t) => [t.key, t]));
  const spoken = new Map<string, { speaks: DailyTest; of: readonly DailyTest[] }>();
  const kindGroup = (k: string): string => (k === "book_unit_test" || k === "lms_unit_test" ? "unit_test" : k);
  for (const same of Map.groupBy(rows, (t) => (t.paper_no ? `${kindGroup(t.kind)}|${t.paper_no}` : t.key)).values())
    for (const s of speakers(same.map(of))) for (const t of s.of) spoken.set(t.key, s);
  /** An unmarked paper of his beside two attempts speaks for itself. */
  const spokenBy = (t: DayTestInput) => spoken.get(t.key) ?? { speaks: of(t), of: [of(t)] };
  /** His points, or null where nobody can stand for any: unmarked, without a day, or marked wrong where the LMS counts it right. */
  const points = (t: DayTestInput): number | null => { const { speaks } = spokenBy(t); return t.day_known && speaks.taken_on !== "" ? pointsOf(speaks) : null; };
  return { of, byKey, spokenBy, points };
}

/**
 * Pure derivation of a day's work, codes, homework and done entries from `sql_day_told` rows (and optional `sql_tests_of_day` rows).
 * Shared by `dayFacts` (terminal notes) and `contract/job/kinds/daily-record.ts` (screen draft) so both never disagree.
 */
export function dayWork<R extends DayToldInput>(rows: readonly R[], day: string, options: DayFactsOptions = {}): {
  facts: DayFacts;
  entries: DayWorkEntry<R>[];
  dailyTests: DailyTest[];
  tests: DayTestIndex;
} {
  const first_day = Boolean(options.first_day);
  const today = rows.filter((r) => (r.copied ?? 0) === 0);
  const testRows: DayTestInput[] = options.tests !== undefined
    ? [...options.tests]
    : today.filter((r) => (r.what === "daily_test" || r.what === "unit_test") && (onLms(r.key) || byHim(r.key))).map(testInputFromTold);
  const tests = testsOfDay(day, testRows);

  const dailyTests: DailyTest[] = [
    ...testRows.filter((t) => t.kind === "daily_test").map(tests.of),
    ...today.filter((r) => r.what === "daily_test" && !tests.byKey.has(r.key)).map((r) => ({
      key: r.key, paper: r.paper_no || r.key, taken_on: day, marked: false, written_wrong: false,
    })),
  ];
  const daily_test = dailyTestCode(day, dailyTests, options.draft_sources ?? null);

  const hwRow = [...today].reverse().find((r) => r.what === "homework" && r.text !== "");
  const homework = hwRow?.text ? dashed(hwRow.text) : undefined;
  const checkRow = [...today].reverse().find((r) => r.what === "check" && r.state !== "excused" && hwGradeCode(r.text) !== undefined);
  const previous_homework = first_day ? undefined : checkRow ? hwGradeCode(checkRow.text) : undefined;

  const doneSectionUnits = new Set(today.filter((r) => r.what === "verdict" && DONE_VERDICTS.has(r.state) && r.unit !== "").map((r) => r.unit));
  const toldByKey = new Map<string, R>();
  for (const r of today) if (r.what === "daily_test" || r.what === "unit_test" || r.what === "clinic") toldByKey.set(r.key, r);
  const allCorrected = (ofKeys: readonly string[], fallback: R): boolean => {
    const check = ofKeys.map((k) => toldByKey.get(k)).filter((x): x is R => x !== undefined);
    const group = check.length > 0 ? check : [fallback];
    const hasCorrected = group.some((x) => x.corrected === "1");
    const hasUnsettled = group.some((x) => x.corrected !== "1" && (Number(x.wrong || 0) > 0 || (tests.byKey.get(x.key)?.wrong ?? 0) > 0));
    return hasCorrected && !hasUnsettled;
  };

  /** "필수예제" (worked examples) stands in every unit of a book, so the line names the unit too, unless the section does. */
  const withUnit = (r: R): string => (r.unit_title && !plain(r.title).includes(plain(r.unit_title)) ? joined([r.unit_title, r.title], " ") : r.title);
  const entries: DayWorkEntry<R>[] = [];
  const seenKey = new Set<string>(), seenPaper = new Set<string>(), spoken = new Set<string>();
  const seenCorrSit = new Set<string>(), seenCorrLine = new Set<string>();
  const paperSeen = (r: R): boolean => {
    const paper = r.paper_no ? `${r.what}|${r.paper_no}` : "";
    if (paper && seenPaper.has(paper)) return true;
    if (paper) seenPaper.add(paper);
    return false;
  };
  // A marked reading speaks for its paper before one that is not.
  const ordered = [...today].sort((a, b) => Number(b.state === "marked") - Number(a.state === "marked"));

  for (const r of ordered) {
    const level = levelOf(r);
    if (r.what === "verdict") {
      if (DONE_VERDICTS.has(r.state)) {
        entries.push({ row: r, done: { is: "section", title: r.book, unit: withUnit(r), ...(r.corrected === "1" ? { corrected: true } : {}) }, rests: [] });
      }
    } else if (r.what === "clinic") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      if (paperSeen(r)) continue;
      if (r.state === "marked") {
        entries.push({
          row: r,
          done: { is: "clinic", title: r.book, kind: isClinicKind(r.text) ? r.text : "", items: numOf(r.n), ...(r.corrected === "1" ? { corrected: true } : {}) },
          rests: [],
        });
      }
    } else if (r.what === "daily_test") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      const t = tests.byKey.get(r.key);
      const by = t ? tests.spokenBy(t) : null;
      if (by) { if (spoken.has(by.speaks.key)) continue; spoken.add(by.speaks.key); }
      else if (paperSeen(r) || ((r.paper_no ?? "") !== "" && testRows.some((x) => x.paper_no === r.paper_no && x.kind === "daily_test"))) continue;
      const own = (by && today.find((x) => x.what === "daily_test" && x.key === by.speaks.key)) || r;
      const speaks = tests.byKey.get(own.key);
      const p = own.state === "marked" && speaks ? tests.points(speaks) : null;
      if (own.state === "marked" && p !== null) {
        const rests = by ? by.of.map((x) => x.key) : [];
        const corrected = allCorrected(rests.length ? rests : [own.key], own);
        entries.push({
          row: own,
          done: { is: "daily_test", title: own.book, unit: own.title, level: levelOf(own) || level, points: p, ...(corrected ? { corrected: true } : {}) },
          rests,
        });
      }
    } else if (r.what === "unit_test") {
      if (seenKey.has(r.key)) continue;
      seenKey.add(r.key);
      const t = tests.byKey.get(r.key);
      const by = t ? tests.spokenBy(t) : null;
      if (by) { if (spoken.has(by.speaks.key)) continue; spoken.add(by.speaks.key); }
      else if (paperSeen(r)) continue;
      const own = (by && today.find((x) => x.what === "unit_test" && x.key === by.speaks.key)) || r;
      const speaks = tests.byKey.get(own.key);
      if (own.state === "marked") {
        const p = speaks ? tests.points(speaks) : null;
        const rests = by ? by.of.map((x) => x.key) : [];
        const corrected = allCorrected(rests.length ? rests : [own.key], own);
        entries.push({
          row: own,
          done: { is: "unit_test", title: own.book, unit: own.title, points: p, ...(corrected ? { corrected: true } : {}) },
          rests,
        });
      }
    } else if (r.what === "step") {
      if (r.text === "blank_test" && r.state === "done") entries.push({ row: r, done: { is: "blank_test", title: r.book, unit: r.title }, rests: [] });
    } else if (r.what === "item" && r.corrected && r.corrected.includes("|")) {
      const cut = r.corrected.indexOf("|");
      const kind = r.corrected.slice(0, cut), sitKey = r.corrected.slice(cut + 1);
      if (seenCorrSit.has(sitKey)) continue;
      seenCorrSit.add(sitKey);
      if (kind === "section" && r.unit !== "" && doneSectionUnits.has(r.unit)) continue;
      const done: DoneToday = kind === "section"
        ? { is: "corrections", title: r.book, unit: withUnit(r), what: "" }
        : kind === "daily_test"
          ? { is: "corrections", title: r.book, unit: r.title, what: joined(["DailyTest", level ? LEVEL[level] : ""], " ") }
          : kind === "unit_test"
            ? { is: "corrections", title: r.book, unit: r.title, what: UNIT_TEST_WORD.test(r.title) ? "" : "단원평가" }
            : { is: "corrections", title: r.book, unit: r.unit !== "" ? withUnit(r) : "", what: isClinicKind(kind) ? CLINIC_LABELS[kind] : "클리닉" };
      const line = progressLine(done);
      if (seenCorrLine.has(line)) continue;
      seenCorrLine.add(line);
      entries.push({ row: r, done, rests: [] });
    }
  }

  return {
    facts: {
      daily_test,
      previous_homework,
      first_day,
      homework,
      done: entries.map((e) => e.done),
      draft_progress: options.draft_progress ?? [],
    },
    entries,
    dailyTests,
    tests,
  };
}

/** One pure function from the rows of `sql_day_told` for a day to its `DayFacts` for `dayNotes`. */
export function dayFacts(rows: readonly DayToldInput[], day: string, options: DayFactsOptions = {}): DayFacts {
  return dayWork(rows, day, options).facts;
}
/**
 * Every line of a text of a record begins with "- " and none is empty: edu-ops refuses the whole record otherwise (`line_prefix_missing`,
 * `blank_line`, dailyrecord-rules.ts). He need not know that rule: the dash is set for him, his words stay as they are. Behind the dash no
 * line of his can be taken for a comment or a head of the notes file.
 */
export const dashed = (text: string): string => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && l !== "-" && l !== "•").map((l) => (l.startsWith("- ") ? l : `- ${l.replace(/^(?:•\s*|-\s*(?=\D))/, "")}`)).join("\n");
/**
 * The notes file of `dailyrecord draft`. `[given] omit` stands always: the draft knows only the clinics that edu-ops itself made and
 * calls each of them done; papers come from our store alone. Attendance is no part of it: the draft needs it for no line, and a press
 * on it must start no new reading.
 */
export function dayNotes(f: DayFacts): string {
  const there = f.draft_progress.map(plain), progress = f.done.map(progressLine).filter((l) => !there.some((t) => t.includes(plain(l))));
  const codes = [["dailyTestAssessment", f.daily_test], ["previousHomeworkAssessment", f.first_day ? "" : f.previous_homework ?? ""]].filter(([, v]) => codeIsSet(v));
  return [
    ...(progress.length ? ["[progress]", dashed(progress.join("\n"))] : []),
    ...(f.homework === undefined ? [] : ["[homework:replace:only]", dashed(f.homework)]),
    ...(codes.length ? ["[codes]", ...codes.map(([k, v]) => `${k} = ${v}`)] : []),
    "[given]", "omit", "",
  ].join("\n");
}
/** A score of the draft on a test he has marked is replaced by his points; without points the line stands without a score. */
export function withHisPoints(line: string, points: number | null): string {
  return points === null ? line.replace(/\s*\d+(?:\.\d+)?\s*점/, "") : line.replace(/\d+(?:\.\d+)?\s*점/, `${Math.round(points)}점`);
}
