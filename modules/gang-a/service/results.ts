/**
 * Whose results are read next (contract R57, R94): the pupil he opened, the pupils of the lesson part that begins, or all of today by his press.
 * One after the other, never in a loop, and nobody waits for it: the runner lets everything else go first.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BYTES, cutBytes } from "../contract/bounds.ts";
import type { Board } from "../contract/messages/api.ts";
import { storeRef } from "../contract/keys.ts";
import { day, prestudyFilmSchema, type PrestudyFilm } from "../contract/ops/table.ts";
import { trimPrestudy, type PrestudyReading } from "../contract/rules/evidence.ts";
import { dayIn } from "../contract/store/making.ts";
import type { FilmsAnswer, FilmsAsk, PrestudyResult, ResultsAnswer, ResultsAsk } from "../runner/ask.ts";
import type { Store } from "./store.ts";

export interface PrestudyEntry { at: string; copy?: true; films: PrestudyFilm[]; cut_on?: string; unreadable?: number; failed?: string; failed_at?: string }
type Row = Board["results"][number];
/** Service-only flags persist in the file so restart keeps cache bypass, while `rows` exposes only `resultsRead`. */
type Kept = Row & { fresh?: true; again_fresh?: true; press?: true };
interface Queued { student: string; fresh: boolean; press: boolean }
/** A pupil who is opened again so soon is not read again. */
const AGAIN_MS = 5 * 60_000;
/** The same question has the same answer, whoever is back. */
const SAYS_SO_AGAIN: ReadonlySet<string> = new Set(["not_known_there", "too_many_at_once"]);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const stamp = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isDiffers = (v: unknown): v is NonNullable<Row["differs"]> =>
  Array.isArray(v) && v.every((d) => isRecord(d) && typeof d["sitting"] === "string" && typeof d["label"] === "string" && Array.isArray(d["numbers"]) && d["numbers"].every((n) => typeof n === "number" && Number.isInteger(n)));
const baseOf = (r: Kept | undefined, student: string): Kept => ({
  student,
  at: r?.at ?? "",
  ...(r?.code === undefined ? {} : { code: r.code }),
  ...(r?.ended === undefined ? {} : { ended: r.ended }),
  ...(r?.fresh_results === undefined ? {} : { fresh_results: r.fresh_results }),
  ...(r?.copy === true ? { copy: true as const } : {}),
  ...(r?.part === true ? { part: true as const } : {}),
  ...(r?.differs?.length ? { differs: r.differs } : {}),
});
const publicRow = (r: Kept): Row => ({
  student: r.student,
  at: r.at,
  ...(r.code === undefined ? {} : { code: r.code }),
  ...(r.asked === undefined ? {} : { asked: r.asked }),
  ...(r.by === undefined ? {} : { by: r.by }),
  ...(r.begun === undefined ? {} : { begun: r.begun }),
  ...(r.again === undefined ? {} : { again: r.again }),
  ...(r.ended === undefined ? {} : { ended: r.ended }),
  ...(r.fresh_results === undefined ? {} : { fresh_results: r.fresh_results }),
  ...(r.copy === true ? { copy: true as const } : {}),
  ...(r.part === true ? { part: true as const } : {}),
  ...(r.differs?.length ? { differs: r.differs } : {}),
});
const isPending = (r: Kept): boolean => r.asked !== undefined || r.begun !== undefined || r.again !== undefined;
/** Older releases read a pupil on opening only if there is no row, a code, or an old `at`; empty `at` with no code would never be read after rollback. */
const fileRow = (r: Kept): Kept => (isPending(r) && r.at === "" && r.code === undefined ? { ...r, code: "not_known_yet" } : r);
function loadRow(v: unknown): Kept | null {
  if (!isRecord(v) || typeof v["student"] !== "string" || typeof v["at"] !== "string") return null;
  const by = v["by"] === "press" || v["by"] === "open" ? v["by"] : undefined;
  return {
    student: v["student"],
    at: v["at"],
    ...(typeof v["code"] === "string" ? { code: v["code"] } : {}),
    ...(typeof v["asked"] === "string" ? { asked: v["asked"] } : {}),
    ...(by === undefined ? {} : { by }),
    ...(typeof v["begun"] === "string" ? { begun: v["begun"] } : {}),
    ...(typeof v["again"] === "string" ? { again: v["again"] } : {}),
    ...(typeof v["ended"] === "string" ? { ended: v["ended"] } : {}),
    ...(typeof v["fresh_results"] === "number" && Number.isInteger(v["fresh_results"]) ? { fresh_results: v["fresh_results"] } : {}),
    ...(v["copy"] === true ? { copy: true as const } : {}),
    ...(v["part"] === true ? { part: true as const } : {}),
    ...(isDiffers(v["differs"]) && v["differs"].length ? { differs: v["differs"] } : {}),
    ...(v["fresh"] === true ? { fresh: true as const } : {}),
    ...(v["again_fresh"] === true ? { again_fresh: true as const } : {}),
    ...(v["press"] === true ? { press: true as const } : {}),
  };
}

