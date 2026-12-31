/**
 * From the rows of the board to what he sees: pupil, unit, section, item. Pure, so every rule about what stands
 * open is tried without a page. Nothing is dropped in silence: work that names no known unit gets a place of its own.
 */
import type { Board, BookUnit, PressAnswer } from "../contract/messages/api.ts";
import type { BoardPart, BoardRow } from "../contract/schema/functions.ts";
import { isFinished, VERDICTS, type Verdict } from "../contract/vocabulary.ts";

/** His own press on an object, laid over the row until the service has said the same. */
export interface Own {
  tap: string; /** Key of the decision this press makes. */ decision: string;
  /** How the plate stands by it: a verdict, `right` for a written answer that turned out right, `ungraded` when he takes a mark back. */
  state: string; how: "waiting" | "kept" | "question" | "refused";
  /** He took his own press back as a slip: then the thing stands as if he had never pressed. */
  slip?: boolean;
  /** Set when the press was a mark on a written answer. */
  mark?: "right" | "wrong" | "blank";
  /** Items the same press settled, and the section press an item was settled by. */
  with: readonly string[];
  /** How it stood before, and the decision that stood then: what a take-back returns to. */
  before: { state: string; decision: string; days: number };
  answer?: PressAnswer;
}
/** By `attempt_item:<key>` or `section_state:<key>`. */
export type Owns = ReadonlyMap<string, Own>;
export type RowMap = ReadonlyMap<string, BoardRow>;

export interface Item {
  is: "item"; key: string; object: string; number: number; label: string; days: number; state: string; kind: string; revision: string; decision: string;
  /** The finished word of his that the present one corrected; "" for none. */ was: string;
  open: boolean; own?: Own;
  /** From before his time: its age says nothing about him being late. */
  early?: boolean;
}
/** The place in the address where the work from before his time lies; no unit has this key. */
export const BEFORE = "before";
/** The unit, and in it the section, of work that names no place in a book. It has a key so that he can go there. */
export const LOOSE = "other";
export interface Section {
  is: "section"; key: string; object: string; stateKey: string; title: string; days: number; state: string; revision: string; decision: string; was: string;
  /** False: the store has no state for it, so there is nothing to judge. */
  known: boolean; open: boolean; own?: Own; items: Item[];
  /** Answers open since before the pupil came to him, their end not known. They stand on one plate a pupil, not here, until he says something to them. */
  before: Item[];
  /** The section itself was opened then, and he has said nothing to it: so it does not stand up. */
  early: boolean;
}
export interface Unit { key: string; no: string; /** Whether the number says which it is: a book may count its units from 1 again in each large one, and the second 1.1 needs its title. */ alone: boolean; title: string; large: string; book: string; sections: Section[]; count: number; days: number; today: boolean; /** Behind the unit of today: the pupil has been there. */ behind: boolean; open: boolean }
export interface Pupil { key: string; name: string; part: 1 | 2; book: string; toCome: boolean; units: Unit[]; today: string; count: number; days: number; /** Open answers from before his time. */ before: number; rest: BoardRow[]; /** The homework that he excused today, which "Here" gives back; "" for none. It waits for nobody, so it is not in `rest`. */ excused: string; /** The homework that he checked today (newest first), which can still be corrected (R7); "" for none. It waits for nobody, so it is not in `rest`. */ checked: string }
export type Held = Item | Section;

/** What a row of the board is in the store: a press names it by this type (contract R23). */
export const TYPE_OF: Readonly<Record<BoardPart, string>> = {
  pupil: "student", class: "enrollment", book: "student_book", section: "section_state", item: "attempt_item", homework: "homework", record: "lesson_record", paper: "paper",
  stuck: "stuck_point", effect: "effect", note: "field_note", photo: "photo", exception: "standard_exception", reminder: "reminder",
};
export const objectOf = (r: { part: BoardPart; key: string }): string => `${TYPE_OF[r.part]}:${r.key}`;
const PART_OF = new Map(Object.entries(TYPE_OF).map(([part, type]) => [type, part]));
/** The row of an object, as `rowId` names it; one that no row shows has none. */
export const rowOf = (object: string): string => { const cut = object.indexOf(":"); return `${PART_OF.get(object.slice(0, cut)) ?? ""}:${object.slice(cut + 1)}`; };
export const rowId = (r: { part: string; key: string }): string => `${r.part}:${r.key}`;
export const rowsById = (rows: readonly BoardRow[]): Map<string, BoardRow> => new Map(rows.map((r) => [rowId(r), r]));
const excused = (r: BoardRow): boolean => r.part === "homework" && r.state === "excused";
const checked = (r: BoardRow): boolean => r.part === "homework" && r.state === "checked";
export const daysBetween = (from: string, to: string): number => (from ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 864e5)) : 0);
/** The test an answer belongs to; its key is the start of the answer's key. */
export const sittingOf = (item: string): string => item.slice(0, item.lastIndexOf("|"));

