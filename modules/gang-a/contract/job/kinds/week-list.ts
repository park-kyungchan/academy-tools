/** What came of his decisions, and how the rules that propose are doing (specs/gang-a/jobs.md, R50 to R52). Nothing leaves the house. */
import { z } from "zod";
import { OLD_DONE, PUPILS, TODAY } from "../../invented/class.ts";
import { addDays, checkOn, DONE_ITEMS, doneMayBeWrong, RATE_DAYS, RATE_ITEMS } from "../../rules.ts";
import { canonical } from "../../canonical.ts";
import { casesFromRows, eligibleCases, offer, type Replayable, type RuleCaseRow } from "../../rules/learn.ts";
import { matchTorn, parseVersion, partsOf, ruleName, shareDone, type HomeworkSettings } from "../../rules/propose.ts";
import { REPLAYABLE } from "../../rules/replayable.ts";
import { CORRECTIONS, OUTCOMES, UNKNOWN_CAUSES, WEEKDAYS } from "../../vocabulary.ts";
import { say } from "../../words.ts";
import { job, type Fixture } from "../kind.ts";
import { objectOf, show, text } from "../parts.ts";
/**
 * A judged decision stays in sight, and can be corrected, for 56 days: a done is looked at after 42, and he may be two weeks late.
 * `sql_week` is asked in pieces of so many days: the store refuses an answer of more than 1 MiB, and the function keeps the oldest 5000 rows,
 * so one long question would first lose the newest decisions and then the whole tool.
 */
const PIECE_DAYS = 14;
const PIECES = ["week", "week_2", "week_3", "week_4"] as const;
/** The board tells section and title of a judged decision. It is asked for so many pupils and no more: it holds all that is open of each. */
const BOARD_PUPILS = 8;
/** Threshold used for homework pale guess (matches `homeworkAmount` good-homework share in rules/propose.ts). */
export const HOMEWORK_HELD_SHARE = 80;
/** What the lesson steps write as his expectation of a homework: then less than all of it is no "held". */
const ALL_OF_IT = "all done";
/** Threshold used for clinic pale guess (right share percent). */
export const CLINIC_HELD_SHARE = 80;

const dayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const input = z.object({
  day: dayStr,
  teacher: z.string().optional(),
  present: z.array(z.string()).optional(),
});

const dueRow = z.looseObject({
  key: z.string(),
  student: z.string(),
  kind: z.string(),
  choice: z.string(),
  expected: z.string(),
  check_on: z.string(),
  blind: z.number().int(),
  student_name: z.string(),
  decided_at: z.string(),
  proposal: z.string(),
  rule: z.string(),
  agrees: z.string(),
  unit_key: z.string(),
  unit_title: z.string(),
  item_label: z.string(),
  section_state_key: z.string(),
  section_state_revision: z.string(),
  standing_decision: z.string(),
  homework_state: z.string(),
  done_percent: z.string(),
  grade: z.string(),
  /** The homework line by line, and as JSON the lines that were not done. A store of before gives neither. */
  homework_text: z.string().optional(),
  homework_missing: z.string().optional(),
  unit_position: z.number().int(),
  paper_key: z.string(),
  paper_title: z.string(),
  paper_state: z.string(),
  items_total: z.string(),
  items_wrong: z.string(),
  ungraded: z.number().int(),
});

const lessonRow = z.looseObject({
  student: z.string(),
  name: z.string(),
  part: z.number().int(),
  class_label: z.string(),
  from_on: z.string(),
  state: z.string(),
});

const triesRow = z.looseObject({
  student: z.string(),
  section: z.string(),
  decision: z.string(),
  done_on: z.string(),
  items: z.number().int(),
  wrong: z.number().int(),
  own_items: z.number().int(),
  own_wrong: z.number().int(),
});

const examRow = z.looseObject({
  paper: z.string(),
  number: z.number().int(),
  expected_percent: z.string(),
  sat: z.number().int(),
  wrong: z.string(),
  unsolved: z.string(),
  ungraded: z.string(),
});

const ruleRow = z.looseObject({
  key: z.string(),
  revision: z.string(),
  version: z.string(),
  state: z.string(),
  fault: z.string(),
  changed_at: z.string(),
  cases: z.number().int(),
  same: z.number().int(),
  blind: z.number().int(),
  blind_differ: z.number().int(),
});

const weekRow = z.looseObject({
  key: z.string(),
  student: z.string(),
  kind: z.string(),
  proposal: z.string(),
  choice: z.string(),
  reason: z.string(),
  blind: z.number().int(),
  on_paper_first: z.number().int(),
  corrected: z.string(),
  verdict: z.string(),
  outcome: z.string(),
  rule: z.string(),
  agrees: z.number().int(),
  copied: z.number().int(),
  decided_at: z.string(),
  cause: z.string(),
  excused: z.number().int(),
  outcome_text: z.string(),
  expected: z.string(),
  check_on: z.string(),
});

const boardLite = z.looseObject({
  part: z.string(),
  student: z.string(),
  key: z.string(),
  revision: z.string(),
  about: z.string(),
  label: z.string(),
  state: z.string(),
  text: z.string(),
});

