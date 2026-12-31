/** The steps of a unit: preview, blank test, stuck points, DailyTest (specs/gang-a/jobs.md, R77 to R80, R92). */
import { z } from "zod";
import { PUPILS, STUCK, TODAY } from "../../invented/class.ts";
import type { ViewBlock } from "../../messages/api.ts";
import { BOARD_PARTS } from "../../schema/functions.ts";
import { STEP_KINDS, STUCK_ENDS, STUCK_LEVELS, TEST_LEVELS, UNIT_LEVELS } from "../../vocabulary.ts";
import { say } from "../../words.ts";
import { job, type Facts, type Fixture, type Read } from "../kind.ts";
import { digits, failed, refusedOf, show, text } from "../parts.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const input = z.object({
  student: z.string().min(1),
  day,
  edition: z.string().min(1).optional(),
  unit: z.string().min(1).optional(),
});

const bookRow = z.object({
  key: z.string(), revision: z.string(), edition: z.string(), title: z.string(), label: z.string(),
  course_key: z.string(), role: z.string(), state: z.string(), from_on: z.string(), until_on: z.string(),
  at_unit: z.string(), sections: z.number().int(), done: z.number().int(),
});
const unitRow = z.object({
  key: z.string(), parent: z.string(), level: z.enum(UNIT_LEVELS), title: z.string(),
  printed_no: z.string(), position: z.number().int(), page: z.number().int(), paper_no: z.string(),
});
const stepRow = z.object({ key: z.string().optional(), unit: z.string(), step: z.enum(STEP_KINDS), on_day: z.string(), done: z.number().int() });
const dailyRow = z.object({ what: z.enum(["number", "paper", "sitting"]), unit: z.string(), level: z.string(), number: z.string(), key: z.string(), state: z.string() });
const stuckRow = z.object({
  key: z.string(), revision: z.string(), concept: z.string(), level: z.enum(STUCK_LEVELS), unit: z.string(),
  ask_unit: z.string(), found_on: z.string(), ask_on: z.string(), asked_on: z.string().optional(), open: z.number().int(),
  ended_how: z.string(), ended_on: z.string(), end_reason: z.string(),
});
const dayRow = z.object({ day: z.string(), what: z.string() });
const boardRow = z.object({
  part: z.enum(BOARD_PARTS), student: z.string(), key: z.string(), revision: z.string(), about: z.string(),
  label: z.string(), state: z.string(), kind: z.string(), day: z.string(), n: z.number().int(), text: z.string(),
  early: z.number().int().optional(), copied: z.number().int().optional(), was: z.string().optional(),
});
const searchMatch = z.looseObject({
  paperNo: z.string(), paperCode: z.string().optional(), kind: z.string().optional(),
  title: z.string().optional(), subTitle: z.string().optional(), itemCount: z.number().optional(),
});
const foundPapers = z.union([
  z.looseObject({ matches: z.array(searchMatch), truncated: z.boolean().optional() }),
  failed,
  z.null(),
]);
const setEntry = z.looseObject({ paperNo: z.string(), paperCode: z.string().optional(), title: z.string().optional(), items: z.number().optional() });
const paperSet = z.union([
  z.looseObject({ paperNo: z.string(), title: z.string().optional(), subTitle: z.string().optional(), set: z.array(setEntry), notFound: z.array(z.string()).optional() }),
  failed,
  z.null(),
]);

const facts = z.object({
  books: z.array(bookRow),
  units: z.array(unitRow),
  steps: z.array(stepRow),
  daily_tests: z.array(dailyRow),
  stuck: z.array(stuckRow),
  days: z.array(dayRow),
  board: z.array(boardRow),
  found_papers: foundPapers.optional(),
  paper_set: paperSet.optional(),
});

const lookup = z.discriminatedUnion("by", [
  z.strictObject({ by: z.literal("search"), unit: z.string().min(1), query: z.string().min(1).max(120) }),
  z.strictObject({ by: z.literal("set"), paper: digits }),
]);
const stuckAction = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("close_stuck"), stuck_point: z.string().min(1), end: z.enum(STUCK_ENDS), reason: z.string().optional() }),
  z.strictObject({ do: z.literal("ask_stuck"), stuck_point: z.string().min(1), level: z.enum(STUCK_LEVELS) }),
]);
const edits = z.object({
  unit: z.string().min(1).optional(),
  lookup: lookup.optional(),
  numbers: z.record(z.string(), digits).optional(),
  step: z.enum(STEP_KINDS).optional(),
  done: z.boolean().optional(),
  stuck_action: stuckAction.optional(),
});

