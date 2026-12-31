/**
 * The boards in memory. They are the store's own answer, read again after each change and compared row by row, so
 * no rule of the store is repeated here and the copy cannot drift away from it by a wrong guess.
 */
import type { Board } from "../contract/messages/api.ts";
import { canonical } from "../contract/canonical.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import type { Events, Scope } from "./events.ts";
import type { Store } from "./store.ts";

type Next = NonNullable<Board["next"]>;
interface Held extends Scope { students: string[]; next: Next; rows: BoardRow[]; read_at: number; used: number; since: number }
export type Rows = Pick<Board, "seq" | "day" | "part" | "read_at" | "rows" | "next">;

/** A section he settled stays in sight for a week, so that a wrong press is found and taken back. */
const RECENT_DAYS = 7;
const KEEP_UNSEEN_MS = 10 * 60_000;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);
export const weekdayOf = (day: string): string => DAYS[noon(day).getUTCDay()]!;
const daysBefore = (day: string, n: number): string => new Date(noon(day).getTime() - n * 86_400_000).toISOString().slice(0, 10);
const id = (r: Pick<BoardRow, "part" | "key">): string => `${r.part}|${r.key}`;
const name = (s: Scope): string => `${s.day}|${s.part}`;
const TYPE_OF: Readonly<Record<BoardRow["part"], string>> = {
  pupil: "student", class: "enrollment", book: "student_book", section: "section_state", item: "attempt_item",
  homework: "homework", record: "lesson_record", paper: "paper", stuck: "stuck_point", effect: "effect",
  note: "field_note", photo: "photo", exception: "standard_exception", reminder: "reminder",
};
const objectOf = (r: Pick<BoardRow, "part" | "key">): string => `${TYPE_OF[r.part]}:${r.key}`;

export class Boards {
  readonly #held = new Map<string, Held>();
  readonly #loading = new Map<string, Promise<Held>>();
  /** Counts what was written; a reading that began before a write is read again (at most twice). */
  #writes = 0;
  readonly #written = new Map<number, ReadonlySet<string> | null>();
  readonly #activeReads = new Map<number, number>();
  #nextRead = 0;
  constructor(readonly store: Store, readonly events: Events, readonly now: () => Date = () => new Date()) {}

