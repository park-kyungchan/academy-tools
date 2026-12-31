/**
 * What comes next in the book, and the homework until the next lesson (specs/gang-a/jobs.md, R18 to R21).
 * Uses `homework_amount@2` from `contract/rules/propose.ts`. Nothing leaves the house; the record reads it from the store.
 */
import { z } from "zod";
import { CLOSED_DAY, NEXT_LESSON, PUPILS, TODAY } from "../../invented/class.ts";
import { boardRow, bookUnit, type BookUnit, type ViewBlock } from "../../messages/api.ts";
import { addDays, amountBy, checkOn, freeDays, homeworkInputFrom, homeworkSteps, howFromPast, howsBy, howText, inOrder, isUnit, isUnitTest, lineAbout, homeworkLine, partsIn, type LineRead, partsOf, readLine, ruleId, ruleSettings, TEXT_LIMIT, textWidth, tokenOf, tornOf, withHomeworkResults, type HomeworkFacts, type HomeworkPartOf, type HomeworkReason, type PastHomework, type WorkLine } from "../../rules.ts";
import { CLINIC_KINDS, CORRECTIONS, HOMEWORK_HOWS, HOMEWORK_ON, isFinished, type HomeworkHow, type Verdict } from "../../vocabulary.ts";
import { job, type Fixture, type PressOf } from "../kind.ts";
import { main, objectOf, show, text } from "../parts.ts";
import { speaksOf as speaks, unnamed as withoutBook } from "../speaks-of.ts";

const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const unitRef = z.union([z.string(), z.looseObject({ native_key: z.string() })]);
const input = z.object({
  student: z.string().min(1),
  day: z.string().regex(dayRe),
  /** Optional key of today's homework object so its `units` can be read whole (contract/job/kind.ts `from: "object"` takes a static key). */
  homework: z.string().min(1).optional(),
});
const sectionStateRow = z.object({
  section: z.string(), parent: z.string(), position: z.number().int(), state: z.string(), since_on: z.string(), items: z.string(), copied: z.number().int(), reopened: z.number().int().default(0),
});
const pastRow = z.object({
  key: z.string(), given_on: z.string(), due_on: z.string(), text: z.string(), item_count: z.number().int(), free_days: z.number().int(),
  done_percent: z.number().int(), copied: z.number().int(), absent_reason: z.string(), units: z.string(), not_done: z.string().default("[]"), parts: z.string().default("[]"), seen: z.string().default("[]"), blind: z.number().int().default(0), grade: z.string().default(""),
});
const homeworkResultRow = z.object({
  homework: z.string(), given_on: z.string(), due_on: z.string(), text: z.string(), item_count: z.number().int(), free_days: z.number().int(),
  units: z.string(), parts: z.string().default("[]"), copied: z.number().int(), seen: z.string().default("[]"),
  source: z.string(), grade: z.string(), from_day: z.string(), next_day: z.string(), cause: z.string(), done_percent: z.string(), state: z.string(),
});
/** The tests of answers that stand in no section, for their names. */
const sourceRow = z.looseObject({ sitting: z.string(), label: z.string() });
const paperRow = z.looseObject({ key: z.string(), title: z.string(), kind: z.string(), state: z.string(), item_count: z.string(), made_on: z.string() });
const examRow = z.object({ key: z.string(), title: z.string(), state: z.string(), made_on: z.string(), item_count: z.number().int() });
const partRow = z.object({ line: z.number().int(), on: z.enum(HOMEWORK_ON), key: z.string(), how: z.enum(HOMEWORK_HOWS) });
const dayAheadRow = z.object({ day: z.string(), what: z.string() });
const calendarRow = z.object({ key: z.string(), revision: z.string(), day: z.string(), kind: z.string(), label: z.string(), student: z.string() });
const todayToldRow = z.looseObject({ what: z.string(), key: z.string(), unit: z.string(), text: z.string(), state: z.string(), n: z.string(), copied: z.number().int() });
const homeworkObject = objectOf({
  student: unitRef.optional(),
  decision: unitRef.optional(),
  given_on: z.string(),
  due_on: z.string(),
  text: z.string(),
  units: z.array(unitRef),
  /** How each line is to be done; an older homework says nothing of it. */
  parts: z.array(partRow).optional(),
  /** Left out: part of the amount is unknown, and `item_count_known` is the sum of the rest. */
  item_count: z.number().int().optional(),
  item_count_known: z.number().int().optional(),
  free_days: z.number().int().optional(),
  state: z.string(),
});

const facts = z.object({
  board: z.array(boardRow),
  today_told: z.array(todayToldRow),
  today_hw: homeworkObject.default(null),
  book: z.array(bookUnit),
  book_extra: z.array(bookUnit).default([]),
  /** A third and a fourth book in use: a pupil may work in the last of them. */
  book_third: z.array(bookUnit).default([]),
  book_fourth: z.array(bookUnit).default([]),
  /** The title of each book, as his records name it; the board has only the long label of the edition. */
  titles: z.array(z.object({ edition: z.string(), title: z.string() })).default([]),
  sections: z.array(sectionStateRow),
  past: z.array(pastRow),
  hw_results: z.array(homeworkResultRow).default([]),
  /** The rule as the store has it: its setting (Q13 of loop.md), or that it was stopped. */
  rules: z.array(z.looseObject({ key: z.string(), version: z.string(), state: z.string() })).default([]),
  days: z.array(dayAheadRow),
  calendar: z.array(calendarRow),
  sources: z.array(sourceRow).default([]),
  papers: z.array(paperRow).default([]),
  exams: z.array(examRow).default([]),
});
const edits = z.object({
  due_on: z.string().regex(dayRe).optional(),
  /** Keys of units, and `sitting:<key>` or `paper:<key>` for what stands in no book. */
  units: z.array(z.string().max(220)).max(200).optional(),
  /** How a chosen line is to be done, by the same names; the others keep the way they came with. */
  how: z.record(z.string().max(220), z.array(z.enum(HOMEWORK_HOWS)).min(1).max(4)).optional(),
  next_unit: z.string().max(200).optional(),
  text: z.string().max(4000).optional(),
  correction: z.enum(CORRECTIONS).optional(),
});

type Input = z.infer<typeof input>;
type Facts = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;
type BoardRowLite = z.infer<typeof boardRow>;

