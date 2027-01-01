/**
 * The invented class behind the page, without a service: the messages of the contract, answered in the page itself.
 * It knows the presses of the board and of every bench (verdicts, marks, not here, reminders) and, by `invented-jobs.ts`, those of a job. The rules of its verdicts repeat those of the store, so `tests/invented.test.ts` gives the
 * same presses to the contract's own store and compares every answer; anything it does not know is `kind_locked` here.
 * It can be slow, away, or have another device that was first.
 */
import { type EvidenceState, FILM_LINE, filmParts, inventedEvidence } from "./invented-evidence.ts";
import { answerKey, decisionKey, noteKey, recordKey, reminderKey } from "../../contract/keys.ts";
import { dayIn } from "../../contract/store/making.ts";
import { settings as settingsForm, type AsideTap, type Board, type BookUnit, type PressAnswer, type ServerEvent, type Settings } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { addDays, hideProposalForRule, hidingSeed } from "../../contract/rules.ts";
import { afterOwn, writesOver } from "../../contract/messages/saw.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { isFinished, type Verdict } from "../../contract/vocabulary.ts";
import { objectOf, sittingOf } from "../model.ts";
import type { InventedBoard } from "../invented/make.ts";
import type { JobKind } from "../../contract/job/kind.ts";
import { inventedClinic, type InventedClinic } from "./invented-clinic.ts";
import { inventedPupilCard, type InventedPupilCard } from "./invented-pupil-card.ts";
import { InventedJobs, nothingBeside, type Beside } from "./invented-jobs.ts";
import { inventedDailyRecord } from "./invented-daily-record.ts";
import { InventedNextTime } from "./invented-next-time.ts";
import type { JobAsk, JobShown, Transport } from "./port.ts";

type ReadRow = Board["results"][number];
interface Thing { row: BoardRow; decision: string; state: string; result: "right" | "wrong" | "blank" | "unread"; ungraded: boolean; at: string; device: string }
type Judged = Extract<Press, { do: "judge_item" | "judge_section" }>;
const no = (tap: string, code: string): PressAnswer => ({ is: "refused", tap, code });

/** The last whole reading before the lesson, at 14:02 of its day. */
const LAST_READ = "2027-01-11T05:02:00Z", USUAL: Readonly<Record<string, EvidenceState>> = { "p-invented-2": "unmarked", "p-invented-3": "twice", "p-invented-4": "named", "p-invented-5": "absent" };
/** Nothing stands beside the rows, and no kind of effect is opened. */
export const NOTHING_BESIDE: Beside = nothingBeside();
export interface Line { slow: number; away: boolean; }

