/**
 * What the runner has read for us, held in memory while a drawer is open (jobs.md, G4): each edit of a draft asks the same again, and
 * the LMS is asked once. And what those answers showed him: the items he may choose (contract R63), and the text that stands on the LMS
 * and that he may keep as his own (`keep_there`). Nothing of it is ever written down (R61).
 */
import { basename } from "node:path";
import { canonical } from "../contract/canonical.ts";
import { baseDigest, sha256 } from "../contract/effect/approval.ts";
import type { Call } from "../contract/job/kind.ts";
import { cismThereOf } from "../contract/job/kinds/cism.ts";
import { rowOf, type RecordField } from "../contract/job/parts.ts";
import type { ShownItem, ThereNow } from "../contract/messages/context.ts";
import type { OpId, Outcome } from "../contract/ops/table.ts";
import { z } from "zod";

/** As long as a drawer stays open, and never longer: somebody else writes there too. */
export const FOR_MS = 10 * 60_000;
export interface Mark { emptied: number; fills: number }
/** A printer of this host that is off or at work may be ready a moment later, so its state is asked again as often as the runner looks (runner/others.ts). */
export const PRINTER_FOR_MS = 60_000;
const facts = z.looseObject({ printers: z.array(z.looseObject({ state: z.string() })) });
const forMs = (o: Outcome): number => (o.is === "ok" && facts.safeParse(o.data).data?.printers.some((x) => x.state !== "ready") ? PRINTER_FOR_MS : FOR_MS);
interface Entry { at: number; student: string; o: Outcome; op: string }

export class Answers {
  readonly #all = new Map<string, Entry>();
  /** Counts what was emptied, by pupil: an answer that was asked for before is not kept after it. */
  readonly #emptied = new Map<string, number>(); #allEmptied = 0;
  /** Fetches into the cache of the item bank that ended ok. */
  #fills = 0;
  constructor(readonly now: () => number) {}

