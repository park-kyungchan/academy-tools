/** Was the homework done? One press when all is there. Nothing leaves the house; the grade goes out with the record. */
import { z } from "zod";
import { BYTES, bytesIn, within } from "../../bounds.ts";
import { HOMEWORK, PUPILS } from "../../invented/class.ts";
import { evidenceSchema } from "../../rules/evidence.ts";
import { inOrder, readLine } from "../../rules/homework-how.ts";
import { matchTorn, partsOf, shareDone } from "../../rules/propose.ts";
import { ABSENT_REASONS, CORRECTIONS, HOMEWORK_HOWS, HOMEWORK_ON, type HomeworkHow } from "../../vocabulary.ts";
import { job, type Fixture } from "../kind.ts";
import { inLine, objectOf, show, text } from "../parts.ts";

const input = z.object({ student: z.string().min(1), homework: z.string().min(1), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const unitRef = z.union([z.string(), z.looseObject({ native_key: z.string() })]);
const boardLite = z.array(z.looseObject({
  part: z.string(),
  key: z.string(),
  about: z.string(),
  label: z.string(),
  state: z.string(),
  kind: z.string().default(""),
  early: z.number().int().default(0),
})).default([]);
const bookLite = z.array(z.looseObject({ key: z.string(), title: z.string() })).default([]);
const facts = z.object({
  homework: objectOf({
    text: z.string(),
    state: z.string(),
    item_count: z.number().int().optional(),
    item_count_known: z.number().int().optional(),
    free_days: z.number().int().optional(),
    given_on: z.string().optional(),
    due_on: z.string(),
    units: z.array(unitRef).optional(),
    parts: z.array(z.object({ line: z.number().int(), on: z.enum(HOMEWORK_ON), key: z.string(), how: z.enum(HOMEWORK_HOWS) })).optional(),
    not_done: z.array(z.string()).optional(),
    done_percent: z.number().int().optional(),
    grade: z.string().optional(),
    absent_reason: z.string().optional(),
  }),
  board: boardLite,
  book: bookLite,
  evidence: evidenceSchema.optional(),
});
const edits = z.object({
  /** Indices of tabs torn off from `partsOf(text).parts`, so two equal lines stay distinct. */
  torn: z.array(z.number().int().min(0)).max(30).optional(),
  /** Direct line texts not done (kept for callers that pass strings). */
  not_done: z.array(within(BYTES.say, 0)).max(30).optional(),
  grade: within(BYTES.code, 0).optional(),
  absent_reason: within(BYTES.say, 0).optional(),
  correction: z.enum(CORRECTIONS).optional(),
  rule: within(BYTES.code, 0).optional(),
  proposed: z.record(z.string(), z.unknown()).refine((x) => bytesIn(JSON.stringify(x)) <= BYTES.proposed, { message: `at most ${BYTES.proposed} bytes` }).optional(),
  blind: z.boolean().optional(),
});

type Input = z.infer<typeof input>;
type Facts = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;

export interface TabInfo {
  index: number;
  text: string;
  items: number | null;
  torn: boolean;
  /** How it was to be done: kept with the homework, else as its own words say. */
  hows: HomeworkHow[];
  /** Set only when the homework says which unit the line is about, or names one unit; never guessed from line words. */
  unit_key: string | null;
  unit_title: string | null;
}
export interface UnitInfo { key: string; title: string | null }
export interface Content {
  all_done: boolean;
  /** Share of tabs done (0..100), or -1 when excused (no share shown). */
  done_percent: number;
  not_done: string[];
  grade?: string;
  absent_reason?: string;
  correction?: (typeof CORRECTIONS)[number];
  rule?: string;
  proposed?: Record<string, unknown>;
  blind?: boolean;
  text: string;
  /** Deadline header cut by `partsOf`, never a tab. */
  due: string | null;
  /** Homework state in store (`given`, `checked`, `excused`, or `""` when missing). */
  state: string;
  standing_state?: string;
  standing_grade?: string;
  standing_absent?: string;
  standing_not_done?: string[];
  item_count: number | null;
  free_days: number;
  open_today: number;
  tabs: TabInfo[];
  /** Units named by the homework; `title` is null when unknown (never the raw key). */
  units: UnitInfo[];
}

function editionOf(board: unknown): string {
  if (!Array.isArray(board)) return "";
  const all = board.filter((r): r is { part: string; about: string; kind?: string; state?: string } => typeof r === "object" && r !== null && (r as { part?: unknown }).part === "book" && typeof (r as { about?: unknown }).about === "string");
  const books = all.filter((b) => b.state === undefined || b.state === "in_use");
  const pool = books.length ? books : all;
  return (pool.find((b) => b.kind === "main") ?? pool[0])?.about ?? "";
}

/** Matches each stored `not_done` line to one distinct tab index, preserving equal lines as separate tabs. */
const isAbsentReason = (v: string): boolean => (ABSENT_REASONS as readonly string[]).includes(v);

const SAMPLE_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 2, 3문항";
const given = {
  key: HOMEWORK.vega,
  revision: "r1",
  props: {
    text: SAMPLE_TEXT,
    state: "given",
    item_count: 8,
    free_days: 4,
    given_on: "2027-01-06",
    due_on: "2027-01-11",
    units: [{ type: "book_unit", native_key: "ZZ01|12|2" }],
  },
};
const sampleBoard = [
  { part: "book", key: "b1", about: "ZZ01", label: "Orrery 1-1", state: "in_use", kind: "main", early: 0 },
  { part: "item", key: "i1", about: "ZZ01|11|1", label: "2", state: "open", kind: "section", early: 0 },
];
const sampleBook = [{ key: "ZZ01|12|2", title: "Step 2" }];
const base: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: "2027-01-11" },
  facts: { homework: given, board: sampleBoard, book: sampleBook },
  edits: { torn: [1, 2], grade: "3" },
  stops: [],
  ends: "kept",
};

