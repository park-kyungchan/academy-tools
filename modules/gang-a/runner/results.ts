/**
 * The results of one pupil, from the LMS into the store (contract R57): his courses, his tests, the sections of his books. The rules are
 * those of `fromResults`; this file only says since which day is read, in which order it is kept, and that everybody else goes first.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { canonical } from "../contract/canonical.ts";
import type { Call } from "../contract/job/kind.ts";
import { sectionStateKey, studentBookKey } from "../contract/keys.ts";
import { prestudyCutSchema, type Outcome, type PrestudyFilm } from "../contract/ops/table.ts";
import { addDays } from "../contract/rules.ts";
import { hasPreviewVideo, PRESTUDY_DAYS } from "../contract/rules/evidence.ts";
import { bookKey, Books, type Course, type Edition } from "../contract/store/books.ts";
import { asTest, fromResults, placeOf, testLabel, type FromResults, type Known, type SectionRow, type TestRow } from "../contract/store/from-results.ts";
import { dayIn, keyOf } from "../contract/store/making.ts";
import type { Batch, StoredObject } from "../contract/store/memory.ts";
import type { Log } from "./log.ts";
import type { RunnerStore, StoreRead, StoreReadAnswer } from "./store.ts";

export type PrestudyResult = { at: string; copy?: true; films: PrestudyFilm[]; unreadable?: number } | { code: string };
/** `code`: why it is not the whole. `differs`: tests whose marks there are not ours; the store keeps its own. */
/** `kept`: how many batches of this reading the store did not have yet. `tests`: how many different sittings they read, answered or completed. */
export interface ResultsAnswer { at: string; code?: string; differs: FromResults["differs"]; kept: number; tests: number; copy?: true; /** Something that the LMS names did not come with this reading and is not in the store. */ part?: true }
export interface ResultsAsk { student: string; /** His books there, by course and number: the service knows them. */ books: readonly { course: string; book: string }[]; fresh?: boolean | undefined }
export interface FilmsAsk { student: string; fresh?: boolean | undefined }
export type FilmsAnswer = PrestudyResult | { none: true };
/**
 * How far a pupil is read. `since`: the next reading begins here. `gapless`: every day from his first on was read. `last`: the newest test
 * that a reading kept; when the store has it no longer, it came back from a dump and nothing of this holds.
 */
interface Read { since: string; gapless: boolean; last: string }

export interface ResultsParts {
  store: Pick<RunnerStore, "get" | "fn" | "batch" | "read">; now: () => number; log: Log; /** Its own small file. */ file: string;
  /** Resolves when nothing that he pressed for can go out now. */ quiet: () => Promise<void>;
  ask: (c: Call) => Promise<Outcome>;
  /** Tests only: the books are those of the public structure files. */ books?: Pick<Books, "ofCourse" | "ofPaper">;
}

const num = z.union([z.string(), z.number()]).nullish();
const items = z.array(z.looseObject({ ordinal: num, result: z.string() })).nullish();
const shown = z.looseObject({ student: z.looseObject({ studentName: z.string().nullish() }), courses: z.array(z.looseObject({ course_key: z.union([z.string(), z.number()]), course_name: z.string() })) });
const test = z.looseObject({ testing_no: num, ass_no: num, paper_title: z.string(), taken_date: z.string().nullish(), items });
const tested = z.looseObject({ results: z.array(test), outside: z.array(test).nullish() });
/** Of a long book edu-ops gives the first twenty sections only; `sectionsTotal` counts all of them and `wrongNoteRows` names them. */
const sectioned = z.looseObject({ sections: z.array(z.looseObject({ testingNo: num, sourceTitle: z.string(), items })), sectionsTotal: z.number().nullish(), wrongNoteRows: z.array(z.looseObject({ testing_no: num })).nullish() });
const textOf = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());
/** With so many tests in one answer edu-ops leaves out the items of the rest; the next reading goes on there. */
const MOST = 50;
/** Tests of one step: between two steps his press can go out. */
const STEP = 4;
/** What nobody ever changes: once there, it is there until a dump comes back. */
const STANDS: ReadonlySet<string> = new Set(["book", "book_edition", "item", "item_type"]);
/** The key of a unit begins with its edition (contract R9). */
const editionOf = (unit: string): string => unit.split("|", 1)[0]!;
const getKey = (type: string, key: string): string => `get\0${type}\0${key}`;
const fnKey = (name: string, parameters: Record<string, unknown>): string => `fn\0${name}\0${canonical(parameters)}`;