const seenEntry = z.object({
  what: z.string(),
  value: z.string(),
  key: z.string(),
  revision: z.string(),
  read_at: z.string(),
});

const ruleCaseRow = z.looseObject({
  decision: z.string(),
  pupil: z.string(),
  decided_at: z.string(),
  blind: z.number().int(),
  choice: z.string(),
  units: z.string(),
  seen: z.string(),
  done_percent: z.string(),
  copied: z.number().int(),
});

const facts = z.object({
  due: z.array(dueRow),
  lesson: z.array(lessonRow),
  tries: z.array(triesRow),
  exams: z.array(examRow),
  rules: z.array(ruleRow),
  rule_cases: z.array(ruleCaseRow).optional(),
  week: z.array(weekRow),
  week_2: z.array(weekRow).optional(), week_3: z.array(weekRow).optional(), week_4: z.array(weekRow).optional(),
  /** Who is in his class today, with the name; empty or missing when nobody could say it. */
  pupils: z.array(z.looseObject({ student: z.string(), name: z.string() })).optional(),
  board: z.array(boardLite).optional(),
  inspected: objectOf({
    kind: z.string(),
    choice: z.string(),
    proposal: z.string().optional(),
    proposal_by: z.string(),
    proposal_version: z.string().optional(),
    seen: z.array(seenEntry),
    options: z.array(z.string()),
    reason_code: z.string().optional(),
    reason: z.string().optional(),
    expected: z.string().optional(),
    check_on: z.string().optional(),
    blind: z.boolean(),
    on_paper_first: z.boolean(),
    decided_at: z.string().optional(),
    rule: z.union([z.string(), z.looseObject({ native_key: z.string() })]).optional(),
    agrees: z.boolean().optional(),
  }).optional(),
});

const edits = z.object({
  /** Which decision is being pressed in single-press / fixture mode (`conform`). */
  decision: z.string().optional(),
  verdict: z.enum(OUTCOMES).optional(),
  cause: z.enum(UNKNOWN_CAUSES).optional(),
  text: z.string().optional(),
  excused: z.boolean().optional(),
  supersedes: z.string().optional(),
  correction: z.enum(CORRECTIONS).optional(),
  /** For `conform` drift fixture: reopen a section instead of recording outcome. */
  reopen_section: z.string().optional(),
  /** Which decision's kept screen ("That screen back then") is open. */
  inspect: z.string().optional(),
});

type Input = z.infer<typeof input>;
type Facts = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;

export type GuessVerdict = "held" | "not_held" | null;
/** `not_counted`: no reading counts for this decision, so nothing is said about tries. `almost`: most of a homework that was to come whole. */
export type GuessState = "holds" | "may_be_wrong" | "too_few_tries" | "not_known_yet" | "excused" | "ungraded" | "unknown" | "not_counted" | "almost" | "waived";

export interface ExamNumberRow {
  number: number;
  expected_percent: number | null;
  real_percent: number | null;
  sat: number;
  wrong: number | null;
  unsolved: number | null;
  ungraded: number | null;
}

export interface DueItem {
  key: string;
  student: string;
  student_name: string;
  in_lesson: boolean;
  /** He is in no class of the teacher today. False also when nobody could say it. */
  left: boolean;
  kind: string;
  choice_raw: string;
  expected_raw: string;
  check_on: string;
  decided_at: string;
  blind: boolean;
  rule: string;
  agrees: boolean | null;
  unit_key: string;
  unit_title: string;
  unit_position: number;
  item_label: string;
  section_state_key: string;
  section_state_revision: string;
  standing_decision: string;
  paper_key: string;
  paper_title: string;
  paper_state: string;
  homework_state: string;
  excused: boolean;
  done_percent: number | null;
  /** How much of it he brought, counted; null when the lines of the homework do not tell it. */
  done_count: DoneCount | null;
  grade: string;
  items: number | null;
  wrong: number | null;
  own_items: number | null;
  own_wrong: number | null;
  items_total: number | null;
  items_wrong: number | null;
  ungraded: number;
  exam_rows: ExamNumberRow[];
  guess: GuessVerdict;
  guess_state: GuessState;
  missing_tries: number;
  missing_own: number;
  /** True when this decision is a `done` / `done_no_working` on a section where he followed a rule. */
  rule_followed_done: boolean;
}

/** `items`: every line says how many items it has. `lines`: only the lines themselves can be counted. */
export interface DoneCount { of: number; done: number; unit: "items" | "lines" }
/**
 * `done_percent` is a share of the lines (`shareDone`), not of the items: half of the lines may be six of eight items. So the count comes from the
 * lines themselves, and only when they agree with the check. All of it and nothing of it are the same in every unit.
 */
export function doneCount(choice: string, percent: number, homework: string, missing: string): DoneCount | null {
  const n = Number(/^(\d+) items\b/.exec(choice)?.[1] ?? 0);
  if (n > 0 && (percent === 0 || percent === 100)) return { of: n, done: percent === 0 ? 0 : n, unit: "items" };
  const { parts } = partsOf(homework), torn = matchTorn(parts, JSON.parse(missing || "[]") as string[]);
  if (parts.length === 0 || torn.unmatched.length > 0 || shareDone(parts.length, torn.indices.length) !== percent) return null;
  const items = parts.map((p) => p.items), sum = (of: readonly (number | null)[]): number => of.reduce<number>((a, b) => a + (b ?? 0), 0);
  if (items.includes(null) || sum(items) === 0) return { of: parts.length, done: parts.length - torn.indices.length, unit: "lines" };
  return { of: sum(items), done: sum(items.filter((_, i) => !torn.indices.includes(i))), unit: "items" };
}