export type StepState = "open" | "done" | "not_done_today";
export type DailySlotState = "needs_number" | "ready" | "registered" | "out" | "ungraded" | "scored";
export type UnitWhen = "today" | "behind" | "ahead";
export interface DailySlot {
  level: (typeof TEST_LEVELS)[number];
  state: DailySlotState;
  number: string;
  paper: string;
  paper_state: string;
}
export interface UnitView {
  key: string;
  title: string;
  printed_no: string;
  when: UnitWhen;
  /** Null when unknown (sql_book uses 0 for unknown). */
  page: number | null;
  preview: StepState;
  preview_day: string;
  preview_key: string;
  blank_test: StepState;
  blank_test_day: string;
  blank_test_key: string;
  basic: DailySlot;
  advanced: DailySlot;
  open_count: number;
}
export interface StuckView {
  key: string;
  revision: string;
  concept: string;
  level: (typeof STUCK_LEVELS)[number];
  unit: string;
  unit_title: string;
  ask_unit: string;
  ask_unit_title: string;
  found_on: string;
  ask_on: string;
  due: boolean;
  ended_how: string;
  ended_on: string;
  end_reason: string;
}
export interface PaperCandidate {
  paperNo: string;
  title: string;
  subTitle: string;
  items: number | null;
  level: "basic" | "advanced" | null;
}
export type LookupResult =
  | { by: "search"; unit: string; query: string; refused?: string; candidates: PaperCandidate[]; truncated: boolean }
  | { by: "set"; paper: string; refused?: string; candidates: PaperCandidate[]; not_found: number };
export interface Content {
  edition: string;
  book_title: string;
  chapter_title: string;
  current_unit: string;
  /** Empty string when no future lesson day is known (never an invented tomorrow). */
  next_lesson: string;
  skip_advanced: boolean;
  units: UnitView[];
  /** Small units only, from the present unit onward in book order (never chapters). */
  all_units: { key: string; title: string; printed_no: string }[];
  stuck_due: StuckView[];
  stuck_other: StuckView[];
  stuck_closed_today: StuckView[];
  lookup_result: LookupResult | null;
}

type Input = z.infer<typeof input>;
type FactsT = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;
type BookR = z.infer<typeof bookRow>;
type UnitR = z.infer<typeof unitRow>;

function activeBookFrom(i: Input, books: readonly BookR[]): BookR | null {
  if (i.edition) {
    const exact = books.find((b) => b.edition === i.edition);
    if (exact) return exact;
  }
  const inUse = books.filter((b) => b.state === "in_use");
  return inUse.find((b) => b.role === "main") ?? inUse[0] ?? null;
}

function pickEdition(i: Input, f: Facts): string {
  const raw = f["books"];
  if (!Array.isArray(raw)) return i.edition ?? "";
  const books = raw as BookR[];
  return activeBookFrom(i, books)?.edition ?? i.edition ?? "";
}

function sanitizeQuery(raw: string): string {
  return raw.replace(/[\u0000-\u001f]+/g, " ").trim().replace(/^-+/, "").slice(0, 120);
}

/** Excludes section/exam papers and classifies only explicit basic/advanced markers. */
function classifyDailyLevel(title: string, subTitle: string, code: string): "basic" | "advanced" | null {
  const hay = `${title} ${subTitle} ${code}`;
  const isBasic = /기본|\bbasic\b/i.test(hay);
  const isAdvanced = /발전|\badvanced\b/i.test(hay);
  if (isBasic && !isAdvanced) return "basic";
  if (isAdvanced && !isBasic) return "advanced";
  return null;
}

const EXCLUDED_KINDS = new Set(["book_linked", "monthly_exam", "certification", "server_unit_test"]);