  /** Operation, input and the content of each file it was given; only the directory is left out. */
  static key(c: Call, contentOf: (path: string) => string): string {
    const input = Object.fromEntries(Object.entries(c.input).map(([k, v]) => [k, typeof v === "string" && v.startsWith("/") ? { file: basename(v), holds: contentOf(v) } : v]));
    return sha256(canonical(JSON.parse(JSON.stringify([c.op, input, c.gives ?? ""]))));
  }
  mark(student: string): Mark { return { emptied: (this.#emptied.get(student) ?? 0) + this.#allEmptied, fills: this.#fills }; }
  get(key: string): Outcome | null {
    const e = this.#all.get(key);
    if (e && this.now() - e.at <= forMs(e.o)) return e.o;
    this.#all.delete(key);
    return null;
  }
  /** `mark`: what `mark` said when it was asked. Held or away is no answer; a refusal is one. */
  keep(key: string, student: string, o: Outcome, mark: Mark, op: string): void {
    if (o.is === "busy" || (o.is === "refused" && o.away)) return;
    // A fetch changes something, so it is never answered from here. After one, the cache of the item bank is another one for everybody.
    if (op === "item_bank.fill" || op === "read.tests_fill") {
      if (o.is !== "ok") return;
      this.#fills++;
      for (const [k, e] of this.#all) if (e.op === "item_bank.find") this.#all.delete(k);
      return;
    }
    if (this.mark(student).emptied !== mark.emptied || (op === "item_bank.find" && this.#fills !== mark.fills)) return;
    for (const [k, e] of this.#all) if (this.now() - e.at > FOR_MS) this.#all.delete(k);
    this.#all.set(key, { at: this.now(), student, o, op });
  }
  /** Something of this pupil has changed, here or there. Without a name it may be anybody's. */
  empty(student?: string): void {
    if (student === undefined) { this.#allEmptied++; this.#all.clear(); return; }
    this.#emptied.set(student, (this.#emptied.get(student) ?? 0) + 1);
    for (const [k, e] of this.#all) if (e.student === student || e.student === "") this.#all.delete(k);
  }
}

const some = z.union([z.string(), z.number()]).nullish(), str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const found = z.looseObject({ items: z.array(z.looseObject({ key: some, label: z.string(), type: some, form: z.string().nullish(), difficulty: some })), missing: z.looseObject({ types: z.array(z.looseObject({ type: some, name: z.string().nullish() })) }).optional() });
const rows = z.array(z.looseObject({ lecture_key: some, outer_lecture_key: some, pat_no: some, pat_name: z.string().nullish(), sel_type: z.string().nullish(), difficulty: some }));
const formOf = (v: unknown): { form?: string } => (["obj", "sbj", "des"].includes(str(v)) ? { form: str(v) } : {});
const level = (v: unknown): { difficulty?: number } => (/^[1-9]$/.test(str(v)) ? { difficulty: Number(v) } : {});
/** From the search each item with its type; from a print row or a clinic what the row says. */
function itemsIn(op: OpId, data: unknown): ShownItem[] {
  if (op === "item_bank.find" || op === "item_bank.fill") {
    const r = found.safeParse(data);
    if (!r.success) return [];
    const names = new Map((r.data.missing?.types ?? []).map((t) => [str(t.type), t.name ?? ""]));
    // The label of an item found is the name of its type (S/item-find.ts:336); "not known" is no name.
    const said = (v: string): string => (v === "not known" ? "" : v);
    return r.data.items.map((i) => ({ item: str(i.key), label: said(i.label) || `Item ${str(i.key)}`, written: i.form === "des", ...formOf(i.form), ...(str(i.type) === "" ? {} : { type: { key: str(i.type), label: names.get(str(i.type)) || said(i.label) } }), ...level(i.difficulty) }));
  }
  const list = op === "item.rows" ? (data as { items?: unknown }).items
    : op === "pdf.clinic_items" ? (data as { studentItem?: { exam_list?: unknown } }).studentItem?.exam_list
    : op === "paper.show" ? (data as { examList?: unknown }).examList
    : undefined;
  return (rows.safeParse(list).data ?? []).map((i) => ({ item: str(i.lecture_key), label: i.pat_name || `Item ${str(i.lecture_key)}`, written: i.sel_type === "des", ...formOf(i.sel_type), ...(str(i.pat_no) === "" ? {} : { type: { key: str(i.pat_no), label: i.pat_name ?? "" } }), ...(str(i.outer_lecture_key) === "" ? {} : { outer_key: str(i.outer_lecture_key) }), ...level(i.difficulty) }));
}
const FIELDS: Readonly<Record<RecordField, string>> = { progress: "progress", homework: "homework", lessonMemo: "lesson_memo", attendance: "attendance", dailyTestAssessment: "daily_test", previousHomeworkAssessment: "previous_homework" };
/** Some hundred items a lesson day; the oldest go. */
const ITEMS = 5000;

/** What stood in an answer that he was shown. The page names it by key only, and can make nothing up. */
export class Seen {
  readonly #items = new Map<string, ShownItem>();
  readonly #there = new Map<string, ThereNow>();
  /** `student`: the pupil in our store whom the answer is about; `teacher`: the owner of a weekly report. */
  hear(c: Call, o: Outcome, student: string, teacher = ""): void {
    if (o.is !== "ok") return;
    for (const i of itemsIn(c.op, o.data)) if (i.item !== "") { this.#items.delete(i.item); this.#items.set(i.item, i); }
    while (this.#items.size > ITEMS) this.#items.delete(this.#items.keys().next().value!);
    if (c.op === "dailyrecord.get" && student !== "") {
      const day = str(c.input["day"]), row = rowOf(o.data, day), key = `lesson_record:${student}|${day}`;
      if (row.is === "row" && row.base !== "") this.#there.set(key, { digest: baseDigest(row.base), fields: Object.fromEntries(Object.entries(row.values).map(([f, v]) => [FIELDS[f as RecordField] ?? f, v])) }); else this.#there.delete(key);
    }
    if (c.op === "cism.get" && teacher !== "") {
      const day = str(c.input["day"]), key = `cism_week:${teacher}|${day}`, there = cismThereOf(o.data, day);
      if (there) this.#there.set(key, there); else this.#there.delete(key);
    }
  }
  shown = (item: string): ShownItem | null => this.#items.get(item) ?? null;
  there = (what: string, object: string): ThereNow | null => this.#there.get(`${what}:${object}`) ?? null;
}