export interface JudgedItem {
  key: string;
  student: string;
  student_name: string;
  in_lesson: boolean;
  kind: string;
  choice_raw: string;
  expected_raw: string;
  reason_code: string;
  decided_at: string;
  check_on: string;
  blind: boolean;
  on_paper_first: boolean;
  rule: string;
  agrees: boolean | null;
  verdict: "held" | "not_held" | "unknown";
  outcome_key: string;
  cause: string;
  excused: boolean;
  outcome_text: string;
  /** Why he corrected the decision itself since then; empty while it stands. */
  corrected: string;
  section_state_key: string;
  section_state_revision: string;
  section_state: string;
  standing_decision: string;
  unit_title: string;
  /** True when this decision was a `done` / `done_no_working` on a section where he followed a rule. */
  rule_followed_done: boolean;
}

export interface RuleSummary {
  key: string;
  revision: string;
  version: string;
  state: "in_use" | "stopped";
  fault: string;
  changed_at: string;
  cases: number;
  same: number;
  blind: number;
  blind_differ: number;
}

export interface InspectedDecision {
  key: string;
  kind: string;
  choice_raw: string;
  proposal_by: string;
  proposal: string;
  rule: string;
  agrees: boolean | null;
  seen: { what: string; value: string; key: string; read_at: string }[];
  options: string[];
  reason_code: string;
  reason_text: string;
  expected_raw: string;
  check_on: string;
  blind: boolean;
  on_paper_first: boolean;
  decided_at: string;
}

export interface LearnOffer {
  sentence_new: string;
  met_now: number;
  met_new: number;
  of: number;
  /** Up to three differing decisions he can open. */
  cases: string[];
  settles: {
    rule: string;
    settings: HomeworkSettings;
    offer: {
      met_now: number;
      met_new: number;
      of: number;
      pupils: number;
      cases: string[];
    };
  };
}

export interface LearnCard {
  rule: string;
  sentence_now: string;
  offer: LearnOffer | null;
  cases_so_far: number;
  back: HomeworkSettings | null;
}

/** Build Q14 learning card data for each rule in `rules` that can learn. */
export function learnCards(
  rules: readonly Pick<RuleSummary, "key" | "version" | "state">[],
  ruleCases: readonly RuleCaseRow[],
  today: string,
  registry: Readonly<Record<string, Replayable<HomeworkSettings>>> = REPLAYABLE,
): LearnCard[] {
  const out: LearnCard[] = [];
  for (const r of rules) {
    const def = registry[r.key];
    if (!def) continue;
    const current = parseVersion(r.version).settings ?? def.start;
    const cases = casesFromRows(ruleCases);
    const cases_so_far = eligibleCases(cases).length;
    const found = r.state === "in_use" ? offer(def, current, cases, today) : null;
    const back = canonical(current) !== canonical(def.start) ? def.start : null;
    out.push({
      rule: r.key,
      sentence_now: def.sentence(current),
      offer: found ? {
        sentence_new: found.sentence_new,
        met_now: found.met_now,
        met_new: found.met_new,
        of: found.of,
        cases: found.cases.slice(-3),
        settles: {
          rule: `${r.key}@${r.version}`,
          settings: found.settings,
          offer: {
            met_now: found.met_now,
            met_new: found.met_new,
            of: found.of,
            pupils: found.pupils,
            cases: found.cases,
          },
        },
      } : null,
      cases_so_far,
      back,
    });
  }
  return out;
}

export interface Content {
  day: string;
  monday: boolean;
  due: DueItem[];
  judged: JudgedItem[];
  rules: RuleSummary[];
  learn: LearnCard[];
  inspected: InspectedDecision | null;
  inspect_requested: string | null;
  target: {
    mode: "outcome" | "reopen";
    decision: string;
    verdict: "held" | "not_held" | "unknown";
    cause?: (typeof UNKNOWN_CAUSES)[number];
    text?: string;
    excused: boolean;
    supersedes?: string;
    correction?: (typeof CORRECTIONS)[number];
    section_state?: string;
  };
}

/** Weekday key (`mon`..`sun`) for a YYYY-MM-DD calendar date. */
export function weekdayOf(day: string): (typeof WEEKDAYS)[number] {
  const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return WEEKDAYS[dow]!;
}

const isProvenChoice = (choice: string): boolean => choice === "done" || choice === "done_no_working";
const parseOptInt = (s: string): number | null => (s.trim() !== "" && /^-?\d+$/.test(s.trim()) ? Number(s.trim()) : null);
const ruleKeyOf = (v: unknown): string => {
  if (typeof v === "string") return ruleName(v);
  if (typeof v === "object" && v !== null && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string") {
    return ruleName((v as { native_key: string }).native_key);
  }
  return "";
};

