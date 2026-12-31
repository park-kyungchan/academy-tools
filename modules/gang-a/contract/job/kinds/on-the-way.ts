/** A talk, a thought or a photo, taken down on the way (specs/gang-a/jobs.md, R72 to R74). Nothing leaves the house. */
import { z } from "zod";
import { BYTES, bytesIn } from "../../bounds.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import { addDays } from "../../rules.ts";
import { isMarkablePaper } from "../../store/papers.ts";
import { NOTE_KINDS, NOTE_WAYS, PHOTO_KINDS } from "../../vocabulary.ts";
import { job, type Facts, type Fixture } from "../kind.ts";
import { show, text } from "../parts.ts";

const DIGEST_RE = /^[0-9a-f]{64}$/;

const input = z.object({
  student: z.string().min(1).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const unreadRow = z.looseObject({
  key: z.string(),
  revision: z.string(),
  what: z.enum(["field_note", "photo"]),
  student: z.string().default(""),
  kind: z.string(),
  text: z.string().default(""),
  at: z.string().default(""),
  unit_key: z.string().default(""),
  unit_title: z.string().default(""),
  edition_key: z.string().default(""),
  edition_label: z.string().default(""),
});

const studentRow = z.looseObject({
  key: z.string(),
  name: z.string().default(""),
  slug: z.string().default(""),
  status: z.string().default("active"),
});

const bookRow = z.looseObject({
  key: z.string(),
  edition: z.string(),
  title: z.string().default(""),
  label: z.string().default(""),
  role: z.string().default(""),
  state: z.string().default("in_use"),
  at_unit: z.string().default(""),
});

const paperRow = z.looseObject({
  key: z.string(),
  student: z.string().default(""),
  title: z.string().default(""),
  kind: z.string().default(""),
  state: z.string().default(""),
  on_drive: z.number().int().default(0),
  first_no: z.string().default(""),
  item_count: z.string().default(""),
  sheet: z.string().default(""),
  made_on: z.string().default(""),
});

const unitRow = z.looseObject({
  key: z.string(),
  title: z.string().default(""),
});

const facts = z.object({
  unread: z.array(unreadRow).default([]),
  students: z.array(studentRow).default([]),
  books: z.array(bookRow).default([]),
  papers: z.array(paperRow).default([]),
  book: z.array(unitRow).default([]),
});

const edits = z.object({
  mode: z.enum(["talk", "thought", "photo"]).optional(),
  /** Empty string explicitly means "no pupil". */
  student: z.string().optional(),
  way: z.enum(NOTE_WAYS).optional(),
  text: z.string().optional(),
  photo_kind: z.enum(PHOTO_KINDS).optional(),
  /** Empty string explicitly means "no book". */
  edition: z.string().optional(),
  digest: z.string().regex(DIGEST_RE).optional(),
  /** Direct target for marking one unread note or photo read. */
  read: z.object({ what: z.enum(["field_note", "photo"]), key: z.string().min(1) }).optional(),
  marks: z.record(z.string(), z.record(z.string(), z.enum(["wrong", "blank"]))).optional(),
});

type Input = z.infer<typeof input>;
type FactsShape = z.infer<typeof facts>;
type Edits = z.infer<typeof edits>;

export interface OtwStudent { key: string; name: string }
export interface OtwBook { edition: string; label: string; state: string; role: string; at_unit: string }
export interface OtwPaper { key: string; title: string; daily: boolean; first: number | undefined; count: number; sheet: string; days: number }
export interface OtwUnread {
  key: string;
  revision: string;
  what: "field_note" | "photo";
  student: string;
  student_name: string;
  kind: string;
  /** Empty for photos so filenames/paths never leave the store into the view. */
  text: string;
  at: string;
  day: string;
  age_days: number | null;
  unit_key: string;
  unit_title: string | null;
  edition_key: string;
  edition_label: string | null;
}

export interface Content {
  mode: "talk" | "thought" | "photo";
  student: string;
  student_name: string;
  way: (typeof NOTE_WAYS)[number];
  text: string;
  photo_kind: (typeof PHOTO_KINDS)[number];
  edition: string;
  edition_label: string;
  digest: string;
  /** Unit where the pupil stood in the active book; "" when unknown (never falls back to first unit). */
  at_unit: string;
  at_unit_title: string | null;
  students: OtwStudent[];
  books: OtwBook[];
  papers: OtwPaper[];
  unread: OtwUnread[];
  read?: { what: "field_note" | "photo"; key: string };
}

/** Converts a UTC timestamp (`YYYY-MM-DDTHH:MM:SSZ`) to the lesson day in Seoul (UTC+9). */
export function seoulDayOf(utc: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(utc)) return "";
  const d = utc.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(utc)) return d;
  const hour = utc.length >= 13 ? Number(utc.slice(11, 13)) : 0;
  return Number.isFinite(hour) && hour >= 15 ? addDays(d, 1) : d;
}

function daysBetween(fromDay: string, toDay: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay)) return null;
  return Math.max(0, Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000));
}