/** The leaves of a book under the unit they stand in, in the order of the book. */
export function unitsOf(units: readonly BookUnit[]): { unit: BookUnit; no: string; large: string; sections: BookUnit[]; alone: boolean }[] {
  const by = new Map(units.map((u) => [u.key, u]));
  const up = (u: BookUnit): BookUnit[] => { const p = by.get(u.parent); return p ? [...up(p), u] : [u]; };
  const made = new Map<string, { unit: BookUnit; no: string; large: string; sections: BookUnit[]; alone: boolean }>();
  for (const u of [...units].sort((a, b) => a.position - b.position)) {
    if (u.level === "section") { const p = by.get(u.parent), m = p && made.get(p.key); if (m) m.sections.push(u); continue; }
    const way = up(u);
    made.set(u.key, { unit: u, no: way.map((x) => x.printed_no).filter(Boolean).join("."), large: way[0]!.title, sections: [], alone: true });
  }
  // A large unit that only holds smaller ones is a heading, not a plate.
  const holds = new Set(units.filter((u) => u.level !== "section").map((u) => u.parent));
  const plates = [...made.values()].filter((m) => m.sections.length > 0 || !holds.has(m.unit.key));
  const used = new Set([""]);
  for (const m of plates) { m.alone = !used.has(m.no); used.add(m.no); }
  return plates;
}

/** What his press says, unless the service has said no to it. */
const holds = (o: Own | undefined): o is Own => o !== undefined && o.how !== "refused" && o.how !== "question";
export const standsBy = holds;
/** What his own press corrected, by the rule of the board (`was` of `sql_board`): a slip that goes back to open work was no word at all. */
const wordBefore = (o: Own): string => { const { state, decision } = o.before, done = (s: string): boolean => (VERDICTS as readonly string[]).includes(s) && isFinished(s as Verdict); return !o.mark && decision !== "" && done(state) && !(o.slip && !done(o.state)) ? state : ""; };
const OPEN_STATE = (s: string): boolean => s === "ungraded" || !isFinished(s as Verdict);