const dueStudents = (due: unknown): string[] =>
  Array.isArray(due) ? [...new Set((due as { student?: unknown }[]).map((r) => (typeof r.student === "string" ? r.student : "")).filter(Boolean))].sort() : [];

const examPapers = (due: unknown): string[] =>
  Array.isArray(due) ? [...new Set((due as { kind?: unknown; paper_key?: unknown }[]).filter((r) => r.kind === "choose_exam_items" && typeof r.paper_key === "string" && r.paper_key !== "").map((r) => r.paper_key as string))].sort() : [];

type WeekRow = z.infer<typeof weekRow>;
const weeksOf = (f: Readonly<Record<string, unknown>>): WeekRow[] => PIECES.flatMap((name) => (Array.isArray(f[name]) ? (f[name] as WeekRow[]) : []));
/** What the board is asked: first the pupils of a done that did not hold (its section may be opened again), then those judged last; and no day more than they need. */
const boardAsk = (f: Readonly<Record<string, unknown>>, day: string): { students: string[]; today: string; recent: string } => {
  const rows = weeksOf(f).filter((r) => r.copied === 0 && r.kind === "judge_section" && r.student !== "" && r.verdict !== "" && r.corrected === "");
  const fell = (r: WeekRow): number => Number(r.verdict === "not_held");
  rows.sort((a, b) => fell(b) - fell(a) || (a.decided_at < b.decided_at ? 1 : a.decided_at > b.decided_at ? -1 : 0));
  const students = [...new Set(rows.map((r) => r.student))].slice(0, BOARD_PUPILS), days = rows.filter((r) => students.includes(r.student)).map((r) => r.decided_at.slice(0, 10)).sort();
  return { students: students.sort(), today: day, recent: days.length > 0 ? addDays(days[0]!, -1) : day };
};

