/**
 * Everything the board knows and does, without a page: where he is, what is in his hand, what he pressed. The views
 * draw it and call its presses; tests call the same presses.
 */
import { BYTES, bytesIn } from "../contract/bounds.ts";
import type { DevicePort } from "../contract/device/port.ts";
import { settings as settingsForm, type AsideTap, type Board, type EffectLine, type BookUnit, type PressAnswer, type ServerEvent, type Settings } from "../contract/messages/api.ts";
import { canonical } from "../contract/canonical.ts";
import { OFFLINE, type Press } from "../contract/messages/press.ts";
import { afterKept, writesOver, type KeptPress } from "../contract/messages/saw.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { decisionKey, effectKey, leftKey, newKey, recordKey, reminderKey } from "../contract/keys.ts";
import { ABSENT_REASONS, TEXT_EFFECTS, type EffectKind, type LeftKind, type ProposingRule } from "../contract/vocabulary.ts";
import { FACES } from "./faces.ts";
import type { Face } from "./frame.ts";
import { academyDay, keptOf, restOfDay, SPARE_MS, todays, type KeptDay, type Waits } from "./kept-day.ts";
import { isApproval, isJudgement, makesHold, OpenJob, pressSubject, studentOf, type Input } from "./job.ts";
import { isFinished, type Verdict } from "../contract/vocabulary.ts";
import { LAP_MS } from "./kit/clock.ts";
import { BEFORE, findHeld, itemsNumbered, objectOf, pupilsOf, rowId, rowOf, rowsById, standsBy, type Held, type Item, type Own, type Pupil, type Section } from "./model.ts";
import { Outbox } from "./outbox.ts";
import { knows as wordKnown, wordOf } from "./words.ts";
import { ServiceSaid, type Transport } from "./transport/port.ts";
import { carried, corrects, judge, judgeBefore, keysForAll, markAll, takeBack, unmarkedBeside, verdictKeys, whyOff, withWhy, type Offer, type Mark, type Moment, type VerdictKey } from "./verdict.ts";

export interface Place { pupil: string; unit: string; section: string }
/** A word of the table with what is filled into it. */
export interface Line { word: string; fill?: Readonly<Record<string, string | number>> }
interface Part { board: Board; rows: Map<string, BoardRow> }
export interface Undo { object: string; own: Own; press: Press; /** What it was pressed on: its row may have left the board meanwhile. */ h?: Held; section?: Section; /** One word for many: they go back together. */ all?: Undo[] }
/** A press that lies on no plate: a save, a print, a send, a note. What became of it is said in words, never by a picture alone. */
export interface Said { press: Press; how: "waiting" | "asking" | "kept" | "refused" | "question"; answer?: PressAnswer }
/** A press of his that waits on this device for one word more: why he corrects, or why he chose against the rule. `was`: what stood there, or what the rule had said. */
type ResultsRow = Board["results"][number];
/** `at`: when he pressed, by the clock of this device. `had`: what the row said when the press left this device, by the clock of the service; of one that never left, what it said when the line was back, for what ended before that may be older than the press. */
export interface ReadPress { at: number; how: "sent" | "no_line" | "not_taken"; had?: { ended: string; begun: string } }
const hadOf = (r: Pick<ResultsRow, "ended" | "begun"> | null | undefined): NonNullable<ReadPress["had"]> => ({ ended: r?.ended ?? "", begun: r?.begun ?? "" });
/** So long "Read today" holds without a line, as long as any yes of his (contract R13, R94). After that it is said not to have got through, and never goes. */
const READ_HOLDS_MS = 10 * 60_000;
/** The results of a reading are as of its beginning, give or take what the service and the runner need to begin it. */
const BEGINS_MS = 10_000;
/**
 * The row answers his press: it is wanted or read for a press, or a reading that began after the press has ended. An ended row does not say who
 * wanted it, and the clocks of phone and service may differ, so the row is held against what it said when he pressed, never against his clock.
 */
function answersPress(r: Pick<ResultsRow, "at" | "again" | "by" | "asked" | "begun" | "ended" | "copy" | "code">, { had }: ReadPress): boolean {
  if (r.again !== undefined || (r.by === "press" && (r.asked ?? r.begun) !== undefined)) return true;
  // With a part from the copy it is not what a press asks for, whoever wanted it. Beside a code `copy` is of the reading before, which still stands.
  if (!had || r.ended === undefined || r.ended === had.ended || (r.copy === true && !r.code)) return false;
  // He pressed while the pupil was being read: that reading had begun before his press and may lack what came since.
  return had.begun === "" || Date.parse(r.at) - Date.parse(had.begun) > BEGINS_MS;
}
export interface Why { is: "correction" | "reason"; was: string; now: string; /** Optional percentage shown beside `was` / `now`, kept language-independent. */ wasShare?: number; nowShare?: number; /** True when the press carries no correction yet and the store would refuse it without one. */ required?: boolean }
export type Sheet = { is: "look" } | { is: "aside" } | { is: "class" } | { is: "job"; job: OpenJob };

/** Digits typed one after the other within this time are one number. */
const ONE_NUMBER_MS = 900;
/** So many tools keep what he left in them; the oldest without anything of his goes first. */
const TOOLS_KEPT = 40;
/** So long he waits for a board without a word; then the page says what is missing. */
export const WAIT_MS = 10_000;
/**
 * So long a press waits for that word; then it goes without, for nobody else sees it until it goes. It cannot go at once and have the word
 * brought after it: the store takes no correction without its cause (`correction_missing`), and a second decision that brings one would
 * itself be a correction and a case of its own, so that one hidden choice counts twice in what the rule is measured by (contract R42, R47).
 */
export const WHY_MS = 5_000;
/** Why a pupil is not here, by the words of the table; the record keeps the English one. */
export const ABSENT = ABSENT_REASONS;
const VERDICT_PRESSES = ["judge_item", "judge_section", "mark_answers"];
const hasCorrection = (p: Press): boolean => ("decided" in p ? p.decided.correction !== undefined : "correction" in p && p.correction !== undefined);

export class Desk {
  settings: Settings = settingsForm.parse({});
  part: 1 | 2 = 1;
  at: Place = { pupil: "", unit: "", section: "" };
  /** The pupil of the last press: numbers he types are this pupil's, and hiding may leave this one readable. */
  present = "";
  /** The object of the plate in his hand; "" for none. */
  hand = "";
  digits = "";
  line: Line | null = null;
  hidden = false;
  sheet: Sheet | null = null;
  /** A new version of the page is there; the page loads itself anew when that costs him nothing. */
  stale = false;
  /** Bumped when he goes somewhere else, so that the view knows a move from a change. */
  scene = 0;
  /** Set by the view: how he works here goes into every press. */
  kind: "pc" | "phone" = "pc";
  readonly owns = new Map<string, Own>();
  readonly marks = new Map<string, Mark>();
  readonly undo: Undo[] = [];
  readonly outbox: Outbox;
  /** By tap, in the order of the presses. */
  readonly said = new Map<string, Said>();
  /** The effects on their way, as the service tells them. */
  readonly effects = new Map<string, EffectLine>();
  /** When each of them was told: the seconds to take it back run on this device, not over the line. */
  readonly #told = new Map<string, number>();
  /** Ended effects whose end he has read. */
  readonly #read = new Set<string>();
  /** What the service says of a long job on its way, by the name it gives it: a tool or an effect. */
  readonly progress = new Map<string, { word: string; n: number; of: number }>();
  /** The tools he has opened, each with what he left in it. */
  readonly jobs = new Map<string, OpenJob>();
  faces: readonly Face[] = FACES;
  /** Last whole-second timestamp used per object, so two presses on one object never share the same second. */
  readonly #lastAt = new Map<string, number>();
  /** Since when the store is being compared after a restore; 0 while it is not. */
  #comparedSince = 0;
  #ticking: ReturnType<typeof setInterval> | undefined;
  readonly #parts = new Map<1 | 2, Part>();
  readonly #rowSeq = new Map<string, number>();
  readonly #effectSeq = new Map<string, number>();
  readonly #books = new Map<string, readonly BookUnit[]>();
  /** Rows the service has taken off the board while his own press still lies on them: they stay until he goes on. */
  readonly #gone = new Set<string>();
  /** By object, a revision that he knows and no row has brought: what a press of his left, or what a question showed him. `seq`: a row of then or later says it better. */
  readonly #seen = new Map<string, { revision: string; seq: number }>();
  /** Recent presses kept by this desk and their returned revisions, so a judgement for another pupil chains `saw` via `afterKept`. */
  readonly #keptChain: KeptPress[] = [];
  #typedAt = 0;
  #restoreGen = 0;
  readonly #seenRestores = new Set<string>();
  /** The pupil currently shown in front; if they leave the part from outside, `#frontGone` blocks silent switch to another pupil. */
  #front = "";
  #frontGone = false;
  readonly #stops: (() => void)[] = [];
  /** Parts whose stream is broken. */
  readonly #broken = new Set<1 | 2>();
  /** Sequences of `job` events already heard so the same event on both lesson-part streams asks once. */
  readonly #heardJobs = new Set<number>();
  #pupils: Pupil[] | null = null;
  /** A unit of a finished book with its holes, laid beside the books in use while he is at it: the board brings no row of a finished book. */
  #holes: { pupil: string; unit: string; row: BoardRow; units: readonly BookUnit[] } | null = null;