function loadPrestudyEntry(v: unknown): PrestudyEntry | null {
  if (!isRecord(v) || typeof v["at"] !== "string" || !Array.isArray(v["films"])) return null;
  const films: PrestudyFilm[] = [];
  let bad = 0;
  for (const item of v["films"]) {
    const parsed = prestudyFilmSchema.safeParse(item);
    if (parsed.success) films.push(parsed.data);
    else bad++;
  }
  const storedUnreadable = typeof v["unreadable"] === "number" && Number.isInteger(v["unreadable"]) && v["unreadable"] > 0 ? v["unreadable"] : 0;
  const unreadable = storedUnreadable + bad;
  const cut_on = typeof v["cut_on"] === "string" && day.safeParse(v["cut_on"]).success ? v["cut_on"] : undefined;
  return {
    at: v["at"],
    ...(v["copy"] === true ? { copy: true as const } : {}),
    films,
    ...(cut_on !== undefined ? { cut_on } : {}),
    ...(unreadable > 0 ? { unreadable } : {}),
    ...(typeof v["failed"] === "string" && v["failed"] !== "" ? { failed: v["failed"] } : {}),
    ...(typeof v["failed_at"] === "string" && v["failed_at"] !== "" ? { failed_at: v["failed_at"] } : {}),
  };
}

export interface ResultsParts {
  store: Store; now: () => number; ask: ((q: ResultsAsk) => Promise<ResultsAnswer | null>) | undefined;
  /** R97: reads a pupil's pre-study films apart from R94. Left out: nobody asks for them. */
  films?: ((q: FilmsAsk) => Promise<FilmsAnswer | null>) | undefined;
  /** Told after prestudy.json changed for this pupil. */
  filmsRead?: ((student: string) => void) | undefined;
  /** Where "as of when" outlives the process. */ file: string; write: (path: string, text: string) => void;
  /** A pupil was read, or could not be. `more`: the store has something of him that it had not, or nobody knows. */ read: (student: string, more: boolean) => void;
  /** A reading changed state (asked, begun, again, or store forgotten). */ changed?: () => void;
}

