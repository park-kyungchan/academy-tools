/**
 * What the rules propose for the pupils on today's boards (contract R33, R47; R5, R89 of jobs.md). The rules are those of `rules/propose.ts`,
 * pure; here they get what the store says. One that is stopped proposes nothing. Whether a proposal is hidden is drawn from what it is about,
 * so each device and each reload hides the same.
 */
import { BYTES, bytesIn } from "../contract/bounds.ts";
import { canonical } from "../contract/canonical.ts";
import { storeRef } from "../contract/keys.ts";
import type { Board } from "../contract/messages/api.ts";
import { allDoneA, clinicFromWrong, doneAllSolved, firstTests, hideProposalForRule, hidingSeed, homeworkInputFrom, homeworkSteps, mayPropose, ruleId, ruleName, ruleSettings, withHomeworkResults, withoutUnknownCount, type HomeworkResultRow, type PastHomework, type SourceRow } from "../contract/rules.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { CLINIC_KINDS, isFinished, type ProposingRule, type Verdict } from "../contract/vocabulary.ts";
import type { RuleRow } from "./rules.ts";
import { type Store, StoreAway } from "./store.ts";

type Proposal = Board["proposals"][number];
type About = Parameters<typeof hidingSeed>[1];

export type NothingCode = "no_next_lesson" | "no_book" | "rule_says_nothing" | "no_test";
export interface RuleSnapshot {
  object: string;
  rule: string;
  read_at: string;
  basis: string | null;
  value: Record<string, unknown> | null;
  why: NothingCode | null;
}

export interface ProposalsParts {
  store: Store; rules: () => readonly RuleRow[]; today: () => string; /** The rows of today's boards. */ rows: () => readonly BoardRow[];
  /** The calendar as the board has it. */ days: () => Board["days"]; changed: () => void;
  /** When false, `clinic_from_wrong` still gives its list, but is not counted as a rule's case and stops nothing. Default true. */
  clinicCounts?: () => boolean;
  /** When true, `homework_amount` is always hidden and `done_all_solved` is left out of `list` (kept in snapshots). Default true. */
  byHand?: () => boolean;
  /** Clock for snapshot `read_at` timestamps (UTC second). */
  now?: () => Date;
}
interface Of { from: string; list: readonly Proposal[] }
interface SnapshotEntry { from: string; read_at: string; snapshots: readonly RuleSnapshot[]; invalidated: boolean }

const basisKey = (object: string, rule: string, value: Readonly<Record<string, unknown>>): string =>
  canonical([object, rule, canonical(value)]);
const groupRows = (rows: readonly BoardRow[]): Map<string, BoardRow[]> =>
  Map.groupBy([...new Map(rows.map((r) => [`${r.student}|${r.part}|${r.key}`, r])).values()], (r) => r.student);
const utcSecond = (d: Date): string => `${d.toISOString().slice(0, 19)}Z`;

export class Proposals {
  /** By pupil: what needed the store, with the rows it was made from. */
  readonly #slow = new Map<string, Of>();
  /** By pupil: latest rule snapshots, kept across `reset` (marked invalidated) so presses still see `stale` instead of `none`. */
  readonly #snapshots = new Map<string, SnapshotEntry>();
  /** For today, by `(object, rule, canonical value)`: the canonical JSON input the rule used (Q6). */
  readonly #bases = new Map<string, string>();
  #day = "";
  #reading: Promise<void> | null = null; #again = false; #stopped = false; #clear = false;
  constructor(readonly p: ProposalsParts) {}

