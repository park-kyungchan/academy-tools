/**
 * What the invented class knows for the tool "next time": the facts of the job's own example with the pupil's key in them, and what his presses
 * have changed since. It answers the three presses as the store would, so that the draft that is read again shows them.
 */
import { NEXT_LESSON, PUPILS } from "../../contract/invented/class.ts";
import nextTime from "../../contract/job/kinds/next-time.ts";
import { decisionKey, homeworkKey } from "../../contract/keys.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { addDays } from "../../contract/rules.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";

interface Given { row: BoardRow; props: Record<string, unknown> }
interface Day { key: string; revision: string; day: string; kind: string; label: string; student: string }
export interface Class { rows: () => readonly BoardRow[]; tell: (put: readonly BoardRow[], gone: readonly BoardRow[]) => void; revision: () => string; closed: () => boolean }
const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

export class InventedNextTime {
  /** Of the pupil of the example; every other pupil gets the same book. */
  facts = structuredClone(nextTime.fixtures.ok.facts) as unknown as { board: BoardRow[]; today_told: object[]; calendar: Day[]; days: { day: string; what: string }[] } & Record<string, unknown>;
  readonly #given = new Map<string, Given>();
  readonly #days = new Map<string, Day>();
  readonly #at = new Map<string, { unit: string; revision: string }>();
  /** Pupils who also have something ready beside the sections; the pupil of the example has none, so that the example stays what it is. */
  readonly full = new Set<string>(Object.values(PUPILS).map((p) => p.key).filter((k) => k !== PUPILS.vega.key));
  constructor(readonly on: Class) {}
  /** A test that stands in no book, with four answers still wrong, a clinic that was given, and an exam of the grade. */
  #ready(student: string): { board: BoardRow[]; sources: object[]; papers: object[]; exams: object[] } {
    if (!this.full.has(student)) return { board: [], sources: [], papers: [], exams: [] };
    const sitting = `own:invented-test-${student}`;
    return {
      board: [2, 5, 9, 14].map((n) => ({ part: "item", student, key: `${sitting}|${n}`, revision: "r1", about: "", label: String(n), state: "open", kind: "certification", day: "2027-01-06", n, text: "", early: 0, copied: 0, was: "" })),
      sources: [{ sitting, label: "12월 학력평가" }],
      papers: [{ key: `c-invented-given-${student}`, title: "유사클리닉 1/8", kind: "similar_items", state: "printed", item_count: "6", made_on: "2027-01-08" }],
      exams: [{ key: "c-invented-january", title: "1월 월말평가", state: "on_lms", made_on: "2027-01-10", item_count: 20 }],
    };
  }

  #calendar(student: string): Day[] { return [...this.facts.calendar.filter((d) => !this.#days.has(d.key)), ...this.#days.values()].filter((d) => d.student === "" || d.student === student); }
  /** The class comes on two days of the week; the calendar changes that, for all or for one. */
  #ahead(student: string, from: string): { day: string; what: string }[] {
    const usual = new Set([weekday(NEXT_LESSON), weekday(this.facts.days.findLast((d) => d.what === "lesson")!.day)]), own = this.#calendar(student);
    return Array.from({ length: 28 }, (_, i) => addDays(from, i + 1)).flatMap((day) => { const c = own.find((d) => d.day === day && d.student === student) ?? own.find((d) => d.day === day && d.student === ""), what = c?.kind === "closed" ? "closed" : c?.kind === "extra_lesson" || usual.has(weekday(day)) ? "lesson" : ""; return what ? [{ day, what }] : []; });
  }
  /** For the draft: the facts of this pupil, and the revisions that a press must name. */
  extra(input: Record<string, unknown>): { facts: Record<string, unknown>; saw: Record<string, string> } {
    const student = String(input["student"] ?? PUPILS.vega.key), day = String(input["day"] ?? ""), f = JSON.parse(JSON.stringify(this.facts).replaceAll(PUPILS.vega.key, student)) as typeof this.facts;
    const today = [...this.#given.values()].find((g) => g.row.student === student && g.props["given_on"] === day), asked = this.#given.get(String(input["homework"] ?? "")), book = (f.board.find((r) => r.part === "book" && r.state === "in_use") ?? f.board.find((r) => r.part === "book"))!, at = this.#at.get(book.key), calendar = this.#calendar(student), ready = this.#ready(student);
    f.board.push(...ready.board);
    if (at) { book.text = at.unit; book.revision = at.revision; }
    if (today) { f.board.push(today.row); f.today_told.push({ what: "homework", key: today.row.key, unit: "", text: today.row.label, state: "given", n: today.row.n < 0 ? "" : String(today.row.n), copied: 0 }); }
    return { facts: { ...f, sources: ready.sources, papers: ready.papers, exams: ready.exams, calendar, days: day ? this.#ahead(student, day) : f.days, today_hw: asked ? { key: asked.row.key, revision: asked.row.revision, props: asked.props } : null },
      saw: { [`student_book:${book.key}`]: book.revision, ...(today ? { [`homework:${today.row.key}`]: today.row.revision } : {}), ...Object.fromEntries(calendar.map((d) => [`calendar_day:${d.key}`, d.revision])) } };
  }
  #revisionOf(object: string): string | undefined {
    const cut = object.indexOf(":"), key = object.slice(cut + 1), type = object.slice(0, cut);
    if (type === "homework") return this.#given.get(key)?.row.revision;
    if (type === "calendar_day") return this.#days.get(key)?.revision ?? this.facts.calendar.find((d) => d.key === key)?.revision ?? "";
    return type === "student_book" ? this.#at.get(key)?.revision ?? (this.facts.board.find((r) => r.part === "book" && r.state === "in_use") ?? this.facts.board.find((r) => r.part === "book"))!.revision : undefined;
  }
  /** Null: this press is none of these three. */
  answer(p: Press): PressAnswer | null {
    if (p.do !== "set_homework" && p.do !== "choose_next" && p.do !== "set_day") return null;
    const no = (code: string): PressAnswer => ({ is: "refused", tap: p.tap, code }), kept = (object: string, revision: string): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 0, revisions: { [object]: revision } });
    if (this.on.closed()) return no("store_restored");
    const moved = Object.entries(p.saw).filter(([o, r]) => { const now = this.#revisionOf(o); return now !== undefined && now !== r; });
    if (moved.length > 0) return { is: "question", tap: p.tap, code: "changed_since", now: moved.map(([object]) => ({ object, revision: this.#revisionOf(object)!, label: "", at: p.at, device: "phone" })), choices: ["keep_theirs", "take_mine", "look"] };
    const revision = this.on.revision();
    if (p.do === "set_day") {
      const key = `${p.day}|${p.student ?? "all"}`;
      this.#days.set(key, { key, revision, day: p.day, kind: p.kind, label: p.label, student: p.student ?? "" });
      return kept(`calendar_day:${key}`, revision);
    }
    if (p.do === "choose_next") {
      this.#at.set(p.student_book, { unit: p.unit, revision });
      const row = this.on.rows().find((r) => r.part === "book" && r.key === p.student_book);
      if (row) this.on.tell([{ ...row, text: p.unit, revision }], []);
      return kept(`student_book:${p.student_book}`, revision);
    }
    if (p.due_on <= p.given_on) return no("due_before_given");
    if (this.#ahead(p.student, p.given_on).some((d) => d.day === p.due_on && d.what === "closed")) return no("due_on_closed_day");
    const was = [...this.#given.values()].find((g) => g.row.student === p.student && g.props["given_on"] === p.given_on), key = homeworkKey(p.tap);
    if (was && (p.decided.supersedes === undefined || p.decided.correction === undefined)) return no("correction_missing");
    const row: BoardRow = { part: "homework", student: p.student, key, revision, about: decisionKey(p.tap), label: p.text, state: "given", kind: "", day: p.due_on, n: p.item_count ?? -1, text: "", early: 0, copied: 0, was: "" };
    if (was) this.#given.delete(was.row.key);
    this.#given.set(key, { row, props: { decision: row.about, given_on: p.given_on, due_on: p.due_on, text: p.text, units: p.units, parts: p.parts, item_count: p.item_count, item_count_known: p.item_count_known, free_days: p.free_days, state: "given" } });
    this.on.tell([row], was ? [was.row] : []);
    return kept(`homework:${key}`, revision);
  }
}