export interface NextTimeLine {
  /** The key of a unit; `sitting:<key>` or `paper:<key>` for what stands in no book. */
  unit: string;
  label: string;
  small: string;
  /** The amount when it is done as `how` says; null: nobody knows. */
  items: number | null;
  /** `open`: a test whose wrong answers are open. `paper`: chosen or given, and not marked. `preview`: the next small unit. */
  source: "open" | "next" | "existing" | "paper" | "preview";
  /** All its items, and those of them that are still wrong. */
  whole: number | null;
  wrong: number | null;
  how: HomeworkHow[];
  /** The same before he turned it. */
  came: HomeworkHow[];
  /** It is no section on the way: a test, a paper, or a whole small unit. */
  beside?: true;
  /** The unit test of a chapter: it is chosen alone, and is no stop on the way. */
  alone?: true;
  /** It was homework before and was not done. */
  again?: true;
  /** Left out of the last proposal by the teacher (Q4 of loop.md): shown pale, not chosen. */
  left_out_last?: true;
  evenings: number | null;
  book_label?: string;
}
export interface NextTimeOrderRow {
  key: string;
  label: string;
  small_title: string;
  state: string;
  items: number | null;
  present: boolean;
  before_present: boolean;
}
export interface NextTimePast {
  key: string;
  given_on: string;
  due_on: string;
  /** What is known of it; with `unknown_items` there was more. */
  item_count: number;
  unknown_items: boolean;
  free_days: number;
  done_percent: number;
  excused: boolean;
  absent_reason: string;
  copied: number;
}
export interface NextTimeDay {
  day: string;
  weekday: string;
  what: "lesson" | "closed" | "ordinary";
  kind: string;
  label: string;
  scope: "class" | "all" | "student";
  key: string;
  revision: string;
}
export interface NextTimeDueChoice {
  day: string;
  weekday: string;
  what: "lesson" | "ordinary";
  free_days: number;
  no_free_day: boolean;
  is_next: boolean;
}
export interface NextTimeExisting {
  key: string;
  revision: string;
  decision: string;
  due_on: string;
  text: string;
  /** What is known of it; with `unknown_items` there is more. */
  item_count: number;
  unknown_items: boolean;
  state: string;
  copied: number;
  units: string[];
  /** Tests and papers of it that stand in no book. */
  extra: string[];
  parts: HomeworkPartOf[];
  units_known: boolean;
}
export interface NextTimeProposal {
  /** `<name>@<version>`, with the setting he works by. */
  rule: string;
  units: string[];
  item_count?: number;
  days: number;
  reason: HomeworkReason;
  pale: string[];
  facts: HomeworkFacts;
  after_excuse?: "same" | "more";
}
export interface NextTimeContent {
  given_on: string;
  due_on: string;
  next_lesson: string;
  free_days: number | null;
  text: string;
  units: string[];
  /** Chosen tests and papers that stand in no book. */
  extra: string[];
  /** Units he left out of the last proposal (Q4 of loop.md), shown pale and not chosen. */
  pale: string[];
  /** How each chosen line is to be done. */
  hows: Record<string, HomeworkHow[]>;
  /** The same as it is kept, by the lines of the text. */
  parts: HomeworkPartOf[];
  item_count: number;
  unknown_items: boolean;
  text_custom: boolean;
  text_unparsed: boolean;
  student_book: string;
  book_label: string;
  /** As the lines name it; "" where they do not (`speaks-of.ts`). */
  main_book: string;
  book_revision: string;
  at_unit: string;
  book_error?: "book_not_in_use" | "unit_of_other_book";
  pace: number | null;
  lines: NextTimeLine[];
  order: NextTimeOrderRow[];
  past: NextTimePast[];
  days: NextTimeDay[];
  due_choices: NextTimeDueChoice[];
  existing: NextTimeExisting | null;
  proposal: NextTimeProposal | null;
  correction?: (typeof CORRECTIONS)[number];
}

const WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const weekdayOf = (d: string): string => WEEKDAY_NAMES[new Date(Date.parse(`${d}T00:00:00Z`)).getUTCDay()] ?? "";
const SKIP_STATES = new Set(["done", "done_no_working", "checked_on_paper", "waived"]);
const MAX_NEXT_LINES = 12;
const PACE_MIN_HOMEWORKS = 3;
const DUE_HEAD_RE = /^(\s*-?\s*)\d{4}-\d{2}-\d{2}(까지.*)/;
const DUE_HEAD_EXTRACT_RE = /^\s*-?\s*\d{4}-\d{2}-\d{2}까지\s*[:,]?\s*(.*)$/;
const DUE_ORDINARY_DAYS = 14;

/** Rewrites the date in the first line of homework text while keeping every other line verbatim. */
export function rewriteDueLine(value: string, dueOn: string): string {
  if (!dueOn) return value;
  const lines = value.split("\n");
  const first = lines[0] ?? "";
  if (DUE_HEAD_RE.test(first)) {
    lines[0] = first.replace(DUE_HEAD_RE, `$1${dueOn}$2`);
    return lines.join("\n");
  }
  return value.trim() === "" ? "" : [`- ${dueOn}까지`, ...lines].join("\n");
}

/** Formats one homework line with its label, how it is to be done and an optional item count (never printing 0 for unknown). */
export const textLineOf = homeworkLine;

/** Word-for-word match between a homework text line and a unit label (optionally followed by how it is to be done and by `<n>문항`). */
export const lineMatchesUnit = (rawLine: string, label: string): boolean => lineAbout(rawLine, label) !== null;

const explicitItemsInLine = (rawLine: string): number | null => {
  const trimmed = rawLine.trim();
  const found = [...trimmed.matchAll(/(\d+)\s*문항/g)];
  if (found.length !== 1 || /남은|나머지/.test(trimmed)) return null;
  const n = Number(found[0]?.[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const refKey = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string") {
    return (v as { native_key: string }).native_key;
  }
  return "";
};

const booksFromBoard = (rows: readonly { part: string; key: string; revision: string; about: string; label: string; state: string; kind: string; text: string }[]) => {
  const books = rows.filter((r) => r.part === "book" && r.state === "in_use");
  const mainBook = books.find((b) => b.kind === "main") ?? books[0];
  const others = books.filter((b) => b.key !== mainBook?.key);
  return { mainBook, others };
};
const booksFromFacts = (f: Readonly<Record<string, unknown>>) => {
  const rows = Array.isArray(f["board"])
    ? (f["board"] as { part: string; key: string; revision: string; about: string; label: string; state: string; kind: string; text: string }[])
    : [];
  return booksFromBoard(rows);
};
const parseUnitKeys = (json: string | undefined): string[] => {
  try {
    const raw = JSON.parse(json || "[]") as unknown[];
    return raw.map(refKey).filter((k) => k !== "");
  } catch {
    return [];
  }
};
/** Same rule as `homeworkAmount` (`contract/rules/propose.ts`): requires at least 3 checked homeworks >= 80% done; below that returns null. */
const paceOf = (past: readonly PastHomework[]): number | null => {
  const his = past.filter((h) => h.copied === 0 && h.item_count >= 0);
  const good = his.filter((h) => (h.done_percent ?? 0) >= 80).slice(0, 5);
  if (good.length < PACE_MIN_HOMEWORKS) return null;
  const items = good.reduce((n, h) => n + h.item_count, 0);
  const days = Math.max(1, good.reduce((n, h) => n + h.free_days, 0));
  return items / days;
};
const eveningsFor = (items: number | null, pace: number | null): number | null =>
  items !== null && pace !== null && pace > 0 ? Math.round((items / pace) * 10) / 10 : null;

const unitLabelOf = (u: BookUnit, byKey: ReadonlyMap<string, BookUnit>): string => {
  let parent = u.parent ? byKey.get(u.parent) : undefined;
  // The book prints the unit test under the last small unit, and it is about the whole chapter.
  if (u.level === "section" && isUnitTest(u.title)) while (parent?.parent && byKey.has(parent.parent)) parent = byKey.get(parent.parent);
  return parent && parent.title !== u.title ? `${parent.title}, ${u.title}` : u.title;
};

const isClosedFrom = (d: string, ahead: Facts["days"], calendar: Facts["calendar"], student: string): boolean => {
  const aheadRow = ahead.find((x) => x.day === d);
  if (aheadRow) return aheadRow.what === "closed";
  const own = calendar.find((c) => c.day === d && c.student === student);
  if (own) return own.kind === "closed";
  const all = calendar.find((c) => c.day === d && c.student === "");
  return all?.kind === "closed";
};

const buildDaysWindow = (today: string, until: string, ahead: Facts["days"], calendar: Facts["calendar"], student: string): NextTimeDay[] => {
  const maxDay = addDays(today, 28);
  const end = until && until > today ? (until < maxDay ? until : maxDay) : "";
  if (!end) return [];
  const out: NextTimeDay[] = [];
  for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) {
    const aheadRow = ahead.find((x) => x.day === d);
    const ownCal = calendar.find((c) => c.day === d && c.student === student);
    const allCal = calendar.find((c) => c.day === d && c.student === "");
    const cal = ownCal ?? allCal;
    // Only a day that `sql_days_ahead` calls a lesson is a lesson; a day without a row is an ordinary day.
    const what: NextTimeDay["what"] = aheadRow
      ? (aheadRow.what === "closed" ? "closed" : "lesson")
      : cal?.kind === "closed"
        ? "closed"
        : "ordinary";
    out.push({
      day: d,
      weekday: weekdayOf(d),
      what,
      kind: cal?.kind ?? (what === "closed" ? "closed" : "as_usual"),
      label: cal?.label ?? "",
      scope: ownCal ? "student" : allCal ? "all" : "class",
      key: cal?.key ?? `${d}|all`,
      revision: cal?.revision ?? "",
    });
  }
  return out;
};