/** Translates a `choice` value from `sql_decisions_due` / `sql_week` into teacher words (never raw English templates or keys). */
export function translateChoice(
  kind: string,
  raw: string,
  info: { unit_title?: string; item_label?: string; paper_title?: string },
  lang: "en" | "ko",
): string {
  const w = (code: string, fill?: Record<string, string | number>): string => {
    let s = say(code, lang);
    if (fill) for (const [k, v] of Object.entries(fill)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
  if (kind === "judge_section" || kind === "judge_item") {
    const label = raw === "done" || raw === "done_no_working" || raw === "assumed" || raw === "waived" || raw === "checked_on_paper" || raw === "open"
      ? w(raw)
      : w("not_known");
    const target = kind === "judge_section" ? (info.unit_title ?? "") : (info.item_label ? w("item_n", { n: info.item_label }) : "");
    return target ? `${target}: ${label}` : label;
  }
  if (kind === "set_homework") {
    const until = /^(\d+)\s+items\s+until\s+(\d{4}-\d{2}-\d{2})$/.exec(raw);
    if (until) return w("wl_choice_items_until", { n: Number(until[1]), day: until[2]! });
    const items = /^(\d+)\s+items$/.exec(raw);
    if (items) return w("wl_choice_items_n", { n: Number(items[1]) });
    return raw && !raw.includes("|") ? raw : w("not_known");
  }
  if (kind === "choose_clinic") {
    const m = /^(wrong_items|similar_items|retest):\s*(\d+)$/.exec(raw);
    if (m) return w("wl_choice_clinic_n", { kind: w(m[1]!), n: Number(m[2]) });
    if (info.paper_title) return info.paper_title;
    return w("choose_clinic");
  }
  if (kind === "choose_next") {
    if (info.unit_title) return w("wl_unit_next", { title: info.unit_title });
    return raw.includes("|") || raw === "" ? w("choose_next") : raw;
  }
  if (kind === "choose_exam_items") {
    const m = /^(\d+)\s+items$/.exec(raw);
    const count = m ? w("wl_choice_items_n", { n: Number(m[1]) }) : "";
    return [info.paper_title, count].filter(Boolean).join(" · ") || w("choose_exam_items");
  }
  return raw && !raw.includes("|") ? raw : w(kind);
}

/** Translates known English `expected` templates into teacher words while preserving custom teacher wording. */
export function translateExpected(raw: string, lang: "en" | "ko"): string {
  const MAP: Readonly<Record<string, string>> = {
    "first tries right later": "wl_exp_first_tries",
    "not missed later": "wl_exp_not_missed",
    "checked at the next lesson": "wl_exp_next_check",
    "solved again at the next lesson": "wl_exp_next_solve",
    "all done": "wl_exp_all_done",
    "section open for work again": "wl_exp_open_again",
    "solved right later": "wl_exp_solved",
    "next unit in book": "wl_exp_next_unit",
  };
  const code = MAP[raw.trim().toLowerCase()] ?? (/^\d+ items chosen$/.test(raw.trim()) ? "wl_exp_exam" : undefined);
  return code ? say(code, lang) : raw;
}

const seedDueRow = {
  key: OLD_DONE,
  student: PUPILS.vega.key,
  kind: "judge_section",
  choice: "done",
  expected: "first tries right later",
  check_on: TODAY,
  blind: 0,
  student_name: PUPILS.vega.name,
  decided_at: "2026-12-21T09:10:00Z",
  proposal: "",
  rule: "",
  agrees: "",
  unit_key: "ZZ01|11|1",
  unit_title: "Step 1",
  item_label: "",
  section_state_key: `${PUPILS.vega.key}|ZZ01|11|1`,
  section_state_revision: "r1",
  standing_decision: OLD_DONE,
  homework_state: "",
  done_percent: "",
  grade: "",
  unit_position: 3,
  paper_key: "",
  paper_title: "",
  paper_state: "",
  items_total: "",
  items_wrong: "",
  ungraded: 0,
};

const baseFacts: Facts = {
  due: [seedDueRow],
  lesson: [{ student: PUPILS.vega.key, name: PUPILS.vega.name, part: 1, class_label: "Part 1", from_on: "2026-09-07", state: "here" }],
  tries: [{ student: PUPILS.vega.key, section: "ZZ01|11|1", decision: OLD_DONE, done_on: "2026-12-21", items: 8, wrong: 5, own_items: 48, own_wrong: 13 }],
  exams: [],
  rules: [{ key: "done_all_solved", revision: "r1", version: "1", state: "in_use", fault: "", changed_at: "2027-01-01T00:00:00Z", cases: 4, same: 4, blind: 1, blind_differ: 0 }],
  week: [],
};

/** The list is of the one who looks at it (contract R59): another teacher's decisions are not his to judge. */
const hisOnly = (i: Input): { teacher?: string } => (i.teacher ? { teacher: i.teacher } : {});

const base: Fixture<Input, Facts, Edits> = {
  input: { day: TODAY },
  facts: baseFacts,
  edits: { decision: OLD_DONE, verdict: "not_held" },
  stops: [],
  ends: "kept",
};

export default job<Input, Facts, Edits, Content>({
  id: "week_list",
  input,
  facts,
  edits,
  reads: (i, _dir, e) => [
    { name: "due", from: "store", fn: "sql_decisions_due", args: { today: i.day, ...hisOnly(i) } },
    { name: "lesson", from: "store", fn: "sql_lesson_part", args: { today: i.day, weekday: weekdayOf(i.day) } },
    { name: "tries", from: "store", fn: "sql_tries_of_due", args: (f) => ({ students: dueStudents(f["due"]), since: addDays(i.day, -RATE_DAYS) }) },
    { name: "exams", from: "store", fn: "sql_exam_outcomes", args: (f) => ({ papers: examPapers(f["due"]) }) },
    { name: "rules", from: "store", fn: "sql_rules", args: {} },
    {
      name: "rule_cases",
      from: "store",
      fn: "sql_rule_cases",
      args: (f) => {
        const list = Array.isArray(f["rules"]) ? (f["rules"] as { key: string; changed_at?: string }[]) : [];
        const hw = list.find((r) => r.key === "homework_amount");
        return { rule: "homework_amount", since: hw?.changed_at ?? "" };
      },
    },
    ...PIECES.map((name, n) => ({ name, from: "store" as const, fn: "sql_week", args: { from_on: addDays(i.day, 1 - PIECE_DAYS * (n + 1)), until_on: addDays(i.day, -PIECE_DAYS * n), ...hisOnly(i) } })),
    { name: "pupils", from: "store", fn: "sql_week_records", args: { teacher: i.teacher ?? "", from_on: i.day, until_on: i.day } },
    { name: "board", from: "store", fn: "sql_board", args: (f) => boardAsk(f, i.day) },
    ...(e.inspect ? [{ name: "inspected", from: "object" as const, type: "lesson_decision", key: e.inspect }] : []),
  ],
  derive: (i, f, e) => {
    // Who is present is said by the one who asks (R50); else all who have a lesson that day, of either part.
    const lessonSet = new Set<string>(i.present ?? f.lesson.filter((r) => r.state === "here").map((r) => r.student));
    const boardRows = f.board ?? [];
    const pupilNames = new Map<string, string>(), inClass = new Set<string>([...(f.pupils ?? []), ...f.lesson].map((r) => r.student));
    for (const r of f.pupils ?? []) pupilNames.set(r.student, r.name);
    for (const r of f.lesson) pupilNames.set(r.student, r.name);
    for (const r of f.due) if (r.student && r.student_name) pupilNames.set(r.student, r.student_name);
    for (const r of boardRows) if (r.part === "pupil" && r.student && r.label) pupilNames.set(r.student, r.label);

    const triesByKey = new Map<string, z.infer<typeof triesRow>>();
    for (const t of f.tries) {
      triesByKey.set(`${t.student}|${t.section}|${t.decision}`, t);
    }
    const examsByPaper = new Map<string, z.infer<typeof examRow>[]>();
    for (const ex of f.exams) {
      const list = examsByPaper.get(ex.paper) ?? [];
      list.push(ex);
      examsByPaper.set(ex.paper, list);
    }
    const sectionByDecision = new Map<string, z.infer<typeof boardLite>>();
    for (const r of boardRows) {
      if (r.part === "section" && r.text) sectionByDecision.set(r.text, r);
    }

    const due: DueItem[] = f.due.map((r) => {
      const bareRule = r.rule ? ruleName(r.rule) : "";
      const agrees: boolean | null = bareRule ? (r.agrees === "yes" ? true : r.agrees === "no" ? false : null) : null;
      let guess: GuessVerdict = null;
      let guess_state: GuessState = "unknown";
      let missing_tries = 0;
      let missing_own = 0;
      let items: number | null = null;
      let wrong: number | null = null;
      let own_items: number | null = null;
      let own_wrong: number | null = null;
      let excused = false;
      let done_percent: number | null = null;
      let done_count: DoneCount | null = null;
      let items_total: number | null = null;
      let items_wrong: number | null = null;
      let exam_rows: ExamNumberRow[] = [];

      if (r.kind === "judge_section" || r.kind === "judge_item") {
        const t = triesByKey.get(`${r.student}|${r.unit_key}|${r.key}`);
        // `sql_tries_of_due` counts only for a section that stands done by this very decision. For anything else a missing row says nothing.
        const counts = r.kind === "judge_section" && isProvenChoice(r.choice) && r.standing_decision === r.key;
        if (t || counts) {
          items = t ? t.items : 0;
          wrong = t ? t.wrong : 0;
          own_items = t ? t.own_items : 0;
          own_wrong = t ? t.own_wrong : 0;
        }
        if (items === null || wrong === null || own_items === null || own_wrong === null) {
          guess_state = "not_counted";
        } else if (r.kind === "judge_section" && isProvenChoice(r.choice)) {
          const check = doneMayBeWrong({ items, wrong }, { items: own_items, wrong: own_wrong });
          guess_state = check;
          if (check === "may_be_wrong") guess = "not_held";
          else if (check === "holds") guess = "held";
          else if (check === "too_few_tries") missing_tries = Math.max(0, DONE_ITEMS - items);
          else if (check === "not_known_yet") missing_own = Math.max(0, RATE_ITEMS - (own_items - items));
        }
      } else if (r.kind === "set_homework") {
        const pct = parseOptInt(r.done_percent);
        if (r.homework_state === "excused" || pct === -1) {
          excused = true;
          guess_state = "excused";
          done_percent = null;
        } else if (r.homework_state === "checked" && pct !== null && pct >= 0 && pct <= 100) {
          done_percent = pct;
          done_count = doneCount(r.choice, pct, r.homework_text ?? "", r.homework_missing ?? "");
          const whole = r.expected.trim().toLowerCase() === ALL_OF_IT;
          guess = pct >= (whole ? 100 : HOMEWORK_HELD_SHARE) ? "held" : pct < HOMEWORK_HELD_SHARE ? "not_held" : null;
          guess_state = guess === "held" ? "holds" : guess === "not_held" ? "may_be_wrong" : "almost";
        }
      } else if (r.kind === "choose_clinic") {
        const tot = parseOptInt(r.items_total);
        const wr = parseOptInt(r.items_wrong);
        if (r.paper_state === "waived") {
          guess_state = "waived";
        } else if (r.ungraded > 0) {
          guess_state = "ungraded";
        } else if (tot !== null && tot > 0 && wr !== null && wr >= 0 && wr <= tot) {
          items_total = tot;
          items_wrong = wr;
          const rightShare = (100 * (tot - wr)) / tot;
          guess = rightShare >= CLINIC_HELD_SHARE ? "held" : "not_held";
          guess_state = guess === "held" ? "holds" : "may_be_wrong";
        }
      } else if (r.kind === "choose_exam_items") {
        const rows = (examsByPaper.get(r.paper_key) ?? []).slice().sort((a, b) => a.number - b.number);
        exam_rows = rows.map((ex) => {
          const exp = parseOptInt(ex.expected_percent);
          const wr = parseOptInt(ex.wrong);
          const un = parseOptInt(ex.unsolved);
          const ug = parseOptInt(ex.ungraded);
          const real_percent = ex.sat > 0 && wr !== null && (ug === null || ug === 0)
            ? Math.round((100 * (ex.sat - wr)) / ex.sat)
            : null;
          return { number: ex.number, expected_percent: exp, real_percent, sat: ex.sat, wrong: wr, unsolved: un, ungraded: ug };
        });
      }

      const rule_followed_done = r.kind === "judge_section" && isProvenChoice(r.choice) && bareRule !== "" && agrees === true;

      return {
        key: r.key,
        student: r.student,
        student_name: r.student_name || pupilNames.get(r.student) || "",
        in_lesson: r.student !== "" && lessonSet.has(r.student),
        left: r.student !== "" && (f.pupils?.length ?? 0) > 0 && !inClass.has(r.student),
        kind: r.kind,
        choice_raw: r.choice,
        expected_raw: r.expected,
        check_on: r.check_on,
        decided_at: r.decided_at,
        blind: r.blind === 1,
        rule: bareRule,
        agrees,
        unit_key: r.unit_key,
        unit_title: r.unit_title,
        unit_position: r.unit_position,
        item_label: r.item_label,
        section_state_key: r.section_state_key,
        section_state_revision: r.section_state_revision,
        standing_decision: r.standing_decision,
        paper_key: r.paper_key,
        paper_title: r.paper_title,
        paper_state: r.paper_state,
        homework_state: r.homework_state,
        excused,
        done_percent,
        done_count,
        grade: r.grade,
        items,
        wrong,
        own_items,
        own_wrong,
        items_total,
        items_wrong,
        ungraded: r.ungraded,
        exam_rows,
        guess,
        guess_state,
        missing_tries,
        missing_own,
        rule_followed_done,
      };
    });

    // R50: pupils of this lesson first, those who left the class last, then the newest section (`unit_position` desc), then newest decision, then key.
    due.sort((a, b) =>
      Number(b.in_lesson) - Number(a.in_lesson)
      || Number(a.left) - Number(b.left)
      || b.unit_position - a.unit_position
      || (a.decided_at < b.decided_at ? 1 : a.decided_at > b.decided_at ? -1 : 0)
      || (a.check_on < b.check_on ? -1 : a.check_on > b.check_on ? 1 : 0)
      || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    // Only his own judged decisions (exclude `copied === 1` rows from old records!).
    const judged: JudgedItem[] = weeksOf(f)
      .filter((w) => w.copied === 0 && w.outcome !== "" && (w.verdict === "held" || w.verdict === "not_held" || w.verdict === "unknown"))
      .map((w) => {
        const bareRule = w.rule ? ruleName(w.rule) : "";
        // Trap: `agrees` 0 also stands where there was no rule: read `rule` first!
        const agrees: boolean | null = bareRule ? w.agrees === 1 : null;
        const sec = sectionByDecision.get(w.key);
        const rule_followed_done = w.kind === "judge_section" && isProvenChoice(w.choice) && bareRule !== "" && agrees === true;
        return {
          key: w.key,
          student: w.student,
          student_name: pupilNames.get(w.student) ?? "",
          in_lesson: w.student !== "" && lessonSet.has(w.student),
          kind: w.kind,
          choice_raw: w.choice,
          expected_raw: w.expected,
          reason_code: w.reason,
          decided_at: w.decided_at,
          check_on: w.check_on,
          blind: w.blind === 1,
          on_paper_first: w.on_paper_first === 1,
          rule: bareRule,
          agrees,
          verdict: w.verdict as "held" | "not_held" | "unknown",
          outcome_key: w.outcome,
          cause: w.cause,
          excused: w.excused === 1,
          outcome_text: w.outcome_text,
          corrected: w.corrected,
          section_state_key: sec?.key ?? "",
          section_state_revision: sec?.revision ?? "",
          section_state: sec?.state ?? "",
          standing_decision: sec?.text ?? "",
          unit_title: sec?.label ?? "",
          rule_followed_done,
        };
      })
      .sort((a, b) =>
        Number(b.in_lesson) - Number(a.in_lesson)
        || (a.decided_at < b.decided_at ? 1 : a.decided_at > b.decided_at ? -1 : 0)
        || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    const rules: RuleSummary[] = f.rules.map((r) => ({
      key: ruleName(r.key),
      revision: r.revision,
      version: r.version,
      state: r.state === "stopped" ? "stopped" : "in_use",
      fault: r.fault,
      changed_at: r.changed_at,
      cases: r.cases,
      same: r.same,
      blind: r.blind,
      blind_differ: r.blind_differ,
    }));

    const inspObj = e.inspect && f.inspected && f.inspected.key === e.inspect ? f.inspected : null;
    const inspected: InspectedDecision | null = inspObj
      ? (() => {
        const p = inspObj.props;
        const rule = ruleKeyOf(p.rule);
        return {
          key: inspObj.key,
          kind: p.kind,
          choice_raw: p.choice,
          proposal_by: p.proposal_by,
          proposal: p.proposal ?? "",
          rule,
          agrees: rule ? (p.agrees ?? null) : null,
          seen: p.seen.map((s) => ({ what: s.what, value: s.value, key: s.key, read_at: s.read_at })),
          options: [...p.options],
          reason_code: p.reason_code ?? "",
          reason_text: p.reason ?? "",
          expected_raw: p.expected ?? "",
          check_on: p.check_on ?? "",
          blind: p.blind,
          on_paper_first: p.on_paper_first,
          decided_at: p.decided_at ?? "",
        };
      })()
      : null;

    const targetDecision = e.decision ?? due[0]?.key ?? "";
    const targetVerdict = e.verdict ?? "held";
    const existingOutcome = judged.find((j) => j.key === targetDecision)?.outcome_key;
    const stops: string[] = [];
    if (!e.reopen_section && e.decision !== undefined) {
      if (targetVerdict === "unknown" && !e.cause) stops.push("cause_missing");
      if (existingOutcome && !e.supersedes) stops.push("judged_already");
    }

    return {
      subject: "class:week",
      thing: i.day,
      day: i.day,
      recipient: "",
      base: "",
      decisions: [],
      sittings: [],
      stops,
      content: {
        day: i.day,
        monday: weekdayOf(i.day) === "mon",
        due,
        judged,
        rules,
        learn: learnCards(rules, f.rule_cases ?? [], i.day),
        inspected,
        inspect_requested: e.inspect ?? null,
        target: e.reopen_section
          ? {
            mode: "reopen",
            decision: targetDecision,
            verdict: "open" as unknown as "held",
            excused: false,
            section_state: e.reopen_section,
            ...(e.supersedes ? { supersedes: e.supersedes } : {}),
            ...(e.correction ? { correction: e.correction } : {}),
          }
          : {
            mode: "outcome",
            decision: targetDecision,
            verdict: targetVerdict,
            excused: e.excused ?? false,
            ...(e.cause ? { cause: e.cause } : {}),
            ...(e.text ? { text: e.text } : {}),
            ...(e.supersedes ? { supersedes: e.supersedes } : {}),
            ...(e.correction ? { correction: e.correction } : {}),
          },
      },
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const dueLines = c.due.map((r) => {
      const choice = translateChoice(r.kind, r.choice_raw, { unit_title: r.unit_title, item_label: r.item_label, paper_title: r.paper_title }, "en");
      const exp = r.expected_raw ? translateExpected(r.expected_raw, "en") : "";
      const who = (r.student_name || say(r.student === "" ? "wl_class_exam" : "wl_name_unknown", "en"));
      const came = r.excused
        ? say("wl_hw_excused", "en")
        : r.guess === "not_held"
          ? say("outcome.not_held", "en")
          : r.guess === "held"
            ? say("outcome.held", "en")
            : r.guess_state === "too_few_tries"
              ? say("wl_missing_tries_n", "en").replaceAll("{n}", String(r.missing_tries))
              : r.guess_state === "not_known_yet"
                ? say("wl_missing_own_n", "en").replaceAll("{n}", String(r.missing_own))
                : r.guess_state === "waived" ? say("wl_clinic_waived", "en")
                  : say("wl_no_outcome_yet", "en");
      const mark = r.guess === "not_held" ? ("warn" as const) : r.guess === "held" ? ("good" as const) : undefined;
      return { text: [who, choice, exp, came].filter(Boolean).join(" · "), ...(mark ? { mark } : {}) };
    });
    const ruleLines = c.rules.map((r) => {
      const name = say(r.key, "en");
      const same = r.cases > 0 ? say("wl_rule_same_n", "en").replaceAll("{same}", String(r.same)).replaceAll("{cases}", String(r.cases)) : say("wl_rule_no_cases", "en");
      const blind = r.blind > 0 ? say("wl_rule_blind_n", "en").replaceAll("{differ}", String(r.blind_differ)).replaceAll("{blind}", String(r.blind)) : say("wl_rule_no_blind", "en");
      const state = r.state === "stopped" ? say("wl_rule_stopped_why", "en").replaceAll("{why}", say(r.fault || "not_known", "en")) : say("wl_rule_in_use", "en");
      return { text: `${name}: ${same} · ${blind} · ${state}`, ...(r.state === "stopped" ? { mark: "warn" as const } : {}) };
    });
    const blocks = [
      ...(c.monday ? [text("wl_monday_all", c.day)] : []),
      { is: "list" as const, word: "wl_due", lines: dueLines },
      ...(c.judged.length > 0 ? [{
        is: "list" as const,
        word: "wl_judged",
        lines: c.judged.map((r) => ({
          text: [
            (r.student_name || say(r.student === "" ? "wl_class_exam" : "wl_name_unknown", "en")),
            translateChoice(r.kind, r.choice_raw, { unit_title: r.unit_title }, "en"),
            say(r.verdict === "held" ? "outcome.held" : r.verdict === "not_held" ? "outcome.not_held" : "unknown", "en"),
          ].join(" · "),
        })),
      }] : []),
      { is: "list" as const, word: "wl_rules", lines: ruleLines },
    ];
    // Keys on each line keep directly; never add a second main button in the foot.
    return show(size, "week_list", blocks, []);
  },
  press: (i, d) => {
    const t = d.content.target;
    if (t.mode === "reopen" && t.section_state) {
      return {
        do: "judge_section",
        section_state: t.section_state,
        verdict: "open",
        on: i.day,
        with_items: [],
        decided: {
          proposal_by: "nobody",
          seen: [],
          options: ["open"],
          blind: false,
          on_paper_first: false,
          expected: "section open for work again",
          check_on: checkOn("judge_section", i.day, addDays(i.day, 7)),
          ...(t.supersedes ? { supersedes: t.supersedes } : {}),
          ...(t.correction ? { correction: t.correction } : {}),
        },
        sees: [`section_state:${t.section_state}`],
      };
    }
    return {
      do: "record_outcome",
      decision: t.decision,
      verdict: t.verdict,
      ...(t.cause ? { cause: t.cause } : {}),
      evidence: [],
      ...(t.text ? { text: t.text } : {}),
      excused: t.excused,
      ...(t.supersedes ? { supersedes: t.supersedes } : {}),
      ...(t.correction ? { correction: t.correction } : {}),
      sees: [],
    };
  },
  fixtures: {
    ok: base,
    refused: { ...base, edits: { decision: "d-invented-hw-vega", verdict: "unknown" }, stops: ["cause_missing"], ends: "refused" },
    drift: {
      ...base,
      edits: { decision: OLD_DONE, reopen_section: `${PUPILS.vega.key}|ZZ01|11|1`, supersedes: OLD_DONE, correction: "new_fact" },
      stops: [],
      ends: "question",
    },
    unverified: { ...base, ends: "not_kept" },
  },
});
