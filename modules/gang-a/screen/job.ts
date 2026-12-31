/**
 * One open tool: what he has changed, what the service answered to exactly that, how much of it was in sight, and what came of his press.
 * It outlives the drawer: closed and opened again he finds what he left (R1 of jobs.md). It knows no job by name.
 */
import { effectKey, newKey } from "../contract/keys.ts";
import { BOUNDS, type EffectLine, type JobAnswer, type PressAnswer, type View, type ViewBlock } from "../contract/messages/api.ts";
import type { LeftKind } from "../contract/vocabulary.ts";
import { OFFLINE, onlyOnPc, press as pressSchema, type Decided, type Press, type PressName } from "../contract/messages/press.ts";
import { canonical } from "../contract/canonical.ts";
import { bytesIn } from "../contract/bounds.ts";
import type { Desk, Said, Why } from "./desk.ts";
import { roomOf, type Face } from "./frame.ts";
import { ServiceSaid, type JobShown } from "./transport/port.ts";
import { knows } from "./words.ts";

/** He types on; only what he leaves standing so long is asked for. */
export const TYPING_MS = 250;
/** Rest after which typing is kept in the store. */
export const KEEP_AFTER_MS = 1000;
/** So long the second of two presses may follow the first. After that it is no press of this moment any more, and he presses it himself. */
export const CHAIN_MS = 60_000;
interface Second { after: string; saw: string; at: number; lost: number; /** Of kept typing: the draft must be asked after the last of it. */ kept?: { from: number } }
/** At most so many times a stale draft is asked again after `kept`, with a growing pause (R92 of jobs.md). */
export const REREAD_MAX = 10;
/** How long a block must stand in sight before it counts as seen once scrolled away. */
export const SEEN_MS = 300;
/** At most so long a draft answering `reading` after `kept` may hold the object before failing (R92 of jobs.md). */
export const REREAD_READING_MS = 10_000;
const REREAD_BASE_MS = 20;
const REREAD_CAP_MS = 500;
/** Where a chain of two presses ended before its end. A press of his does away with it, never a draft that comes by itself. */
const CUTS: ReadonlySet<string> = new Set(["save_not_out", "rest_not_sent", "not_what_you_saw"]);
export type Input = Readonly<Record<string, unknown>>;
/** What the main button does, whatever the job calls it: these two carry a digest of what he saw. */
const APPROVES: readonly string[] = ["approve_text", "request_effect"];
export const HELD_WORDS: ReadonlySet<string> = new Set(["being_kept", "kept_offline_wait", "not_read_again_yet", "say_why_first", "marked_moment", "kept"]);
const PRESS_META: ReadonlySet<string> = new Set(["do", "tap", "at", "device", "saw"]);
/** Press names whose form carries `correction` (top-level or inside `decided`), derived from the contract schema. */
const CARRIES_CORRECTION: ReadonlySet<string> = new Set(
  pressSchema.options.flatMap((o) => {
    const shape = o.shape as Record<string, unknown>;
    const top = "correction" in shape;
    const dec = shape["decided"];
    const nested = dec !== null && typeof dec === "object" && "shape" in dec && typeof (dec as { shape: Record<string, unknown> }).shape === "object" && "correction" in (dec as { shape: Record<string, unknown> }).shape;
    return top || nested ? [o.shape.do.value] : [];
  }),
);
/** Presses carrying a judgement of his (R92): only these and `APPROVES` make holds. */
const JUDGEMENT_PRESSES: ReadonlySet<string> = new Set([
  ...CARRIES_CORRECTION,
  "check_homework", "uncheck_homework", "mark_answers", "mark_paper", "ask_stuck", "close_stuck", "leave_out", "not_here",
]);
export const isApproval = (name: string): boolean => APPROVES.includes(name);
export const isJudgement = (name: string): boolean => JUDGEMENT_PRESSES.has(name) && !isApproval(name);
/** Presses that are no judgement and still wait their six seconds when the tool asks for it: a slip in them has no press that takes it back once it is stored. */
const RESTS_TOO: ReadonlySet<string> = new Set(["begin_book", "end_class", "take_in", "keep_note", "keep_photo", "mark_read", "move_book_report"]);
export const makesHold = (name: string): boolean => isJudgement(name) || isApproval(name);
/** The pupil named by a press, or `undefined` when it carries no `student` field (R92). */
export const studentOf = (p: Record<string, unknown>): string | undefined =>
  typeof p["student"] === "string" && p["student"] !== "" ? p["student"] : undefined;
/** The subject of a press on one judged object: its kind, the object, and — when the press has `student` — that pupil (R92). */
export const pressSubject = (pressDo: string, object: string, student?: string): string =>
  canonical(student !== undefined && student !== "" ? [pressDo, object, student] : [pressDo, object]);
const matchesSubject = (h: Pick<Hold, "subjects">, pressDo: string, object: string, student?: string): boolean =>
  h.subjects.includes(pressSubject(pressDo, object, student));
const hasCorrectionIn = (p: Record<string, unknown>): boolean => {
  const dec = p["decided"];
  if (dec !== null && typeof dec === "object") return (dec as Record<string, unknown>)["correction"] !== undefined;
  return p["correction"] !== undefined;
};
const correctionOf = (p: Press): string | undefined => {
  const rec = p as unknown as Record<string, unknown>;
  const dec = rec["decided"];
  if (dec !== null && typeof dec === "object" && typeof (dec as Record<string, unknown>)["correction"] === "string") return (dec as Record<string, unknown>)["correction"] as string;
  return typeof rec["correction"] === "string" ? rec["correction"] : undefined;
};
const withCorrection = (p: Press, code: string): Press => {
  const rec = p as unknown as Record<string, unknown>;
  if ("decided" in rec && rec["decided"] !== null && typeof rec["decided"] === "object") {
    return { ...p, decided: { ...(rec["decided"] as Record<string, unknown>), correction: code } } as unknown as Press;
  }
  return { ...p, correction: code } as unknown as Press;
};
const sameWords = (a: string, b: string): boolean => a === b || a.split("_").sort().join("_") === b.split("_").sort().join("_");
const STANDING_PREFIXES = ["homework_check:", "lesson_decision:", "answer_mark:", "outcome:"];
const STANDING_LABELS: ReadonlySet<string> = new Set(["checked", "excused", "marked", "graded", "done", "done_no_working", "checked_on_paper", "waived", "assumed", "held", "not_held"]);
const isEdit = (b: ViewBlock): b is Extract<ViewBlock, { is: "edit" }> => b.is === "edit";
/** What he sees in a view, without the presses: two drafts that show the same are the same to him. */
const shows = (v: View): string => canonical(v.pages);
interface Hold {
  tap: string;
  pressDo: string;
  student?: string;
  objects: string[];
  subjects: string[];
  before: Record<string, string>;
  carriedKeys: readonly string[];
  carriedEdits: Record<string, unknown>;
  beforeEdits: Record<string, unknown>;
  phase: "pending" | "rereading" | "reread_failed";
  expected: Record<string, string>;
  retries: number;
  rereadSince?: number;
  moment?: boolean;
  askedCorrection?: boolean;
  askedReason?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

export class OpenJob {
  readonly id: string;
  edits: Record<string, unknown> = {};
  shown: JobShown | null = null;
  /** Why the last call brought nothing: `line_away` or `store_silent`. */
  why = "";
  /** The last press of this tool, by its tap. */
  tap = "";
  /** Where a chain of two presses stopped, in a word. */
  stopped = "";
  /** And by what, as a code. */
  #cutBy = "";
  /** The saves that had been read back when it stopped: none of them can be the answer to it. */
  #cutKnew: ReadonlySet<string> = new Set();
  /** He has read outside this tool that it ended, or here. */
  cutRead = false;
  /** While the face lays out what a draft has brought: that is no press of his. */
  #arriving = false;
  /** What he typed that is no edit of the draft, such as the number that stands on the LMS. */
  readonly typed = new Map<string, string>();
  /** For `proof count`: opening is counted apart, typing too. */
  readonly work = { opened: 0, presses: 0, typed: 0, from: 0, until: 0 };
  size: "pc" | "phone";
  #asked = 0; #whole = -1;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Each block that was in sight long enough (or of a draft that fit whole), as it stood then. */
  readonly #sight = new Set<string>();
  /** Blocks standing in sight right now, mapped to when they entered (`desk.clock()`). */
  readonly #inSight = new Map<string, number>();
  #sightTimer: ReturnType<typeof setTimeout> | undefined;
  /** Digest and effect key of the last confirmed `approve_text` whose foot was closed (point 3). */
  #confirmedDigest = "";
  #confirmedEffect = "";
  /** Taps of approval presses whose answer was lost: main send stays shut until the page knows how it ended. */
  readonly #answerLost = new Set<string>();
  /** One-shot callbacks waiting for the draft of the current edits to arrive (`whenReady`). */
  #whenThere: { edits: string; fn: () => void }[] = [];
  /** The word of the view that he pressed last. */
  #by = "";
  /** What goes out after something else is kept. `at` and `lost`: when he pressed, and how often the line had been lost by then. */
  #second: Second | null = null;
  /** Typing that no press carries yet, by field; and the presses that carry the rest, until the store has kept it. */
  #waiting: Record<string, string> = {};
  readonly #flying = new Map<string, Readonly<Record<string, string>>>();
  #keepTap = "";
  /** Every press of kept typing of this page: none of them ever makes a hold (R92). */
  readonly #keptTaps = new Set<string>();
  /** By field, what his typing of it began on: the object and its revision as the page showed it then. In the order in which he began. */
  readonly #began = new Map<string, { object: string; revision: string }>();
  #rest: ReturnType<typeof setTimeout> | undefined;
  /** The effect that waits, and the press that asked for it: the same again would only put the same in its own place. */
  #went = { effect: "", press: "" };
  /** Presses made by this tool whose answer has not arrived or whose draft has not yet been read anew (R92). */
  readonly #holds = new Map<string, Hold>();
  /** Non-hold presses (typed text, single numbers) that only keep approvals on the same object waiting until kept and read. */
  readonly #approvalWait = new Map<string, Hold>();
  /** Taps of `approve_text`/`request_effect` cleared by a whole new board that did not hold their effect. */
  readonly #boardCleared = new Set<string>();
  /** Carried edit keys and moment flag remembered across a `question` so `take_mine` preserves them. */
  readonly #questionCarried = new Map<string, { carried: readonly string[]; moment?: boolean }>();
  /** Per-edit-key canonical value already carried by a kept press, so new or unkept edits keep `dirty` true. */
  readonly #keptEdits = new Map<string, string>();
  /** Per-in-flight tap: edit keys and canonical values carried when that press was sent. */
  readonly #pressEdits = new Map<string, ReadonlyMap<string, string>>();