const buildDueChoices = (today: string, nextLesson: string, dueOn: string, ahead: Facts["days"], calendar: Facts["calendar"], student: string): NextTimeDueChoice[] => {
  const seen = new Set<string>();
  const out: NextTimeDueChoice[] = [];
  const push = (d: string, what: "lesson" | "ordinary", isNext: boolean): void => {
    if (!d || d <= today || seen.has(d)) return;
    seen.add(d);
    const free = Math.max(0, freeDays(ahead, today, d));
    out.push({ day: d, weekday: weekdayOf(d), what, free_days: free, no_free_day: free <= 0, is_next: isNext });
  };
  // 1. Next lesson is ALWAYS first, whatever was chosen before.
  if (nextLesson && nextLesson > today) push(nextLesson, "lesson", true);
  // 2. Remaining lesson days from `sql_days_ahead`.
  for (const row of ahead) {
    if (row.what === "lesson" && row.day > today && row.day !== nextLesson) push(row.day, "lesson", false);
  }
  // 3. Ordinary days behind the lessons (never closed days).
  const maxDay = addDays(today, DUE_ORDINARY_DAYS);
  for (let d = addDays(today, 1); d <= maxDay; d = addDays(d, 1)) {
    if (seen.has(d)) continue;
    if (isClosedFrom(d, ahead, calendar, student)) continue;
    const aheadRow = ahead.find((x) => x.day === d);
    if (aheadRow) continue;
    push(d, "ordinary", false);
  }
  if (dueOn && dueOn > today && dueOn <= addDays(today, 28) && !seen.has(dueOn) && !isClosedFrom(dueOn, ahead, calendar, student)) {
    const aheadRow = ahead.find((x) => x.day === dueOn);
    push(dueOn, aheadRow?.what === "lesson" ? "lesson" : "ordinary", dueOn === nextLesson);
  }
  return out;
};

/** An amount in the plain view: with an unknown part only what it is at least, and never 0. */
const amountText = (n: number, unknown: boolean): string => (!unknown ? String(n) : n === 0 ? "-" : `>= ${n}`);

const totalLabelKey = (itemCount: number, unknownItems: boolean, textUnparsed: boolean): { word: string; n?: number } => {
  if (unknownItems && textUnparsed && itemCount === 0) return { word: "next_time.items_unknown" };
  if (unknownItems && itemCount === 0) return { word: "next_time.items_unknown" };
  if (unknownItems) return { word: "next_time.at_least_n", n: itemCount };
  return { word: "next_time.items_n", n: itemCount };
};

const sampleBoard: BoardRowLite[] = [
  { part: "pupil", student: PUPILS.vega.key, key: PUPILS.vega.key, revision: "r1", about: "", label: PUPILS.vega.name, state: "active", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "" },
  { part: "book", student: PUPILS.vega.key, key: `${PUPILS.vega.key}|ZZ01`, revision: "r1", about: "ZZ01", label: "Orrery 1-1", state: "in_use", kind: "main", day: "2026-09-07", n: 0, text: "ZZ01|12", early: 0, copied: 0, was: "" },
];
const sampleBook: BookUnit[] = [
  { key: "ZZ01|10", parent: "", level: "large", title: "Whole numbers", printed_no: "1", position: 1, page: 0, paper_no: "" },
  { key: "ZZ01|11", parent: "ZZ01|10", level: "small", title: "Prime factors", printed_no: "1", position: 2, page: 0, paper_no: "" },
  { key: "ZZ01|11|1", parent: "ZZ01|11", level: "section", title: "Step 1", printed_no: "1", position: 3, page: 0, paper_no: "" },
  { key: "ZZ01|11|2", parent: "ZZ01|11", level: "section", title: "Step 2", printed_no: "2", position: 4, page: 0, paper_no: "" },
  { key: "ZZ01|12", parent: "ZZ01|10", level: "small", title: "Common divisors", printed_no: "2", position: 5, page: 0, paper_no: "" },
  { key: "ZZ01|12|1", parent: "ZZ01|12", level: "section", title: "Step 1", printed_no: "1", position: 6, page: 0, paper_no: "" },
  { key: "ZZ01|12|2", parent: "ZZ01|12", level: "section", title: "Step 2", printed_no: "2", position: 7, page: 0, paper_no: "" },
];
const sampleFacts: Facts = {
  board: sampleBoard,
  today_told: [],
  today_hw: null,
  book: sampleBook,
  book_extra: [],
  book_third: [],
  book_fourth: [],
  titles: [],
  sections: [
    { section: "ZZ01|11|1", parent: "ZZ01|11", position: 3, state: "done", since_on: "2026-12-21", items: "8", copied: 0, reopened: 0 },
    { section: "ZZ01|11|2", parent: "ZZ01|11", position: 4, state: "done", since_on: "2026-12-28", items: "10", copied: 0, reopened: 0 },
    { section: "ZZ01|12|1", parent: "ZZ01|12", position: 6, state: "open", since_on: "2027-01-04", items: "8", copied: 0, reopened: 0 },
    { section: "ZZ01|12|2", parent: "ZZ01|12", position: 7, state: "", since_on: "", items: "10", copied: 0, reopened: 0 },
  ],
  past: [
    { key: "h-s1", given_on: "2026-12-23", due_on: "2026-12-28", text: "- 2026-12-28까지\n- Prime factors, Step 1 8문항", item_count: 8, free_days: 4, done_percent: 100, copied: 0, absent_reason: "", units: "[]", not_done: "[]", parts: "[]", seen: "[]", blind: 0, grade: "" },
    { key: "h-s2", given_on: "2026-12-28", due_on: "2026-12-30", text: "- 2026-12-30까지\n- Prime factors, Step 2 10문항", item_count: 10, free_days: 1, done_percent: 90, copied: 0, absent_reason: "", units: "[]", not_done: "[]", parts: "[]", seen: "[]", blind: 0, grade: "" },
    { key: "h-s3", given_on: "2026-12-30", due_on: "2027-01-04", text: "- 2027-01-04까지\n- Common divisors, Step 1 8문항", item_count: 8, free_days: 4, done_percent: 100, copied: 0, absent_reason: "", units: "[]", not_done: "[]", parts: "[]", seen: "[]", blind: 0, grade: "" },
  ],
  hw_results: [],
  rules: [],
  days: [
    { day: CLOSED_DAY, what: "closed" },
    { day: NEXT_LESSON, what: "lesson" },
    { day: "2027-01-20", what: "lesson" },
  ],
  calendar: [{ key: `${CLOSED_DAY}|all`, revision: "r1", day: CLOSED_DAY, kind: "closed", label: "Closed", student: "" }],
  sources: [],
  papers: [],
  exams: [],
};
/** Open answers of a test whose place in no book is known; the key of an answer begins with that of its test. */
const homeless = (r: { part: string; about: string; state: string }): boolean => r.part === "item" && r.about === "" && r.state !== "ungraded";
const sittingOf = (answer: string): string => answer.slice(0, answer.lastIndexOf("|"));
const baseInput: Input = { student: PUPILS.vega.key, day: TODAY };
const baseFixture: Fixture<Input, Facts, Edits> = { input: baseInput, facts: sampleFacts, edits: {}, stops: [], ends: "kept" };