  /** As of this moment. What was made from rows that are gone is left out until it is made anew. */
  get list(): Proposal[] {
    const byHand = this.#byHand();
    return this.#allProposals()
      .filter((x) => {
        const name = ruleName(x.rule) as ProposingRule;
        if (byHand && name === "done_all_solved") return false;
        if (name === "clinic_from_wrong" && !this.#clinicCounts()) return true;
        return this.#may(name);
      })
      .map((x) => (byHand && ruleName(x.rule) === "homework_amount" && !x.hidden ? { ...x, hidden: true } : x));
  }
  /** Q9: proposals of stopped rules, never sent to the page; kept with his press as `rule.silent`. */
  get silent(): Proposal[] {
    return this.#allProposals().filter((x) => {
      const name = ruleName(x.rule);
      if (name === "clinic_from_wrong" && !this.#clinicCounts()) return false;
      return this.p.rules().find((r) => r.key === name)?.state === "stopped";
    });
  }
  /** Latest snapshot for `(object, rule)` and whether the pupil's rows changed since that reading. Never queries the store. */
  snapshot(object: string, rule: ProposingRule): { snap: RuleSnapshot; stale: boolean } | null {
    const of = groupRows(this.p.rows());
    let student = object.startsWith("student:") ? object.slice("student:".length) : undefined;
    if (student === undefined) {
      for (const [st, entry] of this.#snapshots) {
        if (entry.snapshots.some((x) => x.object === object && ruleName(x.rule) === rule)) {
          student = st;
          break;
        }
      }
    }
    if (student === undefined) return null;
    const entry = this.#snapshots.get(student);
    if (!entry) return null;
    const snap = entry.snapshots.find((x) => x.object === object && ruleName(x.rule) === rule);
    if (!snap) return null;
    const rows = of.get(student) ?? [];
    return { snap, stale: entry.invalidated || entry.from !== this.#from(rows) };
  }
  #clinicCounts(): boolean { return this.p.clinicCounts ? this.p.clinicCounts() : true; }
  #byHand(): boolean { return this.p.byHand ? this.p.byHand() : true; }
  #nowIso(): string { return utcSecond((this.p.now ?? (() => new Date()))()); }
  #allProposals(): Proposal[] {
    const of = groupRows(this.p.rows());
    return [...of].flatMap(([student, rows]) => { const slow = this.#slow.get(student); return [...this.#homework(rows), ...(slow?.from === this.#from(rows) ? slow.list : [])]; });
  }
  /** The canonical input the service used today for this proposal, or null if it did not propose it today. */
  offered(object: string, rule: string, value: Readonly<Record<string, unknown>>): { basis: string } | null {
    const today = this.p.today();
    if (this.#day !== today) { this.#day = today; this.#bases.clear(); }
    const basis = this.#bases.get(basisKey(object, rule, value))
      ?? this.#bases.get(basisKey(object, rule, withoutUnknownCount(rule, value)));
    return basis === undefined ? null : { basis };
  }
  #keepBasis(name: ProposingRule, object: string, value: Readonly<Record<string, unknown>>, basis: string): void {
    const today = this.p.today();
    if (this.#day !== today) { this.#day = today; this.#bases.clear(); }
    this.#bases.set(basisKey(object, ruleId(name, this.#version(name)), value), basis);
  }
  stop(): void { this.#stopped = true; }
  /** The rows, the rules or the day may be others now. One pupil after the other, and nobody waits for it. */
  look(reset = false): Promise<void> {
    if (reset) this.#clear = true;
    this.#again = true;
    return (this.#reading ??= this.#all().catch((e: unknown) => console.error(`proposals: ${e instanceof Error ? e.message : String(e)}`)).finally(() => { this.#reading = null; }));
  }

  async #all(): Promise<void> {
    while (this.#again && !this.#stopped) {
      this.#again = false;
      if (this.#clear) {
        this.#clear = false;
        this.#slow.clear();
        for (const entry of this.#snapshots.values()) entry.invalidated = true;
      }
      const of = groupRows(this.p.rows());
      for (const k of this.#slow.keys()) if (!of.has(k)) this.#slow.delete(k);
      for (const k of this.#snapshots.keys()) if (!of.has(k)) this.#snapshots.delete(k);
      // Pupils whose rows changed since an existing reading are read first; order stays within each group.
      const changed: [string, BoardRow[]][] = [], rest: [string, BoardRow[]][] = [];
      for (const entry of of) {
        const prev = this.#snapshots.get(entry[0]);
        if (prev !== undefined && prev.from !== this.#from(entry[1])) changed.push(entry);
        else rest.push(entry);
      }
      let made = false;
      for (const [student, rows] of [...changed, ...rest]) {
        const from = this.#from(rows);
        if (this.#stopped || this.#slow.get(student)?.from === from) continue;
        // What goes wrong with one pupil costs only that pupil's proposals, and only until his rows change.
        const read = await this.#read(student, rows).catch((e: unknown) => {
          // A store that is away is away for all; one function over its own time is a matter of this pupil's rows.
          if (e instanceof StoreAway && e.code !== "function_timeout") throw e;
          console.error(`proposals: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
          return { list: [] as Proposal[], snapshots: [] as RuleSnapshot[], read_at: this.#nowIso() };
        });
        this.#slow.set(student, { from, list: read.list });
        this.#snapshots.set(student, { from, read_at: read.read_at, snapshots: read.snapshots, invalidated: false });
        made = true;
      }
      if (made) this.p.changed();
    }
  }
  /** Asked for with each board that goes out, so it takes no more than what a rule looks at. */
  #from(rows: readonly BoardRow[]): string { return [this.p.today(), this.#version("homework_amount") ?? "", ...this.p.days().map((d) => d.revision), ...rows.map((r) => `${r.part} ${r.key} ${r.revision} ${r.about} ${r.state} ${r.day} ${r.text}`)].join("\n"); }
  #version(name: ProposingRule): string | undefined { return this.p.rules().find((r) => r.key === name)?.version; }
  #may(name: ProposingRule): boolean { return mayPropose(name, this.p.rules().find((r) => r.key === name) ?? null); }
  #one(name: ProposingRule, object: string, value: Record<string, unknown>, about: About, reason: string = name, facts?: Proposal["facts"]): Proposal {
    const id = ruleId(name, this.#version(name));
    return { object, rule: id, value, reason, hidden: hideProposalForRule(name, hidingSeed(id, about), false), ...(facts === undefined ? {} : { facts }) };
  }

  /** Homework that is due: all there is the one thing that is ever lit (R15). */
  #homework(rows: readonly BoardRow[]): Proposal[] {
    return rows.filter((r) => r.part === "homework" && r.state === "given" && r.day <= this.p.today()).map((r) => { const object = `homework:${r.key}`; return this.#one("all_done_a", object, allDoneA(), { object, decision: r.about }); });
  }
  async #read(student: string, rows: readonly BoardRow[]): Promise<{ list: Proposal[]; snapshots: RuleSnapshot[]; read_at: string }> {
    const read_at = this.#nowIso();
    const { store } = this.p, sources = (await store.fn("sql_clinic_sources", { student })) as SourceRow[], out: Proposal[] = [], snapshots: RuleSnapshot[] = [], about = { pupil: student, day: this.p.today() }, him = `student:${student}`;
    const items = rows.filter((r) => r.part === "item"), open = rows.filter((r) => r.part === "section" && (r.state === "open" || r.state === "assumed"));

    const waiting = new Set<string>(), answeredSources = new Set<string>(), answeredItems = new Set<string>(), section = new Map(sources.map((s) => [s.sitting, s.section]));
    for (const r of rows) {
      if (r.part !== "paper" || !(CLINIC_KINDS as readonly string[]).includes(r.kind)) continue;
      const props = (await store.get("paper", r.key))?.props;
      const of = props?.["sources"];
      for (const s of Array.isArray(of) ? (of as { native_key: string }[]) : []) {
        const at = section.get(s.native_key); if (at) waiting.add(at);
        if (r.kind === "wrong_items") answeredSources.add(s.native_key);
      }
      if (r.kind === "wrong_items") {
        for (const field of ["items", "dropped"] as const) {
          const list = props?.[field];
          for (const x of Array.isArray(list) ? (list as { native_key: string }[]) : []) answeredItems.add(x.native_key);
        }
      }
    }
    const doneId = ruleId("done_all_solved", this.#version("done_all_solved"));
    for (const r of open) {
      const his = sources.filter((s) => s.section === r.about), unmarked = items.filter((i) => i.about === r.about && i.state === "ungraded");
      const answers = [...his.map((s) => ({ result: "wrong", state: s.state as Verdict, grading: "graded", copied: s.copied })), ...unmarked.map(() => ({ result: "unread", state: "open" as Verdict, grading: "ungraded", copied: 0 }))];
      const clinics_waiting = Number(waiting.has(r.about));
      const doneInput = { tests: 1, answers, clinics_waiting };
      const object = `section_state:${r.key}`;
      // Asked only where nothing else is in the way: a section without a wrong answer may have no test at all.
      if (!doneAllSolved(doneInput)) {
        snapshots.push({ object, rule: doneId, read_at, basis: canonical(doneInput), value: null, why: "rule_says_nothing" });
        continue;
      }
      if (his.length === 0 && !(await store.naming("sitting", "section", storeRef("book_unit", r.about))).some((t) => (t.props["student"] as { native_key?: string } | undefined)?.native_key === student)) {
        snapshots.push({ object, rule: doneId, read_at, basis: canonical({ tests: 0, answers, clinics_waiting }), value: null, why: "no_test" });
        continue;
      }
      const value = { verdict: "done" }, basis = canonical(doneInput);
      this.#keepBasis("done_all_solved", object, value, basis);
      snapshots.push({ object, rule: doneId, read_at, basis, value, why: null });
      out.push(this.#one("done_all_solved", object, value, { object, decision: r.text }));
    }

    const hwId = ruleId("homework_amount", this.#version("homework_amount"));
    const due = await this.#nextLesson(student);
    if (due === null) {
      snapshots.push({ object: him, rule: hwId, read_at, basis: null, value: null, why: "no_next_lesson" });
    } else {
      const [rawPast, hwResults, hwRows] = await Promise.all([
        store.fn("sql_homework_past", { student }) as Promise<PastHomework[]>,
        store.fn("sql_homework_results", { student }) as Promise<HomeworkResultRow[]>,
        this.#bookRows(student, rows),
      ]);
      const past = withHomeworkResults(rawPast, hwResults);
      const hwInput = hwRows === null ? null : homeworkInputFrom({ book: hwRows.book, sections: hwRows.sections, at: hwRows.at, past, today: this.p.today(), due });
      if (hwInput === null) {
        snapshots.push({ object: him, rule: hwId, read_at, basis: null, value: null, why: "no_book" });
      } else {
        const amount = homeworkSteps(hwInput, ruleSettings(this.#version("homework_amount") ?? "") ?? undefined);
        const basis = canonical(hwInput);
        if (amount === null) {
          snapshots.push({ object: him, rule: hwId, read_at, basis, value: null, why: "rule_says_nothing" });
        } else {
          const value: Record<string, unknown> = { units: amount.units, ...(amount.item_count === undefined ? {} : { item_count: amount.item_count }) };
          this.#keepBasis("homework_amount", him, value, basis);
          snapshots.push({ object: him, rule: hwId, read_at, basis, value, why: null });
          out.push(this.#one("homework_amount", him, value, about, amount.reason, { ...amount.facts }));
        }
      }
    }

    // Similar items and a retest need a search first; the tray fills them from there.
    // Exclude items and sittings already answered by an open `wrong_items` clinic paper.
    // It begins with few, as the page does: "Fill" must not bring the long list back.
    const first = firstTests(sources.filter((s) => s.kind !== "daily_test" && !isFinished(s.state as Verdict) && !answeredSources.has(s.sitting)));
    const openSources = sources.filter((s) => first.has(s.sitting) && !(s.item !== "" && answeredItems.has(s.item)));
    const clinicInput = { rows: openSources, found: [], without_hardest: rows.some((r) => r.part === "exception" && r.kind === "clinic_hardest"), with_daily: [] };
    const tray = clinicFromWrong("wrong_items", clinicInput);
    if (tray.items.length) {
      const value = { kind: "wrong_items", sources: tray.sources, items: tray.items.map((i) => i.item) };
      if (bytesIn(JSON.stringify(value)) <= BYTES.proposed) {
        if (this.#clinicCounts()) this.#keepBasis("clinic_from_wrong", him, value, canonical(clinicInput));
        out.push(this.#one("clinic_from_wrong", him, value, about));
      }
    }
    return { list: out, snapshots, read_at };
  }
  /** The day of the pupil's next lesson within four weeks; null when none is known. */
  async #nextLesson(student: string): Promise<string | null> {
    const today = this.p.today(), ahead = (await this.p.store.fn("sql_days_ahead", { student, today })) as { day: string; what: string }[];
    return ahead.find((d) => d.what === "lesson")?.day ?? null;
  }
  /** Rows of his main book for the shared `homeworkInputFrom` builder. */
  async #bookRows(student: string, rows: readonly BoardRow[]): Promise<{ book: { key: string; parent: string; level: string; title: string }[]; sections: { section: string; parent: string; state: string; items: string; since_on: string; reopened: number }[]; at: string } | null> {
    const books = rows.filter((r) => r.part === "book" && r.state === "in_use"), book = books.find((b) => b.kind === "main") ?? books[0];
    if (!book) return null;
    const [bookUnits, sections] = await Promise.all([
      this.p.store.fn("sql_book", { edition: book.about }) as Promise<{ key: string; parent: string; level: string; title: string }[]>,
      this.p.store.fn("sql_section_states", { student, edition: book.about }) as Promise<{ section: string; parent: string; state: string; items: string; since_on: string; reopened: number }[]>,
    ]);
    return { book: bookUnits, sections, at: book.text };
  }
}