  /** From memory when it is there; the first time from the store. */
  async get(s: Scope): Promise<void> { if (!this.#held.has(name(s))) await this.#load(s); }
  /** What is held at this moment, with the number of the last event it already contains. No waiting, or the two part. */
  held(s: Scope): Rows | null {
    const h = this.#held.get(name(s));
    if (!h) return null;
    h.used = this.now().getTime();
    return { seq: this.events.seq, day: h.day, part: h.part, read_at: `${new Date(h.read_at).toISOString().slice(0, 19)}Z`, rows: h.rows, next: h.next };
  }
  /** From which event on the changes of this board were told without a hole; null when it is not held. */
  since(s: Scope): number | null { return this.#held.get(name(s))?.since ?? null; }
  wrote(objects?: readonly string[]): void {
    const seq = ++this.#writes;
    this.#written.set(seq, objects ? new Set(objects) : null);
    if (this.#activeReads.size === 0 && this.#written.size > 100) this.#written.clear();
  }
  #writtenSince(before: number): Set<string> | null {
    const out = new Set<string>();
    for (const [seq, objs] of this.#written) {
      if (seq <= before) continue;
      if (objs === null) return null;
      for (const o of objs) out.add(o);
    }
    return out;
  }
  #pruneWritten(): void {
    if (this.#activeReads.size === 0) { this.#written.clear(); return; }
    const min = Math.min(...this.#activeReads.values());
    for (const seq of this.#written.keys()) if (seq <= min) this.#written.delete(seq);
  }
  /** Whom and which days the boards show that are held. */
  get students(): string[] { return [...new Set([...this.#held.values()].flatMap((h) => h.students))].sort(); }
  rowsOn(day: string): BoardRow[] { return [...this.#held.values()].filter((h) => h.day === day).flatMap((h) => h.rows); }
  whoIn(s: Scope): string[] { return this.#held.get(name(s))?.students ?? []; }
  /** Whether anybody comes on this day; true also when nobody could say it. */
  lessonOn(s: Scope): boolean { const next = this.#held.get(name(s))?.next ?? []; return next.length === 0 || next.some((x) => x.day === s.day); }
  /** Told when a board has other pupils' days than before: no row says that. */
  onNext: (s: Scope) => void = () => {};
  get days(): string[] { return [...new Set([...this.#held.values()].map((h) => h.day))]; }

  /** Reads every board in use again and tells what is new. `roster`: somebody else wrote, so the class may have changed. */
  async refresh(roster: boolean): Promise<void> {
    for (const [k, h] of this.#held) if (!this.events.watched(h) && this.now().getTime() - h.used > KEEP_UNSEEN_MS) this.#held.delete(k);
    // All parts of a day in one reading: it costs the store hardly more than one part.
    await Promise.all(Map.groupBy(this.#held.values(), (h) => h.day).entries().toArray().map(async ([day, held]) => {
      const readId = ++this.#nextRead;
      try {
        for (let attempt = 0; ; attempt++) {
          const before = this.#writes, at = this.now().getTime();
          this.#activeReads.set(readId, before);
          const read = roster ? await this.#roster(day) : null, who = read?.who ?? new Map(held.map((h) => [h.part, h.students]));
          const rows = await this.#rows(day, held.flatMap((h) => who.get(h.part) ?? []));
          if (before !== this.#writes) {
            if (attempt < 2) continue;
            // After two overtaken readings, tell the third without rows of objects written since it began; those come with the next.
            // If which objects were written is not known (`null`), do not tell this reading at all.
            const dirty = this.#writtenSince(before);
            if (dirty === null) return;
            for (const h of held) if (this.#held.get(name(h)) === h) this.#compare(h, who.get(h.part) ?? [], rows, at, dirty);
            return;
          }
          for (const h of held) if (this.#held.get(name(h)) === h) {
            this.#compare(h, who.get(h.part) ?? [], rows, at);
            if (read && canonical(read.next) !== canonical(h.next)) {
              // On a lesson day the page draws nothing of it, so the whole board is not told again for it.
              const lesson = this.lessonOn(h);
              h.next = read.next;
              if (!lesson || !this.lessonOn(h)) this.onNext(h);
            }
          }
          return;
        }
      } finally {
        this.#activeReads.delete(readId);
        this.#pruneWritten();
      }
    }));
  }
  /** Nothing was written since: the copy is as good as if it had been read now. */
  confirm(): void { for (const h of this.#held.values()) h.read_at = this.now().getTime(); }

  #load(s: Scope): Promise<Held> {
    const begun = this.#loading.get(name(s));
    if (begun) return begun;
    const load = (async () => {
      for (;;) {
        const before = this.#writes, r = await this.#read(s);
        if (before !== this.#writes) continue;
        const h: Held = { ...r, day: s.day, part: s.part, used: this.now().getTime(), since: this.events.seq };
        this.#held.set(name(s), h);
        return h;
      }
    })().finally(() => this.#loading.delete(name(s)));
    this.#loading.set(name(s), load);
    return load;
  }
  async #read(s: Scope): Promise<Pick<Held, "students" | "next" | "rows" | "read_at">> {
    const read_at = this.now().getTime(), { who, next } = await this.#roster(s.day), students = who.get(s.part) ?? [];
    return { students, next, rows: await this.#rows(s.day, students), read_at };
  }
  /** Nothing waits between the comparing and the telling, so the rows and the number of the event belong together. */
  #compare(h: Held, students: string[], all: readonly BoardRow[], read_at: number, dirty?: ReadonlySet<string> | null): void {
    if (dirty === null) return;
    const skip = (r: Pick<BoardRow, "part" | "key">): boolean => dirty !== undefined && dirty.has(objectOf(r));
    const old = new Map(h.rows.map((r) => [id(r), r]));
    const fresh = all.filter((r) => students.includes(r.student));
    const keptRows: BoardRow[] = [];
    const put: BoardRow[] = [];
    const seenIds = new Set<string>();
    for (const r of fresh) {
      const rid = id(r);
      seenIds.add(rid);
      if (skip(r)) {
        const o = old.get(rid);
        if (o) keptRows.push(o);
        continue;
      }
      keptRows.push(r);
      const o = old.get(rid);
      if (!o || canonical(o) !== canonical(r)) put.push(r);
    }
    const gone: { part: BoardRow["part"]; key: string }[] = [];
    for (const [rid, o] of old) {
      if (seenIds.has(rid)) continue;
      if (skip(o)) { keptRows.push(o); continue; }
      gone.push({ part: o.part, key: o.key });
    }
    Object.assign(h, { students, rows: keptRows, read_at });
    if (put.length || gone.length) this.events.tell({ is: "rows", put, gone }, { day: h.day, part: h.part });
  }
  /** Who sits in which part on this day, with who comes by the calendar alone; on a day when nobody comes, who sits there the next time. */
  async #roster(day: string): Promise<{ who: Map<number, string[]>; next: Next }> {
    const [sit, ahead] = (await Promise.all([this.store.fn("sql_lesson_part", { today: day, weekday: weekdayOf(day) }), this.store.fn("sql_next_lessons", { today: day })])) as [{ student: string; part: number }[], Next];
    const next = Array.isArray(ahead) ? ahead : [], first = next.map((x) => x.day).filter(Boolean).sort()[0] ?? day, come = next.filter((x) => x.day === first), all = first === day ? [...sit, ...come] : come;
    return { who: new Map([1, 2].map((part) => [part, [...new Set(all.filter((x) => x.part === part).map((x) => x.student))]])), next };
  }
  async #rows(day: string, students: readonly string[]): Promise<BoardRow[]> {
    return students.length === 0 ? [] : (await this.store.fn("sql_board", { students, today: day, recent: daysBefore(day, RECENT_DAYS) })) as BoardRow[];
  }
}