export default job<Input, Facts, Edits, Content>({
  id: "homework_check", input, facts, edits,
  reads: (i) => [
    { name: "homework", from: "object", type: "homework", key: i.homework },
    { name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } },
    { name: "book", from: "store", fn: "sql_book", args: (f) => ({ edition: editionOf(f["board"]) }) },
    { name: "evidence", from: "evidence" },
  ],
  derive: (i, f, e) => {
    const h = f.homework?.props, checked = h !== undefined && h.state !== "given";
    const parsed = partsOf(h?.text ?? ""), parts = parsed.parts;
    const hasCheckEdit = e.torn !== undefined || e.not_done !== undefined || e.grade !== undefined;
    const isExcused = e.absent_reason !== undefined || (h?.state === "excused" && !hasCheckEdit);
    const absent = isExcused ? (e.absent_reason ?? (h?.state === "excused" ? h.absent_reason : undefined)) : undefined;
    const rawGrade = isExcused ? undefined : (e.grade ?? (checked ? (h?.grade || undefined) : undefined));
    const standingAllMissing = h?.state === "checked" && h.grade === "0" && parts.length > 0 && matchTorn(parts, h.not_done ?? []).indices.length === parts.length;
    const resetFromNotDone = !isExcused && e.torn === undefined && e.not_done === undefined && standingAllMissing && e.grade !== undefined && e.grade !== "0";
    const baseNotDone = e.not_done ?? (checked && !resetFromNotDone ? (h?.not_done ?? []) : []);
    const matched = e.torn !== undefined
      ? { indices: [...new Set(e.torn)].filter((idx) => idx >= 0 && idx < parts.length).sort((a, b) => a - b), unmatched: [] as string[] }
      : matchTorn(parts, baseNotDone);
    const baseList = e.torn !== undefined ? matched.indices.map((idx) => parts[idx]!.text) : baseNotDone;
    // "Not done" (미숙제, code "0") with nothing torn means nothing was done: every line, 0%, all_done false.
    const markAllMissing = !isExcused && rawGrade === "0" && matched.indices.length === 0 && baseList.length === 0;
    const tornIndices = isExcused ? [] : markAllMissing ? parts.map((_, idx) => idx) : matched.indices;
    const tornSet = new Set(tornIndices);
    const notDone = isExcused ? [] : markAllMissing ? parts.map((p) => p.text) : baseList;
    const all = !isExcused && rawGrade !== "0" && notDone.length === 0;
    // Share is counted by tabs (`shareDone`), never by `item_count`; excused carries -1 (no share shown).
    const keepStoredShare = !isExcused && !markAllMissing && e.torn === undefined && e.not_done === undefined
      && h?.state === "checked" && matched.unmatched.length > 0 && h.done_percent !== undefined && h.done_percent >= 0 && h.done_percent < 100;
    const donePercent = isExcused
      ? -1
      : markAllMissing
        ? 0
        : keepStoredShare
          ? h!.done_percent!
          : shareDone(parts.length, e.torn !== undefined ? tornIndices.length : Math.min(parts.length, notDone.length));

    const titles = new Map<string, string>();
    const boardRows = f.board ?? [], bookRows = f.book ?? [];
    for (const r of boardRows) if (r.part === "section" && r.about && r.label) titles.set(r.about, r.label);
    for (const u of bookRows) if (u.key && u.title) titles.set(u.key, u.title);
    const unitKeys = [...new Set((h?.units ?? []).map((u) => (typeof u === "string" ? u : u.native_key)).filter(Boolean))];
    const units: UnitInfo[] = unitKeys.map((key) => ({ key, title: titles.get(key) ?? null }));
    // Only assign a unit to tabs when the homework names exactly one unit. Never guess from line words.
    const soleUnit = units.length === 1 ? units[0]! : null;
    const kept = h?.parts ?? [];
    const tabs: TabInfo[] = parts.map((p, index) => {
      const unitKey = kept.length > 0
        ? (kept.find((x) => x.line === index && x.on === "book_unit")?.key ?? null)
        : (soleUnit ? soleUnit.key : null);
      return {
        index,
        hows: kept.some((x) => x.line === index) ? inOrder(kept.filter((x) => x.line === index).map((x) => x.how)) : readLine(p.text).hows,
        text: p.text,
        items: p.items,
        torn: tornSet.has(index),
        unit_key: unitKey,
        unit_title: soleUnit && unitKey === soleUnit.key ? soleUnit.title : null,
      };
    });
    const openToday = boardRows.filter((r) => r.part === "item" && r.early === 0).length;
    const withProposal = e.rule !== undefined && e.proposed !== undefined;
    const standingGrade = checked && h?.state === "checked" && h.grade ? h.grade : undefined;
    const standingAbsent = checked && h?.state === "excused" && h.absent_reason ? h.absent_reason : undefined;
    const standingNotDone = checked && h?.state === "checked" && h.not_done?.length ? [...h.not_done] : undefined;

    return {
      subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [],
      content: {
        all_done: all,
        done_percent: donePercent,
        not_done: notDone,
        text: h?.text ?? "",
        due: parsed.due,
        state: h?.state ?? "",
        item_count: h?.item_count ?? null,
        free_days: h?.free_days ?? 0,
        open_today: openToday,
        tabs,
        units,
        ...(rawGrade !== undefined ? { grade: rawGrade } : {}),
        ...(absent !== undefined ? { absent_reason: absent } : {}),
        ...(e.correction !== undefined ? { correction: e.correction } : {}),
        ...(withProposal ? { rule: e.rule!, proposed: e.proposed! } : {}),
        ...(e.blind !== undefined ? { blind: e.blind } : {}),
        ...(checked ? { standing_state: h!.state } : {}),
        ...(standingGrade !== undefined ? { standing_grade: standingGrade } : {}),
        ...(standingAbsent !== undefined ? { standing_absent: standingAbsent } : {}),
        ...(standingNotDone !== undefined ? { standing_not_done: standingNotDone } : {}),
      },
      stops: !h ? ["homework_missing"] : checked && !e.correction ? ["correction_missing"] : !checked && e.correction ? ["correction_of_nothing"] : [],
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content, excused = c.absent_reason !== undefined;
    const namedUnits = c.units.filter((u): u is { key: string; title: string } => u.title !== null);
    const blocks = [
      ...(c.due ? [text("hw_due", c.due)] : []),
      ...(excused
        ? [{ is: "list" as const, word: "excused", lines: [isAbsentReason(c.absent_reason!) ? { text: "", kind: "excused", choice: c.absent_reason!, mark: "warn" as const } : { text: c.absent_reason!, mark: "warn" as const }] }]
        : []),
      { is: "list" as const, word: "homework", lines: c.tabs.map((t) => ({ text: t.text, mark: (t.torn ? "open" : "good") as "open" | "good" })) },
      ...(!excused ? [{ is: "meter" as const, word: "done_share", n: c.done_percent, of: 100 }] : []),
      text("hw_facts", inLine(c.item_count ?? "unknown", c.free_days, c.open_today)),
      ...(namedUnits.length > 0 ? [{ is: "list" as const, word: "hw_units", lines: namedUnits.map((u) => ({ text: u.title })) }] : []),
      ...(!excused && c.not_done.length > 0 ? [{ is: "list" as const, word: "not_done", lines: c.not_done.map((t) => ({ text: t, mark: "open" as const })) }] : []),
    ];
    return show(size, "homework_check", blocks, []);
  },
  press: (i, d) => {
    const c = d.content, excused = c.absent_reason !== undefined, withProposal = c.rule !== undefined && c.proposed !== undefined;
    return {
      do: "check_homework",
      homework: i.homework,
      all_done: excused ? false : c.all_done,
      not_done: excused ? [] : c.not_done,
      done_percent: excused ? 0 : c.done_percent,
      ...(excused ? {} : c.grade !== undefined ? { grade: c.grade } : {}),
      ...(excused && c.absent_reason !== undefined ? { absent_reason: c.absent_reason } : {}),
      ...(c.correction !== undefined ? { correction: c.correction } : {}),
      ...(withProposal ? { rule: c.rule!, proposed: c.proposed! } : {}),
      blind: c.blind ?? false,
      sees: [`homework:${i.homework}`],
    };
  },
  beside: (_d, f) => (f.evidence ? { evidence: f.evidence } : undefined),
  besideShape: z.object({ evidence: evidenceSchema }),
  fixtures: {
    ok: base,
    refused: { ...base, facts: { ...base.facts, homework: { ...given, props: { ...given.props, state: "checked" } } }, stops: ["correction_missing"], ends: "stopped" },
    // Another device checked it since the page was drawn.
    drift: { ...base, edits: { torn: [] }, ends: "question" },
    unverified: { ...base, ends: "not_kept" },
  },
});