function editionFor(f: Facts, editEdition: string | undefined): string {
  if (editEdition) return editEdition;
  const rows = Array.isArray(f["books"]) ? (f["books"] as { edition?: string; state?: string; role?: string }[]) : [];
  const inUse = rows.filter((b) => b.state === "in_use" && typeof b.edition === "string" && b.edition !== "");
  return (inUse.find((b) => b.role === "main") ?? inUse[0])?.edition ?? "";
}

const sampleStudents = [
  { key: PUPILS.mira.key, name: PUPILS.mira.name, slug: PUPILS.mira.key, status: "active" },
  { key: PUPILS.vega.key, name: PUPILS.vega.name, slug: PUPILS.vega.key, status: "active" },
];
const sampleBooks = [
  { key: `${PUPILS.mira.key}|ZZ01`, edition: "ZZ01", title: "Orrery 1-1", label: "Orrery 1-1", role: "main", state: "in_use", at_unit: "ZZ01|12" },
];
const sampleUnits = [
  { key: "ZZ01|10", title: "Whole numbers" },
  { key: "ZZ01|11", title: "Prime factors" },
  { key: "ZZ01|12", title: "Common divisors" },
];
const sampleUnread = [
  {
    key: "n-invented-1",
    revision: "r1",
    what: "field_note" as const,
    student: PUPILS.mira.key,
    kind: "talk",
    text: "Wants to finish unit 1 before the holidays end",
    at: "2027-01-09T02:00:00Z",
    unit_key: "",
    unit_title: "",
    edition_key: "",
    edition_label: "",
  },
];

const baseFacts: FactsShape = {
  unread: sampleUnread,
  students: sampleStudents,
  books: sampleBooks,
  papers: [],
  book: sampleUnits,
};

const okFixture: Fixture<Input, FactsShape, Edits> = {
  input: { student: PUPILS.mira.key, day: TODAY },
  facts: baseFacts,
  edits: { mode: "thought", way: "typed", text: "Needs a quick review of common divisors" },
  stops: [],
  ends: "kept",
};