class Stopped extends Error { constructor(readonly code: string) { super(code); } }
interface Put { n: number; sittings: Set<string> }

export class Results {
  #books: Pick<Books, "ofCourse" | "ofPaper"> | null = null;
  readonly #there = new Map<string, StoredObject>();
  /** Prefetched reads for this one try of this one step; never outlives the batch made from it. */
  readonly #step = new Map<string, StoreReadAnswer>();
  readonly #of = new Map<string, { fresh: boolean; done: Promise<ResultsAnswer> }>();
  constructor(readonly p: ResultsParts) {}

  /** Asked twice at the same time, a pupil is read once; a fresh ask waits for an older non-fresh one and reads fresh after it. */
  read(q: ResultsAsk): Promise<ResultsAnswer> {
    const cur = this.#of.get(q.student);
    if (cur && (!q.fresh || cur.fresh)) return cur.done;
    const fresh = q.fresh === true;
    const start = (): Promise<ResultsAnswer> => this.#read(q);
    const run = cur ? cur.done.then(start, start) : start();
    const entry = { fresh, done: run.finally(() => { if (this.#of.get(q.student) === entry) this.#of.delete(q.student); }) };
    this.#of.set(q.student, entry);
    return entry.done;
  }
  async #read(q: ResultsAsk): Promise<ResultsAnswer> {
    const { store, now, log } = this.p, at = `${new Date(now()).toISOString().slice(0, 19)}Z`, day = dayIn(at), differs: FromResults["differs"] = [], put: Put = { n: 0, sittings: new Set() };
    try {
      const lms = textOf(store.get("student", q.student)?.props["student_id"]);
      if (lms === "") return { at, code: "not_known_there", differs, kept: 0, tests: 0 };
      const was = this.#was(q.student), first = this.#firstDay(q.student, day), since = was?.since ?? first ?? day;
      const { data: { student, courses } } = await this.#ask({ op: "read.student", input: { student: lms } }, shown);
      const testsRead = await this.#ask({ op: "read.tests", input: { student: lms, since, ...(q.fresh ? { fresh: true } : {}) } }, tested);
      const inWindow = testsRead.data.results as unknown as TestRow[], inWindowNos = new Set(inWindow.map((t) => textOf(t.testing_no)));
      const outside = ((testsRead.data.outside ?? []) as unknown as TestRow[]).filter((t) => !inWindowNos.has(textOf(t.testing_no)));
      const seen = new Set<string>(), rows = [...inWindow, ...outside].filter((t) => { const n = textOf(t.testing_no); if (seen.has(n)) return false; seen.add(n); return true; });
      const outsideNos = new Set(outside.map((t) => textOf(t.testing_no)));
      let copy = testsRead.copy;
      const sections: SectionRow[] = [], cut: string[] = [];
      for (const b of q.books) {
        const read = await this.#ask({ op: "read.sections", input: { student: lms, course: b.course, book: b.book, ...(q.fresh ? { fresh: true } : {}) } }, sectioned);
        if (read.copy) copy = true;
        sections.push(...(read.data.sections as unknown as SectionRow[]));
        // What was cut off is told by its number; "" where nobody names it.
        const total = read.data.sectionsTotal ?? 0, came = new Set(read.data.sections.map((s) => textOf(s.testingNo))), named = (read.data.wrongNoteRows ?? []).map((x) => textOf(x.testing_no));
        if (total > read.data.sections.length) cut.push(...(named.length >= total ? named.filter((n) => !came.has(n)) : [""]));
      }

      const known = new Set(rows.map((t) => textOf(t.testing_no))), all = [...rows, ...sections.map(asTest).filter((t) => !known.has(textOf(t.testing_no)))].sort((a, b) => (a.taken_date ?? "9").localeCompare(b.taken_date ?? "9"));
      const editions = this.#editions(courses.map((c) => ({ courseKey: String(c.course_key), name: c.course_name })), all), gapless = was?.gapless ?? first !== null, left: FromResults["left"] = [];
      const name = student.studentName, reading = { student: q.student, now: at, day, ...(name ? { name } : {}), editions, daysWithoutGap: gapless,
        // `read.student` says no number of a book, and no command of edu-ops does: what was asked with is all there is.
        books: q.books.filter((b, i) => q.books.findIndex((x) => x.course === b.course) === i) };
      let last = was?.last ?? "";
      // The books alone first. What is kept of one step the next one finds in the store, so the steps say what one reading of all would.
      for (let i = -STEP; i < all.length; i += STEP) {
        const tests = i < 0 ? [] : all.slice(i, i + STEP);
        const r = await this.#keep(() => fromResults({ ...reading, tests }, this.#known), put, () => this.#prepare(reading, tests));
        differs.push(...r.differs); left.push(...r.left);
        for (const b of r.batches) for (const a of b.actions) if (a.action_type === "read_sitting") last = (a.parameters["this"] as { native_key: string }).native_key;
      }
      // A test without a day or from outside comes with every answer; one of the asked days that is not kept whole is read again.
      // The list of a book names only what was worked: one of it without a result did not come.
      const listed = new Set(sections.map((s) => `lms:${textOf(s.testingNo)}`)), open = new Set(left.map((x) => x.test)), days = all.filter((t) => t.taken_date && !outsideNos.has(textOf(t.testing_no)) && open.has(`lms:${textOf(t.testing_no)}`)).map((t) => t.taken_date!.slice(0, 10)), unread = left.some((x) => x.why === "items_not_read" || listed.has(x.test));
      // The tests bring what the list of a book cut off within the days asked for, and what the store has is not new. The LMS numbers sittings as time goes on
      // and the list gives a day without its year: a lower number than any test of these days is from before them, and nobody asked for it. Only the rest counts.
      const dated = inWindow.filter((t) => (t.taken_date ?? "") >= since).map((t) => Number(textOf(t.testing_no))), oldest = dated.length > 0 ? Math.min(...dated) : 0;
      const part = unread || cut.some((n) => n === "" || (!known.has(n) && !(Number(n) < oldest) && store.get("sitting", `lms:${n}`) === null));
      this.#write(q.student, { since: [addDays(day, -1), ...days].sort()[0]!, gapless, last });
      return { at, ...(unread && rows.length >= MOST ? { code: "too_many_at_once" } : {}), differs, kept: put.n, tests: put.sittings.size, ...(copy ? { copy: true } : {}), ...(part ? { part: true } : {}) };
    } catch (e) {
      if (!(e instanceof Stopped)) throw e;
      log("results_not_read", { code: e.code });
      return { at, code: e.code, differs, kept: put.n, tests: put.sittings.size };
    }
  }

  /** R97: read apart from R94, so a film call never holds a reading back or turns it into a failure. Never throws. */
  async films(q: FilmsAsk): Promise<FilmsAnswer> {
    try {
      const { store, now } = this.p, at = `${new Date(now()).toISOString().slice(0, 19)}Z`, day = dayIn(at);
      const lms = textOf(store.get("student", q.student)?.props["student_id"]);
      if (lms === "") return { code: "not_known_there" };
      if (!this.#wantsFilm(q.student, day)) return { none: true };
      return await this.#readPrestudy(lms, at, q.fresh);
    } catch {
      return { code: "read_failed" };
    }
  }

  async #ask<T extends z.ZodType>(c: Call, form: T): Promise<{ data: z.infer<T>; copy: boolean }> {
    await this.p.quiet();
    const o = await this.p.ask(c);
    if (o.is !== "ok") throw new Stopped(o.code);
    const r = form.safeParse(o.data);
    if (!r.success) throw new Stopped("read_failed");
    return { data: r.data, copy: o.copy === true };
  }
  /** Batch by batch, each whole; broken off between two of them, the next reading does the rest. A dump that came back meanwhile is met once. */
  async #keep(make: () => FromResults, put: Put, prepare?: () => void): Promise<FromResults> {
    for (let again = false; ; again = true) {
      await this.p.quiet();
      this.#step.clear();
      let had = false, r: FromResults;
      try {
        prepare?.();
        had = this.#step.size > 0;
        r = make();
      } finally { this.#step.clear(); }
      const no = await this.#put(r.batches, put);
      if (no === null) return r;
      if (again || (!had && this.#there.size + this.#units.size === 0)) throw new Stopped(no);
      this.#there.clear(); this.#units.clear();
    }
  }
  async #put(batches: readonly Batch[], put: Put): Promise<string | null> {
    for (const [i, b] of batches.entries()) {
      // A new book is many batches; a press that came in between goes before the rest of them.
      if (i > 0) await this.p.quiet();
      const a = this.p.store.batch(b);
      if (!a.ok) return a.failed[0] ?? a.code;
      if (!a.again) {
        put.n++;
        for (const x of b.actions) {
          const ref = x.action_type === "read_sitting" || x.action_type === "complete_sitting" ? x.parameters["this"] : x.action_type === "read_answer" ? x.parameters["sitting"] : undefined;
          const key = (ref as { native_key?: string } | undefined)?.native_key;
          if (typeof key === "string" && key !== "") put.sittings.add(key);
        }
      }
      for (const x of b.actions) if (x.action_type === "record_unit") this.#units.delete(editionOf((x.parameters["this"] as { native_key: string }).native_key));
    }
    return null;
  }
  readonly #known: Known = {
    find: (type, key) => {
      // A sitting without a paper names none, and the empty key is nobody's.
      if (key === "") return null;
      if (type === "book_unit") return this.#unitsOf(editionOf(key)).has(key) ? { key, revision: "", props: {} } : null;
      const id = `${type}:${key}`, had = this.#there.get(id);
      if (had) return had;
      const o = this.#fromStep(getKey(type, key), () => this.p.store.get(type, key));
      if (o && STANDS.has(type)) this.#there.set(id, o);
      return o;
    },
    ask: (fn, args) => this.#fromStep(fnKey(fn, args), () => this.p.store.fn(fn, args)),
  };
  /** A book has hundreds of units, and each question to the engine is a process: so they are asked for in one. */
  readonly #units = new Map<string, ReadonlySet<string>>();
  #unitsOf(edition: string): ReadonlySet<string> {
    let had = this.#units.get(edition);
    if (!had) this.#units.set(edition, had = new Set((this.#fromStep(fnKey("sql_book", { edition }), () => this.p.store.fn("sql_book", { edition })) as { key: string }[]).map((u) => u.key)));
    return had;
  }
  #fromStep<T>(key: string, fallback: () => T): T {
    const cached = this.#step.get(key);
    if (!cached) return fallback();
    if (!cached.ok) throw cached.error;
    return cached.value as T;
  }
  #fetch(reads: readonly StoreRead[]): void {
    const wanted: StoreRead[] = [], keys: string[] = [], seen = new Set<string>();
    for (const r of reads) {
      const k = r.op === "get" ? getKey(r.type, r.key) : fnKey(r.name, r.parameters);
      if (this.#step.has(k) || seen.has(k)) continue;
      seen.add(k); keys.push(k); wanted.push(r);
    }
    if (wanted.length === 0) return;
    const answers = this.p.store.read(wanted);
    keys.forEach((k, i) => { const a = answers[i]; if (a) this.#step.set(k, a); });
  }
  #prepare(reading: { student: string; day: string; name?: string | undefined; editions: readonly Edition[]; books: readonly { course: string; book: string }[] }, tests: readonly TestRow[]): void {
    const first: StoreRead[] = [];
    for (const e of reading.editions) {
      const book = bookKey(e);
      if (!this.#there.has(`book:${book}`)) first.push({ op: "get", type: "book", key: book });
      if (!this.#there.has(`book_edition:${e.code}`)) first.push({ op: "get", type: "book_edition", key: e.code });
      if (!this.#units.has(e.code)) first.push({ op: "fn", name: "sql_book", parameters: { edition: e.code } });
    }
    for (const b of reading.books) {
      const e = reading.editions.find((x) => x.courseKey === b.course);
      if (e) first.push({ op: "get", type: "student_book", key: studentBookKey(reading.student, e.code) });
    }
    const rows = tests.filter((t) => textOf(t.testing_no) !== "");
    for (const t of rows) {
      first.push({ op: "get", type: "sitting", key: `lms:${textOf(t.testing_no)}` });
      const place = placeOf(t, testLabel(t.paper_title, reading.name), reading.editions);
      if (place && place.section !== place.unit?.key) first.push({ op: "get", type: "section_state", key: sectionStateKey(reading.student, place.section) });
    }
    this.#fetch(first);
    const second: StoreRead[] = [];
    let needsBoard = false;
    for (const t of rows) {
      const key = `lms:${textOf(t.testing_no)}`, hit = this.#step.get(getKey("sitting", key));
      if (!hit?.ok) continue;
      const stands = hit.value as StoredObject | null;
      if (stands) {
        second.push({ op: "fn", name: "sql_answers_of_sitting", parameters: { sitting: key } });
        const paper = keyOf(stands.props["paper"]) ?? "";
        if (paper !== "") second.push({ op: "get", type: "paper", key: paper });
      } else {
        const paperNo = textOf(t.paper_no);
        if (paperNo !== "") { needsBoard = true; second.push({ op: "fn", name: "sql_sittings_by_number", parameters: { student: reading.student, lms_paper_no: paperNo } }); }
      }
      if (!stands || stands.props["grading"] === "ungraded") {
        for (const i of t.items ?? []) {
          if (i.result !== "X" && i.type !== "des") continue;
          const typeNo = textOf(i.patNo), itemNo = textOf(i.lectureKey);
          if (typeNo !== "" && !this.#there.has(`item_type:${typeNo}`)) second.push({ op: "get", type: "item_type", key: typeNo });
          if (itemNo !== "" && !this.#there.has(`item:${itemNo}`)) second.push({ op: "get", type: "item", key: itemNo });
        }
      }
    }
    const board: StoreRead = { op: "fn", name: "sql_board", parameters: { students: [reading.student], today: reading.day, recent: reading.day } };
    if (needsBoard) second.push(board);
    this.#fetch(second);
    // Each new test looks at every paper of his that waits, and only the board names those.
    const told = needsBoard ? this.#step.get(fnKey(board.name, board.parameters)) : undefined;
    if (told?.ok && Array.isArray(told.value)) this.#fetch((told.value as { part: string; key: string }[]).filter((x) => x.part === "paper").map((x): StoreRead => ({ op: "get", type: "paper", key: x.key })));
  }
  /** The books of his courses, and those of the tests of a book that he has left. */
  #editions(courses: readonly Course[], tests: readonly TestRow[]): Edition[] {
    const books = this.p.books ?? (this.#books ??= new Books()), found = new Map<string, Edition>(), add = (e: Edition | null): void => { if (e && !found.has(e.code)) found.set(e.code, e); };
    for (const c of courses) add(books.ofCourse(c));
    for (const t of tests) { const no = textOf(t.paper_no); if (no !== "" && ![...found.values()].some((e) => e.units.some((u) => u.paper === no))) add(books.ofPaper(no)); }
    return [...found.values()];
  }
  /** R97: read apart from R94, same rank and fresh; failure never changes the R94 reading. */
  async #readPrestudy(lms: string, fallbackAt: string, fresh?: boolean): Promise<PrestudyResult> {
    try {
      await this.p.quiet();
      const o = await this.p.ask({ op: "read.prestudy", input: { student: lms, ...(fresh ? { fresh: true } : {}) } });
      if (o.is !== "ok") return { code: o.code };
      const r = prestudyCutSchema.safeParse(o.data);
      if (!r.success) return { code: "read_failed" };
      return {
        at: r.data.at || fallbackAt,
        ...(o.copy === true ? { copy: true as const } : {}),
        films: r.data.films,
        ...(r.data.unreadable !== undefined && r.data.unreadable > 0 ? { unreadable: r.data.unreadable } : {}),
      };
    } catch {
      return { code: "read_failed" };
    }
  }
  /** A film costs the LMS five to eight calls, so it is asked for only while a homework that wants one waits for its check. */
  #wantsFilm(student: string, day: string): boolean {
    try {
      const rows = this.p.store.fn("sql_homework_results", { student }) as { given_on: string; source: string; state: string; parts: string }[];
      return rows.some((r) => r.state === "given" && r.source === "" && r.given_on >= addDays(day, -PRESTUDY_DAYS) && hasPreviewVideo(r.parts));
    } catch { return false; } // the reading of R94 never fails by it
  }
  /** Null: he has never been in a class yet, so nobody knows from when on his days would be whole. */
  #firstDay(student: string, day: string): string | null {
    const rows = this.p.store.fn("sql_enrollments", { student }) as { from_on: string }[];
    return rows.filter((r) => r.from_on <= day).map((r) => r.from_on).sort()[0] ?? null;
  }

  // ---- How far each pupil is read --------------------------------------------------------------------------------------
  #all(): Record<string, Read> { try { return JSON.parse(readFileSync(this.p.file, "utf8")) as Record<string, Read>; } catch { return {}; } }
  #was(student: string): Read | null {
    const r = existsSync(this.p.file) ? this.#all()[student] : undefined;
    if (!r) return null;
    if (r.last !== "" && this.p.store.get("sitting", r.last) === null) { this.#there.clear(); this.#units.clear(); return null; }
    return r;
  }
  #write(student: string, r: Read): void {
    writeFileSync(`${this.p.file}.next`, JSON.stringify({ ...this.#all(), [student]: r }), { mode: 0o600, flush: true });
    renameSync(`${this.p.file}.next`, this.p.file);
  }
}