  constructor(readonly transport: Transport, readonly device: DevicePort, readonly changed: () => void, readonly clock: () => number = () => Date.now()) {
    this.outbox = new Outbox(device, transport, {
      answer: (p, a) => this.#answered(p, a), change: () => { if (!this.outbox.line) for (const j of this.jobs.values()) j.lineLost(); this.#touch(); }, back: () => { for (const j of this.jobs.values()) j.lineBack(); void this.#boardAgain(); },
      // The board shows no revision of a test, so the answer to the first mark on it brings it: those behind wait that long.
      alone: (p) => p.do === "mark_answers" && p.saw[`sitting:${p.sitting}`] === "",
      asking: (p) => { const s = this.said.get(p.tap); if (s) { s.how = "asking"; this.#touch(); } },
      noReason: (tool) => { this.line = tool ? { word: "not_kept_no_reason_tool", fill: { tool: this.word(tool) } } : { word: "not_kept_no_reason" }; this.#touch(); },
      unfinished: (kept) => this.#cutShort(kept),
      dropped: (p) => this.#dropped(p),
      restored: () => this.board?.store === "restored",
      restoreGen: () => this.#restoreGen,
    }, undefined, this.clock);
  }

  // ---- Getting the board ----------------------------------------------------------------------------------

  async open(address = ""): Promise<void> {
    if (this.device.board) await this.#spareOf(this.device.board);
    const asked = this.transport.settings();
    // With a board of today at hand nobody waits for a server that hangs; what it says of his look counts whenever it comes.
    if (this.#spare) { void asked.then((s) => { this.settings = s; this.#touch(); }, () => {}); await Promise.race([asked.catch(() => {}), this.#came.promise]); }
    else this.settings = await asked.catch(() => this.settings);
    this.#armNotice();
    this.#waits();
    const both = Promise.all([this.#load(1), this.#load(2)]);
    this.goTo(address);
    // A request may hang for ever; then the board that he asked for again goes on from here.
    await Promise.race([both, this.#came.promise]);
    if (!address && !this.pupils().length) { this.part = 2; if (!this.pupils().length) this.part = 1; }
    this.#frontGone = false;
    this.#front = this.at.pupil || this.present || this.pupils()[0]?.key || "";
    for (const p of await this.outbox.start()) if (!this.#layOn(p) && !VERDICT_PRESSES.includes(p.do)) this.#lies(p);
    for (const j of this.jobs.values()) j.restoreHolds();
    for (const part of [1, 2] as const) this.#stops.push(this.transport.events(part, this.#parts.get(part)?.board.seq ?? 0, (e) => this.hear(e, part), (here) => this.#line(part, here)));
    this.#touch();
  }
  // ---- The days of the class (`class-days.ts`) --------------------------------------------------------------------
  /** The days he has chosen, and what he is about to set on them. */
  plan: { from: string; to: string; kind: "" | "closed" | "exam" | "extra_lesson" | "as_usual"; reason: string } = { from: "", to: "", kind: "", reason: "" };
  plans(x: Partial<Desk["plan"]>): void { this.plan = { ...this.plan, ...x }; this.#touch(); }
  /** Whether the calendar lies before him: it says itself what became of a day. */
  get showsDays(): boolean { return this.sheet ? this.sheet.is === "class" : this.stands === "no_lesson" && !this.at.pupil; }
  // ---- Whether there is a board, and a lesson on it ----------------------------------------------------------------
  /** Since when he waits, and whether somebody on the line said that there is no board. */
  #askedAt = 0; #refused = false; #waitTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #came = Promise.withResolvers<void>();
  #waits(): void { this.#askedAt = this.clock(); this.#refused = false; clearTimeout(this.#waitTimer); this.#waitTimer = setTimeout(() => this.#touch(), WAIT_MS + 50); }
  /** Asks for the board once more, by his press. */
  async again(): Promise<void> { this.#waits(); this.#touch(); await this.reload(); if (this.#parts.size === 2) this.#came.resolve(); }
  /** Why there is no board after ten seconds, in words; "" while he need not know it, or when it is there. */
  missing(): string { return this.board || this.clock() - this.#askedAt < WAIT_MS ? "" : this.away() || this.word(this.#refused ? "no_board_there" : "no_answer_yet"); }
  /** `waiting`: no board yet. `no_lesson`: it is there, and nobody comes today. `part_empty`: only the other part has a lesson. */
  get stands(): "waiting" | "lesson" | "no_lesson" | "part_empty" {
    const b = this.board, next = b?.next ?? [];
    if (!b) return "waiting";
    if (next.length > 0 ? next.some((x) => x.day === b.day) : [...this.#parts.values()].some((p) => p.board.rows.some((r) => r.part === "pupil"))) return this.pupils().length > 0 ? "lesson" : "part_empty";
    return next.length === 0 && this.#parts.size < 2 ? "waiting" : "no_lesson";
  }
  /** The next lesson day after today and who comes; null when nobody knows one. */
  nextLesson(): { day: string; pupils: NonNullable<Board["next"]> } | null {
    const all = (this.board?.next ?? []).filter((x) => x.day > (this.board?.day ?? "")), day = all.map((x) => x.day).sort()[0];
    return day === undefined ? null : { day, pupils: all.filter((x) => x.day === day) };
  }
  /** The reason in the calendar why this day is closed for all; null when it is not. */
  closedOn(day: string): string | null { return this.board?.days.find((d) => d.day === day && d.student === "" && d.kind === "closed")?.label ?? null; }
  closedToday(): string | null { return this.closedOn(this.board?.day ?? ""); }
  /** The pupils of one part, whichever he looks at. */
  pupilsIn(part: 1 | 2): Pupil[] { const p = this.#parts.get(part); return p ? pupilsOf(p.board, p.rows, this.#books, this.owns, { other: this.word("other_work") }) : []; }
  /** From the page of a day without a lesson: the bench of a pupil of the next one, or the card where no board has the pupil. */
  visit(pupil: string): void {
    const part = this.partOf(pupil);
    if (part === undefined) { void this.openJob("pupil_card", pupil, { student: pupil, day: this.board?.day ?? "" }); return; }
    this.#move({ pupil }, part); void this.read(pupil);
  }
  /** A press of an earlier page that nobody has answered: it lies over the board as it did there. */
  #lies(p: Press): void {
    this.said.set(p.tap, { press: p, how: "waiting" });
    if (p.do === "not_here") this.#absent.set(p.student, { day: p.day, reason: p.reason ?? "", here: p.here, tap: p.tap, before: this.#recordOf(p.student)?.revision ?? "", after: "", seq: 0 });
    if (p.do === "leave_out") this.#left.set(leftKey(p.what, p.object), { inForce: p.in_force, tap: p.tap });
  }
  // ---- What was left unsaved (R28 of jobs.md) ---------------------------------------------------------------------
  /** By the faces that know it, over both lesson parts: a tool to open for each. */
  overdue(): { kind: string; subject: string; input: Readonly<Record<string, unknown>>; name: string }[] {
    const all = [...this.#parts.values()].flatMap((p) => { const pupils = pupilsOf(p.board, p.rows, this.#books, this.owns, { other: this.word("other_work") }).filter((x) => !x.toCome); return this.faces.flatMap((f) => (f.overdue?.(pupils, p.board.day) ?? []).map((x) => ({ kind: f.kind, ...x }))); });
    if (this.stands === "no_lesson") {
      // Nobody is taught today, so a word of today makes no record; and what is open hangs out also for those who are not on this board.
      const past = all.filter((x) => x.input["day"] !== this.board?.day);
      if (this.faces.some((f) => f.kind === "daily_record")) past.push(...(this.board?.records_open ?? []).map((x) => ({ kind: "daily_record", subject: x.student, input: { student: x.student, day: x.day }, name: x.name })));
      all.splice(0, all.length, ...past);
    }
    return [...new Map(all.map((x) => [canonical([x.kind, x.subject, x.input]), x])).values()];
  }
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #noticed = 0;
  /** At 22:00 of the academy, 13:00 UTC, one notice without a name; only while this page is open, and only where he turned it on. */
  #armNotice(): void {
    clearTimeout(this.#noticeTimer); this.#noticeTimer = undefined;
    if (!this.settings.notice_at_22) return;
    const now = this.clock(), day = 86_400_000;
    let at = Math.floor(now / day) * day + 13 * 3_600_000;
    if (at <= now || at === this.#noticed) at += day;
    this.#noticeTimer = setTimeout(() => {
      this.#noticed = at;
      // Where the device says "not here", the line on the first screen stands alone.
      if (this.overdue().length) void this.device.notice(this.word("notice_title"), this.word("unsaved_notice"));
      this.#armNotice();
    }, at - now);
  }
  close(): void { clearTimeout(this.#longTimer); clearTimeout(this.#spareTimer); clearTimeout(this.#keepTimer); clearTimeout(this.#noticeTimer); clearTimeout(this.#waitTimer); for (const stop of this.#stops.splice(0)) stop(); this.outbox.close(); clearTimeout(this.#whyTimer); clearInterval(this.#ticking); this.#ticking = undefined; for (const j of this.jobs.values()) j.close(); }
  /** The store never took this press: what it had laid over the board goes with it. */
  #unlay(p: Press): void {
    if (p.do === "not_here" && this.#absent.get(p.student)?.tap === p.tap) this.#absent.delete(p.student);
    if (p.do === "leave_out" && this.#left.get(leftKey(p.what, p.object))?.tap === p.tap) this.#left.delete(leftKey(p.what, p.object));
  }
  /** Another tab cancelled or already finished a press that this tab had loaded from disk. */
  #dropped(p: Press): void {
    this.said.delete(p.tap);
    for (const [k, o] of this.owns) if (o.tap === p.tap) this.owns.delete(k);
    this.#unlay(p);
    if (p.do === "remind") this.#sendingSlips.delete(p.tap);
    for (const j of this.jobs.values()) j.discardHold(p.tap);
    this.#touch();
  }
  #line(part: 1 | 2, here: boolean): void {
    if (!here) { this.keepBoard(true); this.#broken.add(part); this.outbox.lost(); return; }
    this.#broken.delete(part);
    if (this.#broken.size) return;
    this.outbox.line = true;
    this.outbox.wake(); for (const j of this.jobs.values()) j.lineBack(); void this.#boardAgain();
  }
  async #load(part: 1 | 2): Promise<void> {
    try {
      const board = await this.transport.board(part), had = this.#parts.get(part);
      this.outbox.line = true;
      // What the stream told meanwhile is newer than an answer that was longer on its way.
      if (!had || board.seq >= had.board.seq) { this.#brought(board.rows.map((r) => objectOf(r)), board.seq); await this.#lay(part, board, true); }
    } catch (e) {
      if (e instanceof ServiceSaid) this.#refused = true; else this.outbox.lost();
      // Whoever is not let in sees no board here either.
      if (e instanceof ServiceSaid && e.status === 403) { this.#keptGoes(); void this.device.board?.drop().catch(() => {}); } else this.#layKept();
    }
    this.#touch();
  }
  // ---- Today's last board, kept on this device (`kept-day.ts`) ------------------------------------------------------
  /** Read at the opening, and laid only when the server is away. */
  #spare: KeptDay | null = null; #spareTimer: ReturnType<typeof setTimeout> | undefined; #keepTimer: ReturnType<typeof setTimeout> | undefined; #kept: { at: string; waits: ReadonlyMap<1 | 2, Waits> } | null = null;
  /** As of when the board before him is, when it is the kept one: then he can look and not press. "" for the live one. */
  get keptAt(): string { return this.#kept?.at ?? ""; }
  /** How much waited then for a pupil at one machine, or with "" for the class. */
  keptWaits(kind: string, pupil: string): number { return this.#kept?.waits.get(this.part)?.[kind]?.[pupil] ?? 0; }
  /** Why nothing is pressed on it. True, so that a press can end with it. */
  keptSays(): boolean { if (!this.#kept) return false; this.line = { word: "kept_board_off" }; this.#touch(); return true; }
  async #spareOf(store: NonNullable<DevicePort["board"]>): Promise<void> {
    const got = await store.get().catch(() => null);
    if (!got?.here || got.kept === null) return;
    this.#spare = todays(got.kept, this.clock());
    // Another day's board leaves the device at once, whether the server is there or not.
    if (!this.#spare) { await store.drop().catch(() => {}); return; }
    this.settings = this.#spare.settings; this.#pupils = null;
    this.#spareTimer = setTimeout(() => this.#layKept(), SPARE_MS);
    this.#touch();
  }
  #layKept(): void {
    const k = this.#spare;
    // The other lesson part failed too, after the board was laid: the end of its day stays set.
    if (!k || this.#parts.size > 0) return;
    clearTimeout(this.#spareTimer); this.#spare = null;
    if (k.day !== academyDay(this.clock())) { this.#dayOver(); return; }
    for (const b of k.books) if (!this.#books.has(b.edition)) this.#books.set(b.edition, b.units);
    for (const { board } of k.parts) this.#parts.set(board.part, { board, rows: rowsById(board.rows) });
    this.#kept = { at: k.at, waits: new Map(k.parts.map((p) => [p.board.part, p.waits])) };
    // It ends with its day, also while he looks at it.
    this.#spareTimer = setTimeout(() => this.#dayOver(), restOfDay(this.clock()) + 50);
    this.#came.resolve(); this.#touch();
  }
  #dayOver(): void { this.#keptGoes(); void this.device.board?.drop().catch(() => {}); this.#touch(); }
  /** The live board takes its place, or its day is over: nothing of it stays on the page. */
  #keptGoes(): void {
    clearTimeout(this.#spareTimer); this.#spare = null;
    if (!this.#kept) return;
    this.#kept = null; this.#parts.clear(); this.#pupils = null;
    if (this.line?.word === "kept_board_off") this.line = null;
  }
  /** Keeps the live board as it is now: a moment after each change, and at once when the line breaks or the page is left. */
  keepBoard(atOnce = false): void {
    const store = this.device.board;
    clearTimeout(this.#keepTimer); this.#keepTimer = undefined;
    if (!store || this.#kept || this.#parts.size === 0) return;
    if (!atOnce) { this.#keepTimer = setTimeout(() => this.keepBoard(true), 1000); return; }
    const kept = keptOf(this, [...this.#parts.values()].map((p) => ({ ...p.board, rows: [...p.rows].filter(([id]) => !this.#gone.has(id)).map(([, r]) => r) })), this.#books, this.clock());
    if (kept) void store.keep(kept).catch(() => {});
  }
  /** The titles come with the books; a book that did not come takes no work off the board and is asked for again with the next one. */
  async #lay(part: 1 | 2, board: Board, wholeBoard = false): Promise<void> {
    // The server is back: his look is asked for again too, for the kept one was of then.
    if (this.#kept) void this.transport.settings().then((s) => { this.settings = s; this.#touch(); }, () => {});
    this.#keptGoes();
    const had = this.#parts.has(part);
    const rows = rowsById(board.rows);
    for (const id of rows.keys()) this.#rowSeq.set(id, board.seq);
    this.#parts.set(part, { board, rows });
    this.#pupils = null;
    if (wholeBoard) {
      this.#readsHeard();
      const freshEffects = new Map(board.effects.map((l) => [l.effect, l]));
      const partPupils = new Set(board.rows.filter((r) => r.part === "pupil").map((r) => r.student));
      for (const [id, prev] of [...this.effects]) {
        if (board.seq > 0 && board.seq < (this.#effectSeq.get(id) ?? -1)) continue;
        const fresh = freshEffects.get(id);
        if (fresh) {
          this.effects.set(id, fresh);
          if (board.seq > 0) this.#effectSeq.set(id, board.seq);
          if (fresh.state !== prev.state || fresh.cancel_s !== prev.cancel_s) this.#told.set(id, this.clock());
          continue;
        }
        const row = rows.get(`effect:${id}`);
        if (row) {
          // A row has the state and no more: while that is the same, what was told says more, such as a question to him.
          if (row.state === prev.state) continue;
          const fromRow = lineOfRow(row);
          if (prev.job) fromRow.job = prev.job;
          this.effects.set(id, fromRow);
          if (board.seq > 0) this.#effectSeq.set(id, board.seq);
          this.#told.set(id, this.clock());
          continue;
        }
        if (partPupils.has(prev.subject) || /^(class|teacher):/.test(prev.subject)) {
          this.effects.delete(id);
          this.#effectSeq.delete(id);
        }
      }
      if (board.store === "restored" || board.restores.length > 0) this.#noteRestore(board.restores, board.store === "restored");
    }
    // What came to its end while there was no line stands on the whole board alone; no event tells it a second time.
    for (const r of board.rows) if (r.part === "effect") this.#stands(r.key);
    for (const l of board.effects) this.#stands(l.effect);
    if (wholeBoard) for (const j of this.jobs.values()) { j.boardRefreshed(); j.cutSettles(); }
    if (had && part === this.part) this.#checkFront();
    this.keepBoard();
    const wanted = [...new Set(board.rows.filter((r) => r.part === "book").map((r) => r.about))].filter((e) => !this.#books.has(e));
    if (wanted.length === 0) return;
    // For a moment, or the whole class would be drawn first without its titles and then once more with them.
    await Promise.all(wanted.map(async (e) => { try { this.#books.set(e, await this.transport.book(e)); } catch { /* asked for again */ } }));
    this.keepBoard(); this.#touch();
  }
  /** After a break: the whole board again. What he pressed and is not answered lies on it as before. */
  async reload(): Promise<void> { this.#gone.clear(); for (const [k, o] of this.owns) if (o.how === "kept") this.owns.delete(k); await Promise.all([this.#load(1), this.#load(2)]); }

  #noteRestore(restores: Board["restores"], storeRestored: boolean): void {
    let fresh = storeRestored;
    for (const r of restores) if (!this.#seenRestores.has(r.key)) { this.#seenRestores.add(r.key); fresh = true; }
    if (!fresh) return;
    this.#restoreGen++;
    this.outbox.notifyRestored();
    for (const j of this.jobs.values()) j.storeRestored();
  }
  #checkFront(): void {
    const target = this.at.pupil || this.present || this.#front;
    if (!target) {
      const first = this.pupils()[0];
      if (first) this.#front = first.key;
      return;
    }
    if (!this.pupils().some((p) => p.key === target)) {
      this.#frontGone = true;
      this.hand = ""; this.digits = ""; this.asksWhy = ""; this.paperFirst = "";
      this.marks.clear();
      this.line = { word: "pupil_left_part" };
    }
  }

  hear(e: ServerEvent, at: 1 | 2 = this.part): void {
    // A change is told against the live board; the kept one waits for the whole of it.
    if (this.#kept && (e.is === "rows" || e.is === "beside")) return;
    if (e.is === "board") { this.#brought(e.board.rows.map(objectOf), e.board.seq); void this.#lay(e.board.part, e.board, true); }
    if (e.is === "beside") {
      const { is: _i, seq, ...beside } = e;
      for (const [k, x] of this.#left) if (this.said.get(x.tap)?.how !== "waiting") this.#left.delete(k);
      this.#brought(besides(beside).map(([object]) => object), seq);
      for (const p of this.#parts.values()) p.board = { ...p.board, ...beside };
      this.#readsHeard();
      if (beside.restores.length > 0) this.#noteRestore(beside.restores, false);
      if (this.sheet?.is === "job") this.sheet.job.face.heard?.(this.sheet.job);
    }
    if (e.is === "effect") {
      if (e.seq === 0 || e.seq >= (this.#effectSeq.get(e.line.effect) ?? -1)) {
        this.effects.delete(e.line.effect); this.effects.set(e.line.effect, e.line);
        if (e.seq > 0) this.#effectSeq.set(e.line.effect, e.seq);
        this.#told.set(e.line.effect, this.clock());
      }
      this.progress.delete(e.line.effect); this.#stands(e.line.effect); this.#tick();
    }
    if (e.is === "progress") this.progress.set(e.job, { word: e.word, n: e.n, of: e.of });
    // The reading behind a draft is there. The service may have added to the input what the page cannot know.
    if (e.is === "job") {
      const seenSeq = e.seq > 0 && this.#heardJobs.has(e.seq);
      if (e.seq > 0 && !seenSeq) {
        this.#heardJobs.add(e.seq);
        if (this.#heardJobs.size > 200) this.#heardJobs.delete(this.#heardJobs.values().next().value!);
      }
      if (!seenSeq) for (const j of this.jobs.values()) if (j.face.kind === e.kind && Object.entries(j.input).every(([k, v]) => canonical(e.input[k] ?? null) === canonical(v ?? null))) void j.ask();
    }
    if (e.is === "reload") this.stale = true;
    if (e.is === "health") {
      for (const p of this.#parts.values()) p.board = { ...p.board, store: e.store, lms: e.lms };
      if (e.store === "restored") this.#noteRestore([], true);
    }
    if (e.is === "rows") {
      let books = false;
      this.#brought(e.put.map(objectOf), e.seq);
      for (const r of e.put) {
        const id = rowId(r);
        if (e.seq > 0 && e.seq < (this.#rowSeq.get(id) ?? -1)) continue;
        if (e.seq > 0) this.#rowSeq.set(id, e.seq);
        this.#parts.get(at)?.rows.set(id, r);
        if (r.part === "effect") {
          const prev = this.effects.get(r.key);
          if (prev && r.state !== prev.state && (e.seq === 0 || e.seq > (this.#effectSeq.get(r.key) ?? -1))) {
            const fromRow = lineOfRow(r);
            if (prev.job) fromRow.job = prev.job;
            this.effects.set(r.key, fromRow);
            if (e.seq > 0) this.#effectSeq.set(r.key, e.seq);
            this.#told.set(r.key, this.clock());
          }
          this.#stands(r.key);
        }
        if (r.part === "book" && !this.#books.has(r.about)) books = true;
        this.#gone.delete(id);
        const object = objectOf(r), own = this.owns.get(object);
        if (own?.how === "kept" && own.state !== "ungraded") this.owns.delete(object);
      }
      for (const g of e.gone) {
        const p = this.#parts.get(at), row = p?.rows.get(rowId(g));
        if (g.part === "effect" && (e.seq === 0 || e.seq >= (this.#effectSeq.get(g.key) ?? -1))) {
          this.effects.delete(g.key);
          this.#effectSeq.delete(g.key);
        }
        if (!p || !row) continue;
        if (this.owns.has(objectOf(row))) this.#gone.add(rowId(g)); else p.rows.delete(rowId(g));
      }
      const told = this.#parts.get(at);
      if (told) {
        told.board = { ...told.board, seq: Math.max(told.board.seq, e.seq) };
        if (books) void this.#lay(at, { ...told.board, rows: [...told.rows.values()] });
      }
      this.#pupils = null;
      if (at === this.part) this.#checkFront();
    }
    this.#compared();
    if (["rows", "effect"].includes(e.is)) for (const j of this.jobs.values()) j.cutSettles();
    if (["rows", "beside", "effect"].includes(e.is)) this.keepBoard();
    this.#touch();
  }

  /** The effect of a save stands in the store: so it is saved, also when the line broke before he could be told. */
  #stands(effect: string): void {
    for (const s of this.said.values()) if (effectKey(s.press.tap) === effect && s.how !== "kept" && s.how !== "question") { s.how = "kept"; delete s.answer; this.#toJobs(s); }
  }
  #toJobs(s: Said, how: Said["how"] | "aside" = s.how): void { for (const j of this.jobs.values()) j.answered(s.press.tap, how, s.answer); }
  /** Draws once a second while a number runs down, and not a moment longer. */
  #tick(): void {
    if (this.#ticking !== undefined || ![...this.effects.values()].some((l) => this.cancelLeft(l) > 0)) return;
    this.#ticking = setInterval(() => { if (![...this.effects.values()].some((l) => this.cancelLeft(l) > 0)) { clearInterval(this.#ticking); this.#ticking = undefined; } this.#touch(); }, 1000);
  }
  cancelLeft(l: EffectLine): number { return Math.max(0, l.cancel_s - Math.floor((this.clock() - (this.#told.get(l.effect) ?? this.clock())) / 1000)); }
  #compared(): void { const now = this.board?.store === "restored"; if (now && !this.#comparedSince) this.#comparedSince = this.clock(); if (!now) this.#comparedSince = 0; }
  /** What the service has put aside and what it found that the store does not know: both wait for a look of his. */
  get aside(): AsideTap[] { return this.board?.aside ?? []; }
  get strays(): Board["strays"] { return this.board?.strays ?? []; }
  /** Restores he has not looked at. His look counts from the moment the store has kept it. */
  get restores(): Board["restores"] { const seen = [...this.said.values()].flatMap((s) => (s.press.do === "see_restore" && s.how === "kept" ? [s.press.restore] : [])); return (this.board?.restores ?? []).filter((r) => !seen.includes(r.key)); }
  get stopped(): Board["rules_stopped"] { return this.board?.rules_stopped ?? []; }
  /** So many things wait for a look of his that have no plate. */
  get toLookAt(): number { return this.aside.length + this.strays.length + this.restores.length + this.stopped.length; }
  get hasClassTools(): boolean { return this.faces.some((f) => f.of === "class" || f.of === "both"); }
  /** How far a kind is opened; a kind without a line is locked. */
  gateOf(kind: string): Board["gates"][number] { return (this.board?.gates ?? []).find((g) => g.kind === kind) ?? { kind: kind as EffectKind, revision: "", state: "locked", subject: "", confirmed: 0 }; }
  /**
   * What is known of the effects of one tool for one pupil or for the class, the one that matters most at the end: what is still open, then what
   * was told while this page is open, then what only a row says. What he has read, took back or replaced is gone.
   */
  linesOf(face: Face, subject: string, input: Input): EffectLine[] {
    const rows = [...this.#parts.values()].flatMap((p) => [...p.rows.values()]).filter((r) => r.part === "effect" && !this.effects.has(r.key))
      .map(lineOfRow);
    const rank = (l: EffectLine): number => (["queued", "waiting", "sending", "uncertain"].includes(l.state) ? 3 : this.effects.has(l.effect) ? 2 : l.state === "confirmed" ? 1 : 0);
    const asked = input["effect"];
    return [...rows, ...(this.board?.effects ?? []).filter((l) => !this.effects.has(l.effect)), ...this.effects.values()]
      .filter((l) => (subject === this.classSubject ? /^(class|teacher):/.test(l.subject) : l.subject === subject) && (l.job ? l.job === face.kind : (face.effects ?? []).includes(l.kind)) && l.state !== "replaced" && !this.#read.has(l.effect)
        && (typeof asked === "string" ? l.effect === asked : typeof input["day"] !== "string" || !effectDayCounts(l) || l.day === input["day"]) && (face.mine?.(l, input) ?? true))
      .sort((a, b) => rank(a) - rank(b));
  }
  /** One effect by its key: as it was told while this page is open, or as its row on the board says when it ended before that. */
  lineAt(effect: string): EffectLine | undefined {
    const told = this.effects.get(effect) ?? this.board?.effects.find((l) => l.effect === effect);
    if (told) return told;
    for (const p of this.#parts.values()) { const r = p.rows.get(`effect:${effect}`); if (r) return lineOfRow(r); }
    return undefined;
  }
  /** When this effect was last heard of, as he reads a clock. */
  toldAt(effect: string): string { const at = this.#told.get(effect); return at === undefined ? "" : this.clockAt(new Date(at).toISOString()); }

  // ---- What he leaves out (R12 of jobs.md) ---------------------------------------------------------------------

  /** His press counts at once; the board says it with the next change beside the rows. */
  readonly #left = new Map<string, { inForce: boolean; tap: string }>();
  isLeft(what: LeftKind, object: string): boolean {
    const k = leftKey(what, object), own = this.#left.get(k), how = own && this.said.get(own.tap)?.how;
    if (own && how !== "refused" && how !== "question") return own.inForce;
    return (this.board?.left_out ?? []).some((x) => x.what === what && x.object === object && x.in_force === 1);
  }
  leave(what: LeftKind, object: string, student: string, inForce: boolean): void {
    if (this.keptSays()) return;
    this.#left.set(leftKey(what, object), { inForce, tap: this.say({ do: "leave_out", what, object, ...(student ? { student } : {}), on: this.board?.day ?? "", in_force: inForce }) });
    this.#touch();
  }
  /** `sent` false: he has just said it, or taken it back, and the store has not kept that yet. */
  leftOf(student: string): { what: LeftKind; object: string; day: string; back: boolean; sent: boolean }[] {
    const own = [...this.#left.values()].flatMap((x) => { const s = this.said.get(x.tap); return s && (s.how === "waiting" || s.how === "asking") && s.press.do === "leave_out" && s.press.student === student ? [{ what: s.press.what, object: s.press.object, day: s.press.on, back: !x.inForce, sent: false }] : []; });
    return [...own, ...(this.board?.left_out ?? []).filter((x) => x.student === student && this.isLeft(x.what, x.object) && !own.some((o) => o.what === x.what && o.object === x.object)).map((x) => ({ what: x.what, object: x.object, day: x.on_day, back: false, sent: true }))];
  }
  /** Whom a tool of the whole class is about, on this page. */
  readonly classSubject = "class";

  // ---- What stands on every bench ---------------------------------------------------------------------------------

  /** Whose reason for not being here is asked just now. */
  asksWhy = "";
  askWhy(pupil: string): void { this.asksWhy = pupil; this.#touch(); }
  /** By pupil, his own last word of this day, until a row comes that knows of it. */
  readonly #absent = new Map<string, { day: string; reason: string; here: boolean; tap: string; before: string; after: string; seq: number }>();
  #recordOf(pupil: string): BoardRow | undefined { const id = `record:${recordKey(pupil, this.board?.day ?? "")}`; for (const p of this.#parts.values()) { const r = p.rows.get(id); if (r) return r; } return undefined; }
  /** Who is not here stands in the record of the day, so every page knows it. `reason`: one of the three, or the words that somebody wrote. */
  absenceOf(pupil: string): { reason: string; how: "waiting" | "asking" | "kept" } | null {
    const day = this.board?.day ?? "", raw = this.#absent.get(pupil), x = raw?.day === day ? raw : undefined, how = (x && this.said.get(x.tap)?.how) ?? "kept", row = this.#recordOf(pupil);
    if (x) {
      if (how === "waiting" || how === "asking") return x.here ? null : { reason: x.reason, how };
      if (how === "kept") {
        const rowSeq = row ? (this.#rowSeq.get(rowId(row)) ?? 0) : 0;
        const known = row !== undefined && (x.seq > 0 && rowSeq > x.seq ? true : x.after !== "" ? row.revision === x.after : row.revision !== x.before);
        if (!known) return x.here ? null : { reason: x.reason, how };
      }
    }
    return row?.kind === "N" ? { reason: row.text, how: "kept" } : null;
  }
  notHere(p: Pupil, reason: (typeof ABSENT)[number]): void {
    if (this.keptSays()) return;
    const day = this.board?.day ?? "", homework = p.rest.find((r) => r.part === "homework" && r.day !== "" && r.day <= day)?.key ?? "";
    const replacedSaw: Record<string, string> = {};
    if (homework) {
      const toReplace = this.outbox.waiting.filter((w) => w.do === "check_homework" && w.homework === homework && this.outbox.canCancel(w.tap) && !(this.why?.required && this.why.tap === w.tap));
      for (const w of toReplace) {
        if (w.saw[`homework:${homework}`] !== undefined) replacedSaw[`homework:${homework}`] = w.saw[`homework:${homework}`]!;
        this.dropWhy(w.tap);
        this.outbox.cancel(w.tap);
        this.said.delete(w.tap);
        for (const j of this.jobs.values()) j.discardHold(w.tap);
      }
    }
    this.asksWhy = ""; this.present = p.key;
    this.#absent.set(p.key, { day, reason, here: false, before: this.#recordOf(p.key)?.revision ?? "", after: "", seq: 0, tap: this.say({ do: "not_here", student: p.key, day, here: false, reason, ...(homework ? { homework } : {}), ...(Object.keys(replacedSaw).length > 0 ? { saw: replacedSaw } : {}) }) });
    this.#touch();
  }
  here(p: Pupil): void {
    if (this.keptSays()) return;
    // The homework that he excused with it, also when that press is still on its way.
    const day = this.board?.day ?? "", raw = this.#absent.get(p.key), x = raw?.day === day ? raw : undefined, own = x && this.said.get(x.tap), waits = own?.how === "waiting" && own.press.do === "not_here" ? own.press.homework : undefined, homework = waits ?? p.excused;
    this.#absent.set(p.key, { day, reason: "", here: true, before: this.#recordOf(p.key)?.revision ?? "", after: "", seq: 0, tap: this.say({ do: "not_here", student: p.key, day, here: true, ...(homework ? { homework } : {}) }) });
    this.#touch();
  }
  /** What he writes for next time, by pupil; it stays while he looks at another one. */
  /** Words begun on the way, by pupil ("" for nobody): every tool of this page writes on the same slip of a pupil, and no new version throws them away. */
  readonly begun = new Map<string, { text: string; way: "spoken" | "typed" }>();
  readonly #slips = new Map<string, { open: boolean; text: string; due: string; until: string; editing: string }>();
  /** Reminder slips sent and not yet kept: restored into `#slips` if refused or questioned. */
  readonly #sendingSlips = new Map<string, { student: string; text: string; due: string; until: string; editing: string }>();
  slipOf(p: Pupil | null): { open: boolean; text: string; due: string; until: string; editing: string } { return this.#slips.get(p?.key ?? "") ?? { open: false, text: "", due: "", until: "", editing: "" }; }
  slip(p: Pupil | null, x: Partial<{ open: boolean; text: string; due: string; until: string; editing: string }>): void {
    const k = p?.key ?? "", now = this.slipOf(p);
    const keepDue = x.open && now.text && x.editing === undefined;
    this.#slips.set(k, { ...now, ...x, due: keepDue ? now.due : x.due ?? now.due, until: keepDue ? now.until : x.until ?? now.until });
    this.#touch();
  }
  remind(p: Pupil | null, kind: "follow_up" | "parent_notice"): void {
    const k = p?.key ?? "", s = this.slipOf(p), text = s.text.trim();
    if (text === "" || bytesIn(text) > BYTES.reminder || this.keptSays()) return;
    this.#slips.delete(k);
    const tap = newKey("t");
    this.#sendingSlips.set(tap, { student: k, text: s.text, due: s.due, until: s.until, editing: s.editing });
    const body: Record<string, unknown> = {
      do: "remind",
      ...(p ? { student: p.key } : {}),
      ...(s.editing ? { reminder: s.editing } : {}),
      text,
      kind,
      due: s.due,
      ...(s.until ? { until_on: s.until } : {}),
    };
    const saw = s.editing ? { [`reminder:${s.editing}`]: this.revisionOf(`reminder:${s.editing}`) } : {};
    this.give({ saw, ...body, tap, at: this.now(), device: this.kind } as unknown as Press);
    this.#touch();
  }
  reminded(key: string): void { this.say({ do: "reminded", reminder: key }); }
  /** How far his "Done" is; "" when he has not pressed it, or somebody has said no. */
  remindedAs(key: string): "" | "waiting" | "kept" { const s = [...this.said.values()].findLast((x) => x.press.do === "reminded" && x.press.reminder === key); return !s || s.how === "refused" || s.how === "question" ? "" : s.how === "kept" ? "kept" : "waiting"; }
  /** Slips of his that no row has brought yet. */
  keptSlips(p: Pupil | null): { key: string; text: string; kind: string; day: string; until: string }[] {
    const k = p?.key ?? "";
    return [...this.said.values()].flatMap((s) => (s.press.do === "remind" && (s.press.student ?? "") === k && ["waiting", "asking"].includes(s.how)
      ? [{ key: s.press.reminder ?? reminderKey(s.press.tap), text: s.press.text, kind: s.press.kind, day: s.press.due, until: s.press.until_on ?? "" }]
      : []));
  }
  /** As of when the results of this pupil stand, and why not newer. */
  resultsOf(pupil: string): (Omit<ResultsRow, "code" | "differs"> & { code: string; differs: NonNullable<ResultsRow["differs"]> }) | null { const x = this.board?.results.find((r) => r.student === pupil); return x ? { ...x, code: x.code ?? "", differs: x.differs ?? [] } : null; }

  readLine(effect: string): void { this.#read.add(effect); }
  hasRead(effect: string): boolean { return this.#read.has(effect); }
  /** In words, when he is cut off: what is missing, and only what this device really holds is called kept. "" when all is well. */
  away(): string {
    const store = this.board?.store, why = !this.outbox.line ? "line_away" : store === "away" ? "store_silent" : store === "restored" ? "store_restored" : "", n = this.outbox.held;
    // After a minute it is no longer the comparing that takes so long: the other process is not there (contract R52).
    const waits = why === "store_restored" && this.clock() - this.#comparedSince > 60_000 ? this.word("waits_for_runner", { at: this.clockAt(new Date(this.#comparedSince).toISOString()) }) : "";
    return why && [this.word(why), waits, n > 0 ? this.word("kept_here_n", { n }) : this.outbox.waiting.length > 0 ? this.word("only_while_open") : ""].filter(Boolean).join(" ");
  }
  get board(): Board | null { return this.#parts.get(this.part)?.board ?? null; }
  /** The pupils of the lesson part, each with the whole way of the book. */
  pupils(): Pupil[] {
    const p = this.#parts.get(this.part);
    const x = this.#holes;
    return (this.#pupils ??= p ? pupilsOf(p.board, x ? new Map(p.rows).set(rowId(x.row), x.row) : p.rows, x ? new Map(this.#books).set(x.row.about, x.units) : this.#books, this.owns, { other: this.word("other_work") }) : []);
  }
  /** The rows of both lesson parts as they stand now, each once: a tool of the class asks what its pupils have in common. */
  rows(): BoardRow[] { return [...new Map([...this.#parts.values()].flatMap((p) => [...p.rows])).values()]; }
  /** The one pupil a narrow page shows, or he has gone to. Never silently falls back when the pupil in front left from outside. */
  pupil(): Pupil | null {
    const all = this.pupils();
    if (this.#frontGone) return null;
    if (this.at.pupil) return all.find((p) => p.key === this.at.pupil) ?? null;
    if (this.present) return all.find((p) => p.key === this.present) ?? null;
    if (this.#front) return all.find((p) => p.key === this.#front) ?? null;
    const first = all[0] ?? null;
    if (first) this.#front = first.key;
    return first;
  }
  held(): ReturnType<typeof findHeld> { return this.hand ? findHeld(this.pupils(), this.hand) : null; }
  /** The plate of all that is from before his time, when that is in his hand. */
  heldBefore(): Pupil | null { return this.hand.startsWith(`${BEFORE}:`) ? this.pupils().find((p) => this.hand === `${BEFORE}:${p.key}`) ?? null : null; }
  keys(): VerdictKey[] { return this.heldBefore() ? keysForAll() : verdictKeys(this.held()?.held ?? null); }
  word(code: string, fill: Line["fill"] = {}): string {
    const resolved = fill["n"] !== 1 ? code : code === "sheets_n" ? "sheet_1" : code === "print_n_sheets" ? "print_1_sheet" : code;
    return wordOf(resolved, this.settings.language).replace(/\{(\w+)\}/g, (_, k: string) => String(fill[k] ?? ""));
  }
  age(days: number): string { return days === 0 ? this.word("today") : days === 1 ? this.word("day_1") : this.word("days_n", { n: days }); }

  // ---- Going in and out ------------------------------------------------------------------------------------

  #move(at: Partial<Place>, part = this.part): void {
    const dropped = this.why?.required ? this.cancelWhy("no_reason") : null;
    this.because();
    this.part = part; this.#pupils = null;
    this.at = { pupil: "", unit: "", section: "", ...at };
    if (this.at.pupil) this.present = this.at.pupil;
    if (this.#holes && (this.#holes.pupil !== this.at.pupil || this.#holes.unit !== this.at.unit)) this.#holes = null;
    this.#frontGone = false;
    this.#front = this.at.pupil || this.present || this.pupils()[0]?.key || "";
    this.hand = ""; this.digits = ""; this.line = dropped; this.paperFirst = ""; this.scene++;
    // What he settled lay flat in its place, so that nothing slid under his finger. Now that all moves, it may go.
    for (const id of this.#gone) for (const p of this.#parts.values()) { const r = p.rows.get(id); if (r && this.owns.get(objectOf(r))?.how === "kept") { this.owns.delete(objectOf(r)); p.rows.delete(id); this.#gone.delete(id); } }
    this.#touch();
  }
  goPart(part: 1 | 2): void { if (part !== this.part || this.at.pupil || this.#frontGone) this.#move({}, part); if (this.present && !this.pupils().some((p) => p.key === this.present)) this.present = ""; this.#front = this.at.pupil || this.present || this.pupils()[0]?.key || ""; }
  goPupil(pupil: string): void { this.#move({ pupil }); void this.read(pupil); }
  goUnit(pupil: string, unit: string): void { this.#move({ pupil, unit }); }
  /** Opens a unit of a finished book on the board with the sections that have no result, and only those: nothing is known there of the others. False when the book cannot be read. */
  async goHoles(pupil: string, edition: string, title: string, unit: string, sections: readonly string[]): Promise<boolean> {
    let all: readonly BookUnit[];
    try { all = await this.transport.book(edition); } catch { return false; }
    const at = all.find((u) => u.key === unit);
    if (!at) return false;
    const up = (u: BookUnit | undefined): BookUnit[] => (u ? [...up(all.find((x) => x.key === u.parent)), u] : []);
    const row: BoardRow = { part: "book", student: pupil, key: `${pupil}|${edition}`, revision: "", about: edition, label: title, state: "in_use", kind: "extra", day: "9999-12-31", n: 0, text: "", early: 0, copied: 0, was: "" };
    const part = this.partOf(pupil);
    if (part === undefined) return false;
    this.#holes = { pupil, unit, row, units: [...up(at), ...all.filter((u) => u.level === "section" && u.parent === unit && sections.includes(u.key))] };
    this.#move({ pupil, unit }, part);
    return true;
  }
  /** The lesson part that the pupil sits in; undefined when he is in none of today. */
  partOf(pupil: string): 1 | 2 | undefined { return ([this.part, 1, 2] as const).find((n) => [...(this.#parts.get(n)?.rows.values() ?? [])].some((r) => r.part === "pupil" && r.student === pupil)); }
  goSection(pupil: string, unit: string, section: string): void { this.#move({ pupil, unit, section }); }
  nextPupil(by: 1 | -1 = 1): void { const all = this.pupils(), i = all.findIndex((p) => p.key === this.pupil()?.key); if (all.length) this.goPupil(all[(i + by + all.length) % all.length]!.key); }
  /** One press goes one level out. */
  out(): void {
    if (this.sheet) { this.#leave(null); this.sheet = null; this.#touch(); return; }
    if (this.at.section) this.#move({ pupil: this.at.pupil, unit: this.at.unit });
    else if (this.at.unit) this.#move({ pupil: this.at.pupil });
    else if (this.at.pupil) this.#move({});
  }
  /** The place as part of the address, so that PC and phone open the same with the same line. */
  address(): string { return [this.part, this.at.pupil, this.at.unit, this.at.section].filter(Boolean).map((x) => encodeURIComponent(String(x))).join("/"); }
  goTo(address: string): void {
    const [part = "", pupil = "", unit = "", section = ""] = address.replace(/^#?\/?/, "").split("/").map((x) => { try { return decodeURIComponent(x); } catch { return ""; } });
    this.#move({ pupil, unit, section }, part === "2" ? 2 : 1);
  }

  // ---- The hand -----------------------------------------------------------------------------------------------

  take(object: string): void {
    if (this.keptSays()) return;
    this.because();
    const again = this.hand === object;
    this.hand = again ? "" : object; this.paperFirst = ""; this.digits = ""; this.line = null;
    const p = this.held()?.pupil ?? this.heldBefore();
    if (p) { this.present = p.key; this.#front = p.key; this.#frontGone = false; }
    this.#touch();
  }
  drop(): boolean { if (!this.hand && !this.digits) return false; this.hand = ""; this.digits = ""; this.line = null; this.#touch(); return true; }

  /** A digit of an item number. The plate is taken at once; a second digit within a moment makes it a longer number. */
  type(digit: string): void {
    if (this.keptSays()) return;
    const p = this.pupil(), now = this.clock();
    if (!p) return;
    this.because();
    const before = now - this.#typedAt < ONE_NUMBER_MS ? this.digits : "";
    this.#typedAt = now;
    this.digits = (before + digit).slice(-3).replace(/^0+/, "");
    const found = this.digits ? itemsNumbered(p, Number(this.digits), this.at.unit || undefined) : [];
    // The same number once more, after the moment is over: the next plate that bears it.
    const i = found.findIndex((f) => f.item.object === this.hand), next = found[(i + 1) % Math.max(1, found.length)];
    this.present = p.key;
    this.hand = next?.item.object ?? "";
    this.line = next ? null : { word: "no_such_item", fill: { n: this.digits } };
    if (next && this.at.unit !== BEFORE && (this.at.unit || this.at.section) && (next.unit.key !== this.at.unit || (this.at.section && next.section.key !== this.at.section))) {
      this.at = { pupil: p.key, unit: next.unit.key, section: "" }; this.scene++;
    }
    this.#touch();
  }

  // ---- What he saw (contract R23) ---------------------------------------------------------------------------

  #brought(objects: readonly string[], seq: number): void { for (const o of objects) if ((this.#seen.get(o)?.seq ?? Infinity) <= seq) this.#seen.delete(o); }
  /** The answer to a press has shown him what stands there now. */
  sawNow(now: readonly { object: string; revision: string }[]): void { this.#saw(now.map((n) => [n.object, n.revision])); }
  #saw(revisions: readonly (readonly [object: string, revision: string])[], seq = 0): void { for (const [o, revision] of revisions) this.#seen.set(o, { revision, seq }); }
  /**
   * The revision of an object as it stands on this page, "" for one that is not there. Nothing here means "I do not know": where he was
   * shown nothing he saw nothing, and when there is something after all he is asked with both texts before him. While a press of his own is
   * on its way this is still what stood there before it: the outbox and the service give the later one what the earlier one left.
   */
  revisionOf(object: string): string {
    const seen = this.#seen.get(object);
    if (seen) return seen.revision;
    const row = rowOf(object);
    for (const p of this.#parts.values()) {
      const r = p.rows.get(row);
      if (r) return r.revision;
      for (const [o, revision] of besides(p.board)) if (o === object) return revision;
    }
    return "";
  }
  /** His key in the store. No message names him, but each pupil's time in a class does. */
  #teacher(): string { for (const p of this.#parts.values()) for (const r of p.rows.values()) if (r.part === "class") return r.about; return ""; }
  /** With all that it writes over: whoever makes a press need not know what that is, and cannot forget it. */
  whole(p: Press): Press { return this.#whole(p); }
  /** Chains `saw` through recent presses kept by this desk, by the rule of `afterKept`; all are of this page, also when it became a phone meanwhile. */
  afterOwnChain(p: Press): Press { return this.#keptChain.length ? afterKept(p, this.#keptChain.map((k) => ({ ...k, press: { ...k.press, device: p.device } }))) : p; }
  /** What his own kept presses made of this revision: his own words never ask him. */
  ownSince(object: string, revision: string): string { return this.afterOwnChain({ device: this.kind, saw: { [object]: revision } } as unknown as Press).saw[object] ?? revision; }
  /** Objects a press speaks of, including `saw`, `writesOver`, and presses without `saw` (such as a lesson step or exam paper). */
  objectsOf(p: Press): string[] {
    const extra = p.do === "keep_step"
      ? [`step:${p.student}|${p.unit}|${p.step}`]
      : p.do === "mark_paper"
        ? p.papers.map((k) => `paper:${k}`)
        : [];
    return [...new Set([...Object.keys(p.saw), ...writesOver(p, this.#teacher()), ...extra])];
  }
  /** Non-verdict presses still waiting in the outbox (excluding one still awaiting a required reason). */
  waitingPresses(): Press[] {
    return this.outbox.waiting.filter((p) => !VERDICT_PRESSES.includes(p.do) && !(this.why?.required && this.why.tap === p.tap));
  }
  /** True when the outbox holds a waiting press speaking of `object` (excluding one still awaiting a required reason). */
  waitingOn(object: string, holdsOnly = true, pressDo?: string, student?: string, /** Taps that do not count. */ but?: ReadonlySet<string>): boolean {
    return this.outbox.waiting.some((p) => {
      if (but?.has(p.tap)) return false;
      if (holdsOnly && !makesHold(p.do)) return false;
      if (this.why?.required && this.why.tap === p.tap) return false;
      if (!this.objectsOf(p).includes(object)) return false;
      if (pressDo !== undefined && isJudgement(pressDo) && isJudgement(p.do) && p.do === pressDo) {
        return pressSubject(p.do, object, studentOf(p as unknown as Record<string, unknown>)) === pressSubject(pressDo, object, student);
      }
      return true;
    });
  }
  /** Flushes all judgement presses sitting in their 6-second take-back moment. */
  flushMoments(keepalive = false): void { this.outbox.releaseAllMoments(keepalive); }
  /** Flushes moment-held presses of other tools that share an object with `job`. */
  flushMomentsFor(job: OpenJob, objects: readonly string[]): void {
    if (objects.length === 0) return;
    const set = new Set(objects);
    for (const other of this.jobs.values()) {
      if (other.id === job.id) continue;
      for (const m of other.momentObjects()) {
        if (!job.ownsTap(m.tap) && m.objects.some((o) => set.has(o))) this.outbox.releaseMoment(m.tap);
      }
    }
  }
  #whole(p: Press): Press {
    const missing = writesOver(p, this.#teacher()).filter((o) => p.saw[o] === undefined);
    return missing.length ? { ...p, saw: { ...p.saw, ...Object.fromEntries(missing.map((o) => [o, this.revisionOf(o)])) } } : p;
  }
  /** Monotonic UTC second per object so two presses on one object never share the same second. */
  nowFor(objects: readonly string[], at?: string): string {
    let sec = Math.floor(this.clock() / 1000);
    if (at) { const parsed = Math.floor(Date.parse(at) / 1000); if (Number.isFinite(parsed) && parsed > sec) sec = parsed; }
    for (const o of objects) {
      const prev = this.#lastAt.get(o);
      if (prev !== undefined && sec <= prev) sec = prev + 1;
    }
    for (const o of objects) this.#lastAt.set(o, sec);
    return new Date(sec * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  }
  #stamp(p: Press): Press {
    const whole = this.#whole(p), objs = this.objectsOf(whole);
    return objs.length ? { ...whole, at: this.nowFor(objs, whole.at) } : whole;
  }
  /** The one way out of this page. */
  #out(p: Press, ask?: Why, file?: Blob, moment = false): void {
    this.because();
    const required = ask?.is === "correction" && !hasCorrection(p);
    if (required && this.why?.required) {
      this.line = { word: "reason_open_first" };
      this.#answered(p, { is: "refused", tap: p.tap, code: "reason_open_first" });
      return;
    }
    const holds = ask !== undefined && OFFLINE.has(p.do) && !this.why?.required;
    if (holds) {
      this.why = { ...ask, tap: p.tap, ...(required ? { required: true } : {}) };
      if (!required) this.#whyTimer = setTimeout(() => this.because(), WHY_MS);
    }
    if (file) this.outbox.carry(p, file);
    if (holds && required) {
      const owner = [...this.jobs.values()].find((j) => j.ownsTap(p.tap));
      this.outbox.keepLater(p.tap, owner?.face.kind ?? "");
    }
    if (moment) this.outbox.holdMoment(p.tap);
    this.outbox.add(this.#whole(p), holds);
  }
  /** Drops an open non-required reason slip for `tap` without releasing the press (used when replacing it). */
  dropWhy(tap: string): void {
    if (this.why && this.why.tap === tap && !this.why.required) {
      this.why = null;
      clearTimeout(this.#whyTimer);
    }
  }
  /** What he is asked just now; a reason slip waits 5s, a required correction slip waits until answered or cancelled. */
  why: (Why & { tap: string }) | null = null;
  #whyTimer: ReturnType<typeof setTimeout> | undefined;
  because(code = ""): void {
    const w = this.why;
    if (!w || (w.required && code === "")) return;
    this.why = null; clearTimeout(this.#whyTimer);
    for (const j of this.jobs.values()) if (j.stopped === "reason_open_first") j.stopped = "";
    if (this.line?.word === "reason_open_first") this.line = null;
    const said = this.said.get(w.tap);
    if (said) said.press = withWhy(said.press, w.is, code);
    for (const u of this.undo) if (u.own.tap === w.tap) u.press = withWhy(u.press, w.is, code);
    // A slip teaches nothing, and what lay there before is as it was (see `Own.slip`).
    if (code === "typo") for (const [k, o] of this.owns) if (o.tap === w.tap) this.owns.set(k, { ...o, slip: true });
    this.outbox.release(w.tap, (p) => withWhy(p, w.is, code));
    this.#touch();
  }
  /** Updates a press still waiting for a required reason (and its slip words) without keeping or sending it. */
  updateWhyPress(tap: string, next: Record<string, unknown>, ask: Partial<Why>): void {
    if (!this.why || this.why.tap !== tap) return;
    const said = this.said.get(tap);
    if (!said) return;
    const updated = { ...said.press, ...next, tap: said.press.tap, at: said.press.at, device: said.press.device, saw: said.press.saw } as Press;
    said.press = updated;
    const i = this.outbox.waiting.findIndex((p) => p.tap === tap);
    if (i >= 0) this.outbox.waiting[i] = updated;
    this.why = { ...this.why, ...ask };
    this.#touch();
  }
  /** Takes back a press that is still waiting for a required correction reason. */
  cancelWhy(reason: "cancel" | "no_reason" = "cancel"): Line | null {
    const w = this.why;
    if (!w) return null;
    this.why = null; clearTimeout(this.#whyTimer);
    this.outbox.cancel(w.tap);
    this.said.delete(w.tap);
    let owner: OpenJob | undefined;
    for (const j of this.jobs.values()) {
      if (j.ownsTap(w.tap)) { owner = j; j.cancelled(w.tap, reason); }
    }
    const line: Line | null = reason === "no_reason"
      ? (owner ? { word: "not_kept_no_reason_tool", fill: { tool: this.word(owner.face.kind) } } : { word: "not_kept_no_reason" })
      : null;
    if (line) this.line = line;
    this.#touch();
    return line;
  }
  /** On this day he wants no question for a reason; the next one asks again. It lies with his settings, so every page of his knows it. */
  get noReasons(): boolean { const day = this.settings.no_reasons_on; return day !== "" && day === this.board?.day; }
  reasons(on: boolean): void { if (this.why?.is === "reason") this.because(); this.change({ no_reasons_on: on ? "" : this.board?.day ?? "" }); }

  // ---- What a rule proposes (R5, R89 of jobs.md) --------------------------------------------------------------

  /** The object he has judged on paper before he looked here. */
  paperFirst = "";
  /** What is proposed for an object, unless the rule is stopped. Two rules may speak of one pupil, so who asks for a pupil names his rule (Q7 of loop.md). `blind`: it is hidden, and he has not said that he was first on paper. */
  offerFor(object: string, rule?: ProposingRule): Offer | null {
    const x = (this.board?.proposals ?? []).find((p) => p.object === object && (rule === undefined || p.rule.split("@")[0] === rule) && !this.stopped.some((s) => s.rule === p.rule || s.rule === p.rule.split("@")[0]));
    return x ? { rule: x.rule, value: x.value, reason: x.reason, blind: x.hidden && this.paperFirst !== object } : null;
  }
  /** For the plate in his hand, while no verdict of his ends it: `done` is the only word that is ever lit. */
  offer(): (Offer & { verdict: Verdict }) | null {
    const h = this.held()?.held, o = h && !(standsBy(h.own) || isFinished(h.state as Verdict)) ? this.offerFor(h.object) : null, verdict = o?.value["verdict"];
    return h && o && typeof verdict === "string" && !whyOff(h, verdict as Verdict) ? { ...o, verdict: verdict as Verdict } : null;
  }
  offerText(o: Offer): string { return o.reason && wordKnown(o.reason) ? this.word(o.reason) : o.reason; }
  onPaperFirst(): void { this.paperFirst = this.paperFirst === this.hand ? "" : this.hand; this.#touch(); }

  now(): string { return new Date(this.clock()).toISOString().replace(/\.\d+Z$/, "Z"); }
  #moment(): Moment { return { revisionOf: (o) => this.revisionOf(o), day: this.board?.day ?? "", now: this.now(), device: this.kind, readAt: this.board?.read_at ?? "" }; }

  /** The second press of a verdict. */
  press(key: VerdictKey): void {
    if (this.keptSays()) return;
    const h = this.held(), all = this.heldBefore();
    if (all) {
      if (key.off || key.does.is !== "verdict") this.line = { word: key.off ?? "one_by_one" }; else this.#settleBefore(all, key.does.verdict);
      this.#touch(); return;
    }
    if (!h) { this.line = { word: "hand_empty" }; this.#touch(); return; }
    this.present = h.pupil.key;
    if (key.off) { this.line = { word: key.off }; this.#touch(); return; }
    if (key.does.is === "mark") { this.#markOne(h.pupil, h.held as Item, key.does.mark); return; }
    if (whyOff(h.held, key.does.verdict)) return;
    const { verdict } = key.does, offer = this.offer(), was = h.held.state, first = this.paperFirst === h.held.object, p = judge(h.held, h.section, verdict, this.#moment(), { offer, onPaperFirst: first });
    const corrected = "decided" in p && p.decided.supersedes !== undefined && isFinished(was as Verdict);
    this.#send(p, corrected ? { is: "correction", was, now: verdict } : offer && offer.verdict !== verdict && !this.noReasons ? { is: "reason", was: offer.verdict, now: verdict } : undefined);
    this.hand = ""; this.paperFirst = "";
    // What was hidden is shown after his press.
    this.line = offer?.blind ? { word: "rule_said", fill: { what: this.word(offer.verdict), reason: this.offerText(offer) } } : null;
    this.#touch();
  }
  #settleBefore(p: Pupil, verdict: Parameters<typeof judge>[2]): void {
    const made = judgeBefore(p, verdict, this.#moment()).map((x) => ({ ...x, press: this.#stamp(x.press) })), all: Undo[] = [];
    this.present = p.key; this.hand = ""; this.line = null;
    // Laid on together: the board is worked out once, not once for each of them.
    for (const x of made) { const u = this.#layOn(x.press, false); if (u) all.push({ ...u, h: x.h, section: x.section }); }
    this.#pupils = null;
    if (all[0]) this.undo.push({ ...all[0], object: `${BEFORE}:${p.key}`, all });
    for (const x of made) this.#out(x.press);
  }
  #markOne(pupil: Pupil, item: Item, mark: Mark): void {
    this.marks.set(item.object, mark);
    const all = unmarkedBeside(pupil, item), left = all.filter((i) => !this.marks.has(i.object));
    this.hand = "";
    if (left.length) this.line = { word: "marked_n", fill: { n: all.length - left.length, of: all.length } };
    else { const slip = all.some((i) => this.owns.get(i.object)?.mark), p = markAll(all, this.marks, this.#moment(), slip ? "typo" : undefined); for (const i of all) this.marks.delete(i.object); this.line = null; this.#send(p); }
    this.#touch();
  }

  /**
   * A press that lies on no plate. Its end is told in words (`said`), wherever he is then; only `kept` may be shown as
   * saved or sent.
   */
  give(given: Press, ask?: Why, /** The bytes of a `keep_photo`. */ file?: Blob, options?: { moment?: boolean }): void {
    if (this.keptSays()) return;
    const p = this.#stamp(given);
    const required = ask?.is === "correction" && !hasCorrection(p);
    if (required && this.why?.required) {
      this.line = { word: "reason_open_first" };
      this.#answered(p, { is: "refused", tap: p.tap, code: "reason_open_first" });
      return;
    }
    if (isApproval(p.do)) this.flushMoments();
    if (this.outbox.duplicateOf(p)) { this.#touch(); return; }
    this.said.set(p.tap, { press: p, how: "waiting" });
    for (const [tap, s] of this.said) if (this.said.size > 50 && s.how === "kept" && ![...this.jobs.values()].some((j) => j.tap === tap)) this.said.delete(tap);
    // A press that cannot wait would only find a service that takes none (contract R52).
    if (this.board?.store === "restored" && !OFFLINE.has(p.do)) { void this.#answered(p, { is: "refused", tap: p.tap, code: "store_restored" }); return; }
    this.#out(p, ask, file, options?.moment === true); this.#touch();
  }
  /** What is not settled: refused, asked, or not known yet. The newest speaks. */
  unsettled(): Said[] { return [...this.said.values()].filter((s) => (s.how === "refused" || s.how === "question" || s.how === "asking") && !(s.press.do === "set_day" && s.press.student === undefined && this.showsDays)).reverse(); }
  nameOf(pupil: string): string { for (const p of this.#parts.values()) { const r = p.rows.get(`pupil:${pupil}`); if (r) return r.label; } return this.board?.next?.find((x) => x.student === pupil)?.name ?? this.board?.records_open?.find((x) => x.student === pupil)?.name ?? ""; }
  /** Whose press it was and out of which tool, for a word on it that he reads somewhere else. A press that names no pupil is known by what it speaks of. */
  whoseOf(p: Press): { who: string; tool: string } {
    const x = p as unknown as Record<string, unknown>, rows = [...this.#parts.values()].map((q) => q.rows);
    const who = this.nameOf(String(x["student"] ?? x["subject"] ?? "")) || this.objectsOf(p).map((o) => rows.map((r) => r.get(o.replace(/^attempt_item:/, "item:").replace(/^section_state:/, "section:"))).find(Boolean)?.student ?? "").map((k) => this.nameOf(k)).find(Boolean) || "";
    const job = [...this.jobs.values()].find((j) => j.tap === p.tap);
    return { who, tool: this.word(job?.face.kind ?? (typeof x["kind"] === "string" ? x["kind"] : p.do)) };
  }
  /** An object by the words he knows it by, also when it is on the board of the other lesson part. */
  thingOf(object: string, pupil = ""): string {
    const id = object.replace(/^attempt_item:/, "item:").replace(/^section_state:/, "section:");
    for (const p of this.#parts.values()) { const r = p.rows.get(id); if (r) return [this.nameOf(r.student), r.part === "item" ? this.word("item_n", { n: r.label || r.n }) : r.label].filter(Boolean).join(", "); }
    return this.nameOf(pupil);
  }
  clockAt(utc: string): string { return new Date(utc).toLocaleTimeString(this.settings.language, { hour: "2-digit", minute: "2-digit" }); }
  /** He has read it. Of a press that is not kept nothing stays on the board, or it would stand there as kept once its word is gone. */
  nod(tap: string): void {
    const s = this.said.get(tap);
    if (s && s.how !== "kept") this.#unlay(s.press);
    if (this.said.delete(tap)) this.outbox.dismiss(tap);
    this.#touch();
  }
  async settleAside(tap: string, then: "again" | "let_go"): Promise<void> {
    try {
      const aside = await this.transport.aside(tap, then);
      for (const p of this.#parts.values()) p.board = { ...p.board, aside };
      if (this.toLookAt === 0 && this.sheet?.is === "aside") this.sheet = null;
    } catch (e) { this.line = { word: e instanceof ServiceSaid ? "store_silent" : "line_away" }; this.#leave(null); this.sheet = null; }
    this.#touch();
  }
  /** He has looked at something that went out and that the store does not know. */
  seeStray(x: Board["strays"][number]): void { this.say({ do: "see_stray", stray: x.key }); }
  /** He has looked at what a restore lost. Nothing goes out before it (contract R53). */
  seeRestore(x: Board["restores"][number]): void { this.say({ do: "see_restore", restore: x.key }); }
  startRule(x: Board["rules_stopped"][number]): void { this.say({ do: "start_rule", rule: x.rule }); }
  /** A press that lies on no plate and in no tool; what every press carries is added here. */
  say(p: Record<string, unknown>): string { const tap = newKey("t"); this.give({ saw: {}, ...p, tap, at: this.now(), device: this.kind } as unknown as Press); return tap; }

  #send(given: Press, ask?: Why): void {
    if (this.keptSays()) return;
    const p = this.#stamp(given);
    const required = ask?.is === "correction" && !hasCorrection(p);
    if (required && this.why?.required) { this.line = { word: "reason_open_first" }; this.#touch(); return; }
    const h = this.held(), own = this.#layOn(p); if (own) this.undo.push(h ? { ...own, h: h.held, section: h.section } : own); this.#out(p, ask);
  }
  /** Lays a press over the board, as if the service had said yes. */
  #layOn(p: Press, anew = true): Undo | null {
    if (!VERDICT_PRESSES.includes(p.do)) return null;
    if (anew) this.#pupils = null;
    const slip = "decided" in p && p.decided.correction === "typo" ? { slip: true } : {};
    const put = (object: string, decision: string, state: string, more: Partial<Own> = {}): Undo => {
      const h = findHeld(this.pupils(), object)?.held;
      const own: Own = { tap: p.tap, decision, state, how: "waiting", with: [], before: { state: h?.state ?? "", decision: h?.own && standsBy(h.own) ? h.own.decision : h?.decision ?? "", days: h?.days ?? 0 }, ...slip, ...more };
      return { object, own, press: p };
    };
    const made: Undo[] = [];
    if (p.do === "judge_item") made.push(put(`attempt_item:${p.attempt_item}`, decisionKey(p.tap), p.verdict));
    if (p.do === "judge_section") {
      made.push(put(`section_state:${p.section_state}`, decisionKey(p.tap), p.verdict, { with: p.with_items }));
      p.with_items.forEach((k, i) => made.push(put(`attempt_item:${k}`, `${decisionKey(p.tap)}.${i + 1}`, p.verdict)));
    }
    if (p.do === "mark_answers") for (const a of p.answers) made.push(put(`attempt_item:${a.attempt_item}`, "", a.result === "right" ? "right" : "open", { mark: a.result }));
    for (const m of made) this.owns.set(m.object, m.own);
    return made[0] ?? null;
  }

  /** What one press on [Take back] would undo: the plate in his hand if he judged it here, else his last verdict. */
  undoable(): Undo | null {
    // While a tool is open, Ctrl+Z belongs to the open tool and never touches the board.
    if (this.sheet?.is === "job") return null;
    // One that waits for his answer is settled on its plate, not taken back.
    const free = this.undo.filter((u) => { if (u.all) return u.all.some((x) => { const o = this.owns.get(x.object); return o?.tap !== x.own.tap || standsBy(o); }); const o = this.owns.get(u.object); return o?.tap !== u.own.tap || standsBy(o); });
    return (this.hand ? free.findLast((u) => u.object === this.hand) : free.at(-1)) ?? null;
  }
  takeBack(): void {
    if (this.keptSays()) return;
    this.because();
    if (this.sheet?.is === "job") {
      const { job } = this.sheet;
      // What waits in its six seconds is taken back whole; only what went out needs a press of its own.
      const took = job.takeBack() || (job.face.takeBack?.(job) ?? false);
      if (!took) job.stopped = "nothing_to_take_back";
      else if (job.stopped === "nothing_to_take_back") job.stopped = "";
      this.#touch();
      return;
    }
    // Marks that wait for the others of their test have gone nowhere yet.
    if (this.hand && this.marks.delete(this.hand)) { this.#touch(); return; }
    const u = this.undoable();
    if (!u) return;
    this.undo.splice(this.undo.indexOf(u), 1);
    if (u.all) {
      // Each that stands is taken back; one that was refused, or that he has settled again since, stays as it is.
      const presses = u.all.flatMap((x) => { const o = this.owns.get(x.object) ?? x.own, p = o.tap === x.own.tap && standsBy(o) && x.h && x.section ? takeBack(x.h, x.section, o, this.#moment()) : null; return p ? [this.#stamp(p)] : []; });
      for (const p of presses) this.#layOn(p, false);
      this.#pupils = null; this.hand = ""; this.line = null;
      for (const p of presses) this.#out(p);
      this.#touch(); return;
    }
    const there = findHeld(this.pupils(), u.object), h = there ?? (u.h && u.section ? { held: u.h, section: u.section, pupil: { key: this.present } } : null), now = this.owns.get(u.object);
    if (!h || now?.how === "refused" || now?.how === "question") { this.#touch(); return; }
    this.present = h.pupil.key; this.line = null;
    if (u.own.mark) {
      this.owns.set(u.object, { ...(now ?? u.own), state: "ungraded" });
      this.hand = u.object;
    } else {
      const p = takeBack(h.held, h.section, now ?? u.own, this.#moment());
      if (p) { const stamped = this.#stamp(p); this.#layOn(stamped); this.#out(stamped); }
      this.hand = "";
    }
    this.#touch();
  }

  // ---- Answers -----------------------------------------------------------------------------------------------

  /** Gives back the press that takes its place, when nobody has to be asked. */
  #answered(p: Press, a: PressAnswer): Press | void {
    if (a.is === "kept") {
      this.#saw(Object.entries(a.revisions), a.seq);
      if (Object.keys(a.revisions).length > 0) {
        this.#keptChain.push({ press: p, revisions: a.revisions });
        if (this.#keptChain.length > 64) this.#keptChain.shift();
      }
      if (p.do === "not_here") {
        const x = this.#absent.get(p.student);
        if (x?.tap === p.tap) { x.after = a.revisions[`lesson_record:${recordKey(p.student, p.day)}`] ?? ""; x.seq = a.seq; }
      }
    }
    if (p.do === "remind") {
      const slip = this.#sendingSlips.get(p.tap);
      if (slip) {
        this.#sendingSlips.delete(p.tap);
        if (a.is !== "kept") {
          const now = this.#slips.get(slip.student);
          if (!now || now.text === "") this.#slips.set(slip.student, { open: true, text: slip.text, due: slip.due, until: slip.until, editing: slip.editing });
        }
      }
    }
    const said = this.said.get(p.tap);
    if (said) {
      if (a.is === "aside") {
        said.answer = a;
        this.#toJobs(said, "aside");
        this.#unlay(p);
        if (p.do === "not_here" || p.do === "leave_out") this.line = { word: "put_aside_why" };
        this.said.delete(p.tap);
        this.#touch();
        return;
      }
      said.how = a.is === "kept" ? "kept" : a.is === "question" ? "question" : "refused"; said.answer = a;
      if (this.effects.has(effectKey(p.tap))) this.#stands(effectKey(p.tap));
      this.#toJobs(said);
      this.#touch();
      return;
    }
    // Nothing was changed by it, so the plate stands as it did; the press itself lies with those put aside.
    if (a.is === "aside") {
      for (const [k, o] of this.owns) if (o.tap === p.tap) this.owns.delete(k);
      for (let i = this.undo.length; i-- > 0;) if (!this.undo[i]!.all && this.undo[i]!.own.tap === p.tap) this.undo.splice(i, 1);
      for (const u of this.undo) if (u.all) u.all = u.all.filter((x) => x.own.tap !== p.tap);
      this.#touch();
      return;
    }
    if (a.is === "question" && p.do === "mark_answers") {
      // Nothing that he sees has moved: the revision of the test itself is all that was missing.
      const test = `sitting:${p.sitting}`, moved = a.now.filter((n) => !n.object.startsWith("lesson_decision:") && n.revision !== (p.saw[n.object] ?? ""));
      if (p.saw[test] === "" && moved.length === 1 && moved[0]!.object === test) {
        const again = { ...p, tap: newKey("t"), saw: { ...p.saw, [test]: moved[0]!.revision } };
        this.#saw([[test, moved[0]!.revision]]);
        for (const [object, own] of this.owns) if (own.tap === p.tap) this.owns.set(object, { ...own, tap: again.tap });
        for (const u of this.undo) if (u.own.tap === p.tap) { u.own = { ...u.own, tap: again.tap }; u.press = again; }
        this.outbox.dismiss(p.tap); this.#touch();
        return again;
      }
    }
    if (a.is === "question" && this.#onlyNameMissing(p, a)) return;
    for (const [object, own] of this.owns) {
      if (own.tap !== p.tap) continue;
      if (a.is === "kept") this.owns.set(object, { ...own, how: "kept" });
      else this.owns.set(object, { ...own, how: a.is === "question" ? "question" : "refused", answer: a });
    }
    // A press that was taken back meanwhile, or lies under a newer one, needs no word from him.
    if (a.is !== "kept" && ![...this.owns.values()].some((o) => o.tap === p.tap)) this.outbox.dismiss(p.tap);
    this.#touch();
  }
  /**
   * The board does not say which decision an item stands by. When nothing has changed since he looked, the service's
   * answer supplies that name and there is nothing to ask him.
   */
  #onlyNameMissing(p: Press, a: Extract<PressAnswer, { is: "question" }>): boolean {
    if (a.code !== "judged_since" || (p.do !== "judge_item" && p.do !== "judge_section") || p.decided.supersedes !== undefined) return false;
    const object = p.do === "judge_item" ? `attempt_item:${p.attempt_item}` : `section_state:${p.section_state}`, now = a.now.find((n) => n.object === object);
    if (this.owns.get(object)?.tap !== p.tap || !now || p.saw[object] !== now.revision || !decisionIn(a, object)) return false;
    this.outbox.dismiss(p.tap);
    this.#mine(object, a, p.decided.correction ?? corrects(this.owns.get(object)!.before.state), p);
    return true;
  }
  #mine(object: string, a: Extract<PressAnswer, { is: "question" }>, correction: "typo" | "new_fact" | "changed_mind", from?: Press): void {
    const own = this.owns.get(object);
    if (!own) return;
    this.owns.delete(object); this.#pupils = null;
    const h = findHeld(this.pupils(), object);
    if (!h) return;
    // The question has shown him what stands there now, of each thing that had moved.
    this.#saw(a.now.map((n) => [n.object, n.revision]));
    if (own.mark) { this.#send(markAll([h.held as Item], new Map([[object, own.mark]]), this.#moment(), h.held.state === "ungraded" ? undefined : correction)); return; }
    const by = decisionIn(a, object);
    this.#send(carried(judge(h.held, h.section, own.state as Parameters<typeof judge>[2], this.#moment(), { ...(by ? { supersedes: by, correction } : {}), withItems: own.with }), from));
  }
  /** His answer to the question on a plate, or his nod to a refusal. */
  settle(object: string, choice: "keep_theirs" | "take_mine" | "look" | "close"): void {
    const own = this.owns.get(object), h = findHeld(this.pupils(), object);
    if (!own?.answer || !h) return;
    this.present = h.pupil.key;
    if (choice === "look") { if (this.at.section !== h.section.key) this.goSection(h.pupil.key, h.section.before.some((i) => i.object === object) ? BEFORE : h.unit.key, h.section.key); return; }
    this.outbox.dismiss(own.tap);
    const same = [...this.owns].filter(([, o]) => o.tap === own.tap).map(([k]) => k);
    const u = this.undo.findIndex((x) => x.own.tap === own.tap);
    const from = this.undo[u]?.press;
    if (u >= 0) this.undo.splice(u, 1);
    if (choice === "take_mine" && own.answer.is === "question") { for (const k of same) if (k !== object) this.owns.delete(k); this.#mine(object, own.answer, "new_fact", from); }
    else {
      for (const k of same) this.owns.delete(k);
      const now = own.answer.is === "question" ? own.answer.now.find((n) => n.object === object) : undefined;
      // What the other device said lies on the plate until its row arrives.
      if (now) { this.#saw([[object, now.revision]]); this.owns.set(object, { tap: own.tap, decision: own.answer.is === "question" ? decisionIn(own.answer, object) : "", state: now.label, how: "kept", with: [], before: own.before }); }
    }
    this.hand = "";
    this.#touch();
  }
  /** Plates with something to say, the present pupil first. The first one speaks; of a section and the answers it took along that is the section. */
  asking(): { object: string; own: Own }[] { return [...this.owns].filter(([, o]) => o.how === "question" || o.how === "refused").map(([object, own]) => ({ object, own })).sort((a, b) => Number(b.own.with.length > 0) - Number(a.own.with.length > 0)).filter((x, i, l) => l.findIndex((y) => y.own.tap === x.own.tap) === i); }

  /** Nothing in his hand, nothing under way on disk or on the wire, no moment or reason open, nothing only this page knows. */
  get mayReload(): boolean {
    return this.stale
      && !this.hand
      && !this.sheet
      && this.marks.size === 0
      && this.digits === ""
      && this.why === null
      && this.asksWhy === ""
      && ![...this.jobs.values()].some((j) => j.dirty)
      && ![...this.#slips.values()].some((x) => x.text !== "" || x.open)
      && this.begun.size === 0
      && !this.outbox.busy;
  }

  // ---- The frame -------------------------------------------------------------------------------------------------

  hide(on = !this.hidden): void { this.hidden = on; this.#touch(); }
  change(s: Partial<Settings>): void { if (this.keptSays()) return; this.settings = settingsForm.parse({ ...this.settings, ...s }); this.#pupils = null; if (s.notice_at_22 !== undefined) this.#armNotice(); void this.transport.keepSettings(this.settings).catch(() => { this.line = { word: "look_not_kept" }; this.#touch(); }); this.keepBoard(); this.#touch(); }
  show(sheet: Sheet | null): void { if (sheet && this.keptSays()) return; this.#leave(sheet); this.because(); this.sheet = sheet; this.#touch(); }
  #leave(next: Sheet | null): void {
    if (this.sheet?.is === "job" && !(next?.is === "job" && next.job === this.sheet.job)) {
      if (this.why?.required && this.sheet.job.ownsTap(this.why.tap)) this.cancelWhy("no_reason");
      this.sheet.job.closed();
    }
  }
  /** Opens a tool at once, with what he left in it; the draft comes when it is there (R1 of jobs.md). */
  async openJob(kind: string, subject: string, input: unknown): Promise<OpenJob | null> {
    if (this.keptSays()) return null;
    const face = this.faces.find((f) => f.kind === kind);
    if (!face || typeof input !== "object" || input === null) { this.line = { word: "nothing_waits" }; this.#touch(); return null; }
    const id = OpenJob.idOf(kind, subject, input as Input), job = this.jobs.get(id) ?? new OpenJob(this, face, subject, input as Input);
    this.jobs.set(id, job);
    for (const [k, j] of this.jobs) if (this.jobs.size > TOOLS_KEPT && j !== job && !j.dirty && !j.cut && j.said?.how !== "waiting") this.jobs.delete(k);
    job.work.opened++; job.work.from ||= this.clock();
    this.show({ is: "job", job });
    this.flushMomentsFor(job, Object.entries(job.input).flatMap(([k, v]) => (typeof v === "string" && v !== "" ? [`${k}:${v}`] : [])));
    await job.ask();
    return job;
  }
  /** On a page that has become a phone, or the reverse, the open tool is asked for in the other size. */
  resized(): void { const j = this.sheet?.is === "job" ? this.sheet.job : null; if (j && j.size !== this.kind) void j.ask(); }
  /**
   * By pupil, his "Read today" as long as no row tells it (contract R94): on its way, waiting for the line, or not taken by the service.
   * It only bridges the time until the first answer; whatever the board knows of a reading stands in its row and outlives this page.
   * Who draws needs no rule of his own: a press that a row answers is gone from here (`#readsHeard`).
   */
  readonly #readPresses = new Map<string, ReadPress>();
  readPress(pupil: string): ReadPress | null {
    const p = this.#readPresses.get(pupil);
    return !p ? null : p.how === "no_line" && this.clock() - p.at > READ_HOLDS_MS ? { ...p, how: "not_taken" } : p;
  }
  /** Counts what the board has said of the readings: an answer that something newer has overtaken is not laid over it. */
  #readsTold = 0;
  /** The board has told of the readings. A press that the row answers now is settled for good: what a later row says, such as one from the copy, does not bring it back. One on its way gets its own answer, and one that waits for the line is looked at when it is back (`#boardAgain`). */
  #readsHeard(): void {
    this.#readsTold++; this.#armLong();
    for (const [student, p] of [...this.#readPresses]) {
      const r = this.readPress(student)?.how === "not_taken" ? this.resultsOf(student) : null;
      if (r && answersPress(r, p)) this.#readPresses.delete(student);
    }
  }
  /** "Read today" (`again`), and the pupil he opens. The service knows itself how often that makes sense (contract R57). */
  async read(student = "", again = false): Promise<void> {
    if (again) {
      const before = this.readPress(student)?.how;
      if (this.keptSays() || before === "sent" || before === "no_line") return;
      this.#readPresses.set(student, { at: this.clock(), how: this.outbox.line ? "sent" : "no_line" });
      this.#touch();
    }
    if (this.outbox.line) await this.#askToRead(student, again);
  }
  async #askToRead(student: string, press: boolean): Promise<void> {
    const told = this.#readsTold, was = press ? this.#readPresses.get(student) : undefined, row = this.resultsOf(student);
    const own: ReadPress | undefined = was && { ...was, how: "sent", had: hadOf(row) };
    if (own) this.#readPresses.set(student, own);
    try {
      const rows = (await this.transport.read(student || undefined, press || undefined)) ?? [];
      if (press) this.#readPresses.delete(student);
      if (told === this.#readsTold) for (const p of this.#parts.values()) p.board = { ...p.board, results: [...p.board.results.filter((x) => !rows.some((r) => r.student === x.student)), ...rows] };
      this.#armLong();
    } catch (e) {
      if (own) this.#readPresses.set(student, { ...own, how: e instanceof ServiceSaid ? "not_taken" : "no_line" });
      if (press && !(e instanceof ServiceSaid)) this.outbox.lost();
    }
    this.#touch();
  }
  /** The line is back: the board first, for the service may have had the press before the line broke, and may be through with it; what it does not know is sent now, unless he pressed too long ago. */
  async #boardAgain(): Promise<void> {
    await this.reload();
    for (const [student, p] of [...this.#readPresses]) {
      if (p.how !== "no_line" || !this.outbox.line) continue;
      const r = this.resultsOf(student);
      if (r && answersPress(r, p)) { this.#readPresses.delete(student); this.#touch(); continue; }
      if (this.readPress(student)?.how === "no_line") await this.#askToRead(student, true);
      else if (!p.had) this.#readPresses.set(student, { ...p, had: hadOf(r) });
    }
  }
  #longTimer: ReturnType<typeof setTimeout> | undefined;
  /** A reading that takes longer than usual says so when it does: nothing else would draw the page at that moment. */
  #armLong(): void {
    clearTimeout(this.#longTimer);
    const left = (this.board?.results ?? []).flatMap((r) => (r.begun ? [Date.parse(r.begun) + LAP_MS - this.clock()] : [])).filter((ms) => ms > 0);
    if (left.length > 0) this.#longTimer = setTimeout(() => { this.#touch(); this.#armLong(); }, Math.min(...left) + 50);
  }
  // ---- A page that goes before a press is through -------------------------------------------------------------------
  #unfinished = "";
  /** Something that he pressed to go out has no answer yet: the page asks him before it goes. */
  get unfinished(): boolean { return this.#unfinished !== ""; }
  #noteUnfinished(): void {
    const now = [...this.jobs.values()].flatMap((j) => j.unfinished ?? []), kept = now.length ? JSON.stringify(now) : "";
    if (kept === this.#unfinished) return;
    this.#unfinished = kept; this.outbox.unfinished(kept);
  }
  /** What the page before this one left open. One whose effect stands is through; the others he looks at himself: nothing is sent for him. */
  #cutShort(kept: string): void {
    let left: { tool: string; pupil: string; effect: string }[];
    try { left = JSON.parse(kept) as typeof left; } catch { return; }
    const what = left.filter((x) => !(x.effect && this.lineAt(x.effect))).map((x) => [this.nameOf(x.pupil), this.word(x.tool)].filter(Boolean).join(" "));
    if (what.length) { this.line = { word: "page_went_before", fill: { what: what.join(", ") } }; this.#touch(); }
  }
  touch(): void { this.#touch(); }
  #touch(): void { this.#pupils = null; this.#noteUnfinished(); this.changed(); }
}

const effectDayCounts = (l: Pick<EffectLine, "kind" | "thing">): boolean => (TEXT_EFFECTS as readonly string[]).includes(l.kind) || (l.kind === "drive" && l.thing.startsWith("file:"));
const lineOfRow = (r: BoardRow): EffectLine => ({ effect: r.key, kind: r.kind as EffectKind, job: "", subject: r.student, thing: r.about, day: r.day, state: r.state as EffectLine["state"], code: r.label, cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: r.n, stop_printer_first: false, printer: "" });
/** What stands beside the rows and that a press may name, with its revision. */
const besides = (b: Pick<Board, "strays" | "gates" | "restores" | "rules_stopped" | "days" | "left_out" | "class_notices">): [object: string, revision: string][] => [
  ...b.strays.map((x): [string, string] => [`stray_effect:${x.key}`, x.revision]), ...b.gates.map((x): [string, string] => [`effect_gate:${x.kind}`, x.revision]),
  ...b.restores.map((x): [string, string] => [`store_restore:${x.key}`, x.revision]), ...b.rules_stopped.map((x): [string, string] => [`proposing_rule:${x.rule}`, x.revision]),
  ...b.days.map((x): [string, string] => [`calendar_day:${x.key}`, x.revision]), ...b.left_out.map((x): [string, string] => [`left_out:${x.key}`, x.revision]),
  ...(b.class_notices ?? []).map((x): [string, string] => [`reminder:${x.key}`, x.revision]),
];
/** The decision on this object: it stands directly behind it. A question on a section names those of its answers too. */
function decisionIn(a: Extract<PressAnswer, { is: "question" }>, object: string): string {
  const next = a.now[a.now.findIndex((n) => n.object === object) + 1]?.object ?? "";
  return a.now.some((n) => n.object === object) && next.startsWith("lesson_decision:") ? next.slice("lesson_decision:".length) : "";
}