function lookupResultOf(e: Edits, f: FactsT): LookupResult | null {
  const l = e.lookup;
  if (!l) return null;
  if (l.by === "search") {
    const query = sanitizeQuery(l.query);
    const raw = f.found_papers;
    if (raw === undefined || raw === null) return null;
    const refused = refusedOf(raw);
    if (refused) return { by: "search", unit: l.unit, query, refused, candidates: [], truncated: false };
    const data = raw as { matches: z.infer<typeof searchMatch>[]; truncated?: boolean };
    const candidates: PaperCandidate[] = data.matches
      .filter((m) => /^[0-9]{1,32}$/.test(m.paperNo) && !EXCLUDED_KINDS.has(m.kind ?? ""))
      .map((m) => ({
        paperNo: m.paperNo,
        title: m.title ?? "",
        subTitle: m.subTitle ?? "",
        items: typeof m.itemCount === "number" ? m.itemCount : null,
        level: classifyDailyLevel(m.title ?? "", m.subTitle ?? "", m.paperCode ?? ""),
      }));
    return { by: "search", unit: l.unit, query, candidates, truncated: data.truncated === true };
  }
  const raw = f.paper_set;
  if (raw === undefined || raw === null) return null;
  const refused = refusedOf(raw);
  if (refused) return { by: "set", paper: l.paper, refused, candidates: [], not_found: 0 };
  const data = raw as { title?: string; subTitle?: string; set: z.infer<typeof setEntry>[]; notFound?: string[] };
  const candidates: PaperCandidate[] = data.set
    .filter((s) => /^[0-9]{1,32}$/.test(s.paperNo))
    .map((s) => ({
      paperNo: s.paperNo,
      title: s.title ?? data.title ?? "",
      subTitle: data.subTitle ?? "",
      items: typeof s.items === "number" ? s.items : null,
      level: classifyDailyLevel(s.title ?? data.title ?? "", data.subTitle ?? "", s.paperCode ?? ""),
    }));
  return { by: "set", paper: l.paper, candidates, not_found: (data.notFound ?? []).length };
}

function ancestors(unit: UnitR, byKey: ReadonlyMap<string, UnitR>): UnitR[] {
  const out: UnitR[] = [];
  let cur: UnitR | undefined = unit;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.key)) {
    seen.add(cur.key);
    out.push(cur);
    cur = cur.parent ? byKey.get(cur.parent) : undefined;
  }
  return out;
}

function chapterUnits(units: readonly UnitR[], targetKey: string): { chapter: UnitR | null; current: UnitR | null; small: { unit: UnitR; when: UnitWhen }[] } {
  const ordered = [...units].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
  const byKey = new Map(ordered.map((u) => [u.key, u]));
  const rawTarget = targetKey ? byKey.get(targetKey) : undefined;
  const firstSmall = ordered.find((u) => u.level === "small") ?? ordered.find((u) => u.level !== "section") ?? null;

  let current: UnitR | null = null;
  if (rawTarget) {
    if (rawTarget.level === "section") {
      current = (rawTarget.parent ? byKey.get(rawTarget.parent) : undefined) ?? rawTarget;
    } else if (rawTarget.level === "small") {
      current = rawTarget;
    } else {
      const childSmall = ordered.find((u) => u.level === "small" && ancestors(u, byKey).some((a) => a.key === rawTarget.key));
      current = childSmall ?? rawTarget;
    }
  } else {
    current = firstSmall;
  }

  if (!current) return { chapter: null, current: null, small: [] };
  const chain = ancestors(current, byKey);
  const chapter = chain.find((u) => u.level === "large" || u.level === "middle") ?? null;
  const smalls = ordered.filter((u) => u.level === "small");
  const list = chapter
    ? smalls.filter((u) => ancestors(u, byKey).some((a) => a.key === chapter.key))
    : smalls;
  const fallback = list.length > 0 ? list : [current];
  // Point 15: today's unit is first; behind and ahead follow in the order of the book.
  const currentIdx = fallback.findIndex((u) => u.key === current!.key);
  const tagged = fallback.map((u, idx): { unit: UnitR; when: UnitWhen } => ({
    unit: u,
    when: idx === currentIdx ? "today" : currentIdx >= 0 && idx < currentIdx ? "behind" : "ahead",
  }));
  const orderedWithTodayFirst = [
    ...tagged.filter((x) => x.when === "today"),
    ...tagged.filter((x) => x.when !== "today"),
  ];
  return { chapter, current, small: orderedWithTodayFirst };
}