export default job<Input, Facts, Edits, NextTimeContent>({
  id: "next_time",
  input,
  facts,
  edits,
  reads: (i) => [
    { name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: addDays(i.day, -30) } },
    { name: "today_told", from: "store", fn: "sql_day_told", args: { student: i.student, day: i.day } },
    { name: "today_hw", from: "object", type: "homework", key: i.homework ?? "" },
    { name: "book", from: "store", fn: "sql_book", args: (f) => ({ edition: booksFromFacts(f).mainBook?.about ?? "" }) },
    { name: "book_extra", from: "store", fn: "sql_book", args: (f) => ({ edition: booksFromFacts(f).others[0]?.about ?? "" }) },
    { name: "book_third", from: "store", fn: "sql_book", args: (f) => ({ edition: booksFromFacts(f).others[1]?.about ?? "" }) },
    { name: "book_fourth", from: "store", fn: "sql_book", args: (f) => ({ edition: booksFromFacts(f).others[2]?.about ?? "" }) },
    { name: "titles", from: "store", fn: "sql_pupil_books", args: { student: i.student } },
    { name: "sections", from: "store", fn: "sql_section_states", args: (f) => ({ student: i.student, edition: booksFromFacts(f).mainBook?.about ?? "" }) },
    { name: "past", from: "store", fn: "sql_homework_past", args: { student: i.student } },
    { name: "hw_results", from: "store", fn: "sql_homework_results", args: { student: i.student } },
    { name: "rules", from: "store", fn: "sql_rules", args: {} },
    { name: "days", from: "store", fn: "sql_days_ahead", args: { student: i.student, today: i.day } },
    { name: "calendar", from: "store", fn: "sql_calendar_days", args: { students: [i.student], from_on: i.day, until_on: addDays(i.day, 28) } },
    // Only the names of such tests are wanted, so nothing is asked where there is none.
    { name: "sources", from: "store", fn: "sql_clinic_sources", args: (f) => ({ student: Array.isArray(f["board"]) && (f["board"] as BoardRowLite[]).some(homeless) ? i.student : "" }) },
    { name: "papers", from: "store", fn: "sql_papers_open", args: { students: [i.student] } },
    { name: "exams", from: "store", fn: "sql_exams_of_pupil", args: { student: i.student } },
  ],
  derive: (i, f, e) => {
    const { mainBook: bookRow, others: extraBooks } = booksFromBoard(f.board);
    // "가우스 5-1-2" as in the progress of the record; the label of the edition only where two books in use have one title, or none is known.
    const titleOf = new Map(f.titles.map((t) => [t.edition, t.title])), inUse = f.board.filter((r) => r.part === "book" && r.state === "in_use").map((r) => titleOf.get(r.about) ?? "");
    const nameOfBook = (b: { about: string; label: string } | undefined): string => { const title = b ? titleOf.get(b.about) ?? "" : ""; return title !== "" && inUse.filter((x) => x === title).length === 1 ? title : b?.label ?? ""; };
    const mainBook = nameOfBook(bookRow), unnamed = (label: string): string | null => withoutBook(label, mainBook), speaksOf = (raw: string, label: string): LineRead | null => speaks(raw, label, mainBook);
    const atUnit = bookRow?.text ?? "";
    const mainUnitByKey = new Map(f.book.map((u) => [u.key, u]));
    const extraUnitByKey = new Map([...f.book_extra, ...f.book_third, ...f.book_fourth].map((u) => [u.key, u]));
    const bookOfExtra = new Map([f.book_extra, f.book_third, f.book_fourth].flatMap((units, n) => units.map((u) => [u.key, nameOfBook(extraBooks[n])] as const)));
    const allUnitByKey = new Map<string, BookUnit>([...extraUnitByKey, ...mainUnitByKey]);
    const stateByKey = new Map(f.sections.map((s) => [s.section, s]));
    const allSections = f.book.filter((u) => u.level === "section");
    const boardSectionLabels = new Map(f.board.filter((r) => r.part === "section" && r.about && r.label).map((r) => [r.about, r.label]));

    const itemsOf = (key: string): number | null => {
      const s = stateByKey.get(key);
      if (!s || s.items === "") return null;
      const n = Number(s.items);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };

    /** Returns a human-readable label for any unit key, always with its book, never returning a raw key. */
    const labelForUnit = (unitKey: string): { label: string; small: string; bookLabel?: string } => {
      const main = mainUnitByKey.get(unitKey);
      if (main) {
        // Every line names its book, the main one too: so he writes it (67 of his 70 lines since November).
        return { label: [nameOfBook(bookRow), unitLabelOf(main, mainUnitByKey)].filter(Boolean).join(", "), small: main.parent || main.key };
      }
      const extra = extraUnitByKey.get(unitKey);
      if (extra) {
        const inner = unitLabelOf(extra, extraUnitByKey);
        const bookLabel = bookOfExtra.get(unitKey) ?? "";
        return {
          label: bookLabel ? `${bookLabel}, ${inner}` : inner,
          small: extra.parent || extra.key,
          ...(bookLabel ? { bookLabel } : {}),
        };
      }
      const secLabel = boardSectionLabels.get(unitKey);
      if (secLabel) return { label: secLabel, small: unitKey };
      return { label: "Other work", small: unitKey };
    };

    const isWithinAtUnit = (unitKey: string): boolean => {
      let cur: string | undefined = unitKey;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        if (cur === atUnit) return true;
        seen.add(cur);
        cur = mainUnitByKey.get(cur)?.parent || undefined;
      }
      return false;
    };
    const foundStart = atUnit === "" ? 0 : allSections.findIndex((u) => isWithinAtUnit(u.key));
    const startIdx = foundStart >= 0 ? foundStart : 0;

    // Next lesson day from `sql_days_ahead` (leaves today out, stops at 28 days)
    const nextLesson = f.days.find((d) => d.what === "lesson" && d.day > i.day)?.day ?? "";

    /** The board and the past say -1 for an amount with an unknown part. What its own lines say of the sections of the books is known all the same. */
    const amountOfRow = (n: number, value: string): { item_count: number; unknown_items: boolean } => n >= 0
      ? { item_count: n, unknown_items: false }
      : { item_count: value.split("\n").reduce((sum, ln) => sum + ([...allUnitByKey.keys()].some((k) => speaksOf(ln, labelForUnit(k).label) !== null) ? explicitItemsInLine(ln) ?? 0 : 0), 0), unknown_items: true };

    // Existing homework given on `i.day`
    const todayHwTold = f.today_told.find((r) => r.what === "homework");
    const todayHwRow = todayHwTold ? f.board.find((r) => r.part === "homework" && r.key === todayHwTold.key) : undefined;
    const hwObj = f.today_hw && f.today_hw.props.given_on === i.day && (!todayHwTold || f.today_hw.key === todayHwTold.key) ? f.today_hw : null;
    const existing: NextTimeExisting | null = hwObj
      ? {
          key: hwObj.key,
          revision: todayHwRow?.revision ?? hwObj.revision,
          decision: todayHwRow?.about ?? refKey(hwObj.props.decision),
          due_on: hwObj.props.due_on,
          text: hwObj.props.text,
          item_count: hwObj.props.item_count ?? hwObj.props.item_count_known ?? 0,
          unknown_items: hwObj.props.item_count === undefined,
          state: hwObj.props.state,
          copied: todayHwRow?.copied ?? todayHwTold?.copied ?? 0,
          units: hwObj.props.units.map(refKey).filter((k) => k !== ""),
          extra: [...new Set((hwObj.props.parts ?? []).map(tokenOf))].filter((k) => !isUnit(k)),
          parts: hwObj.props.parts ?? [],
          units_known: true,
        }
      : todayHwRow
        ? {
            key: todayHwRow.key,
            revision: todayHwRow.revision,
            decision: todayHwRow.about,
            due_on: todayHwRow.day,
            text: todayHwRow.label,
            ...amountOfRow(todayHwRow.n, todayHwRow.label),
            state: todayHwRow.state,
            copied: todayHwRow.copied,
            units: [],
            extra: [],
            parts: [],
            units_known: false,
          }
        : null;

    const dueOn = e.due_on ?? (existing && existing.copied === 0 ? existing.due_on : nextLesson);
    const dueValid = dueOn !== "" && dueOn > i.day;
    const free = dueValid ? Math.max(0, freeDays(f.days, i.day, dueOn)) : null;

    // Open items of today first (matches `service/proposals.ts:88`); include items from a second book too.
    const openItems = f.board
      .filter((r) => r.part === "item" && r.about !== "" && r.state !== "ungraded")
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    const openItemLines: WorkLine[] = [...Map.groupBy(openItems, (r) => r.about)].map(([unit, rows]) => ({
      unit,
      items: rows.length,
      small: allUnitByKey.get(unit)?.parent || unit,
    }));
    const openCountByUnit = new Map(openItemLines.map((o) => [o.unit, o.items]));

    // Next sections from present unit onward that are not finished or waived (main book only)
    const tailSections = allSections
      .slice(startIdx)
      .filter((u) => {
        const st = stateByKey.get(u.key)?.state ?? "";
        return st === "" || (!SKIP_STATES.has(st) && !isFinished(st as Verdict));
      });
    const last = f.past[0];
    const lastExcused = last !== undefined && last.done_percent === -1;
    const sameUnits = lastExcused ? parseUnitKeys(last.units) : [];
    const doneSections = f.sections
      .filter((s) => s.state !== "" && (SKIP_STATES.has(s.state) || isFinished(s.state as Verdict)))
      .map((s) => s.section);
    const doneSet = new Set(doneSections);
    // Resolve sections torn off (`not_done`) in the last checked homework that are still open (R15, R19).
    const notDoneUnits: string[] = (() => {
      if (!last || lastExcused) return [];
      let raw: string[] = [];
      try {
        const parsed = JSON.parse(last.not_done || "[]") as unknown;
        if (Array.isArray(parsed)) raw = parsed.filter((x): x is string => typeof x === "string" && x !== "");
      } catch {
        raw = [];
      }
      if (raw.length === 0) return [];
      // Where the homework says which line is about which unit, nothing is read out of words.
      const said = tornOf(last);
      if (said) return said.map((x) => x.unit).filter((k) => !doneSet.has(k));
      const lastUnits = parseUnitKeys(last.units);
      const matched = lastUnits.length === 1 || last.done_percent === 0
        ? lastUnits
        : lastUnits.filter((k) => raw.some((line) => speaksOf(line, labelForUnit(k).label) !== null));
      return [...new Set(matched.filter((k) => !doneSet.has(k)))];
    })();

    // The service proposes by the same function, the same setting and the same stop.
    const rule = f.rules.find((r) => r.key === "homework_amount"), settings = ruleSettings(rule?.version ?? "") ?? undefined;
    const mergedPast = withHomeworkResults(f.past, f.hw_results ?? []);
    const hwInput = dueValid && f.book.length > 0 && rule?.state !== "stopped"
      ? homeworkInputFrom({ book: f.book, sections: f.sections, at: atUnit, past: mergedPast, today: i.day, due: dueOn })
      : null;
    const rawProposal = hwInput === null ? null : homeworkSteps(hwInput, settings);

    const proposal: NextTimeProposal | null = rawProposal
      ? {
          rule: ruleId("homework_amount", rule?.version),
          units: rawProposal.units,
          ...(rawProposal.item_count === undefined ? {} : { item_count: rawProposal.item_count }),
          days: rawProposal.facts.days,
          reason: rawProposal.reason,
          pale: rawProposal.pale,
          facts: rawProposal.facts,
          ...(lastExcused && last !== undefined ? { after_excuse: last.absent_reason === "said_today" ? "more" : "same" } : {}),
        }
      : null;

    const pace = paceOf(f.past);

    // Build selectable lines list (open items first, then existing homework units, then excused same units, then next sections)
    const lineMap = new Map<string, NextTimeLine>();
    const own = existing && existing.copied === 0 && existing.units_known ? existing : null;
    const storedHows = own ? (own.parts.length > 0 ? howsBy(own.parts) : null) : null;
    // What was not done goes on in the way it was to be done: the lines he tore off, or all of an excused homework.
    let torn: string[] = [];
    try { torn = (JSON.parse(last?.not_done || "[]") as unknown[]).filter((x): x is string => typeof x === "string"); } catch { torn = []; }
    const undone = last === undefined || last.copied !== 0 ? [] : lastExcused ? last.text.split("\n") : torn;
    const undoneHow = (label: string): HomeworkHow[] | null => undone.map((raw) => speaksOf(raw, label)).find((x) => x !== null)?.hows ?? null;
    /** Only a test or a paper brings its own numbers and name; of a unit all is known here. */
    const addLine = (unit: string, source: NextTimeLine["source"], its: { label?: string; whole?: number | null; wrong?: number | null; how?: HomeworkHow[] } = {}): void => {
      if (lineMap.has(unit)) return;
      const info = its.label === undefined ? labelForUnit(unit) : { label: its.label, small: unit }, whole = its.whole === undefined ? itemsOf(unit) : its.whole, wrong = its.wrong === undefined ? openCountByUnit.get(unit) ?? null : its.wrong;
      const before = undoneHow(info.label), came = (own && (own.units.includes(unit) || own.extra.includes(unit)) ? storedHows?.get(unit) ?? own.text.split("\n").map((raw) => speaksOf(raw, info.label)).find((x) => x !== null)?.hows : undefined)
        // Answers that are still wrong are what is left of it, whatever was to be done before.
        ?? (source === "open" ? ["correct" as const] : before) ?? its.how ?? (wrong !== null ? ["correct" as const] : ["solve" as const]), how = e.how?.[unit] ?? came;
      const items = amountBy({ whole, wrong }, how), title = allUnitByKey.get(unit);
      lineMap.set(unit, {
        unit,
        label: info.label,
        small: title && isUnitTest(title.title) ? `${info.small}|test` : info.small,
        items,
        source,
        whole,
        wrong,
        how: inOrder(how),
        came: inOrder(came),
        ...(source === "open" || source === "paper" || source === "preview" || !isUnit(unit) || (title && title.level !== "section") ? { beside: true as const } : {}),
        ...(title && isUnitTest(title.title) ? { alone: true as const } : {}),
        ...(before && source !== "next" ? { again: true as const } : {}),
        evenings: eveningsFor(items, pace),
        ...("bookLabel" in info && info.bookLabel ? { book_label: info.bookLabel } : {}),
      });
    };
    for (const o of openItemLines) {
      // A test of a whole unit says what it was; one of a section has the name of the section.
      const kinds = new Set(openItems.filter((r) => r.about === o.unit).map((r) => r.kind)), kind = kinds.size === 1 && allUnitByKey.get(o.unit)?.level !== "section" ? [...kinds][0] : "", what = kind === "daily_test" ? "DailyTest" : kind === "lms_unit_test" ? "단원평가" : "";
      addLine(o.unit, "open", what ? { label: `${labelForUnit(o.unit).label} ${what}` } : {});
    }
    // Tests that stand in no section of a book have only their own name.
    for (const [sitting, rows] of Map.groupBy(f.board.filter(homeless).sort((a, b) => (a.day < b.day ? -1 : 1)), (r) => sittingOf(r.key))) {
      const label = f.sources.find((s) => s.sitting === sitting)?.label ?? "";
      if (label !== "") addLine(`sitting:${sitting}`, "open", { label, whole: null, wrong: rows.length });
    }
    for (const k of own?.units ?? []) if (allUnitByKey.get(k)?.level === "section" || !own!.parts.some((p) => tokenOf(p) === k)) addLine(k, "existing");
    for (const k of sameUnits) addLine(k, "existing");
    for (const k of notDoneUnits) addLine(k, "existing");
    for (const u of tailSections.slice(0, MAX_NEXT_LINES)) addLine(u.key, "next");
    // The unit test of this chapter is always in reach, also from the first unit of it.
    const chapterOf = (key: string): string => { let at = mainUnitByKey.get(key); while (at?.parent && mainUnitByKey.has(at.parent)) at = mainUnitByKey.get(at.parent); return at?.key ?? ""; };
    const unitTest = tailSections[0] ? tailSections.find((u) => isUnitTest(u.title) && chapterOf(u.key) === chapterOf(tailSections[0]!.key)) : undefined;
    if (unitTest) addLine(unitTest.key, "next");
    // Clinics and exams that he chose or gave and that nobody has marked. A daily test is worked in the lesson.
    const papers = [
      ...f.papers.filter((p) => p.state !== "draft" && (p.kind === "exam" || (CLINIC_KINDS as readonly string[]).includes(p.kind))).map((p) => ({ key: p.key, title: p.title, made_on: p.made_on, n: Number(p.item_count) || null })),
      ...f.exams.map((p) => ({ key: p.key, title: p.title, made_on: p.made_on, n: p.item_count || null })),
    ].sort((a, b) => (a.made_on === b.made_on ? 0 : a.made_on > b.made_on ? -1 : 1));
    for (const p of papers) addLine(`paper:${p.key}`, "paper", { label: p.title, whole: p.n, wrong: null, how: ["solve"] });
    // What waits no longer stays a line of the homework that it is in, by the words it has there.
    for (const k of own ? [...own.units, ...own.extra] : []) {
      const at = own!.parts.find((p) => tokenOf(p) === k)?.line ?? -1, raw = partsOf(own!.text).parts[at]?.text, read = raw === undefined ? null : readLine(raw);
      if (read) addLine(k, "existing", { label: read.label, whole: read.items, wrong: read.items });
    }
    // Add lines for whole small units (reusing `addLine(..., "preview")`) and any other proposed or pale units.
    const mainUnitKeys = new Set(mainUnitByKey.keys());
    const smallItemsSum = (smKey: string): number | null => {
      const secs = allSections.filter((u) => u.parent === smKey && !isUnitTest(u.title));
      if (secs.length === 0) return null;
      let sum = 0;
      for (const s of secs) {
        const n = itemsOf(s.key);
        if (n === null) return null;
        sum += n;
      }
      return sum;
    };
    const paleList = proposal?.pale ?? [];
    const paleSet = new Set(paleList);
    for (const k of [...(proposal?.units ?? []), ...paleList]) {
      const u = mainUnitByKey.get(k);
      if (u && u.level === "small") {
        addLine(k, "preview", { whole: smallItemsSum(k), wrong: null, how: howFromPast(k, f.past, mainUnitKeys) });
      } else if (u || openCountByUnit.has(k)) {
        addLine(k, "next");
      }
    }
    // What he sends a film of beforehand is the small unit after the present one that nobody has begun.
    const presentSmall = tailSections[0]?.parent ?? "", unbegun = tailSections.find((u) => u.parent !== "" && u.parent !== presentSmall && !isUnitTest(u.title) && allSections.every((x) => x.parent !== u.parent || (stateByKey.get(x.key)?.state ?? "") === ""));
    if (unbegun) addLine(unbegun.parent, "preview", { whole: null, wrong: null, how: ["preview", "preview_video"] });
    for (const k of e.units ?? []) if (allUnitByKey.has(k) || openCountByUnit.has(k)) addLine(k, "next");
    const rawLines = [...lineMap.values()].map((l) => (paleSet.has(l.unit) ? { ...l, left_out_last: true as const } : l));
    const proposedSet = new Set(proposal?.units ?? []);
    const nonPaleLines = rawLines.filter((l) => !paleSet.has(l.unit));
    const paleLines = rawLines.filter((l) => paleSet.has(l.unit));
    const lastProposedIdx = nonPaleLines.findLastIndex((l) => proposedSet.has(l.unit));
    const lines = paleLines.length === 0
      ? rawLines
      : lastProposedIdx >= 0
        ? [...nonPaleLines.slice(0, lastProposedIdx + 1), ...paleLines, ...nonPaleLines.slice(lastProposedIdx + 1)]
        : [...paleLines, ...nonPaleLines];
    /** How a line is done now. One that he wrote himself is no line of the list and is read out of his text. */
    const howOf = (k: string): HomeworkHow[] => lineMap.get(k)?.how ?? ["solve"];
    const amountOf = (k: string): number | null => { const l = lineMap.get(k); return l ? l.items : itemsOf(k); };
    const namedAs = (k: string): string => lineMap.get(k)?.label ?? labelForUnit(k).label;
    const hows: Record<string, HomeworkHow[]> = {};

    // Helper: parse units and item count strictly from custom text lines (point 6).
    const textCustom = e.text !== undefined;
    let textUnparsed = false;
    let selectedUnits: string[] = [];
    let itemCount = 0;
    let unknownItems = false;
    let textValue = "";

    if (textCustom) {
      const rawText = e.due_on !== undefined ? rewriteDueLine(e.text!, e.due_on) : e.text!;
      textValue = rawText;
      const rawLines = rawText.split("\n");
      const bodyLines: string[] = [];
      for (let idx = 0; idx < rawLines.length; idx++) {
        const ln = rawLines[idx] ?? "";
        if (idx === 0) {
          const head = DUE_HEAD_EXTRACT_RE.exec(ln);
          if (head) {
            const rest = (head[1] ?? "").trim();
            if (rest !== "") bodyLines.push(rest);
            continue;
          }
        }
        if (ln.trim() !== "") bodyLines.push(ln);
      }
      const matchedUnits: string[] = [];
      let sum = 0;
      let anyUnknown = false;
      let anyUnmatched = false;
      // Match against known lines first (then all book units) using exact word-for-word comparison.
      const matchPool = new Map<string, string>();
      for (const l of lines) matchPool.set(l.unit, l.label);
      for (const k of allUnitByKey.keys()) if (!matchPool.has(k)) matchPool.set(k, labelForUnit(k).label);
      for (const body of bodyLines) {
        let hit: string | undefined, how: HomeworkHow[] = ["solve"];
        for (const [k, label] of matchPool) {
          const read = speaksOf(body, label);
          if (read) { hit = k; how = read.hows; break; }
        }
        if (hit === undefined) {
          anyUnmatched = true;
          continue;
        }
        if (!matchedUnits.includes(hit)) matchedUnits.push(hit);
        hows[hit] = inOrder([...(hows[hit] ?? []), ...how]);
        const explicitN = explicitItemsInLine(body), l = lineMap.get(hit);
        const n = explicitN ?? amountBy({ whole: l ? l.whole : itemsOf(hit), wrong: l?.wrong ?? null }, how);
        if (n === null) anyUnknown = true;
        else sum += n;
      }
      selectedUnits = matchedUnits;
      itemCount = sum;
      unknownItems = anyUnknown || anyUnmatched;
      textUnparsed = anyUnmatched;
    } else {
      // Selected units: explicit edit > existing (whole, when read!) > proposal > empty
      const rawSelected = e.units !== undefined
        ? e.units
        : existing && existing.copied === 0
          ? [...existing.units, ...existing.extra]
          : proposal?.units ?? [];
      selectedUnits = [...new Set(rawSelected)].filter((k) => allUnitByKey.has(k) || openCountByUnit.has(k) || lineMap.has(k) || existing?.units.includes(k));
      for (const k of selectedUnits) {
        hows[k] = howOf(k);
        const n = amountOf(k);
        if (n === null) unknownItems = true;
        else itemCount += n;
      }
      if (existing && existing.copied === 0 && e.units === undefined && e.how === undefined) {
        // Point 1 & 2: open existing homework as it stands; changing due_on rewrites only the date in the first line.
        textValue = e.due_on !== undefined ? rewriteDueLine(existing.text, dueOn) : existing.text;
        itemCount = existing.item_count;
        unknownItems = existing.unknown_items;
      } else {
        textValue = dueOn && selectedUnits.length > 0
          ? [`- ${dueOn}까지`, ...selectedUnits.map((k) => textLineOf(namedAs(k), amountOf(k), howOf(k)))].join("\n")
          : "";
      }
    }

    // What each line asks for, out of the text that goes out; what stands stored and unchanged keeps what is stored with it.
    const partTextsOf = (s: string): string[] => partsOf(s).parts.map((p) => p.text);
    const sameParts = (a: string, b: string): boolean => {
      const pa = partTextsOf(a), pb = partTextsOf(b);
      return pa.length === pb.length && pa.every((t, idx) => t === pb[idx]);
    };
    const dueOnly = own !== null && dueOn !== "" && rewriteDueLine(own.text, dueOn) === textValue && sameParts(own.text, textValue);
    const unchanged = own !== null && own.parts.length > 0 && (textValue === own.text || dueOnly);
    const named: (readonly [string, string])[] = [...lines.map((l) => [l.unit, l.label] as const), ...[...allUnitByKey.keys()].filter((k) => !lineMap.has(k)).map((k) => [k, labelForUnit(k).label] as const)];
    const parts = unchanged ? own.parts : partsIn(textValue, [...named, ...named.flatMap(([k, label]) => { const short = unnamed(label); return short === null ? [] : [[k, short] as const]; })]);

    // Book order keeps ALL sections of the main book so an earlier unit can still be chosen to correct a mistake (point 7).
    const order: NextTimeOrderRow[] = allSections.map((u, idx) => {
      const st = stateByKey.get(u.key);
      const smallTitle = u.parent ? (mainUnitByKey.get(u.parent)?.title ?? "") : "";
      const isPresent = u.key === atUnit || (atUnit !== "" && u.parent === atUnit && idx === startIdx);
      return {
        key: u.key,
        label: unitLabelOf(u, mainUnitByKey),
        small_title: smallTitle,
        state: st?.state ?? "",
        items: itemsOf(u.key),
        present: isPresent,
        before_present: atUnit !== "" && idx < startIdx,
      };
    });

    // Book error for `choose_next` (separate from `set_homework`, R19)
    const bookError: "book_not_in_use" | "unit_of_other_book" | undefined = !bookRow
      ? "book_not_in_use"
      : e.next_unit !== undefined && !mainUnitByKey.has(e.next_unit)
        ? "unit_of_other_book"
        : undefined;

    // Last three homeworks (newest first; -1 is excused and counts for nothing)
    const past: NextTimePast[] = f.past.slice(0, 3).map((h) => ({
      key: h.key,
      given_on: h.given_on,
      due_on: h.due_on,
      ...amountOfRow(h.item_count, h.text),
      free_days: h.free_days,
      done_percent: h.done_percent,
      excused: h.done_percent === -1,
      absent_reason: h.absent_reason,
      copied: h.copied,
    }));

    const days = buildDaysWindow(i.day, dueOn > nextLesson ? dueOn : nextLesson, f.days, f.calendar, i.student);
    const dueChoices = buildDueChoices(i.day, nextLesson, dueOn, f.days, f.calendar, i.student);

    // Stops for `set_homework` (separate from `choose_next`!)
    const stops: string[] = [];
    if (existing && existing.copied === 0 && !existing.units_known && e.units === undefined && !textCustom) {
      stops.push("next_time.homework_unread");
    }
    if (dueOn === "" || dueOn <= i.day) stops.push("due_before_given");
    else if (isClosedFrom(dueOn, f.days, f.calendar, i.student)) stops.push("due_on_closed_day");
    if (textValue.trim() === "") stops.push(selectedUnits.length === 0 && !textCustom ? "next_time.nothing_chosen" : "text_empty");
    else if (textWidth(textValue) > TEXT_LIMIT) stops.push("text_too_long");
    if (existing && !e.correction) stops.push("correction_missing");

    const content: NextTimeContent = {
      given_on: i.day,
      due_on: dueOn,
      next_lesson: nextLesson,
      free_days: free,
      text: textValue,
      units: selectedUnits.filter(isUnit),
      extra: selectedUnits.filter((k) => !isUnit(k)),
      pale: paleList,
      hows,
      parts,
      item_count: itemCount,
      unknown_items: unknownItems,
      text_custom: textCustom,
      text_unparsed: textUnparsed,
      student_book: bookRow?.key ?? "",
      book_label: bookRow?.label ?? "",
      main_book: mainBook,
      book_revision: bookRow?.revision ?? "",
      at_unit: atUnit,
      ...(bookError !== undefined ? { book_error: bookError } : {}),
      pace,
      lines,
      order,
      past,
      days,
      due_choices: dueChoices,
      existing,
      proposal,
      ...(e.correction !== undefined ? { correction: e.correction } : {}),
    };

    return {
      subject: i.student,
      student: i.student,
      thing: "",
      day: i.day,
      recipient: "",
      content,
      base: "",
      decisions: [],
      sittings: [],
      stops,
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const total = totalLabelKey(c.item_count, c.unknown_items, c.text_unparsed);
    const blocks: ViewBlock[] = [
      text("next_time.next_lesson", [c.next_lesson || "", c.free_days === null ? "" : String(c.free_days)].filter(Boolean).join(" / ")),
      ...(c.existing ? [text("next_time.current_hw", c.existing.text)] : []),
      {
        is: "list",
        word: "next_time.proposed",
        lines: [
          ...c.lines.filter((l) => c.units.includes(l.unit) || c.extra.includes(l.unit)).map((l) => ({
            text: [l.label, howText(c.hows[l.unit] ?? l.how), l.items ? `(${l.items})` : ""].filter(Boolean).join(" "),
            ...(l.items === null ? { mark: "warn" as const } : {}),
          })),
          {
            text: total.n === undefined ? "-" : c.unknown_items ? `>= ${total.n}` : String(total.n),
            ...(c.unknown_items ? { mark: "warn" as const } : {}),
          },
        ],
      },
      { is: "edit", word: "next_time.text", field: "text", text: c.text, limit: TEXT_LIMIT, counts: "width" },
      {
        is: "list",
        word: "next_time.windows",
        lines: c.days.map((day) => ({
          text: `${day.day} (${day.weekday}) ${day.what}`,
          ...(day.what === "closed" ? { mark: "warn" as const } : day.what === "lesson" ? { mark: "good" as const } : {}),
        })),
      },
      {
        is: "list",
        word: "next_time.book_order",
        lines: c.order.map((u) => ({
          text: u.items === null ? u.label : `${u.label} (${u.items})`,
          ...(u.state === "done" || u.state === "done_no_working" || u.state === "checked_on_paper" ? { mark: "good" as const } : u.state === "open" || u.state === "assumed" ? { mark: "open" as const } : {}),
        })),
      },
      {
        is: "list",
        word: "next_time.last_three",
        lines: c.past.map((h) => ({
          text: h.excused ? `${h.due_on} (${amountText(h.item_count, h.unknown_items)})` : `${h.due_on} ${h.done_percent}% (${amountText(h.item_count, h.unknown_items)})`,
        })),
      },
    ];
    // Point 17: "No homework" / "Not this time" is one key (`face.leave` -> `stand:leave_out`), never duplicated here.
    return show(size, "next_time", blocks, [main("give_homework", "set_homework", d.stops)]);
  },
  // What became of the last homeworks, for the page to say it with its day: never in the digest or the press, and no text of a homework.
  beside: (_d, f) => ({ hw_results: f.hw_results.slice(0, 3).map(({ homework, given_on, due_on, source, grade, from_day, next_day, cause, done_percent }) => ({ homework, given_on, due_on, source, grade, from_day, next_day, cause, done_percent })) }),
  press: (i, d, f) => {
    const c = d.content;
    const sees = [
      ...(c.student_book ? [`student_book:${c.student_book}`] : []),
      ...(c.existing ? [`homework:${c.existing.key}`] : []),
      ...f.calendar.filter((x) => x.day > i.day && x.day <= c.due_on).map((x) => `calendar_day:${x.key}`),
      ...(c.due_on && c.due_on > i.day ? [`calendar_day:${c.due_on}|all`, `calendar_day:${c.due_on}|${i.student}`] : []),
    ];
    return {
      do: "set_homework",
      student: i.student,
      given_on: i.day,
      due_on: c.due_on,
      text: c.text,
      units: c.units,
      ...(c.parts.length > 0 ? { parts: c.parts } : {}),
      ...(c.unknown_items ? { item_count_known: c.item_count } : { item_count: c.item_count }),
      free_days: c.free_days ?? 0,
      decided: {
        proposal_by: "nobody",
        seen: [],
        options: ["give_homework", "leave_out"],
        blind: false,
        on_paper_first: false,
        expected: "all done",
        check_on: checkOn("set_homework", i.day, c.due_on || i.day),
        ...(c.existing ? { supersedes: c.existing.decision } : {}),
        ...(c.correction !== undefined ? { correction: c.correction } : {}),
      },
      sees: [...new Set(sees)],
    } as unknown as PressOf & { sees: readonly string[] };
  },
  fixtures: {
    ok: baseFixture,
    // `fromPress` validates `set_homework` via the store's submission criteria, so the store refuses it (and `view.presses[0].off` disables the button beforehand).
    refused: { ...baseFixture, edits: { due_on: CLOSED_DAY }, stops: ["due_on_closed_day"], ends: "refused" },
    drift: { ...baseFixture, ends: "question" },
    unverified: { ...baseFixture, ends: "not_kept" },
  },
});