  constructor(readonly desk: Desk, readonly face: Face, readonly subject: string, readonly input: Input) {
    this.id = OpenJob.idOf(face.kind, subject, input); this.size = desk.kind;
    this.restoreHolds();
  }
  static idOf(kind: string, subject: string, input: Input): string { return canonical([kind, subject, input]); }

  // ---- The draft --------------------------------------------------------------------------------------------

  get answer(): JobAnswer | undefined { return this.shown?.answer; }
  /** Facts shown beside the draft that never enter what he approves. */
  get beside(): Record<string, unknown> | undefined { return this.shown?.answer?.beside; }
  get day(): string { return typeof this.input["day"] === "string" ? this.input["day"] : this.desk.board?.day ?? ""; }
  /** The answer on the page belongs to exactly these edits. */
  get ready(): boolean { return this.shown !== null && this.#whole === this.#asked && this.#timer === undefined; }
  get reading(): boolean { return this.answer?.code === "reading" || (this.shown === null && this.why === ""); }

  /** Asks for the draft of what stands here now. An answer to older edits is thrown away (R3). */
  async ask(again = false): Promise<void> {
    clearTimeout(this.#timer); this.#timer = undefined;
    const n = ++this.#asked;
    this.size = this.desk.kind;
    try {
      const shown = await this.desk.transport.job(this.face.kind, { input: { ...this.input }, edits: { ...this.edits }, size: this.size, ...(again ? { again: true as const } : {}) });
      if (n !== this.#asked) return;
      // What may stand on the screen only is not taken up by a drawer that has closed meanwhile.
      if (shown.answer?.screen_only && !(this.desk.sheet?.is === "job" && this.desk.sheet.job === this)) return;
      this.shown = shown; this.why = ""; this.#whole = n;
      this.#pruneSight(shown);
      if (shown.answer?.code === "reading") {
        this.#checkReadingHolds();
      } else {
        this.restoreHolds();
        this.#settleHolds(shown);
        if (shown.answer?.saw && this.desk.sheet?.is === "job" && this.desk.sheet.job === this) this.desk.flushMomentsFor(this, Object.keys(shown.answer.saw));
        this.#callWhenThere();
      }
    } catch (e) {
      if (n !== this.#asked) return;
      this.why = e instanceof ServiceSaid ? "store_silent" : "line_away";
      this.#retryOrReleaseRereads(this.why);
    }
    // What a face keeps by itself when a draft arrives, it keeps here: nothing that sends or keeps is called while drawing.
    if (this.ready && this.shown && !this.shown.example) { this.#arriving = true; try { this.face.arrived?.(this); } finally { this.#arriving = false; } }
    this.#goOn(); this.cutSettles(true); this.desk.touch();
  }
  /** Clears retry timers when the desk closes. */
  close(): void {
    clearTimeout(this.#timer); this.#timer = undefined;
    clearTimeout(this.#sightTimer); this.#sightTimer = undefined;
    clearTimeout(this.#chainTimer);
    this.#whenThere.length = 0;
    for (const h of this.#holds.values()) { if (h.timer !== undefined) clearTimeout(h.timer); delete h.timer; }
    for (const h of this.#approvalWait.values()) { if (h.timer !== undefined) clearTimeout(h.timer); delete h.timer; }
  }
  /** Calls `fn` once when the draft for the current edits is ready; dropped on edit change or close. */
  whenReady(fn: () => void): void {
    if (this.ready && this.answer?.code !== "reading") { fn(); return; }
    this.#whenThere.push({ edits: canonical(this.edits), fn });
  }
  #callWhenThere(): void {
    if (!this.ready || this.answer?.code === "reading" || this.#whenThere.length === 0) return;
    const now = canonical(this.edits), list = this.#whenThere.splice(0);
    for (const w of list) if (w.edits === now) w.fn();
  }
  #isOwnPress(p: Press): boolean {
    const made = this.answer?.press;
    const pRec = p as unknown as Record<string, unknown>;
    if (made && typeof made["do"] === "string") {
      if (p.do !== made["do"]) return false;
      if (isApproval(p.do)) {
        if (typeof made["kind"] === "string" && pRec["kind"] !== made["kind"]) return false;
        if (typeof made["subject"] === "string" && pRec["subject"] !== made["subject"]) return false;
        if (typeof made["day"] === "string" && typeof pRec["day"] === "string" && pRec["day"] !== made["day"]) return false;
        return true;
      }
      const objs = this.desk.objectsOf(p);
      const targets = new Set([
        ...Object.entries(this.input).filter(([k, v]) => k !== "student" && k !== "day" && typeof v === "string" && v !== "").map(([k, v]) => `${k}:${v}`),
        ...Object.entries(made).filter(([k, v]) => k !== "do" && k !== "student" && k !== "day" && typeof v === "string" && v !== "").map(([k, v]) => `${k}:${v}`),
      ]);
      if (targets.size > 0) return objs.some((o) => targets.has(o));
      if (typeof pRec["student"] === "string" && typeof this.input["student"] === "string" && pRec["student"] !== this.input["student"]) return false;
      const madeSaw = Object.keys(this.answer?.saw ?? {});
      return objs.some((o) => madeSaw.includes(o));
    }
    if (isApproval(p.do)) {
      if (!this.face.effects?.includes(pRec["kind"] as never)) return false;
      if (typeof pRec["subject"] === "string" && pRec["subject"] !== this.about && pRec["subject"] !== this.subject) return false;
      if (typeof pRec["day"] === "string" && this.day && pRec["day"] !== this.day) return false;
      return true;
    }
    const title = this.answer?.view.title ?? "";
    if (!sameWords(p.do, this.face.kind) && !sameWords(p.do, title)) return false;
    const objs = this.desk.objectsOf(p);
    const targets = new Set(Object.entries(this.input).filter(([k, v]) => k !== "student" && k !== "day" && typeof v === "string" && v !== "").map(([k, v]) => `${k}:${v}`));
    return targets.size > 0 && objs.some((o) => targets.has(o));
  }
  /**
   * After a reload, or when another tool has pressed: what still waits on this device and speaks of what stands here. A judgement or an
   * approval holds the object again; typed text only keeps an approval waiting until it is kept and read. The typing of this page itself
   * does neither: "Save" sees to it (#approveKept).
   */
  restoreHolds(): void {
    for (const p of this.desk.waitingPresses()) {
      if (this.#keptTaps.has(p.tap)) continue;
      // What another open tool holds itself is not held twice; typed text of another tool still keeps an approval waiting.
      if (makesHold(p.do) && [...this.desk.jobs.values()].some((j) => j !== this && j.ownsTap(p.tap))) continue;
      const objs = this.desk.objectsOf(p);
      const sawKeys = Object.keys(this.answer?.saw ?? {});
      const matched = objs.some((o) => sawKeys.includes(o) || Object.entries(this.input).some(([k, v]) => typeof v === "string" && v !== "" && o === `${k}:${v}`));
      if (!matched) continue;
      const student = studentOf(p as unknown as Record<string, unknown>), holds = makesHold(p.do), map = holds ? this.#holds : this.#approvalWait;
      if (!map.has(p.tap)) {
        map.set(p.tap, {
          tap: p.tap, pressDo: p.do, ...(student ? { student } : {}), objects: objs,
          subjects: objs.map((o) => pressSubject(p.do, o, student)),
          before: { ...p.saw },
          carriedKeys: [], carriedEdits: {}, beforeEdits: {},
          phase: "pending", expected: {}, retries: 0,
          ...(this.desk.outbox.inMoment(p.tap) ? { moment: true } : {}),
        });
      }
      if (holds && !this.tap && this.#isOwnPress(p)) this.tap = p.tap;
    }
  }
  /** Objects of any moment-held presses in this tool. */
  momentObjects(): { tap: string; objects: readonly string[] }[] {
    return [...this.#holds.values(), ...this.#approvalWait.values()]
      .filter((h) => h.phase === "pending" && this.desk.outbox.inMoment(h.tap))
      .map((h) => ({ tap: h.tap, objects: h.objects }));
  }
  /** The line returned: retry any hold whose re-read had failed. */
  lineBack(): void {
    if ([...this.#holds.values(), ...this.#approvalWait.values()].some((h) => h.phase === "reread_failed")) void this.ask();
    // The reading that a "Save" waited for may have ended with the service: nobody will tell of it.
    this.#goOn();
    // The key that he is told to press again needs a draft, and the one asked for may have gone with the line.
    if (this.cut && !this.ready) void this.ask();
  }
  /** The line was found broken: a press that waited for it is over now, and he is told now, not when the line is back. */
  lineLost(): void { this.#cutOff("line_broke"); }
  /** A restore happened: nothing confirmed before the restore may still read as confirmed. */
  storeRestored(): void { this.#confirmedDigest = ""; this.#confirmedEffect = ""; }
  /** A whole new board arrived: if an approved press has no effect on it, free the key; clear pre-restore confirmed digest if effect is gone. */
  boardRefreshed(): void {
    if (this.desk.board?.store === "restored" || (this.desk.board?.restores.length ?? 0) > 0 || (this.#confirmedEffect && this.desk.lineAt(this.#confirmedEffect)?.state !== "confirmed")) {
      this.#confirmedDigest = "";
      this.#confirmedEffect = "";
    }
    if (this.said?.how === "kept" && APPROVES.includes(this.said.press.do) && !this.desk.lineAt(effectKey(this.tap))) {
      this.#boardCleared.add(this.tap);
    }
  }
  /** Updates carried edits for a pending hold whose press changed while its correction slip was open (preserves `beforeEdits`). */
  updateHoldEdits(tap: string, carried: readonly string[]): void {
    const h = this.#holds.get(tap);
    if (!h) return;
    h.carriedKeys = [...carried];
    h.carriedEdits = structuredClone(this.edits);
    this.#recordPressEdits(tap, h.pressDo, carried);
  }
  /** True when any active hold on `object` is a still-unsent judgement with the same subject that can be replaced (R92). */
  canReplace(object: string, pressDo?: string, student?: string): boolean {
    let found = false;
    for (const h of this.#holds.values()) {
      if (!h.objects.includes(object)) continue;
      if (pressDo !== undefined && !matchesSubject(h, pressDo, object, student)) continue;
      if (pressDo === undefined && student !== undefined && h.student !== student) continue;
      found = true;
      if (h.phase !== "pending" || !isJudgement(h.pressDo)) return false;
      if (this.desk.why?.required && this.desk.why.tap === h.tap) return false;
      if (!this.desk.outbox.canCancel(h.tap)) return false;
    }
    if (this.desk.waitingOn(object, true, pressDo, student) && !found) return false;
    return found;
  }
  /** Why presses on `object` are held just now (R92), or `""` when free. Non-hold presses never block here. */
  held(object: string, pressDo?: string, student?: string): "" | "being_kept" | "kept_offline_wait" | "not_read_again_yet" | "say_why_first" | "marked_moment" {
    for (const h of this.#holds.values()) {
      if (!h.objects.includes(object)) continue;
      if (pressDo !== undefined && isJudgement(pressDo) && isJudgement(h.pressDo) && h.pressDo === pressDo && !matchesSubject(h, pressDo, object, student)) continue;
      if (this.desk.why?.required && this.desk.why.tap === h.tap) return "say_why_first";
      if (h.phase === "reread_failed") return "not_read_again_yet";
      if (h.phase === "pending" && h.moment && this.desk.outbox.inMoment(h.tap)) return "marked_moment";
      if (h.phase === "pending" && (!this.desk.outbox.line || !this.desk.device.online())) return "kept_offline_wait";
      return "being_kept";
    }
    if (this.desk.waitingOn(object, true, pressDo, student)) return !this.desk.outbox.line || !this.desk.device.online() ? "kept_offline_wait" : "being_kept";
    return "";
  }
  /** Like `held(object)`, but also waits for non-hold presses (typed text, exam slots) on the same object to be kept and read. */
  heldForApproval(object: string): "" | "being_kept" | "kept_offline_wait" | "not_read_again_yet" | "say_why_first" | "marked_moment" {
    const base = this.held(object);
    if (base) return base;
    for (const h of this.#approvalWait.values()) {
      if (!h.objects.includes(object)) continue;
      if (h.phase === "reread_failed") return "not_read_again_yet";
      if (h.phase === "pending" && (!this.desk.outbox.line || !this.desk.device.online())) return "kept_offline_wait";
      return "being_kept";
    }
    // Its own typing is no reason: "Save" keeps it first and goes after it.
    if (this.desk.waitingOn(object, false, undefined, undefined, this.#keptTaps)) return !this.desk.outbox.line || !this.desk.device.online() ? "kept_offline_wait" : "being_kept";
    return "";
  }
  /** The word for any held press in this tool, for the status strip (R92). */
  heldWord(): "" | "being_kept" | "kept_offline_wait" | "not_read_again_yet" | "say_why_first" | "marked_moment" | "kept" {
    if (this.desk.why?.required && this.ownsTap(this.desk.why.tap)) return "say_why_first";
    for (const h of this.#holds.values()) {
      if (h.phase === "reread_failed") return "not_read_again_yet";
    }
    for (const h of this.#approvalWait.values()) {
      if (h.phase === "reread_failed") return "not_read_again_yet";
    }
    for (const h of this.#holds.values()) {
      if (h.phase === "pending" && h.moment && this.desk.outbox.inMoment(h.tap)) return "marked_moment";
    }
    for (const h of this.#holds.values()) {
      if (h.phase === "pending" && (!this.desk.outbox.line || !this.desk.device.online())) return "kept_offline_wait";
    }
    for (const h of this.#holds.values()) {
      if (h.phase === "pending") return "being_kept";
    }
    for (const h of this.#holds.values()) {
      if (h.phase === "rereading") return "kept";
    }
    return "";
  }
  /** True when `tap` belongs to an active hold or is the last tap of this tool. */
  ownsTap(tap: string): boolean { return tap !== "" && (this.tap === tap || this.#holds.has(tap)); }
  /** Takes back a press waiting in its 6-second moment, whole, restoring edits from before it. False if none or perhaps sent. */
  takeBack(): boolean {
    if (!this.desk.outbox.keeps) return false;
    const entry = [...this.#holds.values(), ...this.#approvalWait.values()].reverse().find(
      (h) => h.moment && h.phase === "pending" && !(this.desk.why?.required && this.desk.why.tap === h.tap) && this.desk.outbox.inMoment(h.tap) && this.desk.outbox.canCancel(h.tap),
    );
    if (!entry) return false;
    if (!this.desk.outbox.cancel(entry.tap)) return false;
    this.#restoreBeforeEdits(entry);
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    this.#holds.delete(entry.tap); this.#approvalWait.delete(entry.tap);
    this.#questionCarried.delete(entry.tap);
    this.#pressEdits.delete(entry.tap);
    if (this.#second?.after === entry.tap) this.#second = null;
    this.desk.said.delete(entry.tap);
    if (this.tap === entry.tap) this.tap = "";
    this.#clearHeldStopped();
    this.desk.touch();
    return true;
  }
  /** Drops a hold whose waiting press was replaced from outside this tool (e.g. `not_here`). */
  discardHold(tap: string): void {
    const h = this.#holds.get(tap);
    if (h) {
      this.#restoreBeforeEdits(h);
      if (h.timer !== undefined) clearTimeout(h.timer);
      this.#holds.delete(tap);
    }
    this.#questionCarried.delete(tap);
    this.#pressEdits.delete(tap);
    if (this.#second?.after === tap) this.#second = null;
    if (this.tap === tap) this.tap = "";
    this.#clearHeldStopped();
  }
  /** A correction slip was cancelled before leaving the device: release its hold, restore edits from before it, and tell him nothing changed. */
  cancelled(tap: string, reason: "cancel" | "no_reason" = "cancel"): void {
    const h = this.#holds.get(tap);
    if (!h && this.tap !== tap) return;
    if (h) {
      this.#restoreBeforeEdits(h);
      if (h.timer !== undefined) clearTimeout(h.timer);
      this.#holds.delete(tap);
    }
    this.#questionCarried.delete(tap);
    this.#pressEdits.delete(tap);
    if (this.#second?.after === tap) this.#second = null;
    if (this.tap === tap) this.tap = "";
    this.stopped = reason === "no_reason" ? "not_kept_no_reason" : "nothing_changed_back";
  }
  #clearHeldStopped(): void { if (this.#holds.size === 0 && HELD_WORDS.has(this.stopped)) this.stopped = ""; }
  #releaseHold(tap: string): void {
    const h = this.#holds.get(tap);
    if (!h) return;
    if (h.timer !== undefined) clearTimeout(h.timer);
    this.#holds.delete(tap);
    this.#clearHeldStopped();
  }
  #dropCarriedEdits(h: Hold): void {
    // A3: remove only the edits that this press carried unchanged; later edits stay.
    for (const k of h.carriedKeys) {
      if (Object.hasOwn(h.carriedEdits, k) && Object.hasOwn(this.edits, k) && canonical(this.edits[k]) === canonical(h.carriedEdits[k])) {
        delete this.edits[k];
        this.#keptEdits.delete(k);
      }
    }
  }
  #restoreBeforeEdits(h: Hold): void {
    for (const k of h.carriedKeys) {
      if (!Object.hasOwn(h.carriedEdits, k) || !Object.hasOwn(this.edits, k)) continue;
      if (canonical(this.edits[k]) !== canonical(h.carriedEdits[k])) continue;
      if (Object.hasOwn(h.beforeEdits, k)) this.edits[k] = structuredClone(h.beforeEdits[k]);
      else delete this.edits[k];
    }
  }
  #checkReadingHolds(): void {
    let failed = false;
    const now = this.desk.clock();
    for (const map of [this.#holds, this.#approvalWait] as const) {
      for (const h of map.values()) {
        if (h.phase === "reread_failed") { if (map === this.#holds) failed = true; continue; }
        if (h.phase !== "rereading") continue;
        const since = h.rereadSince ?? now;
        if (now - since >= REREAD_READING_MS) {
          if (h.timer !== undefined) clearTimeout(h.timer);
          delete h.timer;
          h.phase = "reread_failed";
          if (map === this.#holds) failed = true;
        } else {
          if (h.timer !== undefined) clearTimeout(h.timer);
          h.timer = setTimeout(() => { delete h.timer; void this.ask(); }, REREAD_CAP_MS);
        }
      }
    }
    if (failed) this.why = "read_failed";
    this.#clearHeldStopped();
  }
  #settleHolds(shown: JobShown): void {
    let failed = false;
    for (const map of [this.#holds, this.#approvalWait] as const) {
      for (const [tap, h] of [...map]) {
        if (h.phase !== "rereading" && h.phase !== "reread_failed") continue;
        const stale = h.objects.some((obj) => {
          const want = h.expected[obj], got = shown.answer?.saw?.[obj], before = h.before[obj];
          return want !== undefined && want !== "" && got !== undefined && got !== want && (before === undefined || got === before);
        });
        if (!stale) {
          if (h.timer !== undefined) clearTimeout(h.timer);
          if (map === this.#holds) this.#dropCarriedEdits(h);
          map.delete(tap);
          continue;
        }
        if (h.phase === "reread_failed") {
          if (map === this.#holds) failed = true;
          continue;
        }
        if (h.retries < REREAD_MAX) {
          h.retries++;
          if (h.timer !== undefined) clearTimeout(h.timer);
          const delay = Math.min(REREAD_CAP_MS, REREAD_BASE_MS * 2 ** (h.retries - 1));
          h.timer = setTimeout(() => { delete h.timer; void this.ask(); }, delay);
        } else {
          if (h.timer !== undefined) clearTimeout(h.timer);
          delete h.timer;
          h.phase = "reread_failed";
          if (map === this.#holds) failed = true;
        }
      }
    }
    if (failed) this.why = "read_failed";
    this.#clearHeldStopped();
  }
  #retryOrReleaseRereads(why: string): void {
    for (const map of [this.#holds, this.#approvalWait] as const) {
      for (const [, h] of [...map]) {
        if (h.phase !== "rereading") continue;
        if (h.retries < REREAD_MAX) {
          h.retries++;
          if (h.timer !== undefined) clearTimeout(h.timer);
          const delay = Math.min(REREAD_CAP_MS, REREAD_BASE_MS * 2 ** (h.retries - 1));
          h.timer = setTimeout(() => { delete h.timer; void this.ask(); }, delay);
        } else {
          if (h.timer !== undefined) clearTimeout(h.timer);
          delete h.timer;
          h.phase = "reread_failed";
          if (map === this.#holds) this.why = why || "read_failed";
        }
      }
    }
    this.#clearHeldStopped();
  }
  /** His drawer closes. What may stand on the screen only goes with it, and is asked for again when he opens it (R81). */
  closed(): void {
    this.#whenThere.length = 0;
    const dropped = (this.face.screenOnly ?? []).some((k) => Object.hasOwn(this.edits, k));
    for (const k of this.face.screenOnly ?? []) { delete this.edits[k]; this.#keptEdits.delete(k); }
    // Before the first answer nobody knows yet what it holds: nothing more is asked for, and opening asks anew.
    if (this.shown && !this.answer?.screen_only && !dropped) return;
    clearTimeout(this.#timer); this.#timer = undefined; this.#asked++;
    clearTimeout(this.#sightTimer); this.#sightTimer = undefined;
    // What was in sight is kept as text, answers too.
    this.shown = null; this.#sight.clear(); this.#inSight.clear();
  }
  /** A change shows at once; the button waits for its draft. */
  set(edits: Record<string, unknown>, typing = false): void {
    this.edits = { ...this.edits, ...edits }; this.#asked++; this.#whenThere.length = 0;
    if (!this.#arriving || !CUTS.has(this.stopped)) this.stopped = "";
    // A field that shows what stands there again is begun anew by his next typing.
    for (const [k, v] of Object.entries(edits)) { this.#keptEdits.delete(k); if (v === undefined) this.#began.delete(k); }
    if (typing) this.work.typed++;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.ask(), typing ? TYPING_MS : 0);
    this.desk.touch();
  }
  #recordPressEdits(tap: string, pressDo: string, carried: readonly string[]): void {
    const keys = isApproval(pressDo) ? Object.keys(this.edits) : carried;
    const snap = new Map<string, string>();
    for (const k of keys) if (this.edits[k] !== undefined) snap.set(k, canonical(this.edits[k]));
    this.#pressEdits.set(tap, snap);
  }
  /** The text of a field as he sees it: his own words before what the last answer says. */
  textOf(b: Extract<ViewBlock, { is: "edit" }>): string { const own = this.edits[b.field]; return typeof own === "string" ? own : b.text; }
  /** Something here is only on this page: it must not load itself anew. */
  get dirty(): boolean {
    if (this.unkept || this.chained) return true;
    for (const [k, v] of Object.entries(this.edits)) {
      if (v === undefined) continue;
      if (this.#keptEdits.get(k) !== canonical(v)) return true;
    }
    return false;
  }

  // ---- Kept typing --------------------------------------------------------------------------------------------------
  // One press at a time, after a moment of rest, and at once when the page goes. What the outbox holds outlives the page; nothing else does.

  /** Typing of which the store has not yet said that it is kept. */
  get unkept(): boolean { return this.#flying.size > 0 || Object.keys(this.#waiting).length > 0; }
  /** Where his typing lies now: in the store, on this device on its way there, or on this page alone. */
  get typing(): "store" | "device" | "page" {
    if (!this.unkept) return "store";
    return Object.keys(this.#waiting).length === 0 && [...this.#flying.keys()].every((t) => this.desk.outbox.holds(t)) ? "device" : "page";
  }
  /** A question or a refusal on kept typing; it is shown where those of any press are. */
  get keptSays(): Said | undefined { const s = this.#keepTap ? this.desk.said.get(this.#keepTap) : undefined; return s && (s.how === "question" || s.how === "refused") ? s : undefined; }
  keep(fields: Readonly<Record<string, string>>): void {
    const there = this.face.there?.(this), object = there ? `${there.what}:${there.object}` : "";
    if (object) for (const f of Object.keys(fields)) if (!this.#began.has(f)) this.#began.set(f, { object, revision: this.#shownOf(object) });
    Object.assign(this.#waiting, fields);
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => this.#sendKeep(), KEEP_AFTER_MS);
    globalThis.addEventListener?.("pagehide", this.flush);
    this.desk.touch();
  }
  /**
   * The revision that a press of these fields carries: that on which the earliest of them was begun, so that a change since asks him,
   * also one that the board has heard of while his typing hid it. Fields that he did not type rest on what he is shown.
   */
  beganOn(fields: readonly string[], object: string): string {
    for (const [f, b] of this.#began) if (b.object === object && fields.includes(f)) return this.desk.ownSince(object, b.revision);
    return this.#shownOf(object);
  }
  /** As the draft on the page has it; before there is one that says, as the board has it. */
  #shownOf(object: string): string { const saw = this.answer?.saw; return this.desk.ownSince(object, saw ? saw[object] ?? "" : this.desk.revisionOf(object)); }
  /** The page goes: what waits goes into the outbox now, also behind one that is still on its way. */
  readonly flush = (): void => this.#sendKeep(true);
  #sendKeep(leaving = false): void {
    clearTimeout(this.#rest); this.#rest = undefined;
    if (!this.face.keeps || Object.keys(this.#waiting).length === 0) return;
    // A question waits for his word first; a new press would only be asked the same.
    if (!leaving && (this.#flying.size > 0 || this.keptSays?.how === "question")) return;
    if (this.keptSays) this.desk.nod(this.#keepTap);
    const fields = this.#waiting, tap = newKey("t");
    this.#waiting = {}; this.#keepTap = tap; this.#flying.set(tap, fields); this.#keptTaps.add(tap);
    this.#recordPressEdits(tap, "write_record", Object.keys(this.edits));
    globalThis.removeEventListener?.("pagehide", this.flush);
    this.desk.give({ saw: {}, ...this.face.keeps(this, fields), tap, at: this.desk.now(), device: this.desk.kind } as unknown as Press);
  }
  #keepAnswered(tap: string, how: Said["how"] | "aside"): void {
    // One that the service put aside is gone from what was said: it is not kept.
    if ((how === "waiting" || how === "asking") && this.desk.said.has(tap)) return;
    const fields = this.#flying.get(tap);
    this.#flying.delete(tap);
    if (how !== "kept") {
      // It stays ours: the next typing, or "Save", carries it again.
      this.#waiting = { ...fields, ...this.#waiting };
      // A question and a refusal are told as those of the typing itself; what was put aside tells nothing here.
      if (how === "question" || how === "refused") this.#second = null; else this.#cutOff("put_aside_why");
      return;
    }
    if (Object.keys(this.#waiting).length > 0) { if (this.#second || this.#rest === undefined) this.#sendKeep(); return; }
    if (this.#flying.size > 0) return;
    if (this.#second?.kept) this.#second.kept.from = this.#asked + 1;
    void this.ask();
  }
  /** "Save" while typing is on its way: it is kept, the draft is read anew, and one approval goes when it shows what he saw. */
  #approveKept(): void {
    // The draft that is read anew for it must know his last judgements too.
    this.desk.flushMoments();
    const second = this.#chain({ after: "", saw: this.#shows(this.shown!.view), at: this.desk.clock(), lost: this.desk.outbox.losses, kept: { from: Number.MAX_SAFE_INTEGER } });
    Object.assign(this.#waiting, this.face.whole?.(this));
    if (this.unkept) { this.#sendKeep(); return; }
    second.kept!.from = this.#asked + 1;
    void this.ask();
  }
  /** What he sees of a view: the blocks that a face keeps by itself are none of it. */
  #shows(v: View): string { return shows({ ...v, pages: v.pages.flatMap((p) => p.blocks).filter((b) => !this.face.unseen?.includes(b.word)).map((b) => ({ blocks: [b] })) }); }

  // ---- What was in sight (contract R49) --------------------------------------------------------------------------

  #blocks(): string[] {
    const only = this.face.mustSee ? new Set(this.face.mustSee) : null;
    return (this.shown?.view.pages ?? []).flatMap((p) => p.blocks)
      .filter((b) => !(isEdit(b) && this.edits[b.field] === b.text) && (only ? only.has(b.word) : !this.face.unseen?.includes(b.word)))
      .map(canonical);
  }
  #pruneSight(shown: JobShown): void {
    const next = new Set(shown.view.pages.flatMap((p) => p.blocks).map(canonical));
    for (const k of [...this.#sight]) if (!next.has(k)) this.#sight.delete(k);
    for (const k of [...this.#inSight.keys()]) if (!next.has(k)) this.#inSight.delete(k);
    this.#scheduleSight();
  }
  #flushSight(now = this.desk.clock()): boolean {
    let changed = false;
    for (const [k, at] of [...this.#inSight]) {
      if (now - at >= SEEN_MS) { this.#sight.add(k); this.#inSight.delete(k); changed = true; }
    }
    return changed;
  }
  #scheduleSight(now = this.desk.clock()): void {
    clearTimeout(this.#sightTimer); this.#sightTimer = undefined;
    if (this.#inSight.size === 0) return;
    let earliest = Infinity;
    for (const at of this.#inSight.values()) if (at < earliest) earliest = at;
    const waitMs = Math.max(0, SEEN_MS - (now - earliest));
    this.#sightTimer = setTimeout(() => {
      this.#sightTimer = undefined;
      const t = this.desk.clock();
      const promoted = this.#flushSight(t);
      this.#scheduleSight(t);
      if (promoted) this.desk.touch();
    }, waitMs);
  }
  /** Told by the page: `n` counts over all pages. Every block must dwell 300 ms or stand in sight now; a draft that fits whole is seen at once. */
  saw(ns: readonly number[]): void {
    const all = (this.shown?.view.pages ?? []).flatMap((p) => p.blocks), now = this.desk.clock();
    const wasSize = this.#sight.size, wasWhole = this.seenWhole;
    const nowKeys = new Set<string>();
    for (const n of ns) if (all[n]) nowKeys.add(canonical(all[n]));
    const required = this.#blocks();
    if (all.length > 0 && required.every((k) => nowKeys.has(k))) {
      for (const k of nowKeys) this.#sight.add(k);
      this.#inSight.clear();
      clearTimeout(this.#sightTimer); this.#sightTimer = undefined;
    } else {
      this.#flushSight(now);
      for (const k of [...this.#inSight.keys()]) if (!nowKeys.has(k)) this.#inSight.delete(k);
      for (const k of nowKeys) if (!this.#sight.has(k) && !this.#inSight.has(k)) this.#inSight.set(k, now);
      this.#scheduleSight(now);
    }
    if (this.#sight.size !== wasSize || this.seenWhole !== wasWhole) this.desk.touch();
  }
  get seenWhole(): boolean { return this.shown !== null && this.#blocks().every((b) => this.#sight.has(b) || this.#inSight.has(b)); }
  /** True when the current draft has the same digest as a confirmed `approve_text` that was closed. */
  get confirmedSame(): boolean { const d = this.answer?.digest ?? ""; return d !== "" && d === this.#confirmedDigest; }

  // ---- What came of it ---------------------------------------------------------------------------------------------

  get said(): Said | undefined { return this.keptSays ?? (this.tap ? this.desk.said.get(this.tap) : undefined); }
  /** The effect of this tool: that of his last press, else the newest of its kind, pupil and day. */
  get line(): EffectLine | undefined {
    const own = this.tap ? this.desk.lineAt(effectKey(this.tap)) : undefined;
    if (own || (this.tap && this.desk.said.get(this.tap))) return own;
    return this.desk.linesOf(this.face, this.subject, this.input).at(-1);
  }

  /** The kind of effect that the main button asks for; "" for a job without one. */
  get kind(): string { const k = this.answer?.press?.["kind"]; return typeof k === "string" ? k : ""; }
  /** Whom the main button is about, as the service made its press. */
  get about(): string { const x = this.answer?.press?.["subject"]; return typeof x === "string" ? x : this.subject; }
  /** The pupil it is about; "" for a tool of the whole class. */
  get pupil(): string { return typeof this.input["student"] === "string" ? this.input["student"] : ""; }
  /** The first of two presses is kept, and the second has not gone yet. */
  get chained(): boolean { return this.#second !== null; }
  /** Why the second of two presses did not go out, as a code, until he presses again; else "". */
  get cut(): string { return !this.chained && CUTS.has(this.stopped) ? this.#cutBy : ""; }
  /** He pressed for something to go out, and nobody has answered yet: a page that goes now may lose it. `effect` once it was sent. */
  get unfinished(): { tool: string; pupil: string; effect: string } | null {
    const s = this.tap ? this.desk.said.get(this.tap) : undefined, sent = s !== undefined && isApproval(s.press.do) && (s.how === "waiting" || s.how === "asking");
    return this.chained || sent ? { tool: this.face.kind, pupil: this.pupil, effect: sent && !this.chained ? effectKey(this.tap) : "" } : null;
  }
  /** What stands on the page is what his last main press sent, and nothing he typed since waits: he may go on from it. */
  get went(): boolean { return !this.unkept && this.line !== undefined && this.line.effect === this.#went.effect && canonical(this.answer?.press ?? null) === this.#went.press; }
  /** What "Not this time" would leave out, while he has not left it out already. */
  get leave(): { what: LeftKind; object: string } | null { const x = this.face.leave?.(this.input) ?? null; return x && !this.desk.isLeft(x.what, x.object) ? x : null; }

  #overLimit(): boolean {
    for (const page of this.shown?.view.pages ?? []) {
      for (const b of page.blocks) {
        if (b.is === "edit" && b.limit !== undefined && roomOf(this.textOf(b), b.limit, b.counts).n > b.limit) return true;
      }
    }
    return false;
  }
  /** Why the button of this press is off, as a code; "" when he may press. The first that holds is said. */
  off(p: View["presses"][number]): string {
    const own = this.face.presses?.[p.does], main = this.answer?.press, does = main?.["do"];
    if (this.shown?.example) return own ? p.off ?? "" : "kind_locked";
    const said = this.said?.how, sends = APPROVES.includes(p.does) || Boolean(this.face.approves?.includes(p.does));
    if (this.chained || (sends && this.keptSays?.how === "question") || ((said === "waiting" || said === "asking") && this.#by === p.word)) return "pressed_now";
    const d = this.desk;
    const heldWord = this.heldWord();
    const pressStudent = main ? studentOf(main) : (this.pupil || undefined);
    // What only our store takes carries no digest and may wait for the line: such a press rests on what stands on this page.
    if (own && (!sends || !this.face.effects?.length)) {
      if (heldWord === "not_read_again_yet" || heldWord === "say_why_first") return heldWord;
      const heldReason = Object.keys(this.answer?.saw ?? {}).map((o) => this.held(o, typeof does === "string" ? does : undefined, pressStudent)).find(Boolean);
      // Kept, and only read again: "being kept" would gainsay the line above the key.
      if (heldReason) return heldReason === "being_kept" && heldWord === "kept" ? "kept" : heldReason;
      if (p.off) return p.off;
      if (this.#overLimit()) return "text_too_long";
      if (!this.ready) return this.why || "being_made_ready";
      if (!own && sends && does === "approve_text" && this.confirmedSame) return "nothing_changed";
      // Why he corrects is asked after such a press, and nothing goes out without it (`give`, R92): a key that is off would never open the question.
      if (this.answer?.code && this.answer.code !== "correction_missing") return this.answer.code;
      if (d.board?.store === "restored") return "store_restored";
      return "";
    }
    if (!own && does !== p.does && !p.off) return "kind_locked";
    const kind = typeof main?.["kind"] === "string" ? main["kind"] : "";
    if (sends && kind) {
      const g = d.gateOf(kind);
      if (g.state === "locked") return "kind_locked";
      if (d.restores.length > 0) return "restore_unseen";
      if (d.strays.some((s) => s.kind === kind)) return "stray_unseen";
      if (d.kind === "phone" && onlyOnPc(main as unknown as Press)) return "ready_for_pc";
    }
    const line = this.line;
    if (said === "waiting" || said === "asking") return "pressed_now";
    if (sends && (this.#answerLost.size > 0 || (said === "refused" && this.said?.answer?.is === "refused" && this.said.answer.code === "answer_lost"))) return "answer_lost";
    if (sends && said === "kept" && this.said && APPROVES.includes(this.said.press.do) && !line && !this.#boardCleared.has(this.tap)) return "pressed_now";
    if (heldWord === "not_read_again_yet" || heldWord === "say_why_first") return heldWord;
    const heldReason = Object.keys(this.answer?.saw ?? {}).map((o) => (sends ? this.heldForApproval(o) : this.held(o, typeof does === "string" ? does : undefined, pressStudent))).find(Boolean);
    // Kept, and only read again: "being kept" would gainsay the line above the key.
    if (heldReason) return heldReason === "being_kept" && heldWord === "kept" ? "kept" : heldReason;
    if (line && !line.code.startsWith("restored") && (line.state === "sending" || line.state === "uncertain")) return line.state;
    if (p.off) return p.off;
    if (this.#overLimit()) return "text_too_long";
    const rests = sends ? this.face.off?.(this) ?? "" : "", restsFor = typeof rests === "string" ? rests : rests.code;
    if (restsFor) return restsFor;
    if (!own && line && (line.state === "queued" || line.state === "waiting") && line.effect === this.#went.effect && canonical(main) === this.#went.press) return "nothing_changed";
    // Told to press again once the line is back, he reads the same on the key: no draft comes before that.
    if (!this.ready) return this.why || (this.cut && !d.outbox.line ? "line_away" : "being_made_ready");
    if (!own && sends && does === "approve_text" && this.confirmedSame) return "nothing_changed";
    if (this.answer?.code) return this.answer.code;
    if (d.board?.store === "restored") return "store_restored";
    if (!OFFLINE.has(does as PressName) && (!d.outbox.line || !d.device.online())) return "line_away";
    return this.seenWhole ? "" : "look_all_first";
  }

  /** A press of the view: the one of its part where it has one, else the press that the service made for exactly this draft. */
  press(p: View["presses"][number]): void {
    // Drawn before it went off: the reason stands there now, instead of a button that does nothing.
    if (this.off(p)) { this.desk.touch(); return; }
    this.work.presses++; this.#by = p.word;
    const own = this.face.presses?.[p.does];
    if (own) own(this); else if (this.face.keeps && APPROVES.includes(p.does)) this.#approveKept(); else this.approve();
    this.desk.touch();
  }
  /** Sends the press of this draft, and gives its tap; "" when nothing went. `more` adds what only the page knows, such as the decision behind a choice. */
  approve(more: Record<string, unknown> = {}): string {
    const made = this.answer?.press;
    if (!made) return "";
    const { line } = this, open = line && line.kind === made["kind"] && (line.state === "queued" || line.state === "waiting") ? { replaces: line.effect } : {};
    const tap = this.give({ ...made, ...(APPROVES.includes(String(made["do"])) ? { pages_shown: this.shown!.view.pages.length, ...open } : {}), ...(made["do"] === "approve_text" ? { decided: this.#decided() } : {}), saw: { ...this.answer?.saw }, ...more });
    if (tap) this.#went = { effect: effectKey(tap), press: canonical(made) };
    return tap;
  }
  /** Any press of this tool: the page adds tap, time and device, and what stands in the foot from now on is this press. */
  give(p: Record<string, unknown>, /** He is asked why, above the keys: he corrects, or he chose against the rule (R6, R7 of jobs.md). */ ask?: Why, /** The bytes of a `keep_photo`, from `DevicePort.photo`. */ file?: Blob, /** Edit keys this press carried; unchanged ones are removed from `edits` on `kept`. */ carried?: readonly string[], /** Extra object name(s) this press speaks of when it carries no `saw`. */ about?: string | readonly string[], /** `moment: true` holds a judgement press, or one of `RESTS_TOO`, for 6 seconds on the device so he can take it back (R92). */ options?: { moment?: boolean }): string {
    const tap = newKey("t");
    let whole = this.desk.whole({ saw: {}, ...p, tap, at: this.desk.now(), device: this.desk.kind } as unknown as Press);
    const pressDo = String(p["do"] ?? "");
    const required = ask?.is === "correction" && !hasCorrectionIn(whole as unknown as Record<string, unknown>);
    if (required && this.desk.why?.required) {
      this.stopped = "reason_open_first";
      this.desk.line = { word: "reason_open_first" };
      this.desk.touch();
      return "";
    }
    const dup = this.desk.outbox.duplicateOf(whole);
    if (dup) { this.tap = dup.tap; this.stopped = ""; this.desk.touch(); return dup.tap; }
    const extra = about === undefined ? [] : Array.isArray(about) ? about : [about];
    const objects = [...new Set([...this.desk.objectsOf(whole), ...extra])];
    const student = studentOf(whole as unknown as Record<string, unknown>);
    const subjects = objects.map((o) => pressSubject(pressDo, o, student));
    const carriedKeys = carried ?? (APPROVES.includes(pressDo) ? [] : Object.keys(p).filter((k) => !PRESS_META.has(k)));
    let beforeEdits = structuredClone(this.edits);
    let nextAsk = ask;
    let inheritedCorrection = false;
    if (isApproval(pressDo)) {
      if (this.#answerLost.size > 0) { this.stopped = "answer_lost"; this.desk.touch(); return ""; }
      this.desk.flushMoments();
      const blocked = objects.map((o) => this.heldForApproval(o)).find(Boolean);
      if (blocked) { this.stopped = blocked; this.desk.touch(); return ""; }
      this.#clearEffectTyped();
    } else if (isJudgement(pressDo)) {
      const overlapping = [...this.#holds.values()].filter((h) => h.objects.some((o) => objects.includes(o)));
      const sameSubject = overlapping.filter((h) => h.subjects.some((s) => subjects.includes(s)));
      const otherSubject = overlapping.filter((h) => !h.subjects.some((s) => subjects.includes(s)));
      if (sameSubject.length > 0) {
        const allReplaceable = sameSubject.every((h) => h.phase === "pending" && isJudgement(h.pressDo) && !(this.desk.why?.required && this.desk.why.tap === h.tap) && this.desk.outbox.canCancel(h.tap));
        if (!allReplaceable) {
          const blocked = objects.map((o) => this.held(o, pressDo, student)).find(Boolean) || "being_kept";
          this.stopped = blocked; this.desk.touch(); return "";
        }
        const first = sameSubject[0]!;
        const waitingFirst = this.desk.outbox.waiting.find((x) => x.tap === first.tap);
        const mergedSaw = { ...whole.saw, ...(waitingFirst?.saw ?? first.before) };
        whole = { ...whole, saw: mergedSaw } as Press;
        beforeEdits = structuredClone(first.beforeEdits);
        const oldPress = sameSubject
          .map((o) => this.desk.outbox.waiting.find((x) => x.tap === o.tap) ?? this.desk.said.get(o.tap)?.press)
          .find((op) => op !== undefined && correctionOf(op) !== undefined);
        const prevCorrection = oldPress ? correctionOf(oldPress) : undefined;
        if (prevCorrection !== undefined && CARRIES_CORRECTION.has(pressDo) && !hasCorrectionIn(whole as unknown as Record<string, unknown>)) {
          whole = withCorrection(whole, prevCorrection);
          inheritedCorrection = true;
          if (nextAsk?.is === "correction") nextAsk = undefined;
        } else if (nextAsk?.is === "correction" && !first.askedCorrection) nextAsk = undefined;
        else if (nextAsk?.is === "reason" && !first.askedReason) nextAsk = undefined;
        for (const old of sameSubject) {
          this.desk.dropWhy(old.tap);
          this.desk.outbox.cancel(old.tap);
          this.desk.said.delete(old.tap);
          this.#releaseHold(old.tap);
        }
      }
      if (otherSubject.length > 0) {
        const otherPupilSameKind = otherSubject.every((h) => isJudgement(h.pressDo) && h.pressDo === pressDo && h.student !== student);
        if (!otherPupilSameKind) {
          const blocked = objects.map((o) => this.held(o, pressDo, student)).find(Boolean) || "being_kept";
          this.stopped = blocked; this.desk.touch(); return "";
        }
        for (const old of otherSubject) {
          if (old.phase === "pending" && old.moment && this.desk.outbox.inMoment(old.tap)) {
            this.desk.outbox.releaseMoment(old.tap);
          }
        }
      }
      if (overlapping.length === 0) {
        const blocked = objects.map((o) => this.held(o, pressDo, student)).find(Boolean);
        if (blocked) { this.stopped = blocked; this.desk.touch(); return ""; }
      }
      this.desk.flushMomentsFor(this, objects);
      whole = this.desk.afterOwnChain(whole);
    }
    this.tap = tap; this.stopped = "";
    const useMoment = Boolean(options?.moment && (isJudgement(pressDo) || RESTS_TOO.has(pressDo)) && this.desk.outbox.keeps);
    const hold: Hold = {
      tap, pressDo, ...(student ? { student } : {}), objects, subjects, before: { ...whole.saw },
      carriedKeys: [...carriedKeys], carriedEdits: structuredClone(this.edits), beforeEdits,
      phase: "pending", expected: {}, retries: 0,
      ...(useMoment ? { moment: true } : {}),
      ...(nextAsk?.is === "correction" || inheritedCorrection ? { askedCorrection: true } : {}),
      ...(nextAsk?.is === "reason" ? { askedReason: true } : {}),
    };
    if (makesHold(pressDo)) this.#holds.set(tap, hold);
    else if (objects.length > 0) this.#approvalWait.set(tap, hold);
    this.#recordPressEdits(tap, pressDo, carriedKeys);
    this.desk.give(whole, nextAsk, file, useMoment ? { moment: true } : undefined);
    return tap;
  }
  /**
   * Two messages for one act of his (R2): the second goes out only after `kept` of the first, and only when the new draft shows what he
   * saw. Else it stops here and says so; the first stays kept, and the button is there for the second.
   */
  firstThenApprove(first: Record<string, unknown>): void {
    if (!this.shown) return;
    const second = this.#chain({ after: "", saw: this.#shows(this.shown.view), at: this.desk.clock(), lost: this.desk.outbox.losses });
    const after = this.give(first);
    if (!after) { this.#second = null; return; }
    const how = this.desk.said.get(after)?.how;
    if (how === "refused" || how === "question") { this.#second = null; return; }
    second.after = after;
    if (how === "kept") this.#goOn();
  }
  #chainTimer: ReturnType<typeof setTimeout> | undefined;
  /** Begins the wait for the second press. It ends by itself too: without an answer nothing else would, and the page would never load itself anew. */
  #chain(s: Second): Second {
    this.#second = s; this.stopped = "";
    clearTimeout(this.#chainTimer);
    this.#chainTimer = setTimeout(() => { if (this.#second === s) { this.#cutOff("no_answer_yet"); this.desk.touch(); } }, CHAIN_MS);
    return s;
  }
  /** The second press will not go out, and nothing else would say so: `by` is why. Every end of a chain without a press or a word of its own comes here. */
  #cutOff(by: string, stopped = ""): void {
    const s = this.#second;
    if (!s) return;
    this.#second = null; clearTimeout(this.#chainTimer);
    this.stopped = stopped || (s.kept ? "save_not_out" : "rest_not_sent"); this.#cutBy = by; this.cutRead = false;
    this.#cutKnew = new Set(this.#readBack().map((l) => l.effect));
  }
  #readBack(): EffectLine[] { return this.desk.linesOf(this.face, this.subject, this.input).filter((l) => l.state === "confirmed"); }
  /**
   * The text that a cut "Save" left in the store may go out from another device. Once that save is read back and a draft no older than the
   * board shows the same here, the cut is over, in the foot and wherever else `cut` is told. A text that differs stays "not saved".
   */
  cutSettles(asked = false): void {
    if (!this.cut || !this.face.moved) return;
    const later = this.#readBack().findLast((l) => !this.#cutKnew.has(l.effect));
    if (!later) return;
    // An earlier save of this page that has had its end, or was replaced by the later one: the tool stands for the later one now.
    if (this.line?.effect !== later.effect) {
      const others = [this.line, ...this.desk.linesOf(this.face, this.subject, this.input)].filter((l) => l !== undefined && l.effect !== later.effect) as EffectLine[];
      if (others.some((l) => ["queued", "waiting", "sending", "uncertain"].includes(l.state))) return;
      for (const l of others) this.desk.readLine(l.effect);
      this.tap = "";
      if (this.line?.effect !== later.effect) return;
    }
    if (!this.ready) return;
    const there = this.face.there?.(this), object = there ? `${there.what}:${there.object}` : "";
    // The other device may have changed the text before it saved it: the draft of before would only show what stood here.
    if (object && (this.answer?.saw?.[object] ?? "") !== this.desk.revisionOf(object)) { if (!asked) void this.ask(); return; }
    if (!this.reading && this.face.moved(this) === "") this.stopped = "";
  }
  #goOn(): void {
    const s = this.#second;
    if (!s) return;
    // Nothing is sent later on its own: a line that was lost since his press ends the chain, and what he pressed first stays on its way.
    if (this.desk.outbox.losses !== s.lost || this.why === "line_away") return this.#cutOff("line_broke");
    if (this.why) return this.#cutOff(this.why);
    if (s.kept ? this.unkept || !this.ready || this.#whole < s.kept.from : !this.ready || this.desk.said.get(s.after)?.how !== "kept") return;
    // A reading on its way is waited for; a fact that nobody can read ends it.
    if (this.answer?.code) { if (this.answer.code !== "reading") this.#cutOff(this.answer.code); return; }
    if (this.desk.clock() - s.at > CHAIN_MS) return this.#cutOff("no_answer_yet");
    if (this.#shows(this.shown!.view) !== s.saw) return this.#cutOff("not_as_seen", "not_what_you_saw");
    const off = this.shown!.view.presses.map((p) => p.off).find(Boolean);
    if (off) return this.#cutOff(off);
    this.#second = null;
    if (this.approve()) return;
    // Another press on the same thing came between: `give` has said why on the key, and there it goes with that press.
    const by = this.stopped;
    this.#second = s; this.#cutOff(by === "" ? "any_other" : HELD_WORDS.has(by) ? "other_press_first" : by);
  }
  /** His answer to a question on his own press: nothing is lost before it. */
  settle(choice: "keep_theirs" | "take_mine" | "look"): void {
    const { said } = this, a = said?.answer;
    if (!said || a?.is !== "question") return;
    this.work.presses++;
    if (choice === "look") {
      // Looking keeps the question open so nothing stays waiting without a way on.
      void this.ask();
      this.desk.touch();
      return;
    }
    this.desk.sawNow(a.now);
    if (said === this.keptSays) {
      this.desk.nod(said.press.tap); this.#keepTap = "";
      const his = said.press as unknown as Record<string, unknown>;
      const own = ([his["text"], his["content"]].find((x) => typeof x === "object" && x !== null) ?? his) as Record<string, unknown>;
      const matchesField = (f: string, k: string): boolean => k === f || (this.face.field ? this.face.field(k, "", this.desk)[0] === f : false);
      if (choice === "keep_theirs") {
        const asked = (f: string): boolean => Object.keys(own).some((k) => own[k] !== undefined && matchesField(f, k)), later = Object.fromEntries(Object.entries(this.#waiting).filter(([f]) => !asked(f)));
        if (Object.keys(later).length === 0) { this.edits = {}; this.#keptEdits.clear(); this.#waiting = {}; this.#began.clear(); }
        else {
          // What he typed after that press was in no question: it stays his and goes on its way. Lists that name a field of the question let go of it.
          this.edits = Object.fromEntries(Object.entries(this.edits).filter(([f]) => !asked(f)).map(([f, v]) => [f, Array.isArray(v) ? v.filter((x) => typeof x !== "string" || !asked(x)) : v]));
          for (const m of [this.#keptEdits, this.#began]) for (const f of [...m.keys()]) if (asked(f)) m.delete(f);
          this.#waiting = later;
          this.#sendKeep();
        }
      }
      // He has seen both and takes his own: only fields in this press and shown by the question move to its revision.
      if (choice === "take_mine") {
        const sendNow: Record<string, string> = {};
        const keepLater: Record<string, string> = {};
        for (const [f, v] of Object.entries(this.#waiting)) {
          const inPress = Object.keys(own).some((k) => own[k] !== undefined && matchesField(f, k));
          if (inPress) sendNow[f] = v;
          else keepLater[f] = v;
        }
        for (const [f, b] of this.#began) {
          const hit = a.now.find((n) => n.object === b.object);
          if (!hit) continue;
          const inPress = Object.keys(own).some((k) => own[k] !== undefined && matchesField(f, k));
          if (inPress) b.revision = hit.revision;
        }
        if (Object.keys(sendNow).length > 0 && Object.keys(keepLater).length > 0) {
          this.#waiting = sendNow;
          this.#sendKeep();
          this.#waiting = keepLater;
        } else {
          this.#sendKeep();
        }
      } else void this.ask();
      this.desk.touch();
      return;
    }
    const kept = this.#questionCarried.get(said.press.tap);
    const carried = kept?.carried;
    const opts = kept?.moment ? { moment: true } : undefined;
    this.#questionCarried.delete(said.press.tap);
    this.desk.nod(said.press.tap); this.tap = "";
    if (choice === "keep_theirs") { this.edits = {}; this.#keptEdits.clear(); this.#began.clear(); }
    const { tap: _t, at: _a, device: _d, ...mine } = said.press as unknown as Record<string, unknown>, slot = a.code === "slot_taken" ? a.now.find((n) => n.object.startsWith("effect:"))?.object.slice(7) : undefined;
    // A text is approved anew when what it rests on has moved: the service makes its digest from what stands there now, and he looks at it again.
    if (choice === "take_mine" && (slot || !APPROVES.includes(String(mine["do"])))) {
      const prevSaw = (mine["saw"] ?? {}) as Record<string, string>;
      const newSaw = { ...prevSaw, ...Object.fromEntries(a.now.filter((n) => n.object in prevSaw).map((n) => [n.object, n.revision])) };
      const pressDo = String(mine["do"]);
      const hasStanding = a.code === "judged_since" || a.now.some((n) => STANDING_PREFIXES.some((p) => n.object.startsWith(p)) || STANDING_LABELS.has(n.label));
      if (CARRIES_CORRECTION.has(pressDo) && hasStanding) {
        const nextMine: Record<string, unknown> = { ...mine };
        delete nextMine["correction"];
        if (nextMine["decided"] && typeof nextMine["decided"] === "object") {
          const d = { ...(nextMine["decided"] as Record<string, unknown>) };
          delete d["correction"];
          const decEntry = a.now.find((n) => n.object.startsWith("lesson_decision:"));
          if (decEntry) d["supersedes"] = decEntry.object.slice("lesson_decision:".length);
          nextMine["decided"] = d;
        } else if (pressDo === "record_outcome") {
          const outEntry = a.now.find((n) => n.object.startsWith("outcome:"));
          if (outEntry) nextMine["supersedes"] = outEntry.object.slice("outcome:".length);
        }
        const targetNow = a.now.find((n) => n.object in prevSaw);
        const was = targetNow && targetNow.label && knows(targetNow.label) ? targetNow.label : "checked";
        const fromFace = this.face.pressWord?.(mine);
        const now = fromFace && knows(fromFace) ? fromFace : typeof mine["verdict"] === "string" && knows(mine["verdict"]) ? mine["verdict"] : pressDo;
        this.give({ ...nextMine, saw: newSaw, ...(slot ? { replaces: slot } : {}) }, { is: "correction", was, now }, undefined, carried, undefined, opts);
      } else {
        this.give({ ...mine, saw: newSaw, ...(slot ? { replaces: slot } : {}) }, undefined, undefined, carried, undefined, opts);
      }
    } else void this.ask();
    this.desk.touch();
  }
  /** Told by the desk with every answer to a press of this tool. */
  answered(tap: string, how: Said["how"] | "aside", answer?: PressAnswer): void {
    // His own words never ask him: what his typing began on goes along with each press of this page.
    if (how === "kept") {
      for (const b of this.#began.values()) b.revision = this.desk.ownSince(b.object, b.revision);
      const snap = this.#pressEdits.get(tap);
      this.#pressEdits.delete(tap);
      if (snap) for (const [k, v] of snap) this.#keptEdits.set(k, v);
    } else if (how === "refused" || how === "aside" || how === "question") {
      this.#pressEdits.delete(tap);
    }
    if (this.#flying.has(tap)) { this.#keepAnswered(tap, how); return; }
    if (tap === this.tap && (how === "kept" || how === "refused" || how === "aside")) this.work.until = this.desk.clock();
    const hold = this.#holds.get(tap);
    const waitHold = this.#approvalWait.get(tap);
    let asked = false;
    if (hold) {
      if (how === "refused") {
        if (answer?.is === "refused" && answer.code === "answer_lost" && isApproval(hold.pressDo)) {
          this.#answerLost.add(tap);
        } else {
          this.#answerLost.delete(tap);
          this.#questionCarried.delete(tap);
          this.#releaseHold(tap);
        }
      } else if (how === "aside") {
        this.#answerLost.delete(tap);
        this.#questionCarried.delete(tap);
        this.#releaseHold(tap);
        if (this.tap === tap) this.tap = "";
        this.stopped = "put_aside_why";
      } else if (how === "question") {
        this.#answerLost.delete(tap);
        this.#questionCarried.set(tap, { carried: hold.carriedKeys, ...(hold.moment ? { moment: true } : {}) });
        this.#releaseHold(tap);
      } else if (how === "kept") {
        this.#answerLost.delete(tap);
        this.#questionCarried.delete(tap);
        // Edits stay on the page until the fresh draft arrives in #settleHolds.
        hold.phase = "rereading";
        hold.rereadSince = this.desk.clock();
        hold.expected = answer?.is === "kept" ? { ...answer.revisions } : {};
        asked = true;
        void this.ask();
      }
    } else if (how === "aside" && this.tap === tap) {
      this.#answerLost.delete(tap);
      this.tap = "";
      this.stopped = "put_aside_why";
    } else if (how === "kept") {
      this.#answerLost.delete(tap);
    }
    if (waitHold) {
      if (how === "refused" || how === "aside" || how === "question") {
        if (waitHold.timer !== undefined) clearTimeout(waitHold.timer);
        this.#approvalWait.delete(tap);
      } else if (how === "kept") {
        waitHold.phase = "rereading";
        waitHold.rereadSince = this.desk.clock();
        waitHold.expected = answer?.is === "kept" ? { ...answer.revisions } : {};
        if (!asked) { asked = true; void this.ask(); }
      }
    }
    if (this.#second?.after === tap && how !== "waiting" && how !== "asking") {
      if (how === "kept") { if (!asked) void this.ask(); }
      else this.#second = null;
    }
  }

  /** A copy of what stood before him, no larger than the service sets aside for it. */
  #decided(): Decided {
    const seen: Decided["seen"] = [], read_at = this.desk.board?.read_at ?? this.desk.now();
    let left: number = BOUNDS.seen - 200;
    for (const b of this.shown!.view.pages.flatMap((p) => p.blocks)) {
      const value = [...(b.is === "text" || b.is === "edit" ? b.text : b.is === "list" ? b.lines.map((l) => (l.kind === undefined ? l.text : `${l.kind}: ${l.choice}`)).join("\n") : b.is === "compare" ? `${b.his}\n----\n${b.there}` : `${b.n} / ${b.of}`)].slice(0, 300).join("");
      const line = { what: b.word.slice(0, 100), value, key: isEdit(b) ? b.field : "", revision: "", read_at }, size = bytesIn(canonical(line)) + 1;
      if (size > left || seen.length === 60) break;
      left -= size; seen.push(line);
    }
    return { proposal_by: "nobody", seen, options: this.shown!.view.presses.map((p) => p.word), blind: false, on_paper_first: false };
  }

  // ---- Presses on what is on its way -------------------------------------------------------------------------------

  #clearEffectTyped(): void {
    this.typed.delete("number");
    this.typed.delete("no_number");
    this.typed.delete("number_for");
    this.typed.delete("printer_stopped");
  }
  /** A press on the effect itself. The tool goes on standing for that effect, not for this press. */
  onEffect(p: Record<string, unknown>): void {
    const tap = newKey("t");
    this.work.presses++;
    this.#clearEffectTyped();
    this.desk.give({ saw: {}, ...p, tap, at: this.desk.now(), device: this.desk.kind } as unknown as Press);
  }
  /** He has read what was refused or confirmed; the tool is as before his press, on what stands there now. */
  read(): void {
    if (this.keptSays) { this.desk.nod(this.#keepTap); this.#keepTap = ""; void this.ask(); return; }
    if (this.tap && this.#answerLost.has(this.tap)) return;
    const { line } = this;
    const sentDigest = this.said?.press && "digest" in this.said.press && typeof this.said.press.digest === "string" ? this.said.press.digest : "";
    const digest = sentDigest || this.answer?.digest || "";
    if (line?.state === "confirmed" && digest && (this.said?.press.do === "approve_text" || this.answer?.press?.["do"] === "approve_text")) {
      this.#confirmedDigest = digest;
      this.#confirmedEffect = line.effect;
    }
    this.#clearEffectTyped();
    if (this.tap) this.desk.nod(this.tap);
    if (line) this.desk.readLine(line.effect);
    this.tap = ""; this.stopped = "";
    void this.ask();
  }
}