function stepStateOf(rows: readonly z.infer<typeof stepRow>[], unit: string, step: (typeof STEP_KINDS)[number], today: string): { state: StepState; day: string; key: string } {
  const row = rows.find((r) => r.unit === unit && r.step === step);
  if (!row) return { state: "open", day: "", key: "" };
  const key = row.key ?? "";
  if (row.done === 1) return { state: "done", day: row.on_day, key };
  // "Not done" rests for today only, then stands open again at the next lesson (R78).
  return row.on_day === today ? { state: "not_done_today", day: row.on_day, key } : { state: "open", day: row.on_day, key };
}

function dailySlotOf(
  rows: readonly z.infer<typeof dailyRow>[],
  unit: string,
  level: (typeof TEST_LEVELS)[number],
  typedNumber: string | undefined,
): DailySlot {
  const storedNumber = rows.find((r) => r.what === "number" && r.unit === unit && r.level === level)?.number ?? "";
  const number = storedNumber || typedNumber || "";
  const matchingSitting = rows.find((r) => r.what === "sitting" && ((r.unit === unit && r.level === level) || (number !== "" && r.number === number)));
  const matchingPaper = rows.find((r) => r.what === "paper" && ((r.unit === unit && r.level === level) || (number !== "" && r.number === number)));
  if (matchingSitting) {
    // Point 9: an unmarked test is "Not marked yet", never "Has a score".
    return {
      level,
      state: matchingSitting.state === "ungraded" ? "ungraded" : "scored",
      number: matchingSitting.number || number,
      paper: matchingPaper?.key ?? "",
      paper_state: matchingPaper?.state ?? matchingSitting.state,
    };
  }
  if (matchingPaper) {
    // Point 9: a registered paper not yet printed is "Registered, not printed", never "Already out".
    return {
      level,
      state: matchingPaper.state === "marked" ? "scored" : matchingPaper.state === "printed" ? "out" : "registered",
      number: matchingPaper.number || number,
      paper: matchingPaper.key,
      paper_state: matchingPaper.state,
    };
  }
  return { level, state: number ? "ready" : "needs_number", number, paper: "", paper_state: "" };
}

const STEP_WORD: Readonly<Record<StepState, string>> = { open: "open", done: "done", not_done_today: "lesson_steps.not_done_today" };
const LEVEL_WORD: Readonly<Record<(typeof STUCK_LEVELS)[number], string>> = {
  nothing: "lesson_steps.nothing",
  partly: "lesson_steps.partly",
  spoken_only: "lesson_steps.spoken_only",
};
const DAILY_WORD: Readonly<Record<DailySlotState, string>> = {
  needs_number: "lesson_steps.needs_number",
  ready: "daily_test",
  registered: "lesson_steps.registered_not_printed",
  out: "lesson_steps.already_out",
  ungraded: "lesson_steps.not_marked_yet",
  scored: "lesson_steps.has_score",
};

const w = (code: string): string => say(code, "en");

export const titleForDaily = (unitTitle: string, level: (typeof TEST_LEVELS)[number]): string =>
  `${unitTitle} DailyTest ${level === "basic" ? "기본" : "발전"}`.slice(0, 120);

const BASE_BOOK = { key: `${PUPILS.vega.key}|ZZ01`, revision: "r1", edition: "ZZ01", title: "Orrery 1-1", label: "Orrery 1-1", course_key: "900000001001", role: "main", state: "in_use", from_on: "2026-09-07", until_on: "", at_unit: "ZZ01|12", sections: 6, done: 1 };
const BASE_UNITS: z.infer<typeof unitRow>[] = [
  { key: "ZZ01|10", parent: "", level: "large", title: "Whole numbers", printed_no: "1", position: 1, page: 1, paper_no: "" },
  { key: "ZZ01|11", parent: "ZZ01|10", level: "small", title: "Prime factors", printed_no: "1", position: 2, page: 4, paper_no: "" },
  { key: "ZZ01|12", parent: "ZZ01|10", level: "small", title: "Common divisors", printed_no: "2", position: 5, page: 0, paper_no: "999888777" },
];
const BASE_FACTS: FactsT = {
  books: [BASE_BOOK],
  units: BASE_UNITS,
  steps: [],
  daily_tests: [],
  stuck: [],
  days: [{ day: "2027-01-18", what: "lesson" }],
  board: [],
};
const BASE_INPUT: Input = { student: PUPILS.vega.key, day: TODAY };
const STUCK_ROW: z.infer<typeof stuckRow> = {
  key: STUCK, revision: "r1", concept: "Why both sides may be divided by the same number", level: "spoken_only",
  unit: "ZZ01|21", ask_unit: "", found_on: "2027-01-04", ask_on: TODAY, open: 1, ended_how: "", ended_on: "", end_reason: "",
};

