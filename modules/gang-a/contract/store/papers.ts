/** Items before the choice that names them (R63), and the sheet that several papers share once they were printed together (R60). */
import { storeRef as ref } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import { dayIn, keyOf, keysOf, no, rows, the, type Making } from "./making.ts";
import type { StoredObject } from "./memory.ts";

/** Puts `record_item_type` and `record_item` before a choice, out of what the service itself showed. An item it never showed stays unknown. */
export function itemsFirst(m: Making, items: readonly string[]): void {
  const types = new Set<string>(), unit = (key: string | undefined) => (key !== undefined && m.c.find("book_unit", key) ? ref("book_unit", key) : undefined);
  for (const key of new Set(items)) {
    if (m.c.find("item", key)) continue;
    const s = m.c.shown(key);
    if (!s) continue;
    if (s.type && !types.has(s.type.key) && !m.c.find("item_type", s.type.key)) {
      types.add(s.type.key);
      m.add("record_item_type", { this: ref("item_type", s.type.key), label: s.type.label, unit: unit(s.type.unit) });
    }
    m.add("record_item", { this: ref("item", key), label: s.label, unit: unit(s.unit), item_type: s.type ? ref("item_type", s.type.key) : undefined, difficulty: s.difficulty, written: s.written, form: s.form, outer_key: s.outer_key });
  }
}

/** The section that all sources of a clinic share, else their unit; when they share neither, none. */
export function sharedPlace(c: PressContext, sources: readonly string[]): string | undefined {
  const own = sources.map((s) => keyOf(c.find("sitting", s)?.props["section"]));
  if (own.length === 0 || own.some((k) => k === undefined)) return undefined;
  if (new Set(own).size === 1) return own[0];
  const units = own.map((k) => { const u = c.find("book_unit", k!); return u?.props["level"] === "section" ? keyOf(u.props["parent"]) : k; });
  return units[0] !== undefined && new Set(units).size === 1 ? units[0] : undefined;
}

export const isDaily = (paper: StoredObject): boolean => paper.props["kind"] === "daily_test";
/** Whether the pupil can have this paper in hand to be marked: printed or on Drive, and neither marked nor waived (R35, R73). */
export const isMarkablePaper = (p: { state: string; on_drive: number }): boolean =>
  p.state !== "marked" && p.state !== "waived" && (p.state === "printed" || p.on_drive === 1);
/** A paper whose items are unknown (`items: []`) and printed by attempt or LMS number is a file of its own beginning at 1 (R60, R90). */
const isItemless = (paper: StoredObject): boolean =>
  Array.isArray(paper.props["items"]) && paper.props["items"].length === 0 &&
  (Boolean(paper.props["clinic_attempt"]) || Boolean(paper.props["lms_paper_no"]));
/** A daily test, an exam, and an itemless paper are files of their own beside a sheet: they stand in no other paper's one (R60, R90). */
const beside = (paper: StoredObject): boolean => isDaily(paper) || paper.props["kind"] === "exam" || isItemless(paper);

/**
 * The papers that share the sheet of this one, in printed order, without daily tests, exams, and itemless papers. Only a paper with a `first_no` has one. It is
 * found by the last print or upload that held this very paper, whatever was printed for the pupil since; only where that knows nothing,
 * by the print in its row of the board. Unknown and not the first of its sheet: it goes nowhere alone.
 */
export function sheetOf(c: PressContext, paper: StoredObject): string[] {
  if (paper.props["first_no"] === undefined || isDaily(paper)) return [];
  // An exam or an itemless paper is a file of its own: never merged into another sheet (R60, R65, R90).
  if (paper.props["kind"] === "exam" || isItemless(paper)) return [paper.key];
  const student = keyOf(paper.props["student"]);
  if (student === undefined) return [];
  const holds = (type: string, key: string): string[] | undefined => { const all = keysOf(c.find(type, key)?.props["papers"]); return all.includes(paper.key) ? all : undefined; };
  const ofBoard = (): string[] | undefined => {
    const row = rows<{ part: string; key: string; text: string }>(c, "sql_board", { students: [student], today: dayIn(c.now), recent: dayIn(c.now) }).find((r) => r.part === "paper" && r.key === paper.key);
    return row?.text ? holds("print", row.text) : undefined;
  };
  const found = rows<{ key: string }>(c, "sql_sheet_of_paper", { paper: paper.key }).map((e) => holds("effect", e.key))[0] ?? ofBoard();
  const all = found ?? (paper.props["first_no"] === 1 ? [paper.key] : []);
  return all.filter((k) => { const o = c.find("paper", k); return o === null || !beside(o); });
}

/** What was printed on one sheet goes out again as a whole and in its order; daily tests and exams stand beside it and are asked nothing. */
export function wholeSheets(c: PressContext, papers: readonly string[]): void {
  const own = papers.map((k) => the(c, "paper", k)).filter((o) => !beside(o)), numbered = own.filter((o) => o.props["first_no"] !== undefined);
  if (!numbered[0]) return;
  const sheet = sheetOf(c, numbered[0]);
  // The sheet leads: whatever is new runs on behind its last number, and a second sheet would bring its own number 1.
  if (sheet.some((k, i) => own[i]?.key !== k) || numbered.some((o) => !sheet.includes(o.key))) no("sheet_incomplete");
}