export function pupilsOf(board: Pick<Board, "day" | "part">, rows: RowMap, books: ReadonlyMap<string, readonly BookUnit[]>, owns: Owns, words: { other: string }): Pupil[] {
  const byStudent = new Map<string, BoardRow[]>();
  for (const r of rows.values()) { const l = byStudent.get(r.student); if (l) l.push(r); else byStudent.set(r.student, [r]); }
  const pupils: Pupil[] = [];
  for (const [key, mine] of byStudent) {
    const row = mine.find((r) => r.part === "pupil");
    if (!row) continue;
    const inUse = mine.filter((r) => r.part === "book" && r.state === "in_use").sort((a, b) => Number(b.kind === "main") - Number(a.kind === "main") || a.day.localeCompare(b.day));
    const units: Unit[] = [], sections = new Map<string, Section>(), unitAt = new Map<string, Unit>();
    const section = (u: Unit, k: string, title: string): Section => {
      const s: Section = { is: "section", key: k, stateKey: `${key}|${k}`, object: `section_state:${key}|${k}`, title, days: 0, state: "", revision: "", decision: "", was: "", known: false, open: false, items: [], before: [], early: false };
      u.sections.push(s); sections.set(k, s); return s;
    };
    const unit = (u: Omit<Unit, "sections" | "count" | "days" | "open">): Unit => { const n: Unit = { ...u, sections: [], count: 0, days: 0, open: false }; units.push(n); unitAt.set(u.key, n); return n; };
    const today = inUse[0]?.text ?? "";
    for (const b of inUse) for (const m of unitsOf(books.get(b.about) ?? [])) {
      const u = unit({ key: m.unit.key, no: m.no, alone: m.alone, title: m.unit.title, large: m.large, book: b.label, today: today === m.unit.key || m.sections.some((s) => s.key === today), behind: false });
      for (const s of m.sections) section(u, s.key, s.title);
    }
    const loose = (): Unit => unitAt.get(LOOSE) ?? unit({ key: LOOSE, no: "", alone: false, title: words.other, large: "", book: "", today: false, behind: true });

    // His own word ends it, "open" too: then it is work he knows of. Only a slip that he took back does not.
    const early = (r: BoardRow, own: Own | undefined): boolean => r.early === 1 && !(holds(own) && own.state === "open" && !own.slip);
    for (const r of mine) if (r.part === "section") {
      const s = sections.get(r.about) ?? section(unitAt.get(r.kind) ?? loose(), r.about, r.label);
      const own = owns.get(s.object), state = holds(own) ? own.state : r.state;
      Object.assign(s, { known: true, state, revision: r.revision, decision: r.text, was: holds(own) ? wordBefore(own) : r.was, days: daysBetween(r.day, board.day), open: OPEN_STATE(state), early: early(r, own) });
      if (own) s.own = own;
    }
    for (const r of mine) if (r.part === "item") {
      const s = sections.get(r.about || LOOSE) ?? (() => { const u = unitAt.get(r.about) ?? loose(); return section(u, r.about || LOOSE, u.title); })();
      const object = `attempt_item:${r.key}`, own = owns.get(object), state = holds(own) ? own.state : r.state;
      const then = early(r, own);
      (then ? s.before : s.items).push({ is: "item", ...(then ? { early: true } : {}), key: r.key, object, number: r.n, label: r.label || String(r.n), days: daysBetween(r.day, board.day), state, kind: r.kind, revision: r.revision, decision: "", was: holds(own) ? wordBefore(own) : r.was, open: OPEN_STATE(state), ...(own ? { own } : {}) });
    }
    for (const u of units) {
      for (const s of u.sections) {
        for (const l of [s.items, s.before]) l.sort((a, b) => a.number - b.number || b.days - a.days);
        // Without an answer of then it can only stand as a section, like any other.
        s.early &&= s.before.length > 0;
        if (s.early) s.open = false;
      }
      const open = u.sections.flatMap((s) => s.items.filter((i) => i.open)), left = u.sections.filter((s) => s.open);
      u.count = open.length; u.open = open.length > 0 || left.length > 0;
      u.days = Math.max(0, ...open.map((i) => i.days), ...left.map((s) => s.days));
    }
    const now = units.findIndex((u) => u.today);
    units.forEach((u, i) => { if (u.key !== LOOSE) u.behind = i < now; });
    const cls = mine.find((r) => r.part === "class");
    pupils.push({ key, name: row.label, part: board.part, book: inUse[0]?.label ?? "", toCome: cls?.state === "to_come", units, today: units.find((u) => u.today)?.key ?? units[0]?.key ?? "",
      count: units.reduce((n, u) => n + u.count, 0), days: Math.max(0, ...units.map((u) => u.days)), before: units.reduce((n, u) => n + u.sections.reduce((m, s) => m + s.before.filter((i) => i.open).length, 0), 0),
      rest: mine.filter((r) => !["pupil", "class", "section", "item"].includes(r.part) && !excused(r) && !checked(r)), excused: mine.find(excused)?.key ?? "", checked: mine.filter(checked).sort((a, b) => b.day.localeCompare(a.day) || b.key.localeCompare(a.key))[0]?.key ?? "" });
  }
  return pupils.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export const allItems = (s: Section): Item[] => [...s.items, ...s.before];
/** The work from before his time where it lies in the book, a section as it was then. */
export const beforeOf = (p: Pupil): Unit[] => p.units.flatMap((u) => {
  const sections = u.sections.filter((s) => s.before.length > 0).map((s) => ({ ...s, items: s.before, before: [], open: OPEN_STATE(s.state) }));
  return sections.length ? [{ ...u, sections }] : [];
});
/** Whether anything of it is on the page, also what he has just settled: it lies flat in its place until he goes on. */
export const hasBefore = (p: Pupil): boolean => p.units.some((u) => u.sections.some((s) => s.before.length > 0));
/** A unit that holds nothing but such work has no place on the way. */
export const wayOf = (p: Pupil): Unit[] => p.units.filter((u) => u.key !== LOOSE || u.sections.some((s) => s.items.length > 0 || s.before.length === 0));

/** Where the ball lies: the first unit that stands up, and in it the first plate that does. Null: the way is level. */
export function stopOf(p: Pupil): { unit: string; section: string } | null {
  for (const u of p.units) if (u.open) { const s = u.sections.find((x) => x.open || x.items.some((i) => i.open)); if (s) return { unit: u.key, section: s.key }; }
  return null;
}

/** How high a plate stands, in weeks: its age, at most eight. Assumed catches half-way (his: it blocks until it is checked). */
export const FULL_WEEKS = 8;
export function weeksUp(open: boolean, days: number, state: string): number {
  if (!open) return 0;
  const w = Math.min(FULL_WEEKS, 0.8 + days / 7);
  return state === "assumed" ? Math.max(0.8, w / 2) : w;
}
/** A section stands for itself: as high as its oldest open work. */
export const sectionDays = (s: Section): number => Math.max(s.open ? s.days : 0, ...s.items.filter((i) => i.open).map((i) => i.days), 0);

/** Open items of this number, today's unit first, then the oldest; typing the number again goes to the next. */
export function itemsNumbered(p: Pupil, n: number, unit?: string): { unit: Unit; section: Section; item: Item }[] {
  const first = unit ?? p.today;
  return p.units.flatMap((u) => u.sections.flatMap((s) => (unit === BEFORE ? s.before : s.items).filter((i) => i.number === n && i.open).map((item) => ({ unit: u, section: s, item }))))
    .sort((a, b) => Number(b.unit.key === first) - Number(a.unit.key === first) || b.item.days - a.item.days);
}
export function findHeld(pupils: readonly Pupil[], object: string): { pupil: Pupil; unit: Unit; section: Section; held: Held } | null {
  for (const pupil of pupils) for (const unit of pupil.units) for (const section of unit.sections) {
    if (section.object === object) return { pupil, unit, section, held: section };
    const item = allItems(section).find((i) => i.object === object);
    if (item) return { pupil, unit, section, held: item };
  }
  return null;
}