export class InventedClass implements Transport {
  readonly line: Line = { slow: 0, away: false };
  /** The next verdict finds that another device was there first. */
  otherFirst = false;
  /** The rule that lights "Done" (R5 of jobs.md) speaks here too; a test that wants a proposal lays its own beside the rows. */
  proposes = false;
  #propose(): void {
    const rule = "done_all_solved@1", solved = [...this.#sections].filter(([, t]) => t.state === "open").filter(([, t]) => { const of = [...this.#items.values()].filter((x) => x.row.student === t.row.student && x.row.about === t.row.about); return of.length > 0 && !of.some((x) => x.ungraded || this.#onBoard(x)); });
    const now = solved.map(([key, t]) => ({ object: `section_state:${key}`, rule, value: { verdict: "done" }, reason: "done_all_solved", hidden: hideProposalForRule(rule, hidingSeed(rule, { object: `section_state:${key}`, decision: t.decision })) }));
    if (JSON.stringify(now) !== JSON.stringify(this.jobs.beside.proposals)) { this.jobs.beside.proposals = now; this.jobs.tellBeside(); }
  }
  /** Where the settings live; the page that tries the class keeps them only while it is open. */
  #settings: Settings = settingsForm.parse({});
  readonly #items = new Map<string, Thing>();
  readonly #sections = new Map<string, Thing>();
  readonly #rest: Record<1 | 2, BoardRow[]> = { 1: [], 2: [] };
  readonly #partOf = new Map<string, 1 | 2>();
  readonly #answered = new Map<string, { said: string; answer: PressAnswer }>();
  readonly #corrected = new Set<string>();
  readonly #listeners = new Set<{ on: (e: ServerEvent) => void; line: (here: boolean) => void }>();
  /** By test, the revision it was last changed with. */
  readonly #tests = new Map<string, string>();
  /** Homework checks kept on this invented board, keyed by homework key. */
  readonly #hwChecks = new Map<string, { state: string; grade?: string; not_done: string[]; done_percent: number; absent_reason?: string }>();
  /** Outcomes, rules, and kept decisions for the invented `week_list` tool (R50 to R52). */
  readonly #wlOutcomes = new Map<string, { key: string; verdict: "held" | "not_held" | "unknown"; cause: string; excused: number; text: string; revision: string }>();
  /** Sections of judged decisions that he opened again and that are on no board here. */
  readonly #wlOpened = new Map<string, { decision: string; revision: string }>();
  readonly #wlCorrected = new Map<string, string>();
  readonly #wlRules = new Map<string, { key: string; revision: string; version: string; state: "in_use" | "stopped"; fault: string; changed_at: string; cases: number; same: number; blind: number; blind_differ: number }>([
    ["all_done_a", { key: "all_done_a", revision: "r-rule-1", version: "1", state: "in_use", fault: "", changed_at: "2027-01-01T00:00:00Z", cases: 6, same: 5, blind: 2, blind_differ: 0 }],
    ["homework_amount", { key: "homework_amount", revision: "r-rule-2", version: "1", state: "in_use", fault: "", changed_at: "2027-01-01T00:00:00Z", cases: 4, same: 3, blind: 1, blind_differ: 0 }],
    ["done_all_solved", { key: "done_all_solved", revision: "r-rule-3", version: "1", state: "in_use", fault: "", changed_at: "2027-01-01T00:00:00Z", cases: 5, same: 4, blind: 1, blind_differ: 0 }],
    ["clinic_from_wrong", { key: "clinic_from_wrong", revision: "r-rule-4", version: "1", state: "in_use", fault: "", changed_at: "2027-01-01T00:00:00Z", cases: 0, same: 0, blind: 0, blind_differ: 0 }],
  ]);
  /** Synthetic papers and exam marks for `marks` proof flows on the invented class. */
  readonly #papers = new Map<string, { key: string; student?: string; title: string; kind: string; state: string; grade?: string; items: string[]; pupils: string[]; made_on: string; revision: string }>();
  readonly #paperMarks = new Map<string, { sitting: string; student: string; wrong: { number: number; blank: boolean; unsolved?: boolean; item?: string }[]; points: string; revision: string; marked_at: string }>();
  readonly #dailyRecords;
  /** Counselling records and follow-up reminders kept on this invented board. */
  readonly #talks = new Map<string, { key: string; revision: string; props: { status: "prepared" | "held" | "closed"; purpose?: string; form?: string; result?: string; entered_on?: string } }>();
  readonly #talkReminders = new Map<string, { key: string; student: string; what: "left" | "promise"; day: string; text: string; revision: string; talk_on?: string }>();
  /** Books and book reports kept on this invented board. */
  readonly #booksState = new Map<string, { key: string; revision: string; props: { state: "in_use" | "finished" | "reference" | "taken_back"; until_on?: string; role?: string; role_on?: string } }>();
  /** Ended class enrollments kept on this invented board so `stay_in_class` can restore them. */
  readonly #endedClasses = new Map<string, { row: BoardRow; until_on: string; stayed: boolean; revision: string }>();
  readonly #reports = new Map<string, { key: string; revision: string; props: { state: string; missing: { native_key: string }[]; gaps_accepted?: { native_key: string }[]; drive_file?: string; submitted_on?: string } }>();
  /** On-the-way notes without a pupil and photo metadata (all kinds), kept in memory for `on_the_way`. */
  readonly #otwNotes = new Map<string, { key: string; revision: string; student: string; kind: string; text: string; at: string; unit_key: string }>();
  readonly #otwPhotos = new Map<string, { key: string; revision: string; student: string; kind: string; edition: string; at: string }>();
  readonly jobs: InventedJobs;
  readonly nextTime = new InventedNextTime({ rows: () => [...this.#rest[1], ...this.#rest[2]], tell: (put, gone) => this.#rowsOf(put, gone), revision: () => { this.#acts++; return this.#revision(0); }, closed: () => this.jobs.store === "restored" });
  readonly #clinic: InventedClinic;
  readonly #pupilCard: InventedPupilCard;
  /** What the LMS has since the homework: a state of R95 that a proof or a test wants to see, else what is usual for this pupil. */
  evidence: EvidenceState | undefined;
  /** When the LMS was last asked, by pupil. */
  readonly reads: string[] = [];
  #seq = 0;
  #acts = 0;

  constructor(readonly from: InventedBoard, readonly jobView: (kind: string) => JobShown, readonly now: () => string = () => new Date().toISOString().replace(/\.\d+Z$/, "Z"), kinds: readonly JobKind[] = []) {
    this.#dailyRecords = inventedDailyRecord(() => { this.#acts++; return this.#revision(0); }, from.day, now);
    this.jobs = new InventedJobs(kinds, { event: (e) => this.tell({ ...e, seq: ++this.#seq } as ServerEvent), rows: (put, gone) => this.#rowsOf(put, gone), revision: () => { this.#acts++; return this.#revision(0); }, day: from.day, now });
    this.#clinic = inventedClinic(this.jobs, () => { this.#acts++; return this.#revision(0); }, (put, gone) => this.#rowsOf(put, gone));
    this.#pupilCard = inventedPupilCard(from, { rest: () => [...this.#rest[1], ...this.#rest[2]], sections: () => [...this.#sections.values()].map((t) => ({ ...t.row, state: t.state })), revision: () => { this.#acts++; return this.#revision(0); }, rows: (put, gone) => this.#rowsOf(put, gone), seq: () => this.#seq, restored: () => this.jobs.store === "restored", sits: (student, part) => { this.#partOf.set(student, part); } });
    this.jobs.onStep = (l) => this.#clinic.effect(l.effect, l.kind, l.thing, l.state);
    Object.assign(this.jobs.beside, structuredClone(from.beside ?? {}));
    for (const part of [1, 2] as const) for (const row of from.rows[part]) {
      this.#partOf.set(row.student, part);
      const t: Thing = { row, decision: row.part === "section" ? row.text : "", state: row.state === "ungraded" ? "open" : row.state, result: row.state === "ungraded" ? "unread" : "wrong", ungraded: row.state === "ungraded", at: from.read_at, device: "terminal" };
      if (row.part === "item") { this.#items.set(row.key, t); this.#tests.set(sittingOf(row.key), `test-${sittingOf(row.key)}`); } else if (row.part === "section") this.#sections.set(row.key, t); else this.#rest[part].push(row);
    }
    const pupilKeys = [...new Set([...this.#rest[1], ...this.#rest[2]].filter((r) => r.part === "pupil").map((r) => r.student))].sort();
    this.#papers.set("c-daily-1", { key: "c-daily-1", student: from.rows[1].find((r) => r.key === "c-daily-1")?.student ?? pupilKeys[0] ?? "p-invented-1", title: "DailyTest One", kind: "daily_test", state: "printed", items: ["900000004017", "900000004018", "900000004019", "900000004020"], pupils: [], made_on: from.day, revision: "paper-c-daily-1-0" });
    this.#papers.set("c-invented-exam", { key: "c-invented-exam", title: "Monthly Exam", kind: "exam", state: "printed", grade: "M1", items: ["900000004021", "900000004022", "900000004023"], pupils: pupilKeys.slice(0, 3), made_on: from.day, revision: "paper-c-invented-exam-0" });
  }

  /** The line between page and class; a test may cut it or slow it down. */
  async #over<T>(f: () => T): Promise<T> {
    const gone = (): void => { if (this.line.away) throw new Error("line_away"); };
    gone();
    await new Promise((r) => setTimeout(r, this.line.slow));
    gone();
    return structuredClone(f());
  }
  setLine(l: Partial<Line>): void {
    const was = this.line.away;
    Object.assign(this.line, l);
    if (was !== this.line.away) for (const x of this.#listeners) x.line(!this.line.away);
  }

  board(part: 1 | 2): Promise<Board> {
    return this.#over(() => ({ seq: this.#seq, day: this.from.day, part, read_at: this.from.read_at, rows: this.#rows(part), ...(this.from.next ? { next: this.from.next } : {}), ...this.jobs.beside, effects_waiting: 0, store: this.jobs.store, lms: "here" as const }));
  }
  book(edition: string): Promise<BookUnit[]> { return this.#over(() => this.from.books[edition] ?? []); }
  press(p: Press): Promise<PressAnswer> { return this.#over(() => this.answer(p)); }
  /** All of one outbox name what stood there before the first of them; the later one gets what the earlier one left, as in the service. */
  outbox(taps: readonly Press[]): Promise<PressAnswer[]> {
    return this.#over(() => {
      const kept: [Press, Readonly<Record<string, string>>][] = [];
      return taps.map((t) => {
        const p = kept.reduce((x, [own, left]) => afterOwn(x, own, left), t), a = this.answer(p);
        if (a.is === "kept") kept.push([p, a.revisions]);
        return a;
      });
    });
  }
  aside(_tap: string, _then: "again" | "let_go"): Promise<AsideTap[]> { return this.#over(() => []); }
  here(): Promise<void> { return this.#over(() => undefined); }
  readonly #photos = new Map<string, Blob>();
  async putPhoto(digest: string, file: Blob): Promise<void> { await this.#over(() => undefined); this.#photos.set(digest, file); }
  /** Without a service there is no address of its own: the card of its digest stands for it. */
  photo(digest: string): string { return this.card(digest.slice(0, 8)); }
  events(_part: 1 | 2, _after: number, on: (e: ServerEvent) => void, line: (here: boolean) => void): () => void {
    const x = { on, line };
    this.#listeners.add(x);
    return () => { this.#listeners.delete(x); };
  }
  job(kind: string, ask: JobAsk = { input: {}, edits: {}, size: "pc" }): Promise<JobShown> {
    return this.#over(() => {
      if (!this.jobs.has(kind)) return this.jobView(kind);
      let extra: { input?: Record<string, unknown>; facts?: Record<string, unknown>; saw?: Record<string, string> } | undefined = this.jobs.examFacts(kind, ask);
      if (kind === "clinic") extra = this.#clinic.draw(ask);
      else if (kind === "marks") {
        extra = this.#marksExtra(ask.input);
      } else if (kind === "homework_check" && typeof ask.input["homework"] === "string") {
        const hwKey = ask.input["homework"];
        const row = [...this.#rest[1], ...this.#rest[2]].find((r) => r.part === "homework" && r.key === hwKey);
        if (row) {
          const saved = this.#hwChecks.get(hwKey), parts = filmParts(this.evidence);
          const baseProps = { text: "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 2, 3문항" + (parts.length ? `\n${FILM_LINE}` : ""), ...(parts.length ? { parts } : {}), state: row.state, ...(row.n < 0 ? {} : { item_count: row.n || 8 }), free_days: 4, due_on: row.day || this.from.day };
          const props = saved ? { ...baseProps, state: saved.state, not_done: saved.not_done, done_percent: saved.done_percent, ...(saved.grade !== undefined ? { grade: saved.grade } : {}), ...(saved.absent_reason !== undefined ? { absent_reason: saved.absent_reason } : {}) } : baseProps;
          const read = this.jobs.beside.results.find((x) => x.student === row.student), evidence = inventedEvidence(this.evidence ?? USUAL[row.student] ?? "list", { student: row.student, day: this.from.day, book: Object.values(this.from.books).flat(), at: read?.at ?? LAST_READ, code: read?.code });
          extra = { facts: { homework: { key: hwKey, revision: row.revision, props }, evidence }, saw: { [`homework:${hwKey}`]: row.revision } };
        }
      } else if (kind === "daily_record" && typeof ask.input["student"] === "string") {
        extra = this.#dailyRecords.extra(ask.input["student"], typeof ask.input["day"] === "string" ? ask.input["day"] : this.from.day);
      } else if (kind === "week_list") {
        extra = this.#weekListFacts(ask);
      } else if (kind === "counselling") {
        extra = this.#counsellingExtra(ask);
      } else if (kind === "book_report") {
        extra = this.#bookReportExtra(ask);
      } else if (kind === "on_the_way") {
        extra = this.#onTheWayFacts(ask);
      }
      if (kind === "pupil_card") extra = this.#pupilCard.draw(ask);
      if (kind === "next_time") extra = this.nextTime.extra(ask.input);
      const answer = this.jobs.draw(kind, ask, extra);
      return { view: answer.view, example: false, answer };
    });
  }
  /**
   * How a reading goes here, in the steps of the service (contract R94): wanted, being read, ended. `pace`: the milliseconds it takes, 0 for one
   * that is at its end at once; `held`: it stands still and a test or a proof walks it with `readStep()`. `brings`, `copy`, `part` and `code`: what comes of it.
   */
  readonly reading = { pace: 0, held: false, brings: 0, copy: false, part: false, code: "" };
  #wanted: string[] = []; #beingRead = "";
  read(student = "", again = false): Promise<Board["results"]> {
    return this.#over(() => {
      this.reads.push(student);
      for (const s of student ? [student] : this.#partOf.keys()) this.#wants(s, again);
      if (this.reading.held) this.jobs.tellBeside();
      else if (this.reading.pace > 0) { this.jobs.tellBeside(); if (!this.#beingRead) setTimeout(() => this.#goesOn(), this.reading.pace / 6); }
      else { while (this.readStep(false)); this.jobs.tellBeside(); }
      return this.jobs.beside.results;
    });
  }
  #readRow(student: string): ReadRow { return this.jobs.beside.results.find((x) => x.student === student) ?? { student, at: "" }; }
  #readSays(row: ReadRow): void { this.jobs.beside.results = [...this.jobs.beside.results.filter((x) => x.student !== row.student), row]; }
  #wants(student: string, press: boolean): void {
    const row = this.#readRow(student), waits = this.#wanted.includes(student), now = this.now();
    if (this.#beingRead === student) { if (press) this.#readSays({ again: now, ...row }); return; }
    if (!waits && !press && row.at && !row.code && Date.parse(now) - Date.parse(row.at) < 5 * 60_000) return;
    if (!waits || press) this.#wanted = press ? [student, ...this.#wanted.filter((s) => s !== student)] : [...this.#wanted, student];
    this.#readSays({ asked: now, ...row, by: press ? "press" : row.asked ? row.by ?? "open" : "open" });
  }
  /** One step on, and whether there was one: the first who waits is being read, or the one who is being read has been. */
  readStep(tell = true): boolean {
    const now = this.now(), { brings, code, part } = this.reading, student = this.#beingRead;
    if (student) {
      // A press reads fresh: the copy answers only a reading that nobody pressed for.
      const { again, at, by, copy: hadCopy, part: hadPart } = this.#readRow(student), copy = this.reading.copy && by !== "press";
      this.#beingRead = "";
      this.#readSays({ student, ended: now, ...(code ? { at, code, ...(hadCopy ? { copy: hadCopy } : {}), ...(hadPart ? { part: hadPart } : {}) } : { at: now, ...((copy || part) && brings === 0 ? {} : { fresh_results: brings }), ...(copy ? { copy: true as const } : {}), ...(part ? { part: true as const } : {}) }) });
      // The one he pressed for meanwhile begins at once.
      if (again) this.#begins(student, "press");
    } else {
      const next = this.#wanted.shift();
      if (next === undefined) return false;
      this.#begins(next, this.#readRow(next).by ?? "open");
    }
    if (tell) this.jobs.tellBeside();
    return true;
  }
  #begins(student: string, by: "press" | "open"): void { const { asked: _a, again: _g, ...row } = this.#readRow(student); this.#beingRead = student; this.#readSays({ ...row, by, begun: this.now() }); }
  #goesOn(): void { if (this.reading.held || !this.readStep()) return; if (this.#beingRead || this.#wanted.length > 0) setTimeout(() => this.#goesOn(), this.#beingRead ? this.reading.pace : this.reading.pace / 6); }
  /** No picture exists here: a card is drawn as a line of its number. */
  card(item: string): string { return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 220"><rect width="400" height="220" fill="#fff"/><text x="24" y="60" font-size="26" fill="#222">${item.replace(/[<&]/g, "")}</text><path d="M24 100h300M24 130h340M24 160h220" stroke="#999" stroke-width="8"/></svg>`)}`; }
  page(digest: string, n: number): string { return this.card(`${digest.slice(0, 8)} ${n}`); }
  /** To everyone who listens, after the answer that brought it; nobody hears it while the line is away. */
  tell(e: ServerEvent): void { const said = structuredClone(e); setTimeout(() => { if (!this.line.away) for (const l of this.#listeners) l.on(said); }, this.line.slow); }
  #rowsOf(put: readonly BoardRow[], gone: readonly BoardRow[]): void {
    for (const r of gone) for (const part of [1, 2] as const) this.#rest[part] = this.#rest[part].filter((x) => x.part !== r.part || x.key !== r.key);
    for (const r of put) { const part = this.#partOf.get(r.student); if (part) this.#rest[part] = [...this.#rest[part].filter((x) => x.part !== r.part || x.key !== r.key), structuredClone(r)]; }
    this.tell({ is: "rows", seq: ++this.#seq, put: [...put], gone: gone.map((r) => ({ part: r.part, key: r.key })) });
  }
  /** The revision of anything a press may name, "" for what is not there. */
  revisionOf(object: string): string {
    const cut = object.indexOf(":"), type = object.slice(0, cut), key = object.slice(cut + 1);
    if (type === "sitting") return this.#tests.get(key) ?? "";
    if (type === "paper") return this.#papers.get(key)?.revision ?? "";
    if (type === "left_out") return this.jobs.beside.left_out.find((x) => x.key === key)?.revision ?? "";
    if (type === "lesson_record") return this.#dailyRecords.revisionOf(key) ?? [...this.#rest[1], ...this.#rest[2]].find((r) => objectOf(r) === object)?.revision ?? "";
    if (type === "counseling") return this.#talks.get(key)?.revision ?? "";
    if (type === "student_book") return this.#booksState.get(key)?.revision ?? [...this.#rest[1], ...this.#rest[2]].find((r) => objectOf(r) === object)?.revision ?? "";
    if (type === "enrollment") return this.#endedClasses.get(key)?.revision ?? [...this.#rest[1], ...this.#rest[2]].find((r) => objectOf(r) === object)?.revision ?? "";
    if (type === "book_report") return this.#reports.get(key)?.revision ?? "";
    if (type === "reminder") return this.#talkReminders.get(key)?.revision ?? this.jobs.beside.class_notices.find((x) => x.key === key)?.revision ?? [...this.#rest[1], ...this.#rest[2]].find((r) => objectOf(r) === object)?.revision ?? "";
    return this.#thing(object)?.row.revision ?? [...this.#rest[1], ...this.#rest[2]].find((r) => objectOf(r) === object)?.revision ?? "";
  }
  #marksExtra(input: Readonly<Record<string, unknown>>): { input: Record<string, unknown>; facts: Record<string, unknown>; saw: Record<string, string> } {
    const day = typeof input["day"] === "string" ? input["day"] : this.from.day;
    const student = typeof input["student"] === "string" ? input["student"] : undefined;
    const paperKey = typeof input["paper"] === "string" ? input["paper"] : undefined;
    const sittingKey = typeof input["sitting"] === "string" ? input["sitting"] : undefined;
    const examKey = typeof input["exam"] === "string" ? input["exam"] : undefined;
    const saw: Record<string, string> = {};
    const nameOf = (s: string): string => [...this.#rest[1], ...this.#rest[2]].find((r) => r.part === "pupil" && r.student === s)?.label ?? s;
    const facts: Record<string, unknown> = { papers_open: [], board: [], marked_today: [], left_out_rows: [] };
    if (student) {
      facts["papers_open"] = [...this.#papers.values()]
        .filter((p) => p.student === student && p.state !== "marked" && p.state !== "waived")
        .map((p) => ({ key: p.key, student: p.student, title: p.title, kind: p.kind, state: p.state, first_no: "1", item_count: String(p.items.length), sheet: "", on_drive: 0, items: JSON.stringify(p.items), made_on: p.made_on }));
      for (const p of this.#papers.values()) if (p.student === student) saw[`paper:${p.key}`] = p.revision;
      facts["left_out_rows"] = this.jobs.beside.left_out.filter((x) => x.student === student);
    }
    if (paperKey) {
      const p = this.#papers.get(paperKey);
      if (p) {
        saw[`paper:${p.key}`] = p.revision;
        facts["paper"] = { key: p.key, revision: p.revision, props: { kind: p.kind, state: p.state, title: p.title, ...(p.student ? { student: p.student } : {}), first_no: 1, items: p.items, made_on: p.made_on } };
        const pm = p.student ? this.#paperMarks.get(`${p.key}|${p.student}`) : undefined;
        if (pm) {
          saw[`sitting:${pm.sitting}`] = pm.revision;
          facts["paper_sittings"] = [{ key: pm.sitting, revision: pm.revision, points: pm.points }];
          facts["paper_answers"] = pm.wrong.map((w) => ({ key: answerKey(pm.sitting, w.number), revision: pm.revision, label: String(w.number), result: w.blank ? "blank" : "wrong", grading: "graded", state: "open", copied: 0, mark: "", number: w.number, item: w.item ?? "", points: "" }));
        } else {
          facts["paper_sittings"] = [];
          facts["paper_answers"] = [];
        }
      }
    }
    if (sittingKey) {
      const items = [...this.#items.values()].filter((t) => sittingOf(t.row.key) === sittingKey).sort((a, b) => a.row.n - b.row.n);
      const sitRev = this.#tests.get(sittingKey) ?? `test-${sittingKey}`;
      saw[`sitting:${sittingKey}`] = sitRev;
      for (const t of items) saw[`attempt_item:${t.row.key}`] = t.row.revision;
      const hasUngraded = items.some((t) => t.ungraded);
      facts["sitting"] = { key: sittingKey, revision: sitRev, props: { label: "Common divisors, step 1", kind: "section", source: "lms", items_total: 10, items_wrong: items.filter((t) => t.result !== "right").length, grading: hasUngraded ? "ungraded" : "graded", lms_points: "90" } };
      facts["answers"] = items.map((t) => ({ key: t.row.key, revision: t.row.revision, label: t.row.label || String(t.row.n), result: t.result, grading: t.ungraded ? "ungraded" : "graded", state: t.state, copied: 0, mark: "", number: t.row.n, item: "900000004007", points: "10" }));
    }
    if (examKey || !student) {
      facts["exams_open"] = [...this.#papers.values()].filter((p) => p.kind === "exam" && p.state !== "marked" && p.state !== "waived").map((p) => ({
        key: p.key, revision: p.revision, title: p.title, grade: p.grade ?? "", state: p.state, made_on: p.made_on,
        pupils: p.pupils.length, marked: p.pupils.filter((s) => this.#paperMarks.has(`${p.key}|${s}`)).length,
      }));
    }
    if (examKey) {
      const ex = this.#papers.get(examKey);
      if (ex) {
        saw[`paper:${ex.key}`] = ex.revision;
        facts["exam_paper"] = { key: ex.key, revision: ex.revision, props: { kind: "exam", state: ex.state, title: ex.title, grade: ex.grade ?? "", items: ex.items, pupils: ex.pupils, made_on: ex.made_on } };
        facts["exam_pupils"] = ex.pupils.map((s) => ({
          student: s, name: nameOf(s), sittings: this.#paperMarks.has(`${ex.key}|${s}`) ? 1 : 0,
          left_out: this.jobs.beside.left_out.some((x) => x.what === "exam_marks" && x.object === `${ex.key}|${s}` && x.in_force === 1) ? 1 : 0,
        }));
        facts["exam_marks"] = ex.pupils.flatMap((s) => {
          const pm = this.#paperMarks.get(`${ex.key}|${s}`);
          if (!pm) return [];
          saw[`sitting:${pm.sitting}`] = pm.revision;
          return pm.wrong.length === 0
            ? [{ student: s, sitting: pm.sitting, item: "", item_type: "", result: "right", number: 0, unsolved: 0, type_label: "" }]
            : pm.wrong.map((w) => ({ student: s, sitting: pm.sitting, item: w.item ?? "", item_type: "", result: w.blank ? "blank" : "wrong", number: w.number, unsolved: w.unsolved ? 1 : 0, type_label: "" }));
        });
        facts["exam_slots"] = ex.items.map((item, idx) => ({ number: idx + 1, item, item_type: "", item_type_label: "" }));
        facts["left_out_rows"] = this.jobs.beside.left_out.filter((x) => ex.pupils.includes(x.student));
      }
    }
    const markedToday = [...this.#paperMarks.entries()]
      .filter(([, pm]) => (!student || pm.student === student))
      .map(([k, pm]) => {
        const pKey = k.slice(0, k.indexOf("|")), p = this.#papers.get(pKey);
        return { paper: pKey, sitting: pm.sitting, sitting_revision: pm.revision, student: pm.student, title: p?.title ?? "", kind: p?.kind ?? "", first_no: 1, item_count: p?.items.length ?? 0, wrong: pm.wrong.filter((w) => !w.blank).length, blank: pm.wrong.filter((w) => w.blank).length, unsolved: pm.wrong.filter((w) => w.unsolved).length, final_points: pm.points, marked_at: pm.marked_at, source: "paper" };
      });
    facts["marked_today"] = markedToday;
    return { input: { ...(student ? { student } : {}), day, ...(paperKey ? { paper: paperKey } : {}), ...(sittingKey ? { sitting: sittingKey } : {}), ...(examKey ? { exam: examKey } : {}) }, facts, saw };
  }
  settings(): Promise<Settings> { return Promise.resolve(this.#settings); }
  keepSettings(s: Settings): Promise<void> { this.#settings = settingsForm.parse(s); return Promise.resolve(); }

  /** The rows of one part, as `sql_board` would give them now. */
  #rows(part: 1 | 2): BoardRow[] {
    const mine = (t: Thing): boolean => this.#partOf.get(t.row.student) === part;
    return [...this.#rest[part], ...[...this.#items.values()].filter((t) => mine(t) && this.#onBoard(t)).map((t) => this.#itemRow(t)), ...[...this.#sections.values()].filter(mine).map((t) => t.row)];
  }
  #onBoard(t: Thing): boolean { return t.result !== "right" && (t.state === "open" || t.state === "assumed"); }
  #itemRow(t: Thing): BoardRow { return { ...t.row, state: t.ungraded ? "ungraded" : t.state }; }
  #revision(edit: number): string { return `now-${String(this.#acts).padStart(6, "0")}#${edit}`; }

  /** Another device judges the same thing, as if it had pressed a moment ago. */
  judgeElsewhere(object: string, verdict: Verdict): void {
    const t = this.#thing(object);
    if (!t) return;
    this.#acts++;
    this.#set(t, verdict, decisionKey(`elsewhere-${this.#acts}`), "phone", 0);
  }
  #thing(object: string): Thing | undefined {
    const key = object.slice(object.indexOf(":") + 1);
    return object.startsWith("attempt_item:") ? this.#items.get(key) : object.startsWith("section_state:") ? this.#sections.get(key) : undefined;
  }
  /** `slip`: he takes his own word back. `was` follows the rule of `sql_board`. */
  #set(t: Thing, state: string, decision: string, device: string, edit: number, slip = false): void {
    const done = (s: string): boolean => isFinished(s as Verdict), was = t.decision !== "" && done(t.state) && !(slip && !done(state)) ? t.state : "";
    if (t.decision) this.#corrected.add(t.decision);
    t.state = state; t.decision = decision; t.at = this.now(); t.device = device;
    t.row = { ...t.row, state, was, revision: this.#revision(edit), ...(t.row.part === "section" ? { text: decision, day: this.from.day } : {}) };
  }

  /** One press, one answer. The same tap again gives the same answer and changes nothing. */
  answer(p: Press): PressAnswer {
    const said = JSON.stringify(p), before = this.#answered.get(p.tap);
    if (before) return before.said === said && before.answer.is === "kept" ? { ...before.answer, again: true } : no(p.tap, "request_id_reused");
    if (this.otherFirst && (p.do === "judge_item" || p.do === "judge_section")) {
      this.otherFirst = false;
      this.judgeElsewhere(Object.keys(p.saw)[0]!, p.verdict === "waived" ? "checked_on_paper" : "waived");
    }
    let a = p.do === "judge_item" || p.do === "judge_section" ? this.#openAgain(p) ?? this.#judge(p) : p.do === "mark_answers" ? this.#mark(p) : this.#bench(p) ?? this.#onTheWayPress(p) ?? this.#clinic.answer(p) ?? this.#pupilCard.answer(p) ?? this.jobs.answer(p) ?? this.nextTime.answer(p) ?? no(p.tap, "kind_locked");
    if (a.is === "kept" && p.do === "approve_text") {
      const stood = [...this.#rest[1], ...this.#rest[2]].find((x) => x.part === "record" && x.key === recordKey(p.subject, p.day));
      const approved = this.#dailyRecords.approve(p, stood);
      if (approved) {
        this.#rowsOf([approved.row], []);
        a = { ...a, seq: this.#seq, revisions: { ...a.revisions, [`lesson_record:${approved.row.key}`]: approved.revision } };
      }
    }
    if (a.is === "kept" && p.do === "keep_there" && p.what === "lesson_record") {
      const rev = a.revisions[`lesson_record:${p.object}`];
      if (rev) this.#dailyRecords.keepThere(p.object, rev);
    }
    if (a.is === "kept" && p.do === "set_day") {
      const key = `${p.day}|${p.student ?? "all"}`, b = this.jobs.beside;
      b.days = [...b.days.filter((x) => x.key !== key), { key, revision: a.revisions[`calendar_day:${key}`] ?? "", day: p.day, kind: p.kind, label: p.label, student: p.student ?? "" }].sort((x, y) => (x.day < y.day ? -1 : 1));
      if (!p.student) b.day_reasons = [{ kind: p.kind, label: p.label }, ...(b.day_reasons ?? []).filter((x) => x.kind !== p.kind || x.label !== p.label)];
      this.jobs.tellBeside();
    }
    if (a.is === "kept") {
      this.#answered.set(p.tap, { said, answer: a });
      this.#pupilCard.told(p, a.revisions);
      if (p.do === "begin_book" && p.edition && this.#booksState.get(`${p.student}|${p.edition}`)?.props.state === "taken_back") this.#booksState.delete(`${p.student}|${p.edition}`);
      if (p.do === "start_rule") {
        const r = this.#wlRules.get(p.rule.split("@", 1)[0]!);
        if (r) { r.state = "in_use"; r.fault = ""; r.changed_at = this.now(); r.revision = this.#revision(0); }
      }
      if (this.proposes) this.#propose();
    }
    return a;
  }

  #question(p: Press, code: "changed_since" | "judged_since", objects: readonly string[]): PressAnswer {
    const now = objects.flatMap((object) => { const t = this.#thing(object)!, line = { label: t.state, at: t.at, device: t.device }; return [{ object, revision: t.row.revision, ...line }, ...(t.decision ? [{ object: `lesson_decision:${t.decision}`, revision: "", ...line }] : [])]; });
    if (p.do === "mark_answers" && this.#tests.get(p.sitting) !== (p.saw[`sitting:${p.sitting}`] ?? "")) now.unshift({ object: `sitting:${p.sitting}`, revision: this.#tests.get(p.sitting)!, label: "", at: this.from.read_at, device: "terminal" });
    return { is: "question", tap: p.tap, code, now, choices: ["keep_theirs", "take_mine", "look"] };
  }
  /** What he writes over he must have seen (contract R23): what the press does not name, and what is another one than it says, "" for none. */
  #unseen(p: Press): PressAnswer | null {
    const over = writesOver(p, ""), test = p.do === "mark_answers" && this.#tests.get(p.sitting) !== (p.saw[`sitting:${p.sitting}`] ?? ""), moved = [...new Set([...Object.keys(p.saw), ...over])].filter((o) => { const t = this.#thing(o); return t && t.row.revision !== (p.saw[o] ?? ""); });
    return moved.length || test ? this.#question(p, over.some((o) => p.saw[o] === undefined && moved.includes(o)) ? "judged_since" : "changed_since", moved) : null;
  }

  /** The section of a decision of the weekly list, opened again out of that list. Those decisions stand on no board, so neither does what they decided. */
  #openAgain(p: Judged): PressAnswer | null {
    const of = p.decided.supersedes ?? "", key = p.do === "judge_section" ? p.section_state : "", t = this.#sections.get(key);
    if (p.do !== "judge_section" || p.verdict !== "open" || !this.#wlOutcomes.has(of) || t?.decision) return null;
    if (p.decided.correction === undefined) return no(p.tap, "correction_missing");
    if (this.#wlCorrected.has(of)) return no(p.tap, "corrected_already");
    this.#wlCorrected.set(of, p.decided.correction); this.#acts++;
    if (t) { this.#set(t, "open", decisionKey(p.tap), p.device, 0); return this.#kept(p.tap, [t]); }
    const revision = this.#revision(0);
    this.#wlOpened.set(key, { decision: decisionKey(p.tap), revision });
    return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`section_state:${key}`]: revision } };
  }

  #judge(p: Judged): PressAnswer {
    const object = p.do === "judge_item" ? `attempt_item:${p.attempt_item}` : `section_state:${p.section_state}`;
    const t = this.#thing(object), d = p.decided;
    if (d.expected === undefined || d.check_on === undefined) return { is: "refused", tap: p.tap, code: "invalid_parameter", field: d.expected === undefined ? "expected" : "check_on" };
    if (!t) return no(p.tap, "rule_reference_unavailable");
    const beside = p.do === "judge_section" ? p.with_items.map((k) => this.#items.get(k)) : [];
    if (beside.some((x) => !x)) return no(p.tap, "attempt_item_missing");
    const unseen = this.#unseen(p);
    if (unseen) return unseen;
    if ((d.supersedes !== undefined && this.#corrected.has(d.supersedes)) || t.decision !== (d.supersedes ?? "")) return this.#question(p, "judged_since", [object]);
    if (d.supersedes !== undefined && d.correction === undefined) return no(p.tap, "correction_missing");
    const proven = p.verdict === "done" || p.verdict === "done_no_working";
    if (p.do === "judge_item" && proven && !p.solved_again) return no(p.tap, "not_solved_again");
    if (p.do === "judge_item" && proven && t.ungraded) return no(p.tap, "answer_unmarked");
    if (p.do === "judge_section" && proven) {
      const here = [...this.#items.values()].filter((x) => x.row.student === t.row.student && x.row.about === t.row.about);
      if (here.some((x) => this.#onBoard(x))) return no(p.tap, "items_open");
      if (here.some((x) => x.ungraded && x.state !== "checked_on_paper" && x.state !== "waived")) return no(p.tap, "answers_unmarked");
    }
    this.#acts++;
    beside.forEach((x, i) => this.#set(x!, p.verdict, `${decisionKey(p.tap)}.${i + 1}`, p.device, i, d.correction === "typo" && x!.decision.startsWith(`${d.supersedes}.`)));
    this.#set(t, p.verdict, decisionKey(p.tap), p.device, beside.length, d.correction === "typo");
    return this.#kept(p.tap, [...beside.map((x) => x!), t]);
  }

  #mark(p: Extract<Press, { do: "mark_answers" }>): PressAnswer {
    const things = p.answers.map((a) => this.#items.get(a.attempt_item));
    if (things.some((t) => !t)) return no(p.tap, "rule_reference_unavailable");
    const unseen = this.#unseen(p);
    if (unseen) return unseen;
    const marked = new Set(p.answers.map((a) => a.attempt_item));
    if ([...this.#items.values()].some((t) => t.ungraded && sittingOf(t.row.key) === p.sitting && !marked.has(t.row.key))) return no(p.tap, "answers_unmarked");
    if (p.correction === undefined && things.some((t, i) => !t!.ungraded && t!.result !== p.answers[i]!.result)) return no(p.tap, "correction_missing");
    this.#acts++;
    this.#tests.set(p.sitting, this.#revision(things.length));
    things.forEach((t, i) => { t!.result = p.answers[i]!.result; t!.ungraded = false; t!.at = this.now(); t!.row = { ...t!.row, revision: this.#revision(i) }; });
    const a = this.#kept(p.tap, things.map((t) => t!));
    return a.is === "kept" ? { ...a, revisions: { ...a.revisions, [`sitting:${p.sitting}`]: this.#tests.get(p.sitting)! } } : a;
  }

  /** Synthetic facts for `week_list` built from the invented class so the page works without a service. */
  #weekListFacts(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } {
    const day = typeof ask.input["day"] === "string" ? ask.input["day"] : this.from.day;
    const pupilName = (key: string): string => {
      for (const part of [1, 2] as const) { const r = this.#rest[part].find((x) => x.part === "pupil" && x.student === key); if (r) return r.label; }
      return key;
    };
    const secRev = (key: string): string => this.#sections.get(key)?.row.revision ?? this.#wlOpened.get(key)?.revision ?? "r-sec-0";
    const secDec = (key: string): string => this.#sections.get(key)?.decision || this.#wlOpened.get(key)?.decision || "";
    // What came of a decision moves no section (`record_outcome` writes an outcome and nothing else): it is as he chose, until he opens it.
    const secState = (key: string, chosen: string): string => (this.#sections.get(key)?.decision ? this.#sections.get(key)!.state : this.#wlOpened.has(key) ? "open" : chosen);
    const allDue = [
      { key: "d-invented-done-1", student: "p-invented-1", kind: "judge_section", choice: "done", expected: "first tries right later", check_on: day, blind: 0, student_name: pupilName("p-invented-1"), decided_at: "2026-12-21T09:10:00Z", proposal: "done_all_solved", rule: "done_all_solved", agrees: "yes", unit_key: "ZZ01|11|1", unit_title: "Prime factors · Step 1", item_label: "", section_state_key: "p-invented-1|ZZ01|11|1", section_state_revision: secRev("p-invented-1|ZZ01|11|1"), standing_decision: secDec("p-invented-1|ZZ01|11|1") || "d-invented-done-1", homework_state: "", done_percent: "", grade: "", unit_position: 3, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-hw-vega", student: "p-invented-1", kind: "set_homework", choice: "8 items until 2027-01-11", expected: "all done", check_on: day, blind: 0, student_name: pupilName("p-invented-1"), decided_at: "2027-01-06T10:00:00Z", proposal: "", rule: "", agrees: "", unit_key: "ZZ01|12|2", unit_title: "Common divisors · Step 2", item_label: "", section_state_key: "", section_state_revision: "", standing_decision: "", homework_state: "checked", done_percent: "100", grade: "4", unit_position: 7, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-hw-altair", student: "p-invented-4", kind: "set_homework", choice: "8 items until 2027-01-11", expected: "all done", check_on: day, blind: 0, student_name: pupilName("p-invented-4"), decided_at: "2027-01-06T10:00:00Z", proposal: "", rule: "", agrees: "", unit_key: "ZZ01|12|2", unit_title: "Common divisors · Step 2", item_label: "", section_state_key: "", section_state_revision: "", standing_decision: "", homework_state: "checked", done_percent: "50", grade: "2", homework_text: "- 2027-01-11까지\nCommon divisors, step 2, 4문항\nCommon divisors, step 2 again, 4문항", homework_missing: "[\"Common divisors, step 2 again, 4문항\"]", unit_position: 7, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-done-2", student: "p-invented-3", kind: "judge_section", choice: "done", expected: "first tries right later", check_on: day, blind: 1, student_name: pupilName("p-invented-3"), decided_at: "2026-12-21T10:00:00Z", proposal: "done_all_solved", rule: "done_all_solved", agrees: "yes", unit_key: "ZZ01|12|1", unit_title: "Common divisors · Step 1", item_label: "", section_state_key: "p-invented-3|ZZ01|12|1", section_state_revision: secRev("p-invented-3|ZZ01|12|1"), standing_decision: secDec("p-invented-3|ZZ01|12|1") || "d-invented-done-2", homework_state: "", done_percent: "", grade: "", unit_position: 6, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-clinic-1", student: "p-invented-5", kind: "choose_clinic", choice: "wrong_items: 5", expected: "first tries right later", check_on: day, blind: 0, student_name: pupilName("p-invented-5"), decided_at: "2026-12-21T11:00:00Z", proposal: "", rule: "", agrees: "", unit_key: "ZZ01|11|2", unit_title: "Prime factors · Step 2", item_label: "", section_state_key: "", section_state_revision: "", standing_decision: "", homework_state: "", done_percent: "", grade: "", unit_position: 4, paper_key: "c-invented-clinic-1", paper_title: "Prime factors clinic", paper_state: "marked", items_total: "5", items_wrong: "1", ungraded: 0 },
      { key: "d-invented-done-few", student: "p-invented-2", kind: "judge_section", choice: "done", expected: "first tries right later", check_on: day, blind: 0, student_name: pupilName("p-invented-2"), decided_at: "2026-12-22T09:00:00Z", proposal: "", rule: "", agrees: "", unit_key: "ZZ01|12|1", unit_title: "Common divisors · Step 1", item_label: "", section_state_key: "p-invented-2|ZZ01|12|1", section_state_revision: secRev("p-invented-2|ZZ01|12|1"), standing_decision: secDec("p-invented-2|ZZ01|12|1") || "d-invented-done-few", homework_state: "", done_percent: "", grade: "", unit_position: 6, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-hw-exc", student: "p-invented-5", kind: "set_homework", choice: "6 items until 2027-01-11", expected: "all done", check_on: day, blind: 0, student_name: pupilName("p-invented-5"), decided_at: "2027-01-06T10:30:00Z", proposal: "", rule: "", agrees: "", unit_key: "ZZ01|11|2", unit_title: "Prime factors · Step 2", item_label: "", section_state_key: "", section_state_revision: "", standing_decision: "", homework_state: "excused", done_percent: "-1", grade: "", unit_position: 4, paper_key: "", paper_title: "", paper_state: "", items_total: "", items_wrong: "", ungraded: 0 },
      { key: "d-invented-exam-1", student: "", kind: "choose_exam_items", choice: "3 items", expected: "3 items chosen", check_on: day, blind: 0, student_name: "", decided_at: "2027-01-08T09:00:00Z", proposal: "", rule: "", agrees: "", unit_key: "", unit_title: "", item_label: "", section_state_key: "", section_state_revision: "", standing_decision: "", homework_state: "", done_percent: "", grade: "", unit_position: 0, paper_key: "c-invented-exam", paper_title: "Winter review M1", paper_state: "marked", items_total: "", items_wrong: "", ungraded: 0 },
    ];
    const due = allDue.filter((d) => !this.#wlOutcomes.has(d.key));
    const week = allDue.filter((d) => this.#wlOutcomes.has(d.key)).map((d) => {
      const o = this.#wlOutcomes.get(d.key)!;
      return { key: d.key, student: d.student, kind: d.kind, proposal: d.proposal, choice: d.choice, reason: "", blind: d.blind, on_paper_first: 0, corrected: this.#wlCorrected.get(d.key) ?? "", verdict: o.verdict, outcome: o.key, rule: d.rule, agrees: d.rule ? (d.agrees === "yes" ? 1 : 0) : 0, copied: 0, decided_at: d.decided_at.slice(0, 10), cause: o.cause, excused: o.excused, outcome_text: o.text, expected: d.expected, check_on: d.check_on };
    });
    const lesson = [
      { student: "p-invented-1", name: pupilName("p-invented-1"), part: 1, class_label: "Part 1", from_on: "2026-09-07", state: "here" },
      { student: "p-invented-2", name: pupilName("p-invented-2"), part: 1, class_label: "Part 1", from_on: "2026-09-07", state: "here" },
      { student: "p-invented-3", name: pupilName("p-invented-3"), part: 1, class_label: "Part 1", from_on: "2026-10-05", state: "here" },
    ];
    const tries = [
      { student: "p-invented-1", section: "ZZ01|11|1", decision: "d-invented-done-1", done_on: "2026-12-21", items: 8, wrong: 5, own_items: 48, own_wrong: 13 },
      { student: "p-invented-3", section: "ZZ01|12|1", decision: "d-invented-done-2", done_on: "2026-12-21", items: 10, wrong: 0, own_items: 50, own_wrong: 10 },
      { student: "p-invented-2", section: "ZZ01|12|1", decision: "d-invented-done-few", done_on: "2026-12-22", items: 5, wrong: 2, own_items: 45, own_wrong: 12 },
    ];
    const exams = [
      { paper: "c-invented-exam", number: 1, expected_percent: "70", sat: 3, wrong: "1", unsolved: "0", ungraded: "0" },
      { paper: "c-invented-exam", number: 2, expected_percent: "70", sat: 3, wrong: "2", unsolved: "1", ungraded: "0" },
      { paper: "c-invented-exam", number: 3, expected_percent: "", sat: 0, wrong: "", unsolved: "", ungraded: "" },
    ];
    const board = [...new Set(allDue.filter((d) => d.section_state_key).map((d) => d.student))].flatMap((student) => [
      { part: "pupil", student, key: student, revision: "r-p", about: "", label: pupilName(student), state: "active", text: "" },
      ...allDue.filter((d) => d.student === student && d.section_state_key).map((d) => ({
        part: "section", student, key: d.section_state_key, revision: secRev(d.section_state_key), about: d.unit_key, label: d.unit_title, state: secState(d.section_state_key, d.choice), text: secDec(d.section_state_key) || d.key,
      })),
    ]);
    const inspectKey = typeof ask.edits["inspect"] === "string" ? ask.edits["inspect"] : "";
    const inspectRow = inspectKey ? allDue.find((d) => d.key === inspectKey) : undefined;
    const inspected = inspectRow ? {
      key: inspectRow.key,
      revision: "r-dec-1",
      props: {
        kind: inspectRow.kind,
        choice: inspectRow.choice,
        proposal_by: inspectRow.rule ? "code" : "nobody",
        proposal: inspectRow.proposal || undefined,
        proposal_version: inspectRow.rule ? `${inspectRow.rule}@1` : undefined,
        seen: inspectRow.key === "d-invented-done-2"
          ? [{ what: "section", value: "open, 14 days", key: "p-invented-3|ZZ01|12|1", revision: "r0", read_at: "2026-12-21T09:50:00Z" }]
          : [],
        options: ["done", "open", "assumed", "waived"],
        reason_code: inspectRow.key === "d-invented-done-2" ? "checked_on_paper" : undefined,
        expected: inspectRow.expected,
        check_on: inspectRow.check_on,
        blind: inspectRow.blind === 1,
        on_paper_first: false,
        decided_at: inspectRow.decided_at,
        rule: inspectRow.rule || undefined,
        agrees: inspectRow.rule ? inspectRow.agrees === "yes" : undefined,
      },
    } : undefined;
    const saw: Record<string, string> = {};
    for (const r of this.#wlRules.values()) saw[`proposing_rule:${r.key}`] = r.revision;
    for (const d of allDue) if (d.section_state_key) saw[`section_state:${d.section_state_key}`] = secRev(d.section_state_key);
    const pupils = [1, 2, 3, 4, 5].map((n) => ({ student: `p-invented-${n}`, name: pupilName(`p-invented-${n}`) }));
    return { facts: { due, lesson, pupils, tries, exams, rules: [...this.#wlRules.values()], week, board, ...(inspected ? { inspected } : {}) }, saw };
  }

  /** Handles `record_outcome` for the invented class (refuses `cause_missing`, `judged_already`, `correction_missing`, stops rule on wrong done). */
  #recordOutcome(p: Extract<Press, { do: "record_outcome" }>): PressAnswer {
    if (this.jobs.store === "restored") return no(p.tap, "store_restored");
    if (p.verdict === "unknown" && !p.cause) return no(p.tap, "cause_missing");
    const standing = this.#wlOutcomes.get(p.decision);
    if (standing && !p.supersedes) return no(p.tap, "judged_already");
    if (p.supersedes && !p.correction) return no(p.tap, "correction_missing");
    if (standing && p.supersedes && standing.key !== p.supersedes) return no(p.tap, "corrected_already");
    const key = `o-${p.tap}`, revision = this.#revision(0);
    this.#wlOutcomes.set(p.decision, { key, verdict: p.verdict, cause: p.cause ?? "", excused: p.excused ? 1 : 0, text: p.text ?? "", revision });
    // Mirror `sql_rule_failing`: `not_held` on a rule-proposed done stops `done_all_solved`.
    if (p.verdict === "not_held" && !p.excused && (p.decision === "d-invented-done-1" || p.decision === "d-invented-done-2")) {
      const r = this.#wlRules.get("done_all_solved");
      if (r && r.state === "in_use") {
        r.state = "stopped"; r.fault = "wrong_done"; r.changed_at = this.now(); r.revision = this.#revision(0);
        this.jobs.beside.rules_stopped = [...this.jobs.beside.rules_stopped.filter((x) => x.rule !== r.key), { rule: r.key, revision: r.revision, version: r.version, fault: "wrong_done", at: r.changed_at }];
        this.jobs.tellBeside();
      }
    }
    return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`outcome:${key}`]: revision } };
  }

  /** Handles `keep_note`, `keep_photo`, and `mark_read` for `on_the_way` (R72 to R74). */
  #onTheWayPress(p: Press): PressAnswer | null {
    if (p.do !== "keep_note" && p.do !== "keep_photo" && p.do !== "mark_read") return null;
    if (this.jobs.store === "restored") return no(p.tap, "store_restored");
    const rest = [...this.#rest[1], ...this.#rest[2]];
    const nextRev = (): string => { this.#acts++; return this.#revision(0); };
    if (p.do === "keep_note") {
      if (p.kind === "talk" && !p.student) return no(p.tap, "talk_needs_pupil");
      const key = noteKey(p.tap), revision = nextRev(), student = p.student ?? "", unit = p.unit ?? "";
      this.#otwNotes.set(key, { key, revision, student, kind: p.kind, text: p.text, at: p.at, unit_key: unit });
      if (student && this.#partOf.has(student)) {
        this.#rowsOf([{ part: "note", student, key, revision, about: unit, label: p.text, state: "", kind: p.kind, day: p.at.slice(0, 10), n: 0, text: "", early: 0, copied: 0, was: "" }], []);
      }
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`field_note:${key}`]: revision } };
    }
    if (p.do === "keep_photo") {
      if (!this.#photos.has(p.digest)) return no(p.tap, "file_missing");
      if (p.kind === "marked_sheet" && !p.student) return no(p.tap, "sheet_needs_pupil");
      if (p.kind === "contents_page" && !p.edition) return no(p.tap, "contents_need_book");
      const prev = this.#otwPhotos.get(p.digest), student = p.student ?? "", edition = p.edition ?? "";
      const same = prev !== undefined && prev.kind === p.kind && prev.student === student && prev.edition === edition;
      if (prev && !same && (p.saw[`photo:${p.digest}`] ?? "") !== prev.revision) {
        return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: `photo:${p.digest}`, revision: prev.revision, label: prev.kind, at: prev.at, device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
      }
      const revision = nextRev();
      this.#otwPhotos.set(p.digest, { key: p.digest, revision, student, kind: p.kind, edition, at: p.at });
      if (p.kind === "marked_sheet" && student && this.#partOf.has(student)) {
        this.#rowsOf([{ part: "photo", student, key: p.digest, revision, about: "", label: `${p.digest.slice(0, 2)}/${p.digest}`, state: "", kind: p.kind, day: p.at.slice(0, 10), n: 0, text: "", early: 0, copied: 0, was: "" }], []);
      }
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`photo:${p.digest}`]: revision } };
    }
    // mark_read
    const row = rest.find((r) => (p.what === "field_note" ? r.part === "note" : r.part === "photo") && r.key === p.key);
    const extra = p.what === "field_note" ? this.#otwNotes.get(p.key) : this.#otwPhotos.get(p.key);
    const currentRev = row?.revision ?? extra?.revision;
    if (currentRev === undefined) return no(p.tap, "any_missing");
    if ((p.saw[`${p.what}:${p.key}`] ?? "") !== currentRev) {
      return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: `${p.what}:${p.key}`, revision: currentRev, label: "", at: this.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
    }
    if (p.what === "field_note") this.#otwNotes.delete(p.key); else this.#otwPhotos.delete(p.key);
    if (row) this.#rowsOf([], [row]);
    return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`${p.what}:${p.key}`]: nextRev() } };
  }

  /** Builds live store-shaped facts for `on_the_way` from the invented class state. */
  #onTheWayFacts(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } {
    const rest = [...this.#rest[1], ...this.#rest[2]];
    const edits = (ask.edits ?? {}) as Record<string, unknown>;
    const activeStudent = typeof edits["student"] === "string" ? edits["student"] : typeof ask.input["student"] === "string" ? ask.input["student"] : "";
    const students = rest.filter((r) => r.part === "pupil").map((r) => ({ key: r.student, name: r.label, slug: r.student, status: r.state || "active" }));
    const books = rest.filter((r) => r.part === "book" && r.student === activeStudent).map((r) => ({ key: r.key, edition: r.about, title: r.label, label: r.label, role: r.kind, state: r.state, at_unit: r.text }));
    const inUse = books.filter((b) => b.state === "in_use");
    const edition = typeof edits["edition"] === "string" && edits["edition"] ? edits["edition"] : (inUse.find((b) => b.role === "main") ?? inUse[0])?.edition ?? "";
    const book = (this.from.books[edition] ?? []).map((u) => ({ key: u.key, title: u.title }));
    const papers = rest.filter((r) => r.part === "paper" && r.student === activeStudent && r.state !== "marked" && r.state !== "waived")
      .map((r) => ({ key: r.key, student: r.student, title: r.label, kind: r.kind, state: r.state, first_no: r.n ? String(r.n) : "", item_count: "10", sheet: r.text, made_on: r.day }));
    const seen = new Set<string>();
    const unread: Record<string, unknown>[] = [];
    for (const r of rest) {
      if (r.part === "note") {
        seen.add(`field_note:${r.key}`);
        unread.push({ key: r.key, revision: r.revision, what: "field_note", student: r.student, kind: r.kind, text: r.label, at: `${r.day}T02:00:00Z`, unit_key: r.about, edition_key: "" });
      } else if (r.part === "photo") {
        seen.add(`photo:${r.key}`);
        const meta = this.#otwPhotos.get(r.key);
        unread.push({ key: r.key, revision: r.revision, what: "photo", student: meta?.kind === "marked_sheet" ? r.student : "", kind: r.kind, text: r.label, at: `${r.day}T02:00:00Z`, unit_key: "", edition_key: meta?.edition ?? "" });
      }
    }
    for (const n of this.#otwNotes.values()) if (!seen.has(`field_note:${n.key}`)) unread.push({ key: n.key, revision: n.revision, what: "field_note", student: n.student, kind: n.kind, text: n.text, at: n.at, unit_key: n.unit_key, edition_key: "" });
    for (const ph of this.#otwPhotos.values()) if (!seen.has(`photo:${ph.key}`)) unread.push({ key: ph.key, revision: ph.revision, what: "photo", student: ph.kind === "marked_sheet" ? ph.student : "", kind: ph.kind, text: "", at: ph.at, unit_key: "", edition_key: ph.edition });
    return { facts: { unread, students, books, papers, book }, saw: {} };
  }

  /** What stands on every bench besides the verdicts: not here, a thing for next time, the record's own words. */
  #bench(p: Press): PressAnswer | null {
    if (p.do === "record_outcome") return this.#recordOutcome(p);
    if (p.do === "keep_counselling") return this.#counsellingPress(p);
    if (p.do === "reminded" && this.#talkReminders.delete(p.reminder)) { this.#acts++; return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`reminder:${p.reminder}`]: this.#revision(0) } }; }
    if (p.do === "end_book" || p.do === "check_book_report" || p.do === "move_book_report") return this.#bookReportPress(p);
    if (!["not_here", "remind", "reminded", "write_record", "mark_paper", "check_homework", "uncheck_homework", "unbegin_book", "set_book_role", "end_class", "stay_in_class"].includes(p.do)) return null;
    if (this.jobs.store === "restored") return no(p.tap, "store_restored");
    const rest = [...this.#rest[1], ...this.#rest[2]], row = (r: Partial<BoardRow> & Pick<BoardRow, "part" | "student" | "key">): BoardRow => { this.#acts++; return { about: "", label: "", state: "", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "", ...r, revision: this.#revision(0) }; };
    const over = writesOver(p, ""), moved = over.filter((o) => this.revisionOf(o) !== (p.saw[o] ?? ""));
    if (moved.length) return {
      is: "question", tap: p.tap,
      code: p.do === "uncheck_homework" && over.some((o) => p.saw[o] === undefined && moved.includes(o)) ? "judged_since" : "changed_since",
      now: moved.map((object) => (object.startsWith("lesson_record:") ? this.#dailyRecords.standing(object.slice("lesson_record:".length)) : undefined) ?? { object, revision: this.revisionOf(object), label: "", at: this.from.read_at, device: "phone" }),
      choices: ["keep_theirs", "take_mine", "look"],
    };
    const put: BoardRow[] = [], gone: BoardRow[] = [];
    let note: string | undefined;
    if (p.do === "check_homework") {
      const h = rest.find((x) => x.part === "homework" && x.key === p.homework);
      if (!h) return no(p.tap, "homework_missing");
      if (h.state !== "given" && !p.correction) {
        return { is: "question", tap: p.tap, code: "judged_since", now: [{ object: `homework:${h.key}`, revision: h.revision, label: h.state, at: this.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
      }
      const nextState = p.absent_reason ? "excused" : "checked";
      const updated = row({ ...h, state: nextState });
      this.#hwChecks.set(h.key, { state: nextState, not_done: [...p.not_done], done_percent: p.done_percent, ...(p.grade !== undefined ? { grade: p.grade } : {}), ...(p.absent_reason !== undefined ? { absent_reason: p.absent_reason } : {}) });
      put.push(updated);
    }
    if (p.do === "mark_paper") {
      if (new Set(p.wrong.map((x) => x.number)).size < p.wrong.length || p.wrong.some((x) => x.number > p.items_total)) return no(p.tap, "counts_wrong");
      const revisions: Record<string, string> = {};
      for (const pk of p.papers) {
        const paper = this.#papers.get(pk);
        if (!paper) continue;
        const who = p.student ?? paper.student ?? "";
        this.#acts++;
        const nextSitRev = this.#revision(0);
        const existing = this.#paperMarks.get(`${pk}|${who}`);
        const sitKey = existing?.sitting ?? `own:${pk}:${who}`;
        this.#tests.set(sitKey, nextSitRev);
        this.#paperMarks.set(`${pk}|${who}`, { sitting: sitKey, student: who, wrong: p.wrong.map((w) => ({ number: w.number, blank: w.blank, ...(w.unsolved !== undefined ? { unsolved: w.unsolved } : {}), ...(w.item ? { item: w.item } : {}) })), points: p.final_points ?? existing?.points ?? "", revision: nextSitRev, marked_at: this.now() });
        revisions[`sitting:${sitKey}`] = nextSitRev;
        this.#acts++;
        paper.revision = this.#revision(0);
        const allDone = paper.kind !== "exam" || paper.pupils.every((s) => this.#paperMarks.has(`${pk}|${s}`) || this.jobs.beside.left_out.some((x) => x.what === "exam_marks" && x.object === `${pk}|${s}` && x.in_force === 1));
        if (allDone) paper.state = "marked";
        revisions[`paper:${pk}`] = paper.revision;
      }
      this.#rowsOf(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions };
    }
    if (p.do === "uncheck_homework") {
      const h = rest.find((x) => x.part === "homework" && x.key === p.homework);
      if (!h) return no(p.tap, "homework_missing");
      if (h.state === "given") return no(p.tap, "not_checked_yet");
      this.#hwChecks.delete(h.key);
      put.push(row({ ...h, state: "given" }));
      const rec = rest.find((x) => x.part === "record" && x.student === h.student && x.day === this.from.day);
      if (rec && (rec.state === "approved" || rec.state === "on_lms")) note = "in_record_today";
    }
    if (p.do === "remind") {
      if (p.until_on !== undefined && p.until_on < p.due) return no(p.tap, "until_before_due");
      if (!p.student) {
        if (p.reminder !== undefined) {
          const prev = this.jobs.beside.class_notices.find((x) => x.key === p.reminder);
          if (!prev) return no(p.tap, "reminder_not_open");
          this.#acts++;
          const rev = this.#revision(0);
          this.jobs.beside.class_notices = this.jobs.beside.class_notices.map((x) => (x.key === p.reminder ? { ...x, revision: rev, text: p.text, due: p.due, until_on: p.until_on ?? x.until_on } : x));
          this.jobs.tellBeside();
          return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`reminder:${p.reminder}`]: rev } };
        }
        this.#acts++;
        const rev = this.#revision(0), k = reminderKey(p.tap);
        this.jobs.beside.class_notices = [...this.jobs.beside.class_notices, { key: k, revision: rev, text: p.text, kind: p.kind, due: p.due, until_on: p.until_on ?? "" }];
        this.jobs.tellBeside();
        return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`reminder:${k}`]: rev } };
      }
      put.push(row({ part: "reminder", student: p.student, key: reminderKey(p.tap), label: p.text, state: "open", kind: p.kind, day: p.due }));
    }
    if (p.do === "reminded") {
      const cls = this.jobs.beside.class_notices.find((x) => x.key === p.reminder);
      if (cls) {
        this.#acts++;
        const rev = this.#revision(0);
        this.jobs.beside.class_notices = this.jobs.beside.class_notices.filter((x) => x.key !== p.reminder);
        this.jobs.tellBeside();
        return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`reminder:${p.reminder}`]: rev } };
      }
      const r = rest.find((x) => x.part === "reminder" && x.key === p.reminder);
      if (!r) return no(p.tap, "reminder_not_open");
      gone.push(r);
    }
    if (p.do === "write_record") {
      const stood = rest.find((x) => x.part === "record" && x.key === recordKey(p.student, p.day));
      const res = this.#dailyRecords.write(p, stood);
      if (res.row) this.#rowsOf([res.row], []);
      return res.answer.is === "kept" ? { ...res.answer, seq: this.#seq } : res.answer;
    }
    if (p.do === "unbegin_book") {
      const curRow = rest.find((x) => x.part === "book" && x.key === p.student_book);
      const curState = this.#booksState.get(p.student_book)?.props.state ?? curRow?.state;
      if (!curState) return no(p.tap, "student_book_missing");
      if (curState !== "in_use") return no(p.tap, "book_not_in_use");
      const cut = p.student_book.indexOf("|"), student = p.student_book.slice(0, cut), edition = p.student_book.slice(cut + 1);
      const hangs: string[] = [];
      if ([...this.#sections.values()].some((t) => t.row.student === student && t.row.about.startsWith(`${edition}|`) && (t.decision !== "" || t.state !== "open"))) hangs.push("judged section");
      if ([...this.#items.values()].some((t) => t.row.student === student && t.row.about.startsWith(`${edition}|`) && (t.decision !== "" || t.state !== "open"))) hangs.push("judged item");
      // Homework and papers of this board do not say their book: they hang on one that he has worked in, never on one begun just now.
      const worked = [...this.#sections.values(), ...this.#items.values()].some((t) => t.row.student === student && t.row.about.startsWith(`${edition}|`));
      if (worked && rest.some((r) => r.part === "homework" && r.student === student)) hangs.push("homework");
      if (worked && [...this.#papers.values()].some((x) => x.student === student)) hangs.push("paper");
      if (rest.some((r) => r.part === "stuck" && r.student === student && r.about.startsWith(`${edition}|`))) hangs.push("stuck point");
      if (rest.some((r) => r.part === "record" && r.student === student && (r.text.includes(edition) || r.label.includes(edition)))) hangs.push("record");
      if (this.#reports.has(p.student_book)) hangs.push("book report");
      if (hangs.length > 0) return { is: "refused", tap: p.tap, code: "book_has_work", field: hangs.join(", ") };
      const updated = row({ ...(curRow ?? { part: "book" as const, student, key: p.student_book, about: edition, kind: this.#booksState.get(p.student_book)?.props.role ?? "" }), state: "taken_back" });
      this.#booksState.set(p.student_book, { key: p.student_book, revision: updated.revision, props: { ...this.#booksState.get(p.student_book)?.props, state: "taken_back" } });
      if (curRow) gone.push(curRow);
      this.#rowsOf(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`student_book:${p.student_book}`]: updated.revision } };
    }
    if (p.do === "set_book_role") {
      const curRow = rest.find((x) => x.part === "book" && x.key === p.student_book);
      const cur = this.#booksState.get(p.student_book);
      if (!curRow && !cur) return no(p.tap, "student_book_missing");
      this.#acts++;
      const rev = this.#revision(0);
      const role_on = dayIn(p.at);
      this.#booksState.set(p.student_book, { key: p.student_book, revision: rev, props: { ...(cur?.props ?? { state: "in_use" as const }), role: p.role, role_on } });
      if (curRow) put.push({ ...curRow, kind: p.role, revision: rev });
      this.#rowsOf(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`student_book:${p.student_book}`]: rev } };
    }
    if (p.do === "end_class") {
      const curRow = rest.find((x) => x.part === "class" && x.key === p.enrollment);
      if (!curRow) return no(p.tap, "enrollment_missing");
      this.#acts++;
      const rev = this.#revision(0);
      this.#endedClasses.set(p.enrollment, { row: { ...curRow, revision: rev }, until_on: p.until_on, stayed: false, revision: rev });
      // On his last day he still comes.
      if (p.until_on < this.from.day) gone.push(curRow); else put.push({ ...curRow, revision: rev });
      this.#rowsOf(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`enrollment:${p.enrollment}`]: rev } };
    }
    if (p.do === "stay_in_class") {
      const curRow = rest.find((x) => x.part === "class" && x.key === p.enrollment);
      const ended = this.#endedClasses.get(p.enrollment);
      if (!ended && !curRow) return no(p.tap, "enrollment_missing");
      if (!ended || ended.stayed) return no(p.tap, "not_ended");
      const other = rest.some((r) => r.part === "class" && r.student === ended.row.student && r.about === ended.row.about && r.key !== p.enrollment);
      if (other) return no(p.tap, "in_class_already");
      this.#acts++;
      const rev = this.#revision(0);
      const restored = { ...ended.row, revision: rev };
      this.#endedClasses.set(p.enrollment, { ...ended, stayed: true, revision: rev });
      put.push(restored);
      this.#rowsOf(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: { [`enrollment:${p.enrollment}`]: rev } };
    }
    if (p.do === "not_here") {
      if (!p.here && !p.reason) return no(p.tap, "excuse_missing");
      put.push(this.#dailyRecords.notHere(p));
      const h = p.homework !== undefined ? rest.find((x) => x.part === "homework" && x.key === p.homework) : undefined;
      if (h) put.push(row({ ...h, state: p.here ? "given" : "excused" }));
    }
    this.#rowsOf(put, gone);
    return { is: "kept", tap: p.tap, again: false, seq: this.#seq, revisions: Object.fromEntries(put.map((r) => [objectOf(r), r.revision])), ...(note ? { note } : {}) };
  }

  #seedTalks(): void {
    if (this.#talks.size > 0) return;
    const key = recordKey("p-invented-4", "2027-01-12");
    this.#talks.set(key, { key, revision: "talk-seed-1", props: { status: "prepared", purpose: "How the winter goes", form: "6. Points to cover\n- Pace\n- Homework\n- Next book" } });
    this.#talkReminders.set("n-invented-left-1", { key: "n-invented-left-1", student: "p-invented-4", what: "left", day: "2027-01-04", text: "Talk about next book pacing", revision: "rem-seed-1" });
    this.#talkReminders.set("n-invented-prom-1", { key: "n-invented-prom-1", student: "p-invented-4", what: "promise", day: "2027-01-18", text: "Share study plan", revision: "rem-seed-2" });
  }
  #counsellingExtra(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } {
    this.#seedTalks();
    const student = String(ask.input["student"] ?? "p-invented-4"), day = String(ask.input["day"] ?? this.from.day), key = recordKey(student, day);
    const talk = this.#talks.get(key) ?? null;
    const reminders = [...this.#talkReminders.values()].filter((r) => r.student === student);
    const facts = [
      { what: "lesson", key: `${student}|2027-01-06`, day: "2027-01-06", text: "Linear equations, step 1", read_on: "" },
      { what: "result", key: `lms:910000000007:${student}`, day: "2027-01-06", text: "Linear equations, step 1: 9/10", read_on: "" },
      { what: "result", key: `lms:910000000099:${student}`, day: "", text: "Quick review quiz: 4/5", read_on: "2027-01-10" },
      { what: "homework", key: `h-${student}`, day: "2027-01-06", text: "100%", read_on: "" },
      { what: "stuck", key: `k-${student}`, day: "2027-01-04", text: "Why both sides may be divided by the same number", read_on: "" },
      ...reminders.map((r) => ({ what: r.what, key: r.key, day: r.day, text: r.text, read_on: "", talk_on: r.talk_on ?? "" })),
      // As `sql_talk_facts`: a form that was kept and has led to no talk since.
      ...[...this.#talks.values()].filter((t) => t.key.startsWith(`${student}|`) && t.props.status === "prepared" && t.props.form !== undefined && ![...this.#talks.values()].some((o) => o.key.startsWith(`${student}|`) && o.props.status !== "prepared" && o.key >= t.key))
        .flatMap((t) => [{ what: "form", key: t.key, day: t.key.slice(student.length + 1), text: t.props.form!, read_on: "" }, { what: "purpose", key: t.key, day: t.key.slice(student.length + 1), text: t.props.purpose ?? "", read_on: "" }]),
    ];
    const saw: Record<string, string> = { [`counseling:${key}`]: talk?.revision ?? "" };
    for (const r of reminders) saw[`reminder:${r.key}`] = r.revision;
    return { facts: { talk, facts }, saw };
  }
  #counsellingPress(p: Extract<Press, { do: "keep_counselling" }>): PressAnswer {
    this.#seedTalks();
    const key = recordKey(p.student, p.day), cur = this.#talks.get(key), status = cur?.props.status;
    if (status === "closed" && (p.step === "prepare" || p.step === "result")) return no(p.tap, "counselling_closed");
    if ((p.step === "prepare" || p.step === "result") && p.text.trim() === "") return no(p.tap, "text_empty");
    if (p.step === "prepare" && status !== undefined) return no(p.tap, "exists_already");
    if (p.step === "close" && status !== "held") return no(p.tap, status === "closed" ? "counselling_closed" : "not_held");
    if (p.step === "entered" && status !== "held" && status !== "closed") return no(p.tap, "not_held");
    const sawKey = `counseling:${key}`;
    if (p.saw[sawKey] !== undefined && p.saw[sawKey] !== (cur?.revision ?? "")) {
      return { is: "question", tap: p.tap, code: "changed_since", now: cur ? [{ object: sawKey, revision: cur.revision, label: cur.props.status, at: this.now(), device: "phone" }] : [], choices: ["keep_theirs", "take_mine", "look"] };
    }
    this.#acts++;
    const nextRev = this.#revision(0);
    const earlier = p.form_of === undefined ? undefined : this.#talks.get(p.form_of)?.props;
    const props = { ...(cur?.props ?? { status: "prepared" as const, ...(earlier?.form === undefined ? {} : { form: earlier.form }), ...(earlier?.purpose === undefined ? {} : { purpose: earlier.purpose }) }) };
    if (p.step === "prepare") { props.status = "prepared"; props.form = p.text; if (p.purpose !== undefined) props.purpose = p.purpose; }
    if (p.step === "result") { props.status = "held"; props.result = p.text; if (p.purpose !== undefined) props.purpose = p.purpose; }
    if (p.step === "entered") { props.entered_on = this.from.day; }
    if (p.step === "close") { props.status = "closed"; }
    this.#talks.set(key, { key, revision: nextRev, props });
    const revisions: Record<string, string> = { [sawKey]: nextRev };
    for (const k of p.closes) this.#talkReminders.delete(k);
    p.left.forEach((text, i) => { const rk = reminderKey(p.tap, i + 1), rev = this.#revision(i + 1); this.#talkReminders.set(rk, { key: rk, student: p.student, what: "left", day: p.day, text, revision: rev }); revisions[`reminder:${rk}`] = rev; });
    if (p.promise) { const rk = reminderKey(p.tap, p.left.length + 1), rev = this.#revision(p.left.length + 1); this.#talkReminders.set(rk, { key: rk, student: p.student, what: "promise", day: p.promise.due, text: p.promise.text, revision: rev, talk_on: p.day }); revisions[`reminder:${rk}`] = rev; }
    return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions };
  }

  #seedBookReports(): void {
    if (this.#reports.size > 0 || this.#booksState.size > 0) return;
    this.#booksState.set("p-invented-5|ZZ02", { key: "p-invented-5|ZZ02", revision: "sb-seed-1", props: { state: "finished", until_on: "2027-01-06" } });
    this.#booksState.set("p-invented-5|ZZ01", { key: "p-invented-5|ZZ01", revision: "sb-seed-2", props: { state: "in_use" } });
    this.#reports.set("p-invented-5|ZZ02", { key: "p-invented-5|ZZ02", revision: "br-seed-1", props: { state: "draft", missing: [{ native_key: "ZZ02|10|1" }], gaps_accepted: [] } });
  }
  #bookReportExtra(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } {
    this.#seedBookReports();
    const reportKey = String(ask.input["report"] ?? "p-invented-5|ZZ02");
    const edition = reportKey.includes("|") ? reportKey.slice(reportKey.indexOf("|") + 1) : "ZZ02";
    const student = reportKey.includes("|") ? reportKey.slice(0, reportKey.indexOf("|")) : String(ask.input["student"] ?? "p-invented-5");
    const report = this.#reports.get(reportKey) ?? null;
    const student_book = this.#booksState.get(reportKey) ?? null;
    const units = this.from.books[edition] ?? [];
    const openRows = [...this.#sections.values()].filter((t) => t.row.student === student && t.row.about.startsWith(`${edition}|`)).map((t) => t.row);
    const work = openRows.map((r) => ({ what: "section", key: r.key, unit: r.about, kind: "", level: "", state: r.state, day: r.day }));
    const saw: Record<string, string> = { [`book_report:${reportKey}`]: report?.revision ?? "", [`student_book:${reportKey}`]: student_book?.revision ?? "" };
    return {
      facts: {
        report,
        student_book,
        units,
        work,
        book_info: [],
        board: [],
        pdf: { outputPath: "/tmp/invented/book-report.pdf", sha256: "8".repeat(64), pages: 4 },
      },
      saw,
    };
  }
  #bookReportPress(p: Extract<Press, { do: "end_book" | "check_book_report" | "move_book_report" }>): PressAnswer {
    this.#seedBookReports();
    if (p.do === "end_book") {
      const cur = this.#booksState.get(p.student_book);
      if (cur && cur.props.state !== "in_use") return no(p.tap, "book_not_in_use");
      this.#acts++;
      const rev = this.#revision(0);
      this.#booksState.set(p.student_book, { key: p.student_book, revision: rev, props: { state: "finished", until_on: p.on } });
      return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`student_book:${p.student_book}`]: rev } };
    }
    if (p.do === "check_book_report") {
      const cur = this.#reports.get(p.student_book);
      if (cur?.props.state === "submitted") return no(p.tap, "handed_in_already");
      const sort = (l: readonly string[]) => [...new Set(l)].sort().join(",");
      this.#acts++;
      const rev = this.#revision(0);
      const same = cur && sort(cur.props.missing.map((m) => m.native_key)) === sort(p.missing);
      this.#reports.set(p.student_book, {
        key: p.student_book,
        revision: rev,
        props: same ? cur.props : { state: "draft", missing: p.missing.map((native_key) => ({ native_key })), gaps_accepted: [] },
      });
      return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`book_report:${p.student_book}`]: rev } };
    }
    const cur = this.#reports.get(p.book_report);
    if (!cur) return no(p.tap, "book_report_missing");
    if (p.state === "not_handed_in" ? cur.props.state !== "submitted" : cur.props.state === "submitted") return no(p.tap, p.state === "not_handed_in" ? "not_handed_in" : "handed_in_already");
    this.#acts++;
    const rev = this.#revision(0);
    const props = { ...cur.props };
    if (p.state === "held_back") props.state = "held_back";
    else if (p.state === "submitted") { props.state = "submitted"; props.submitted_on = p.on; }
    else if (p.state === "not_handed_in") props.state = "on_drive";
    else if (p.state === "go_on") props.gaps_accepted = (p.gaps ?? []).map((native_key) => ({ native_key }));
    this.#reports.set(p.book_report, { key: p.book_report, revision: rev, props });
    return { is: "kept", tap: p.tap, again: false, seq: ++this.#seq, revisions: { [`book_report:${p.book_report}`]: rev } };
  }

  #kept(tap: string, changed: readonly Thing[]): PressAnswer {
    const seq = ++this.#seq;
    const put = changed.filter((t) => t.row.part === "section" || this.#onBoard(t)).map((t) => (t.row.part === "item" ? this.#itemRow(t) : t.row));
    const gone = changed.filter((t) => t.row.part === "item" && !this.#onBoard(t)).map((t) => ({ part: "item" as const, key: t.row.key }));
    const e: ServerEvent = structuredClone({ is: "rows", seq, put, gone });
    // After the answer, as from a real stream; nobody hears it while the line is away.
    setTimeout(() => { if (!this.line.away) for (const l of this.#listeners) l.on(e); }, this.line.slow);
    return { is: "kept", tap, again: false, seq, revisions: Object.fromEntries(changed.map((t) => [`${t.row.part === "item" ? "attempt_item" : "section_state"}:${t.row.key}`, t.row.revision])) };
  }
}

/**
 * The same class on a day when not everybody comes: a Sunday before the lesson, a Wednesday closed for all, or a day with one part only.
 * As in the service, the rows of a day without a lesson are those of the next one.
 */
export function dayWithout(from: InventedBoard, what: "sunday" | "closed" | "half"): InventedBoard {
  const monday = from.day, today = what === "sunday" ? addDays(monday, -1) : what === "closed" ? addDays(monday, 2) : monday, comes = what === "closed" ? addDays(monday, 7) : monday;
  const pupils = ([1, 2] as const).flatMap((part) => from.rows[part].filter((r) => r.part === "pupil").map((r) => ({ student: r.student, name: r.label, part, class_label: `Part ${part}`, day: what === "half" && part === 2 ? addDays(monday, 1) : comes, weekdays: what === "half" ? (part === 1 ? "mon wed" : "tue thu") : "mon wed thu", from_on: "2026-09-01", until_on: "" })));
  const beside: Partial<Board> = what === "half" ? {} : {
    records_open: [{ student: "p-invented-7", name: "Lyra 라이라", day: addDays(monday, -3) }], day_reasons: [{ kind: "closed", label: "방학" }], decisions_due: 3, unfinished: [{ what: "week", object: `t-1|${addDays(monday, -7)}`, student: "", day: addDays(monday, -7) }],
    ...(what === "closed" ? { days: [{ key: `${today}|all`, revision: "r-day", day: today, kind: "closed" as const, label: "Founding day", student: "" }] } : {}),
  };
  return { ...from, day: today, rows: what === "half" ? { ...from.rows, 2: [] } : from.rows, next: [...pupils, { student: "p-invented-7", name: "Lyra 라이라", part: 1, class_label: "Part 1", day: addDays(comes, 1), weekdays: "tue", from_on: "2026-09-01", until_on: "" }], beside };
}

/**
 * The same rows in a book as real ones are: three levels, many units, long titles, eight sections. Invented all the same;
 * the words say "reading star maps (distance and direction, finding the way back)" and "telling each other the idea".
 */
export function lengthened(from: InventedBoard): InventedBoard {
  const old = new Map((from.books["ZZ01"] ?? []).map((u) => [u.key, u])), units: BookUnit[] = [];
  const add = (key: string, parent: string, level: BookUnit["level"], title: string, no: number): void => { units.push({ ...old.values().next().value!, key, parent, level, title, printed_no: String(no), position: units.length + 1 }); };
  const names = ["개념 이야기 나누기", "백지에 그려 보기", "예제", "기본 문제", "실력 다지기", "깊이 생각하기", "서술형", "마무리"];
  add("ZZ01|10", "", "large", "별자리와 지도", 3); add("ZZ01|M1", "ZZ01|10", "middle", "지도의 뜻", 1);
  let n = 0;
  const leaf = (key: string, parent: string): void => { add(key, parent, "small", `별자리 지도 읽기 ${++n} (거리와 방향, 되돌아가는 길)`, n); names.forEach((t, i) => add(`${key}|${i + 1}`, key, "section", t, i + 1)); };
  for (let i = 0; i < 4; i++) leaf(`ZZ01|a${i}`, "ZZ01|M1");
  leaf("ZZ01|11", "ZZ01|M1"); add("ZZ01|M2", "ZZ01|10", "middle", "지도의 쓰임", 2);
  for (let i = 0; i < 3; i++) leaf(`ZZ01|b${i}`, "ZZ01|M2");
  leaf("ZZ01|12", "ZZ01|M2"); add("ZZ01|20", "", "large", "길과 시간", 4); add("ZZ01|M3", "ZZ01|20", "middle", "길의 길이", 1); leaf("ZZ01|21", "ZZ01|M3");
  for (let i = 0; i < 7; i++) leaf(`ZZ01|c${i}`, "ZZ01|M3");
  return { ...from, books: { ...from.books, ZZ01: units } };
}

/** Six pupils and, by default, 200 open items: the fullest board a lesson can have. Same names and book as the class. */
export function crowded(from: InventedBoard, items = 200): InventedBoard {
  const all = [...from.rows[1], ...from.rows[2]], rows = all.filter((r) => ["pupil", "class", "book"].includes(r.part)).map((r) => (r.part === "class" ? { ...r, state: "here", label: "Part 1", n: 1 } : r));
  const pupils = [...new Set(all.map((r) => r.student))], sections = (from.books["ZZ01"] ?? []).filter((u) => u.level === "section");
  const day = (back: number): string => new Date(Date.parse(from.day) - back * 864e5).toISOString().slice(0, 10);
  for (const [p, student] of pupils.entries()) for (const [s, u] of sections.entries())
    rows.push({ part: "section", student, key: `${student}|${u.key}`, revision: `full-${p}-${s}`, about: u.key, label: u.title, state: "open", kind: u.parent, day: day(60 - 9 * s), n: 0, text: "", early: 0, copied: 0, was: "" });
  for (let n = 0; n < items; n++) {
    const student = pupils[n % pupils.length]!, u = sections[Math.floor(n / pupils.length) % sections.length]!, number = 1 + Math.floor(n / pupils.length);
    const key = answerKey(`full:${student}:${u.key.replaceAll("|", ".")}`, number);
    rows.push({ part: "item", student, key, revision: `full-i-${n}`, about: u.key, label: String(number), state: n % 37 === 5 ? "ungraded" : "open", kind: "section", day: day((n * 11) % 63), n: number, text: "", early: 0, copied: 0, was: "" });
  }
  return { ...from, rows: { 1: rows, 2: [] } };
}

/**
 * Six pupils with six different evenings, in the middle of a lesson, so that a picture shows whether the board tells them apart: Altair an ordinary one,
 * with a section called done that is in doubt since, Deneb with work of nine weeks and a clinic, Mira away, Rigel with a test nobody has marked, Spica new
 * today, Vega with nothing open. The second part has two more: Lyra, whose homework is not looked at, and Orion, who has done all but one item.
 */
export function sixEvenings(from: InventedBoard): InventedBoard {
  const all = [...from.rows[1], ...from.rows[2]], keep = all.filter((r) => ["pupil", "class", "book"].includes(r.part) && r.state !== "finished").map((r) => (r.part === "class" ? { ...r, n: 1, label: "Part 1" } : r));
  const vega = "p-invented-1", rigel = "p-invented-2", mira = "p-invented-3", altair = "p-invented-4", deneb = "p-invented-5", spica = "p-invented-6";
  const day = (back: number): string => addDays(from.day, -back), blank = { about: "", label: "", state: "", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "" };
  const units = new Map((from.books["ZZ01"] ?? []).map((u) => [u.key, u])), rows: BoardRow[] = [...keep], add = (r: Partial<BoardRow> & Pick<BoardRow, "part" | "student" | "key">): void => { rows.push({ ...blank, revision: `six-${rows.length}`, ...r }); };
  const open = (student: string, section: string, back: number, numbers: readonly number[], state = "open"): void => {
    const u = units.get(section)!;
    add({ part: "section", student, key: `${student}|${section}`, about: section, label: u.title, state: "open", kind: u.parent, day: day(back) });
    for (const n of numbers) add({ part: "item", student, key: answerKey(`six:${student}:${section.replaceAll("|", ".")}`, n), about: section, label: String(n), state, kind: "section", day: day(back), n });
  };
  const homework = (student: string, state: string, back: number): void => add({ part: "homework", student, key: `h-six-${student}-${from.day}-${back}`, about: `d-six-${student}`, label: "Common divisors, step 2, items 1 to 8", state, day: day(back), n: 8 });
  const record = (student: string, state: string, kind: string, text = ""): void => add({ part: "record", student, key: recordKey(student, from.day), label: from.day, state, kind, day: from.day, n: 1, text });
  open(altair, "ZZ01|12|1", 12, [3, 8]); open(altair, "ZZ01|12|2", 5, [2, 5, 6]); homework(altair, "given", 0);
  open(deneb, "ZZ01|11|1", 63, [2, 4, 7, 9, 11, 12]); open(deneb, "ZZ01|11|2", 40, [1, 3, 8]); open(deneb, "ZZ01|12|1", 19, [5, 6, 10, 14]); homework(deneb, "checked", 0); record(deneb, "draft", "Y");
  add({ part: "paper", student: deneb, key: "c-six-clinic", label: "Prime factors, wrong items", state: "chosen", kind: "wrong_items", day: from.day, n: 1 });
  open(mira, "ZZ01|12|1", 21, [1, 4, 5]); homework(mira, "given", 0); record(mira, "draft", "N", "sick");
  open(rigel, "ZZ01|11|2", 16, [6]); open(rigel, "ZZ01|12|1", 0, [1, 2, 3, 4, 5], "ungraded"); homework(rigel, "given", 0);
  add({ part: "paper", student: rigel, key: "c-daily-1", label: "DailyTest One", state: "printed", kind: "daily_test", day: from.day, n: 1 });
  open(spica, "ZZ01|11|1", 1, [4]);
  homework(vega, "checked", 0); homework(vega, "given", -7); record(vega, "on_lms", "Y");
  // The second part: two pupils who have the seat and the book of two of the first, and evenings of their own.
  const lyra = "p-invented-7", orion = "p-invented-8", second: BoardRow[] = [], seat = (like: string, key: string, name: string): void => { for (const r of keep.filter((x) => x.student === like)) second.push({ ...r, student: key, key: r.key.replaceAll(like, key), about: r.about.replaceAll(like, key), label: r.part === "pupil" ? name : r.part === "class" ? "Part 2" : r.label, n: r.part === "class" ? 2 : r.n }); };
  seat(altair, lyra, "Lyra 라이라"); seat(vega, orion, "Orion 오리온");
  const first = rows.length; open(lyra, "ZZ01|11|2", 30, [2, 9]); open(lyra, "ZZ01|12|1", 9, [1, 4, 7, 8]); homework(lyra, "given", 0); open(orion, "ZZ01|12|2", 3, [10]); homework(orion, "checked", 0); homework(orion, "given", -7);
  second.push(...rows.splice(first));
  return { ...from, rows: { 1: rows, 2: second }, beside: { ...from.beside, doubts: [{ student: altair, section: "ZZ01|11|1", decision: "d-six-done", done_on: day(21), items: 8, wrong: 5 }] } };
}

/** Names as long as real ones: three syllables for a pupil, up to 24 for a section, a sentence for a unit. All of them are made up. */
export function asLongAsReal(from: InventedBoard): InventedBoard {
  const pupils = ["은하수", "별무리", "달무리", "해돋이", "노을빛", "새벽별", "여우별", "북극성"], sections = ["개념 이야기", "세 수의 최소공배수를 여러 가지 방법으로 구하고 확인하기", "실력 다지기", "서술형으로 풀이 과정 쓰기"], units = ["약수와 배수를 이용하여 문제 해결하기", "공약수와 최대공약수의 관계"];
  const title = (u: BookUnit): string => (u.level === "section" ? sections : u.level === "small" ? units : [u.title])[(Number(u.key.at(-1)) || 0) % (u.level === "section" ? sections.length : u.level === "small" ? units.length : 1)]!, books = Object.fromEntries(Object.entries(from.books).map(([k, all]) => [k, all.map((u) => ({ ...u, title: title(u) }))])), titles = new Map(Object.values(books).flat().map((u) => [u.key, u.title]));
  const named = (rows: BoardRow[]): BoardRow[] => rows.map((r) => (r.part === "pupil" ? { ...r, label: pupils[(Number(r.student.at(-1)) - 1) % pupils.length] ?? r.label } : r.part === "section" ? { ...r, label: titles.get(r.about) ?? r.label } : r));
  return { ...from, books, rows: { 1: named(from.rows[1]), 2: named(from.rows[2]) } };
}