const fx = (over: Partial<Fixture<Input, FactsT, Edits>>): Fixture<Input, FactsT, Edits> => ({
  input: BASE_INPUT,
  facts: BASE_FACTS,
  edits: {},
  stops: [],
  ends: "kept",
  ...over,
});

export default job<Input, FactsT, Edits, Content>({
  id: "lesson_steps",
  input,
  facts,
  edits,
  reads: (i, _dir, e) => {
    const ed = (f: Facts): string => pickEdition(i, f);
    const out: Read[] = [
      { name: "books", from: "store", fn: "sql_pupil_books", args: { student: i.student } },
      { name: "units", from: "store", fn: "sql_book", args: (f) => ({ edition: ed(f) }) },
      { name: "steps", from: "store", fn: "sql_steps", args: (f) => ({ student: i.student, edition: ed(f) }) },
      { name: "daily_tests", from: "store", fn: "sql_daily_tests", args: (f) => ({ student: i.student, edition: ed(f) }) },
      { name: "stuck", from: "store", fn: "sql_stuck_points", args: { student: i.student } },
      { name: "days", from: "store", fn: "sql_days_ahead", args: { student: i.student, today: i.day } },
      { name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } },
    ];
    if (e.lookup?.by === "search") {
      const q = sanitizeQuery(e.lookup.query);
      if (q) out.push({ name: "found_papers", from: "op", call: { op: "paper.search", input: { unit: q } } });
    }
    if (e.lookup?.by === "set") {
      out.push({ name: "paper_set", from: "op", call: { op: "paper.set", input: { paper: e.lookup.paper } } });
    }
    return out;
  },
  derive: (i, f, e) => {
    const book = activeBookFrom(i, f.books);
    const edition = book?.edition ?? i.edition ?? "";
    const targetKey = e.unit ?? i.unit ?? book?.at_unit ?? "";
    const { chapter, current, small } = chapterUnits(f.units, targetKey);
    const byKey = new Map(f.units.map((u) => [u.key, u]));
    const skipAdvanced = f.board.some((r) => r.part === "exception" && r.kind === "daily_test_advanced");
    // Point 11: never invent tomorrow when no lesson days are known.
    const nextLesson = f.days.find((d) => d.what === "lesson")?.day ?? "";

    const units: UnitView[] = small.map(({ unit: u, when }) => {
      const pv = stepStateOf(f.steps, u.key, "preview", i.day);
      const bt = stepStateOf(f.steps, u.key, "blank_test", i.day);
      // Trap: sql_book.paper_no is the section's paper, NEVER a DailyTest number.
      const basic = dailySlotOf(f.daily_tests, u.key, "basic", e.numbers?.[`${u.key}|basic`]);
      const advanced = dailySlotOf(f.daily_tests, u.key, "advanced", e.numbers?.[`${u.key}|advanced`]);
      const openCount =
        (pv.state === "open" ? 1 : 0) +
        (bt.state === "open" ? 1 : 0) +
        (basic.state === "needs_number" || basic.state === "ready" ? 1 : 0) +
        (!skipAdvanced && (advanced.state === "needs_number" || advanced.state === "ready") ? 1 : 0);
      return {
        key: u.key,
        title: u.title,
        printed_no: u.printed_no,
        when,
        // Trap: page 0 of sql_book means unknown, never 0.
        page: u.page > 0 ? u.page : null,
        preview: pv.state,
        preview_day: pv.day,
        preview_key: pv.key,
        blank_test: bt.state,
        blank_test_day: bt.day,
        blank_test_key: bt.key,
        basic,
        advanced,
        open_count: openCount,
      };
    });

    const currentUnitKeys = new Set<string>([
      ...(current ? [current.key] : []),
      ...(i.unit ? [i.unit] : []),
      ...(e.unit ? [e.unit] : []),
    ]);
    const toStuckView = (k: z.infer<typeof stuckRow>): StuckView => {
      const askedOn = k.asked_on ?? "";
      const askedToday = askedOn !== "" && askedOn >= i.day;
      // Its beginning is over when it was noted in that very unit, or when he asked it again since: then the day he chose decides alone.
      const begun = k.ask_on !== "" && ((k.unit !== "" && k.unit === k.ask_unit) || askedOn !== "");
      return {
        key: k.key,
        revision: k.revision,
        concept: k.concept,
        level: k.level,
        unit: k.unit,
        unit_title: byKey.get(k.unit)?.title ?? "",
        ask_unit: k.ask_unit,
        ask_unit_title: byKey.get(k.ask_unit)?.title ?? "",
        found_on: k.found_on,
        ask_on: k.ask_on,
        due: k.open === 1 && ((k.ask_on !== "" && k.ask_on <= i.day) || (!begun && !askedToday && k.ask_unit !== "" && currentUnitKeys.has(k.ask_unit))),
        ended_how: k.ended_how,
        ended_on: k.ended_on,
        end_reason: k.end_reason,
      };
    };
    const stuckOpen = f.stuck.filter((k) => k.open === 1).map(toStuckView);
    const stuckClosedToday = f.stuck.filter((k) => k.open === 0 && k.ended_on === i.day).map(toStuckView);

    // Point 7: small units only, from the present unit onward in book order (never chapters).
    const sortedSmalls = [...f.units]
      .filter((u) => u.level === "small")
      .sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
    const currentSmallIdx = current ? sortedSmalls.findIndex((u) => u.key === current.key) : -1;
    const allUnits = (currentSmallIdx >= 0
      ? sortedSmalls.slice(currentSmallIdx)
      : current
        ? sortedSmalls.filter((u) => u.position >= current.position)
        : sortedSmalls
    ).map((u) => ({ key: u.key, title: u.title, printed_no: u.printed_no }));

    const stops: string[] = [];
    if (e.stuck_action?.do === "ask_stuck" && !nextLesson) stops.push("day_missing");

    return {
      subject: i.student,
      student: i.student,
      thing: edition,
      day: i.day,
      recipient: "",
      base: "",
      decisions: [],
      sittings: [],
      stops,
      ...(e.stuck_action ? { beside: { stuck_action: e.stuck_action } } : {}),
      content: {
        edition,
        book_title: book?.title ?? book?.label ?? "",
        chapter_title: chapter?.title ?? "",
        current_unit: current?.key ?? "",
        next_lesson: nextLesson,
        skip_advanced: skipAdvanced,
        units,
        all_units: allUnits,
        stuck_due: stuckOpen.filter((k) => k.due),
        stuck_other: stuckOpen.filter((k) => !k.due),
        stuck_closed_today: stuckClosedToday,
        lookup_result: lookupResultOf(e, f),
      },
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const blocks: ViewBlock[] = [];
    if (c.stuck_due.length > 0) {
      blocks.push({
        is: "list",
        word: "lesson_steps.due_stuck",
        lines: c.stuck_due.map((k) => ({
          text: [k.concept, w(LEVEL_WORD[k.level]), k.unit_title].filter(Boolean).join(" / "),
          key: k.key,
          mark: "warn" as const,
        })),
      });
    }
    if (!c.edition) {
      blocks.push(text("book", w("lesson_steps.no_book")));
    } else if (c.units.length === 0) {
      blocks.push(text("lesson_steps.units", w("lesson_steps.no_chapter")));
    } else {
      for (const u of c.units) {
        const page = u.page !== null ? `p.${u.page}` : w("lesson_steps.page_unknown");
        const whenWord = u.when === "today" ? w("today") : u.when === "behind" ? w("lesson_steps.earlier_unit") : w("lesson_steps.ahead_unit");
        const daily = c.skip_advanced
          ? `${w("basic")}: ${w(DAILY_WORD[u.basic.state])}`
          : `${w("basic")}: ${w(DAILY_WORD[u.basic.state])} / ${w("advanced")}: ${w(DAILY_WORD[u.advanced.state])}`;
        blocks.push({
          is: "list",
          word: "lesson_steps.units",
          lines: [
            { text: [u.printed_no ? `${u.printed_no}. ${u.title}` : u.title, whenWord, page].join(" / ") },
            { text: `${w("preview")}: ${w(STEP_WORD[u.preview])}`, ...(u.preview === "done" ? { mark: "good" as const } : u.preview === "open" ? { mark: "open" as const } : {}) },
            { text: `${w("blank_test")}: ${w(STEP_WORD[u.blank_test])}`, ...(u.blank_test === "done" ? { mark: "good" as const } : u.blank_test === "open" ? { mark: "open" as const } : {}) },
            { text: daily },
          ],
        });
      }
    }
    if (c.stuck_other.length > 0) {
      blocks.push({
        is: "list",
        word: "lesson_steps.other_stuck",
        lines: c.stuck_other.map((k) => ({
          text: [k.concept, w(LEVEL_WORD[k.level]), k.unit_title].filter(Boolean).join(" / "),
          key: k.key,
          mark: "open" as const,
        })),
      });
    }
    if (c.stuck_closed_today.length > 0) {
      blocks.push({
        is: "list",
        word: "lesson_steps.closed_today",
        lines: c.stuck_closed_today.map((k) => ({
          text: [k.concept, w(LEVEL_WORD[k.level]), k.unit_title].filter(Boolean).join(" / "),
          key: k.key,
          mark: "good" as const,
        })),
      });
    }
    return show(size, "lesson_steps", blocks, []);
  },
  press: (i, d, f) => {
    const c = d.content;
    const raw = (d.beside as { stuck_action?: z.infer<typeof stuckAction> } | undefined)?.stuck_action;
    const sa = raw ?? undefined;
    const stuckRowMatch = sa ? f.stuck.find((s) => s.key === sa.stuck_point) : undefined;
    if (sa && stuckRowMatch) {
      if (sa.do === "close_stuck") {
        return {
          do: "close_stuck",
          stuck_point: sa.stuck_point,
          end: sa.end,
          ...(sa.reason ? { reason: sa.reason } : {}),
          on: i.day,
          sees: [`stuck_point:${sa.stuck_point}`],
        };
      }
      if (c.next_lesson) {
        return {
          do: "ask_stuck",
          stuck_point: sa.stuck_point,
          level: sa.level,
          ask_on: c.next_lesson,
          ...(stuckRowMatch.ask_unit ? { ask_unit: stuckRowMatch.ask_unit } : {}),
          sees: [`stuck_point:${sa.stuck_point}`],
        };
      }
    }
    const targetUnit = i.unit ?? c.current_unit ?? c.units[0]?.key ?? "";
    return {
      do: "keep_step",
      student: i.student,
      unit: targetUnit,
      step: "preview",
      done: true,
      on: i.day,
      sees: [],
    };
  },
  fixtures: {
    ok: fx({}),
    refused: fx({
      input: { student: PUPILS.vega.key, day: TODAY, unit: "ZZ01|missing" },
      facts: {
        ...BASE_FACTS,
        units: [...BASE_UNITS, { key: "ZZ01|missing", parent: "ZZ01|10", level: "small", title: "Missing", printed_no: "9", position: 99, page: 0, paper_no: "" }],
      },
      edits: { unit: "ZZ01|missing" },
      stops: [],
      ends: "refused",
    }),
    drift: fx({
      input: { student: PUPILS.altair.key, day: TODAY },
      facts: { ...BASE_FACTS, books: [{ ...BASE_BOOK, key: `${PUPILS.altair.key}|ZZ01` }], stuck: [STUCK_ROW] },
      edits: { stuck_action: { do: "close_stuck", stuck_point: STUCK, end: "wrote_it" } },
      stops: [],
      ends: "question",
    }),
    unverified: fx({ ends: "not_kept" }),
  },
});