export class Results {
  readonly #rows = new Map<string, Kept>();
  readonly #prestudy = new Map<string, PrestudyEntry>();
  readonly #prestudyFile: string;
  #queue: Queued[] = []; #reading = ""; #stopped = false; #kicked = false;
  #filmQueue: { student: string; fresh: boolean }[] = []; #filming = false; #filmKicked = false;
  /** How often in a row the runner was not there, and when it is asked again. */
  #nobody = 0; #then = 0;
  constructor(readonly p: ResultsParts) {
    this.#prestudyFile = join(dirname(p.file), "prestudy.json");
    // What cannot be read is as if nobody had read: the next reading says it anew.
    const pending: { student: string; asked: string; by: "press" | "open"; fresh: boolean }[] = [];
    let rewrote = false;
    try {
      if (existsSync(p.file)) {
        const raw = JSON.parse(readFileSync(p.file, "utf8")) as unknown;
        if (Array.isArray(raw)) {
          for (const item of raw) {
            const r = loadRow(item);
            if (!r) continue;
            if (r.asked !== undefined || r.begun !== undefined || r.again !== undefined) {
              const asked = r.asked ?? r.begun ?? r.again!;
              const by: "press" | "open" = r.by === "press" || r.again !== undefined ? "press" : "open";
              const fresh = r.fresh === true || r.again_fresh === true || r.again !== undefined;
              if (r.begun !== undefined || r.again !== undefined || r.asked !== asked || r.by !== by) rewrote = true;
              const { code: _drop, ...withoutCode } = r;
              const keptRow: Kept = r.at === "" && r.code === "not_known_yet" ? withoutCode : r;
              this.#rows.set(r.student, { ...baseOf(keptRow, r.student), asked, by, ...(fresh ? { fresh: true as const } : {}) });
              pending.push({ student: r.student, asked, by, fresh });
            } else {
              this.#rows.set(r.student, r);
            }
          }
        }
      }
    } catch { this.#rows.clear(); pending.length = 0; rewrote = false; }
    try {
      if (existsSync(this.#prestudyFile)) {
        const raw = JSON.parse(readFileSync(this.#prestudyFile, "utf8")) as unknown;
        if (isRecord(raw)) {
          for (const [student, item] of Object.entries(raw)) {
            const entry = loadPrestudyEntry(item);
            if (entry) this.#prestudy.set(student, entry);
          }
        }
      }
    } catch { this.#prestudy.clear(); }
    if (pending.length > 0) {
      pending.sort((a, b) => Number(b.by === "press") - Number(a.by === "press") || a.asked.localeCompare(b.asked) || (a.student < b.student ? -1 : a.student > b.student ? 1 : 0));
      this.#queue = pending.map((q) => ({ student: q.student, fresh: q.fresh, press: q.by === "press" }));
      if (rewrote) this.#keep();
      this.#kick();
    }
  }
  get rows(): Row[] { return this.#sorted().map(publicRow); }
  prestudyOf(student: string): PrestudyReading | null {
    const e = this.#prestudy.get(student);
    if (!e) return null;
    return { at: e.at, ...(e.copy === true ? { copy: true as const } : {}), ...(e.failed !== undefined ? { failed: e.failed } : {}), ...(e.unreadable !== undefined ? { unreadable: e.unreadable } : {}), ...(e.cut_on !== undefined ? { cut_on: e.cut_on } : {}), films: e.films };
  }
  #sorted(): Kept[] { return [...this.#rows.values()].sort((a, b) => (a.student < b.student ? -1 : 1)); }

  /** `first`: before the others who wait. `fresh`: something went wrong for want of a reading, so neither the five minutes count nor a cache. `press`: he pressed for it (contract R94). */
  want(students: readonly string[], how: { first?: boolean; fresh?: boolean; press?: boolean } = {}): void {
    if (this.#stopped) return;
    const { first = false, fresh = false, press = false } = how, now = this.p.now(), at = stamp(now);
    const seen = new Set<string>(), added: Queued[] = [], moveFront = new Set<string>();
    let kept = false, told = false;
    for (const s of students) {
      if (seen.has(s)) continue;
      seen.add(s);
      const r = this.#rows.get(s), q = this.#queue.find((x) => x.student === s), isReading = this.#reading === s;
      if (isReading) {
        if (!press && !fresh) continue;
        if (q) {
          if (press && !q.press) q.press = true;
          if (fresh && !q.fresh) q.fresh = true;
          if (first) moveFront.add(s);
        } else {
          added.push({ student: s, fresh, press });
        }
        if (press && (r?.again === undefined || (fresh && !r.again_fresh))) {
          const next: Kept = {
            ...(r ?? { student: s, at: "" }),
            again: r?.again ?? at,
            ...(fresh || r?.again_fresh ? { again_fresh: true as const } : {}),
          };
          this.#rows.set(s, next);
          kept = true;
          if (r?.again === undefined) told = true;
        }
        continue;
      }
      if (q) {
        const nextFresh = q.fresh || fresh, nextPress = q.press || press;
        const freshChanged = nextFresh !== q.fresh, pressChanged = nextPress !== q.press;
        q.fresh = nextFresh; q.press = nextPress;
        if (first) moveFront.add(s);
        if (r && (pressChanged || freshChanged)) {
          this.#rows.set(s, { ...r, by: nextPress ? "press" : (r.by ?? "open"), ...(nextFresh ? { fresh: true as const } : {}) });
          kept = true;
          if (pressChanged) told = true;
        }
        continue;
      }
      if (!(press || fresh || !r || r.code !== undefined || now - Date.parse(r.at) >= AGAIN_MS)) continue;
      const retry = r !== undefined && r.code !== undefined && !SAYS_SO_AGAIN.has(r.code);
      const nextFresh = fresh || (retry && r?.fresh === true);
      const nextPress = press || (retry && r?.press === true);
      added.push({ student: s, fresh: nextFresh, press: nextPress });
      this.#rows.set(s, { ...baseOf(r, s), asked: at, by: nextPress ? "press" : "open", ...(nextFresh ? { fresh: true as const } : {}) });
      kept = true;
      told = true;
    }
    if (added.length > 0 || moveFront.size > 0) {
      if (first) {
        const byStudent = new Map([...this.#queue, ...added].map((x) => [x.student, x]));
        const moved = new Set([...moveFront, ...added.map((x) => x.student)]);
        const front = [...seen].filter((s) => moved.has(s)).map((s) => byStudent.get(s)!);
        const rest = this.#queue.filter((x) => !moved.has(x.student));
        this.#queue = [...front, ...rest];
      } else {
        this.#queue = [...this.#queue, ...added];
      }
    }
    if (kept) this.#keep();
    if (told) this.p.changed?.();
    this.#kick();
  }
  /** The runner or the LMS is back: what could not be read for want of it is read now, and nothing else. */
  again(): void { this.want(this.rows.filter((r) => r.code !== undefined && !SAYS_SO_AGAIN.has(r.code)).map((r) => r.student)); }
  /** With each beat while the LMS is there. A runner that was away for less than a beat was never seen to be away; it is asked again, later each time. */
  look(): void { if (this.#nobody > 0 && this.#reading === "" && this.p.now() >= this.#then) this.again(); }
  /** The store came back from a dump: what was read since is gone with it, not what is wanted. */
  forget(): void {
    const changed = this.#rows.size > 0;
    for (const [s, r] of this.#rows) {
      if (r.asked !== undefined || r.begun !== undefined || r.again !== undefined) {
        this.#rows.set(s, {
          student: s,
          at: "",
          ...(r.asked === undefined ? {} : { asked: r.asked }),
          ...(r.by === undefined ? {} : { by: r.by }),
          ...(r.begun === undefined ? {} : { begun: r.begun }),
          ...(r.again === undefined ? {} : { again: r.again }),
          ...(r.fresh ? { fresh: true as const } : {}),
          ...(r.again_fresh ? { again_fresh: true as const } : {}),
        });
      } else {
        this.#rows.delete(s);
      }
    }
    this.#keep();
    if (changed) this.p.changed?.();
  }
  stop(): void { this.#stopped = true; this.#queue = []; this.#filmQueue = []; }

  // Defer start by one microtask so the response to a press still carries `asked`, and restart callers see all pending rows as `asked`.
  #kick(): void {
    if (this.#kicked || this.#stopped || this.#reading !== "" || this.#queue.length === 0) return;
    this.#kicked = true;
    queueMicrotask(() => { this.#kicked = false; void this.#next(); });
  }
  async #next(): Promise<void> {
    if (this.#reading !== "" || this.#stopped) return;
    try {
      for (let q; !this.#stopped && (q = this.#queue.shift());) {
        this.#reading = q.student;
        this.#begin(q);
        try { await this.#one(q.student, q.fresh); } catch (e) {
          if (!this.#stopped) this.#end(q.student, null, "read_failed", this.#rows.get(q.student)?.differs ?? []);
          console.error(`results: ${e instanceof Error ? e.message : String(e)}`);
        } finally { this.#reading = ""; }
      }
    } finally { this.#kickFilm(); }
  }
  #begin(q: Queued): void {
    const had = this.#rows.get(q.student);
    this.#rows.set(q.student, {
      ...baseOf(had, q.student),
      by: q.press ? "press" : (had?.by ?? "open"),
      begun: stamp(this.p.now()),
      ...(q.fresh ? { fresh: true as const } : {}),
    });
    this.#keep();
    this.p.changed?.();
  }
  #end(student: string, a: ResultsAnswer | null, fallbackCode: string, differs: NonNullable<Row["differs"]>): void {
    const had = this.#rows.get(student), follow = this.#queue.find((x) => x.student === student);
    const fresh = had?.fresh === true;
    const code = a ? a.code : fallbackCode, ok = a !== null && a.code === undefined;
    const at = ok ? a.at : had?.at ?? "", ended = stamp(this.p.now());
    // What stands after a failure is the reading that `at` names, so its marks stand with it.
    const stands = ok ? a : had;
    const keepRetry = !follow && !ok && code !== undefined && !SAYS_SO_AGAIN.has(code);
    this.#rows.set(student, {
      student,
      at,
      ...(code === undefined ? {} : { code }),
      ended,
      ...(ok && ((!a.copy && !a.part) || a.tests > 0) ? { fresh_results: a.tests } : {}),
      ...(stands?.copy === true ? { copy: true as const } : {}),
      ...(stands?.part === true ? { part: true as const } : {}),
      ...(differs.length ? { differs } : {}),
      ...(follow ? { asked: had?.again ?? ended, by: follow.press ? "press" : "open", ...(follow.fresh ? { fresh: true as const } : {}) } : {}),
      ...(keepRetry ? { ...(had?.fresh ? { fresh: true as const } : {}), ...(had?.by === "press" || had?.press ? { press: true as const } : {}) } : {}),
    });
    this.#keep();
    this.p.read(student, a !== null && a.kept > 0);
    if (a !== null && a.code !== "not_known_there") this.#queueFilm(student, fresh);
  }
  async #one(student: string, fresh: boolean): Promise<void> {
    const a = (await this.p.ask?.({ student, books: await this.#booksOf(student), ...(fresh ? { fresh } : {}) })) ?? null, had = this.#rows.get(student);
    if (this.#stopped) return;
    if (a) this.#nobody = 0; else this.#then = this.p.now() + Math.min(AGAIN_MS, 1000 * 2 ** ++this.#nobody);
    // A reading that is not whole says nothing about the tests it did not reach: what was known to differ still does.
    const differs = a && a.code === undefined ? await this.#named(a.differs) : had?.differs ?? [];
    if (this.#stopped) return;
    this.#end(student, a, "not_known_yet", differs);
  }
  /** With the name of each test, by which he knows it. */
  #named(all: ResultsAnswer["differs"]): Promise<NonNullable<Row["differs"]>> { return Promise.all(all.map(async (d) => ({ ...d, label: text((await this.p.store.get("sitting", d.sitting))?.props["label"]) || d.sitting }))); }
  /** His books in use, and a finished one whose report is not handed in yet. */
  async #booksOf(student: string): Promise<{ course: string; book: string }[]> {
    const { store } = this.p, him = storeRef("student", student);
    const [books, bindings, undone] = await Promise.all([store.naming("student_book", "student", him), store.naming("textbook_binding", "student", him), store.fn("sql_unfinished", { students: [student], since: "" }) as Promise<{ what: string; object: string }[]>]);
    const open = new Set(undone.filter((r) => r.what === "hand_in").map((r) => r.object)), read: { course: string; book: string }[] = [];
    for (const b of books) {
      const waits = open.has(b.key);
      if (b.props["state"] !== "in_use" && !waits) continue;
      const course = text((await store.get("book_edition", b.key.slice(student.length + 1)))?.props["course_key"]);
      // The number of the book on the LMS: its own where the store has it, else that of his binding of this course.
      const own = text(b.props["book_no"]), nos = own !== "" ? [own] : bindings.filter((x) => x.props["course_key"] === course && (waits || x.props["status"] === "active")).map((x) => text(x.props["book_no"]));
      for (const book of nos) read.push({ course, book });
    }
    return read.filter((b, i) => /^\d+$/.test(b.course) && /^\d+$/.test(b.book) && read.findIndex((x) => x.course === b.course && x.book === b.book) === i);
  }
  #keep(): void { try { this.p.write(this.p.file, JSON.stringify(this.#sorted().map(fileRow))); } catch (e) { console.error(`results: ${e instanceof Error ? e.message : String(e)}`); } }
  #queueFilm(student: string, fresh: boolean): void {
    if (!this.p.films || this.#stopped) return;
    const had = this.#filmQueue.find((x) => x.student === student);
    if (had) { if (fresh) had.fresh = true; }
    else this.#filmQueue.push({ student, fresh });
    this.#kickFilm();
  }
  #kickFilm(): void {
    if (this.#filmKicked || this.#filming || this.#stopped || !this.p.films || this.#reading !== "" || this.#queue.length > 0 || this.#filmQueue.length === 0) return;
    this.#filmKicked = true;
    queueMicrotask(() => { this.#filmKicked = false; void this.#nextFilm(); });
  }
  async #nextFilm(): Promise<void> {
    if (this.#filming || this.#stopped || !this.p.films || this.#reading !== "" || this.#queue.length > 0) return;
    this.#filming = true;
    try {
      for (let q; !this.#stopped && this.#reading === "" && this.#queue.length === 0 && (q = this.#filmQueue.shift());) {
        try {
          const a = await this.p.films({ student: q.student, ...(q.fresh ? { fresh: true } : {}) });
          if (this.#stopped) return;
          if (a !== null && !("none" in a) && this.#recordPrestudy(q.student, a, stamp(this.p.now()))) this.p.filmsRead?.(q.student);
        } catch (e) {
          console.error(`prestudy: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      this.#filming = false;
      this.#kickFilm();
    }
  }
  #recordPrestudy(student: string, pre: PrestudyResult, ended: string): boolean {
    const had = this.#prestudy.get(student);
    if ("films" in pre) {
      const { films, cut_on } = trimPrestudy(pre.films, dayIn(ended));
      this.#prestudy.set(student, {
        at: pre.at || ended,
        ...(pre.copy === true ? { copy: true as const } : {}),
        films,
        ...(cut_on !== undefined ? { cut_on } : {}),
        ...(pre.unreadable !== undefined && pre.unreadable > 0 ? { unreadable: pre.unreadable } : {}),
      });
    } else {
      this.#prestudy.set(student, {
        at: had?.at ?? "",
        ...(had?.copy === true ? { copy: true as const } : {}),
        films: had?.films ?? [],
        ...(had?.cut_on !== undefined ? { cut_on: had.cut_on } : {}),
        ...(had?.unreadable !== undefined && had.unreadable > 0 ? { unreadable: had.unreadable } : {}),
        failed: cutBytes(pre.code.trim(), BYTES.code) || "read_failed",
        failed_at: ended,
      });
    }
    return this.#keepPrestudy();
  }
  #keepPrestudy(): boolean {
    try {
      const sorted = Object.fromEntries([...this.#prestudy.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      this.p.write(this.#prestudyFile, JSON.stringify(sorted));
      return true;
    } catch (e) { console.error(`prestudy: ${e instanceof Error ? e.message : String(e)}`); return false; }
  }
}