export default job<Input, FactsShape, Edits, Content>({
  id: "on_the_way",
  input,
  facts,
  edits,
  reads: (i, _dir, e) => {
    const activeStudent = e.student !== undefined ? e.student : (i.student ?? "");
    return [
      { name: "unread", from: "store", fn: "sql_unread", args: {} },
      { name: "students", from: "store", fn: "sql_students", args: {} },
      { name: "books", from: "store", fn: "sql_pupil_books", args: { student: activeStudent } },
      { name: "papers", from: "store", fn: "sql_papers_open", args: { students: activeStudent ? [activeStudent] : [] } },
      { name: "book", from: "store", fn: "sql_book", args: (f) => ({ edition: editionFor(f, e.edition) }) },
    ];
  },
  derive: (i, f, e) => {
    const activeStudent = e.student !== undefined ? e.student : (i.student ?? "");
    const mode: Content["mode"] = e.mode ?? "thought";
    const way: Content["way"] = e.way ?? "typed";
    const noteText = e.text ?? "";
    const digest = e.digest ?? "";

    const students: OtwStudent[] = f.students
      .filter((s) => s.status === "active" || s.status === "onboarding" || s.key === activeStudent)
      .map((s) => ({ key: s.key, name: s.name || "" }));
    const studentNameMap = new Map(students.map((s) => [s.key, s.name]));
    for (const s of f.students) if (!studentNameMap.has(s.key)) studentNameMap.set(s.key, s.name || "");

    const books: OtwBook[] = f.books.map((b) => ({
      edition: b.edition,
      label: b.label || b.title || "",
      state: b.state,
      role: b.role,
      at_unit: b.at_unit,
    }));
    const bookLabelMap = new Map(books.filter((b) => b.label).map((b) => [b.edition, b.label]));
    const inUse = books.filter((b) => b.state === "in_use");
    const mainBook = inUse.find((b) => b.role === "main") ?? inUse[0];

    // Never fall back to the first unit of the book when at_unit is unknown!
    const atUnit = activeStudent ? (mainBook?.at_unit ?? "") : "";
    const unitTitles = new Map(f.book.filter((u) => u.key && u.title).map((u) => [u.key, u.title]));
    const atUnitTitle = atUnit ? (unitTitles.get(atUnit) ?? null) : null;

    const photoKind: Content["photo_kind"] = e.photo_kind ?? (activeStudent ? "marked_sheet" : "other");
    const activeEdition = e.edition !== undefined ? e.edition : (mainBook?.edition ?? "");
    const activeEditionLabel = activeEdition ? (bookLabelMap.get(activeEdition) ?? "") : "";

    const papers: OtwPaper[] = f.papers
      .filter((p) => !activeStudent || p.student === activeStudent)
      .filter(isMarkablePaper)
      .map((p) => ({
        key: p.key,
        title: p.title,
        daily: p.kind === "daily_test",
        first: p.first_no !== "" && /^\d+$/.test(p.first_no) ? Number(p.first_no) : undefined,
        count: p.item_count !== "" && /^\d+$/.test(p.item_count) ? Number(p.item_count) : 0,
        sheet: p.sheet,
        days: daysBetween(p.made_on, i.day) ?? 0,
      }));

    const unread: OtwUnread[] = f.unread.map((u) => {
      const day = seoulDayOf(u.at);
      const isPhoto = u.what === "photo";
      return {
        key: u.key,
        revision: u.revision,
        what: u.what,
        student: u.student,
        student_name: u.student ? (studentNameMap.get(u.student) ?? "") : "",
        kind: u.kind,
        // Never expose photo file path or digest in text.
        text: isPhoto ? "" : u.text,
        at: u.at,
        day,
        age_days: daysBetween(day, i.day),
        unit_key: isPhoto ? "" : u.unit_key,
        unit_title: !isPhoto && u.unit_key ? (u.unit_title || unitTitles.get(u.unit_key) || null) : null,
        edition_key: isPhoto ? u.edition_key : "",
        edition_label: isPhoto && u.edition_key ? (u.edition_label || bookLabelMap.get(u.edition_key) || null) : null,
      };
    });

    const stops: string[] = [];
    if (!e.read) {
      if (mode === "photo") {
        if (photoKind === "marked_sheet" && !activeStudent) stops.push("sheet_needs_pupil");
        else if (photoKind === "contents_page" && !activeEdition) stops.push("contents_need_book");
        else if (!digest) stops.push("file_missing");
      } else {
        if (mode === "talk" && !activeStudent) stops.push("talk_needs_pupil");
        else if (noteText.trim() === "") stops.push("text_empty");
        else if (bytesIn(noteText) > BYTES.field) stops.push("text_too_long");
      }
    }

    return {
      subject: activeStudent,
      ...(activeStudent ? { student: activeStudent } : {}),
      thing: "",
      day: i.day,
      recipient: "",
      base: "",
      decisions: [],
      sittings: [],
      stops,
      content: {
        mode,
        student: activeStudent,
        student_name: activeStudent ? (studentNameMap.get(activeStudent) ?? "") : "",
        way,
        text: noteText,
        photo_kind: photoKind,
        edition: activeEdition,
        edition_label: activeEditionLabel,
        digest,
        at_unit: atUnit,
        at_unit_title: atUnitTitle,
        students,
        books,
        papers,
        unread,
        ...(e.read ? { read: e.read } : {}),
      },
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const blocks = [
      text("otw_pupil_label", c.student_name || ""),
      ...(c.mode === "photo"
        ? [
            { is: "list" as const, word: "otw_photo_kind", lines: [{ text: "", kind: "photo", choice: c.photo_kind }] },
            ...(c.photo_kind === "contents_page" ? [text("otw_choose_book", c.edition_label)] : []),
          ]
        : [
            { is: "edit" as const, word: "otw_summary", field: "text", text: c.text, limit: BYTES.field },
            text("otw_at_unit", c.at_unit_title ?? ""),
          ]),
      {
        is: "list" as const,
        word: "otw_unread",
        lines: c.unread.map((u) => ({
          text: u.what === "photo" ? u.student_name : [u.student_name, u.text].filter(Boolean).join(" · "),
          mark: "open" as const,
        })),
      },
    ];
    // Our face owns the action keys so the foot never shows a second keep button.
    return show(size, "on_the_way", blocks, []);
  },
  press: (_i, d) => {
    const c = d.content;
    if (c.read) {
      return {
        do: "mark_read",
        what: c.read.what,
        key: c.read.key,
        sees: [`${c.read.what}:${c.read.key}`],
      };
    }
    if (c.mode === "photo") {
      return {
        do: "keep_photo",
        ...(c.student ? { student: c.student } : {}),
        kind: c.photo_kind,
        ...(c.photo_kind === "contents_page" && c.edition ? { edition: c.edition } : {}),
        digest: c.digest,
        sees: c.digest ? [`photo:${c.digest}`] : [],
      };
    }
    const kind: (typeof NOTE_KINDS)[number] = c.mode === "talk" ? "talk" : "thought";
    return {
      do: "keep_note",
      ...(c.student ? { student: c.student } : {}),
      kind,
      way: c.way,
      text: c.text,
      ...(c.student && c.at_unit ? { unit: c.at_unit } : {}),
      sees: [],
    };
  },
  fixtures: {
    ok: okFixture,
    refused: {
      input: { day: TODAY },
      facts: baseFacts,
      edits: { mode: "talk", student: "", way: "typed", text: "Spoke after class" },
      stops: ["talk_needs_pupil"],
      ends: "refused",
    },
    drift: {
      input: { student: PUPILS.mira.key, day: TODAY },
      facts: baseFacts,
      edits: { read: { what: "field_note", key: "n-invented-1" } },
      stops: [],
      ends: "question",
    },
    unverified: {
      ...okFixture,
      edits: { mode: "thought", way: "typed", text: "Offline thought" },
      ends: "not_kept",
    },
  },
});
