/**
 * The model of `lesson_steps` (R77 to R80, R92 of jobs.md): everything that is not drawing. What stands, what he pressed and what became of it,
 * and every press that goes out. `screen/jobs/lesson-steps.ts` draws it.
 */
import { paperKey, stepKey, stuckKey } from "../../../contract/keys.ts";
import type { Content, DailySlot, PaperCandidate, StuckView, UnitView } from "../../../contract/job/kinds/lesson-steps.ts";
import type { PressAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { STUCK_LEVELS, type TestLevel } from "../../../contract/vocabulary.ts";
import type { OpenJob } from "../../job.ts";
import type { StandName } from "../../stand.ts";
import type { JobShown } from "../../transport/port.ts";

export const LEVEL_WORD: Readonly<Record<(typeof STUCK_LEVELS)[number], string>> = {
  nothing: "lesson_steps.nothing",
  partly: "lesson_steps.partly",
  spoken_only: "lesson_steps.spoken_only",
};

export const DIGITS = /^[0-9]{1,32}$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ASK_UNIT_CAP = 8;
export const NO_LINE_CODES = new Set([
  "academy_transport_failed",
  "line_away",
  "store_silent",
  "owner_account_busy",
  "read_failed",
  "not_known_yet",
]);
export const isNoLineCode = (code: string): boolean => NO_LINE_CODES.has(code);

export const stepObject = (student: string, unit: string, step: "preview" | "blank_test"): string => `step:${student}|${unit}|${step}`;
export const dailyObject = (unit: string, level: TestLevel): string => `daily:${unit}:${level}`;
export const stuckObject = (key: string): string => `stuck_point:${key}`;

/** What stands of a step, and since when. */
export interface Stood { is: UnitView["preview"]; day: string }

export interface TrackedTap {
  tap: string;
  do: string;
  /** When he pressed, by the clock of the page. */
  at?: number;
  /** A step: what stood before this press, which a take-back returns to. */
  was?: Stood;
  /** The press that this one takes back. */
  takesBack?: string;
  /** A press that goes with another one of his and is none of its own: the old line closed behind its mended one. */
  partOf?: string;
  /** An answer on a concept: how deep it was, and on which day it was to be asked. */
  before?: { level: string; askOn: string };
  /** This note stands in place of that concept, whose words were wrong. */
  mends?: StuckView;
  /** This close takes away a concept that he should not have noted. */
  withdrawn?: boolean;
  unit?: string;
  step?: "preview" | "blank_test";
  done?: boolean;
  level?: string;
  stuckPoint?: string;
  end?: "wrote_it" | "closed_by_him";
  reason?: string;
  concept?: string;
  askUnit?: string;
  askOn?: string;
  number?: string;
  unitTitle?: string;
  /** The `job.shown` active when `kept` arrived; once a newer draft arrives, the draft speaks (Point 8). */
  keptDraft?: JobShown | null;
  /** Form fields cleared once `waiting` or `kept` was confirmed (Point 5). */
  cleared?: boolean;
}

export interface BothChain {
  unit: string;
  firstTap: string;
  second: { unit: UnitView; level: TestLevel; num: string };
  secondTap?: string;
  stoppedCode?: string;
}

export interface JobState {
  tracked: TrackedTap[];
  readPapers: Map<string, PaperCandidate>;
  noLinePapers: Set<string>;
  refusedPapers: Map<string, string>;
  notFoundPapers: Set<string>;
  chains: Map<string, BothChain>;
  lastContent: Content | null;
  clearedLookupFor: string;
  hooked: boolean;
  /** Stuck concepts whose day has come, in the order he first saw them: one that he has answered stays in its place. */
  asked: string[];
  /** Which opening of the drawer this is, and how many presses there were before it. */
  opened: number;
  since: number;
  /** The unit he had under his thumb when he closed the drawer. */
  looked: string;
  /** What he took back before it went out: the foot names it. */
  undone: string;
  /** The frame's own taking back of what waits in its six seconds. */
  moment: () => boolean;
}

export const STATE = new WeakMap<OpenJob, JobState>();
export function stateOf(job: OpenJob): JobState {
  let s = STATE.get(job);
  if (!s) {
    s = {
      tracked: [],
      readPapers: new Map(),
      noLinePapers: new Set(),
      refusedPapers: new Map(),
      notFoundPapers: new Set(),
      chains: new Map(),
      lastContent: null,
      clearedLookupFor: "",
      hooked: false,
      asked: [],
      opened: 0,
      since: 0,
      looked: "",
      undone: "",
      moment: () => false,
    };
    STATE.set(job, s);
  }
  if (!s.hooked) hookAnswered(job, s);
  return s;
}

export function clearNewStuckForm(job: OpenJob): void {
  job.typed.delete("stuck_concept");
  job.typed.delete("stuck_ask_unit");
  job.typed.delete("stuck_ask_unit_filter");
  job.typed.delete("stuck_ask_on");
  job.typed.delete("stuck_open");
  job.typed.delete("stuck_unit");
  job.typed.delete("stuck_mend");
}

export function clearCloseForm(job: OpenJob, key: string): void {
  job.typed.delete(`stuck_closing:${key}`);
  job.typed.delete(`stuck_reason:${key}`);
}

export function restoreNoteStuckForm(job: OpenJob, s: JobState, t: TrackedTap): void {
  // Only the latest note_stuck tap may restore the form, so an older offline refusal never overwrites a newer press.
  const latest = s.tracked.findLast((x) => x.do === "note_stuck" && !x.stuckPoint);
  if (latest !== t) return;
  if (!job.typed.get("stuck_concept")) {
    job.typed.set("stuck_open", "yes");
    if (t.concept) job.typed.set("stuck_concept", t.concept);
    if (t.askUnit) job.typed.set("stuck_ask_unit", t.askUnit);
    if (t.askOn) job.typed.set("stuck_ask_on", t.askOn);
    if (t.unit) job.typed.set("stuck_unit", t.unit);
    if (t.mends) job.typed.set("stuck_mend", t.mends.key);
  }
}

export function restoreCloseForm(job: OpenJob, s: JobState, t: TrackedTap): void {
  const latest = s.tracked.findLast((x) => x.do === "close_stuck" && x.stuckPoint === t.stuckPoint);
  if (latest !== t) return;
  if (t.stuckPoint && t.end === "closed_by_him" && !job.typed.get(`stuck_reason:${t.stuckPoint}`)) {
    job.typed.set(`stuck_closing:${t.stuckPoint}`, "yes");
    if (t.reason) job.typed.set(`stuck_reason:${t.stuckPoint}`, t.reason);
  }
}

export function hookAnswered(job: OpenJob, s: JobState): void {
  s.hooked = true;
  const orig = job.answered.bind(job);
  job.answered = (tap: string, how: Parameters<OpenJob["answered"]>[1], answer?: PressAnswer): void => {
    orig(tap, how, answer);
    const t = s.tracked.find((x) => x.tap === tap);
    if (t) {
      if (how === "kept") {
        t.keptDraft = job.shown;
        if (t.do === "note_stuck" && !t.stuckPoint && !t.cleared) {
          clearNewStuckForm(job);
          t.cleared = true;
        }
        if (t.do === "close_stuck" && t.stuckPoint && !t.cleared) {
          clearCloseForm(job, t.stuckPoint);
          t.cleared = true;
        }
        // A new line names no object that the frame would read again: without this he could press nothing on it.
        if (t.do === "note_stuck") void job.ask();
        // The mended line is stored: only now the old one goes, so that a line that breaks between them loses nothing.
        if (t.mends) sendWithdraw(job, t.mends, job.desk.word("lesson_steps.mended"), { partOf: t.tap });
      } else if (how === "refused" || how === "question" || how === "aside") {
        if (t.do === "note_stuck" && !t.stuckPoint && t.cleared) {
          restoreNoteStuckForm(job, s, t);
          t.cleared = false;
        }
        if (t.do === "close_stuck" && t.cleared) {
          restoreCloseForm(job, s, t);
          t.cleared = false;
        }
      }
    }
    // Point 3: advance sequential "Both" chain strictly after `kept` of the first press.
    for (const chain of s.chains.values()) {
      if (chain.firstTap !== tap) continue;
      if (how === "kept" && !chain.secondTap && !chain.stoppedCode) {
        const tap2 = sendTakeTest(job, chain.second.unit, chain.second.level, chain.second.num);
        if (tap2) chain.secondTap = tap2;
      } else if (how === "refused" || how === "question" || how === "aside") {
        chain.stoppedCode = answer && "code" in answer ? answer.code : "any_other";
      }
    }
  };
  // The frame takes back what waits in its six seconds, whatever he has pressed since. Here the newest goes first, of any kind: `letGo` does the rest.
  const moment = s.moment = job.takeBack.bind(job);
  job.takeBack = (): boolean => {
    const t = newest(job);
    if (t && !job.desk.outbox.inMoment(t.tap)) return false;
    const name = t ? nameOf(job, t) : "";
    if (!moment()) return false;
    s.undone = name;
    return true;
  };
}

export function recordTap(job: OpenJob, entry: TrackedTap): void {
  const s = stateOf(job);
  s.undone = "";
  s.tracked.push({ at: job.desk.clock(), ...entry });
}
const howOf = (job: OpenJob, t: TrackedTap): string => ("keptDraft" in t ? "kept" : job.desk.said.get(t.tap)?.how ?? "");
const counts = (job: OpenJob, t: TrackedTap): boolean => ["kept", "waiting", "asking"].includes(howOf(job, t));
/** The newest thing that he did here and that still stands: no refused press, none taken back, and no taking back itself. */
export function newest(job: OpenJob): TrackedTap | undefined {
  const gone = new Set<string>();
  for (const t of [...stateOf(job).tracked].reverse()) {
    if (!counts(job, t) || t.partOf) continue;
    if (t.takesBack !== undefined) gone.add(t.takesBack);
    else if (!gone.has(t.tap)) return t;
  }
  return undefined;
}
/** The drawer opens where the lesson is (his word): where he looked last is remembered, and half a line that he wrote stays with its unit. */
export function openedAnew(job: OpenJob): void {
  const s = stateOf(job);
  if (s.opened === job.work.opened) return;
  s.opened = job.work.opened;
  s.since = s.tracked.length;
  s.undone = "";
  s.looked = job.typed.get("at_unit") ?? s.looked;
  for (const k of ["at_unit", "numbers_open", "stuck_at", "stuck_all"]) job.typed.delete(k);
  if (!(job.typed.get("stuck_concept") ?? "").trim() || job.typed.get("stuck_open") !== "yes") clearNewStuckForm(job);
}
/** Where he looked last time, as long as he has not gone anywhere this time. */
export function lookedAt(job: OpenJob, c: Content): string {
  const { looked } = stateOf(job);
  return job.typed.has("at_unit") || looked === unitAt(job, c)?.key || !c.units.some((u) => u.key === looked) ? "" : looked;
}
export function goTo(job: OpenJob, unit: string): void {
  job.typed.set("at_unit", unit);
  for (const k of ["numbers_open", "stuck_at"]) job.typed.delete(k);
  job.desk.touch();
}

/** Point 8: an earlier `kept` press speaks only until a newer draft arrives. */
export function isKeptBeforeNewDraft(job: OpenJob, t: TrackedTap | undefined): boolean {
  if (!t) return false;
  if (job.desk.said.get(t.tap)?.how !== "kept") return false;
  if (!("keptDraft" in t)) return true;
  return t.keptDraft === job.shown;
}

export function latestDailyTap(job: OpenJob, unit: string, level: TestLevel): TrackedTap | undefined {
  return [...stateOf(job).tracked].reverse().find((t) => t.do === "take_test" && t.unit === unit && t.level === level);
}

/** The last press on a stuck concept that still counts: one that he took back within its moment counts for nothing. */
export function latestStuckTap(job: OpenJob, key: string): TrackedTap | undefined {
  return stateOf(job).tracked.findLast((t) => (t.do === "ask_stuck" || t.do === "close_stuck") && t.stuckPoint === key && ("keptDraft" in t || job.desk.said.has(t.tap)));
}

export function contentOf(job: OpenJob): Content | null {
  const c = job.answer?.content;
  if (!c || typeof c !== "object" || !("units" in c)) return null;
  return c as unknown as Content;
}

export function syncLookupCache(job: OpenJob, c: Content): void {
  const s = stateOf(job);
  const res = c.lookup_result;
  if (!res || res.by !== "set") return;
  if (res.refused) {
    // Only transport/no-line errors allow the 2-press offline bypass; an LMS refusal (e.g. paper_missing) keeps Register off.
    if (isNoLineCode(res.refused)) {
      s.noLinePapers.add(res.paper);
      s.refusedPapers.delete(res.paper);
    } else {
      s.refusedPapers.set(res.paper, res.refused);
      s.noLinePapers.delete(res.paper);
    }
    return;
  }
  s.noLinePapers.delete(res.paper);
  s.refusedPapers.delete(res.paper);
  const foundTarget = res.candidates.some((cand) => cand.paperNo === res.paper);
  if (!foundTarget) s.notFoundPapers.add(res.paper);
  for (const cand of res.candidates) {
    s.readPapers.set(cand.paperNo, cand);
    s.notFoundPapers.delete(cand.paperNo);
    s.noLinePapers.delete(cand.paperNo);
    s.refusedPapers.delete(cand.paperNo);
  }
}

export function isReadable(job: OpenJob): boolean {
  return job.shown !== null && job.answer !== undefined && !job.answer.code;
}

export function onlineOf(job: OpenJob): boolean {
  return job.desk.outbox.line && job.desk.device.online();
}

export function titleForDaily(unitTitle: string, level: TestLevel): string {
  return `${unitTitle} DailyTest ${level === "basic" ? "기본" : "발전"}`.slice(0, 120);
}

export function effectiveNumber(job: OpenJob, unit: string, slot: DailySlot): string {
  const typed = job.typed.get(`paper:${unit}:${slot.level}`)?.trim() ?? "";
  if (typed) return typed;
  return slot.number;
}

export function isStoredNumber(slot: DailySlot, num: string): boolean {
  return slot.number !== "" && num === slot.number;
}

export function isNumberVerified(job: OpenJob, slot: DailySlot, num: string): boolean {
  if (!DIGITS.test(num)) return false;
  if (isStoredNumber(slot, num)) return true;
  return stateOf(job).readPapers.has(num);
}

export function dailyStatus(
  job: OpenJob,
  unit: string,
  slot: DailySlot,
): { is: "scored" | "ungraded" | "out" | "registered" | "kept" | "waiting" | "refused" | "ready" | "needs_number"; code: string; paper: string } {
  if (slot.state === "scored") return { is: "scored", code: "", paper: slot.paper };
  if (slot.state === "ungraded") return { is: "ungraded", code: "", paper: slot.paper };
  if (slot.state === "out") return { is: "out", code: "", paper: slot.paper };
  const left = stateOf(job).tracked.findLast((t) => t.unit === unit && t.level === slot.level && (t.do === "take_test" || t.do === "leave_paper"));
  if (left?.do === "leave_paper" && isKeptBeforeNewDraft(job, left)) return { is: DIGITS.test(effectiveNumber(job, unit, slot)) ? "ready" : "needs_number", code: "", paper: "" };
  if (slot.state === "registered") return { is: "registered", code: "", paper: slot.paper };
  const last = latestDailyTap(job, unit, slot.level);
  if (last) {
    const said = job.desk.said.get(last.tap);
    if (isKeptBeforeNewDraft(job, last)) return { is: "kept", code: "", paper: paperKey(last.tap) };
    if (said?.how === "waiting" || said?.how === "asking") return { is: "waiting", code: "", paper: "" };
    if (said?.how === "refused") {
      const code = said.answer && "code" in said.answer ? said.answer.code : "any_other";
      return { is: "refused", code, paper: "" };
    }
  }
  const num = effectiveNumber(job, unit, slot);
  return DIGITS.test(num) ? { is: "ready", code: "", paper: "" } : { is: "needs_number", code: "", paper: "" };
}

export function isSlotFinished(st: ReturnType<typeof dailyStatus>["is"]): boolean {
  return st === "scored" || st === "ungraded" || st === "out" || st === "registered" || st === "kept" || st === "waiting";
}

/** Presses that count for a step, the refused ones left out; what he took back is gone from the pile, with the press that did it. */
function stepPile(job: OpenJob, unit: string, step: "preview" | "blank_test"): { last: TrackedTap | undefined; pile: TrackedTap[]; how: string; code: string } {
  const pile: TrackedTap[] = [];
  let last: TrackedTap | undefined, code = "", how = "";
  for (const t of stateOf(job).tracked) {
    if (t.do !== "keep_step" || t.unit !== unit || t.step !== step) continue;
    const said = job.desk.said.get(t.tap), now = "keptDraft" in t ? "kept" : said?.how ?? "";
    if (now !== "kept" && now !== "waiting" && now !== "asking") { if (now === "refused") code = said?.answer && "code" in said.answer ? said.answer.code : "any_other"; continue; }
    code = ""; last = t; how = now;
    if (t.takesBack === undefined) pile.push(t); else { const i = pile.findIndex((x) => x.tap === t.takesBack); if (i >= 0) pile.splice(i, 1); }
  }
  return { last, pile, how, code };
}
/** How a step stands: his press at once, and apart from it whether the store has it. */
export interface StepStand extends Stood { /** Pressed, and not in the store yet: on its way, or waiting for the line. */ given: "" | "now" | "line"; refused: string; /** His own press of this opening that stands: it can be taken back whole. */ own: string }
export function stepStand(job: OpenJob, u: UnitView, step: "preview" | "blank_test"): StepStand {
  const store: Stood = step === "preview" ? { is: u.preview, day: u.preview_day } : { is: u.blank_test, day: u.blank_test_day };
  const { last, pile, how, code } = stepPile(job, u.key, step), waits = how === "waiting" || how === "asking";
  const mine = last && (waits || isKeptBeforeNewDraft(job, last));
  const now: Stood = !mine ? store : last.takesBack !== undefined ? last.was ?? store : { is: last.done ? "done" : "not_done_today", day: job.day };
  // Another device may have spoken since: then what stands is not his press any more.
  const top = pile.at(-1), own = top && (top.done ? "done" : "not_done_today") === now.is && now.day === job.day ? top.tap : "";
  return { ...now, given: !waits ? "" : onlineOf(job) ? "now" : "line", refused: code, own };
}
/** Why a step takes no press just now. One on its way holds nothing (R92: a step is no approval): the next press waits behind it in the outbox. */
export function stepOff(job: OpenJob, ready: boolean): string {
  return ready ? "" : job.why || "being_made_ready";
}

function sendStep(job: OpenJob, unit: string, step: "preview" | "blank_test", done: boolean, was: Stood, takesBack?: string): void {
  const tap = job.give({ do: "keep_step", student: job.subject, unit, step, done, on: job.day, ...(takesBack ? { takes_back: stepKey(takesBack) } : {}) }, undefined, undefined, undefined, stepObject(job.subject, unit, step));
  if (!tap) return;
  const entry: TrackedTap = { tap, do: "keep_step", unit, step, done, was, ...(takesBack ? { takesBack } : {}) };
  if (job.desk.said.get(tap)?.how === "kept") entry.keptDraft = job.shown;
  recordTap(job, entry);
  job.desk.touch();
}

/** A second tap of the same finger is no second thought. */
const HURRY_MS = 600;
/** So long an old mark, asked about once, waits for the second press. */
const ARMED_MS = 5000;
export const armKey = (what: string): string => `armed:${what}`;
export const isArmed = (job: OpenJob, what: string): boolean => job.typed.get(armKey(what)) === "yes";
function arm(job: OpenJob, what: string): void {
  job.typed.set(armKey(what), "yes");
  setTimeout(() => { if (job.typed.delete(armKey(what))) job.desk.touch(); }, ARMED_MS);
  job.desk.touch();
}

/**
 * One press on a step. Where it stands so already by his own press of this opening, that press is taken back and what stood before is there
 * again, "open" included. A mark of another day asks once, and then becomes "not done": the store has no other way back for it.
 */
export function pressStep(job: OpenJob, u: UnitView, step: "preview" | "blank_test", done: boolean): void {
  if (!isReadable(job) || stepOff(job, true)) return;
  const x = stepStand(job, u, step), { last, pile } = stepPile(job, u.key, step), id = `${u.key}:${step}`;
  if (last?.at !== undefined && job.desk.clock() - last.at < HURRY_MS) return;
  if (x.is !== (done ? "done" : "not_done_today")) { sendStep(job, u.key, step, done, { is: x.is, day: x.day }); return; }
  if (x.own) { sendStep(job, u.key, step, false, pile.at(-1)?.was ?? { is: "open", day: "" }, x.own); return; }
  if (!done) return;
  if (!isArmed(job, id)) { arm(job, id); return; }
  job.typed.delete(armKey(id));
  sendStep(job, u.key, step, false, { is: x.is, day: x.day });
}

export function sendTakeTest(job: OpenJob, unit: UnitView, level: TestLevel, num: string, takesBack?: string): string {
  if (!isReadable(job) || !onlineOf(job)) return "";
  const title = titleForDaily(unit.title, level);
  const obj = dailyObject(unit.key, level);
  const tap = job.give({ do: "take_test", student: job.subject, unit: unit.key, level, number: num, title, on: job.day }, undefined, undefined, undefined, obj);
  if (!tap) return "";
  const entry: TrackedTap = { tap, do: "take_test", unit: unit.key, unitTitle: unit.title, level, number: num, ...(takesBack ? { takesBack } : {}) };
  if (job.desk.said.get(tap)?.how === "kept") entry.keptDraft = job.shown;
  recordTap(job, entry);
  job.typed.delete(`confirm_unchecked:${unit.key}:${level}`);
  job.desk.touch();
  return tap;
}

export function effectiveAskOn(job: OpenJob, c: Content, fieldKey: string): string {
  const picked = (job.typed.get(fieldKey) ?? "").trim();
  if (DAY_RE.test(picked)) return picked;
  return c.next_lesson;
}

export function sendNoteStuck(job: OpenJob, c: Content, level: (typeof STUCK_LEVELS)[number]): void {
  if (!isReadable(job)) return;
  const concept = (job.typed.get("stuck_concept") ?? "").trim();
  if (!concept) return;
  const askOn = effectiveAskOn(job, c, "stuck_ask_on");
  if (!DAY_RE.test(askOn)) return;
  const askUnit = job.typed.get("stuck_ask_unit") ?? "";
  // At the step where he pressed: there the pupil stumbled.
  const unit = job.typed.get("stuck_unit") ?? unitAt(job, c)?.key ?? c.current_unit;
  const mends = stuckOf(c, job.typed.get("stuck_mend") ?? "");
  // Nothing is mended: nothing goes out.
  if (mends && mends.concept === concept && mends.level === level && mends.ask_unit === askUnit && mends.ask_on === askOn) { clearNewStuckForm(job); job.desk.touch(); return; }
  const tap = job.give({
    do: "note_stuck",
    student: job.subject,
    concept,
    level,
    ...(unit ? { unit } : {}),
    on: job.day,
    ask_on: askOn,
    ...(askUnit ? { ask_unit: askUnit } : {}),
  });
  if (!tap) return;
  const how = job.desk.said.get(tap)?.how;
  const entry: TrackedTap = {
    tap,
    do: "note_stuck",
    concept,
    level,
    ...(unit ? { unit } : {}),
    ...(askUnit ? { askUnit } : {}),
    askOn,
    ...(mends ? { mends } : {}),
  };
  if (how === "kept") entry.keptDraft = job.shown;
  // Point 5: empty the form ONLY by `kept` or by `waiting`, never on `refused`!
  if (how === "waiting" || how === "asking" || how === "kept") {
    clearNewStuckForm(job);
    entry.cleared = true;
  }
  recordTap(job, entry);
  job.desk.touch();
}

const stuckOf = (c: Content, key: string): StuckView | undefined => [...c.stuck_due, ...c.stuck_other, ...c.stuck_closed_today].find((k) => k.key === key);
/** Whether the contract has a press that takes a noted concept back whole, as it has for a step. */
const TAKES_NOTE_BACK = pressSchema.options.some((o) => o.shape.do.value === "note_stuck" && "takes_back" in o.shape);
/** What takes away a concept that he should not have noted, or not so. Without a take-back in the contract it is closed, and the reason says why. */
export const withdrawal = (k: StuckView, student: string, day: string, reason: string, whole = TAKES_NOTE_BACK): Record<string, unknown> => whole
  ? { do: "note_stuck", student, concept: k.concept, level: k.level, ...(k.unit ? { unit: k.unit } : {}), on: day, ask_on: k.ask_on || day, takes_back: k.key }
  : { do: "close_stuck", stuck_point: k.key, end: "closed_by_him", reason, on: day, saw: { [stuckObject(k.key)]: k.revision } };
function sendWithdraw(job: OpenJob, k: StuckView, reason: string, more: Pick<TrackedTap, "partOf" | "takesBack">): boolean {
  const tap = job.give(withdrawal(k, job.subject, job.day, reason), undefined, undefined, undefined, stuckObject(k.key));
  if (!tap) return false;
  recordTap(job, { tap, do: "close_stuck", stuckPoint: k.key, end: "closed_by_him", concept: k.concept, withdrawn: true, cleared: true, ...more, ...(job.desk.said.get(tap)?.how === "kept" ? { keptDraft: job.shown } : {}) });
  job.desk.touch();
  return true;
}
/** A note that has not left this device goes as if it had never been written. */
function dropNote(job: OpenJob, t: TrackedTap): boolean {
  const { desk } = job;
  if (!desk.outbox.canCancel(t.tap) || !desk.outbox.cancel(t.tap)) return false;
  desk.said.delete(t.tap);
  if (job.tap === t.tap) job.tap = "";
  desk.touch();
  return true;
}
const noteOf = (job: OpenJob, key: string): TrackedTap | undefined => stateOf(job).tracked.find((t) => t.do === "note_stuck" && stuckKey(t.tap) === key);
/** A concept noted today can be written anew, once it is stored or as long as it lies here. */
export const canMend = (job: OpenJob, x: Crack): boolean => { const t = noteOf(job, x.k.key); return x.is === "new" && (!x.loose || (t !== undefined && job.desk.outbox.canCancel(t.tap))); };
/** Its line lies in the field again. What is not sent yet is simply another line; what is stored is mended by the next press on a depth. */
export function startMend(job: OpenJob, x: Crack): void {
  const t = noteOf(job, x.k.key), { k } = x;
  clearNewStuckForm(job);
  if (!(t && dropNote(job, t))) { if (x.loose) return; job.typed.set("stuck_mend", k.key); }
  job.typed.set("stuck_concept", k.concept);
  if (k.ask_unit) job.typed.set("stuck_ask_unit", k.ask_unit);
  if (k.ask_on) job.typed.set("stuck_ask_on", k.ask_on);
  if (k.unit) job.typed.set("stuck_unit", k.unit);
  job.typed.set("stuck_open", "yes");
  job.desk.touch();
}

/** Still stuck after all: the closed one stays closed, and the same line is noted again. `back`: he took the closing back, so it is asked on the day it was to be. */
export function sendReopenStuck(job: OpenJob, c: Content, k: StuckView, back?: string): void {
  if (!isReadable(job)) return;
  const askOn = back !== undefined ? (k.ask_on > job.day ? k.ask_on : job.day) : effectiveAskOn(job, c, `stuck_ask_on:${k.key}`);
  if (!DAY_RE.test(askOn)) return;
  const tap = job.give(
    {
      do: "note_stuck",
      student: job.subject,
      concept: k.concept,
      level: k.level,
      ...(k.unit ? { unit: k.unit } : {}),
      on: job.day,
      ask_on: askOn,
      ...(k.ask_unit ? { ask_unit: k.ask_unit } : {}),
    },
    undefined,
    undefined,
    undefined,
    stuckObject(k.key),
  );
  if (!tap) return;
  const entry: TrackedTap = {
    tap,
    do: "note_stuck",
    stuckPoint: k.key,
    concept: k.concept,
    level: k.level,
    unit: k.unit,
    askUnit: k.ask_unit,
    askOn,
    ...(back !== undefined ? { takesBack: back } : {}),
  };
  if (job.desk.said.get(tap)?.how === "kept") entry.keptDraft = job.shown;
  recordTap(job, entry);
  job.desk.touch();
}

export function sendAskStuck(job: OpenJob, c: Content, k: StuckView, level: (typeof STUCK_LEVELS)[number], /** The answer that this one takes back, and the day that stood before it. */ back?: { tap: string; askOn: string }): void {
  if (!isReadable(job)) return;
  const askOn = back?.askOn ?? effectiveAskOn(job, c, `stuck_ask_on:${k.key}`);
  if (!DAY_RE.test(askOn)) return;
  // Point 8: ALWAYS send k.revision (the revision of the draft he saw), never desk.revisionOf.
  const tap = job.give({
    do: "ask_stuck",
    stuck_point: k.key,
    level,
    ask_on: askOn,
    ...(k.ask_unit ? { ask_unit: k.ask_unit } : {}),
    saw: { [stuckObject(k.key)]: k.revision },
  }, undefined, undefined, undefined, undefined, back ? undefined : { moment: true });
  if (!tap) return;
  const entry: TrackedTap = { tap, do: "ask_stuck", stuckPoint: k.key, concept: k.concept, level, askOn, ...(back ? { takesBack: back.tap } : { before: { level: k.level, askOn: k.ask_on } }) };
  if (job.desk.said.get(tap)?.how === "kept") entry.keptDraft = job.shown;
  recordTap(job, entry);
  job.desk.touch();
}

export function sendCloseStuck(job: OpenJob, k: StuckView, end: "wrote_it" | "closed_by_him", reason?: string): void {
  if (!isReadable(job)) return;
  if (end === "closed_by_him" && !reason?.trim()) return;
  const trimmed = reason?.trim() ?? "";
  // Point 8: ALWAYS send k.revision (the revision of the draft he saw), never desk.revisionOf.
  const tap = job.give({
    do: "close_stuck",
    stuck_point: k.key,
    end,
    ...(end === "closed_by_him" ? { reason: trimmed } : {}),
    on: job.day,
    saw: { [stuckObject(k.key)]: k.revision },
  }, undefined, undefined, undefined, undefined, { moment: true });
  if (!tap) return;
  const how = job.desk.said.get(tap)?.how;
  const entry: TrackedTap = { tap, do: "close_stuck", stuckPoint: k.key, concept: k.concept, end, ...(trimmed ? { reason: trimmed } : {}) };
  if (how === "kept") entry.keptDraft = job.shown;
  // Point 5: empty the close form ONLY by `kept` or by `waiting`, never on `refused`!
  if (how === "waiting" || how === "asking" || how === "kept") {
    clearCloseForm(job, k.key);
    entry.cleared = true;
  }
  recordTap(job, entry);
  job.desk.touch();
}

export function openPrint(job: OpenJob, papers: readonly string[]): void {
  if (papers.length === 0) return;
  void job.desk.openJob("print", job.subject, {
    subject: job.subject,
    student: job.subject,
    day: job.day,
    thing: papers[0]!,
    papers: [...papers],
  });
}

// ---- What the face draws -------------------------------------------------------------------------------------

/** The units in the order of the book; the draft names today's first. */
export function inBookOrder(c: Content): UnitView[] {
  const now = c.units.filter((u) => u.when === "today");
  return [...c.units.filter((u) => u.when === "behind"), ...now, ...c.units.filter((u) => u.when === "ahead")];
}
/** The step under his thumb: the one he pressed, else today's. */
export function unitAt(job: OpenJob, c: Content): UnitView | undefined {
  const at = job.typed.get("at_unit");
  return c.units.find((u) => u.key === at) ?? c.units.find((u) => u.key === c.current_unit) ?? c.units[0];
}
/** The number as the board has it (1.4), else as the draft names it. */
export function unitNo(job: OpenJob, key: string, printed: string): string {
  const all = job.desk.pupils().flatMap((p) => p.units), known = all.find((x) => x.key === key)?.no;
  if (known) return known;
  // The board shows only units with work; the number of the chapter is the same for the one it does not show.
  const sibling = stateOf(job).lastContent?.units.map((u) => ({ u, no: all.find((x) => x.key === u.key)?.no ?? "" })).find((x) => x.no.endsWith(`.${x.u.printed_no}`) && x.u.printed_no !== "");
  return sibling && printed && stateOf(job).lastContent!.units.some((u) => u.key === key) ? sibling.no.slice(0, -sibling.u.printed_no.length) + printed : printed;
}
/** 2027-01-14 as he says it: 1/14, and today by its word. */
export function dayWord(job: OpenJob, day: string): string {
  if (!DAY_RE.test(day)) return day;
  return day === job.day ? job.desk.word("today") : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
}

/** How a plate stands: `up` is wanted, `down` is done, `half` rests until the next lesson; a paper has three depths between. */
export type Lies = "up" | "chosen" | "printed" | "sat" | "half" | "down";
const PAPER_LIES: Readonly<Record<ReturnType<typeof dailyStatus>["is"], Lies>> = { ready: "up", needs_number: "up", refused: "up", waiting: "chosen", kept: "chosen", registered: "chosen", out: "printed", ungraded: "sat", scored: "down" };
/** Done, or put off to the next lesson; all else is left to do. */
export const isLeft = (x: Lies): boolean => x !== "down" && x !== "half";
/** One of the two papers: what it is, why it takes no press, and what is known of its number. */
export interface SlotStand {
  slot: DailySlot; level: TestLevel; is: ReturnType<typeof dailyStatus>["is"]; code: string; paper: string; num: string;
  /** `up`: wanted. Then it sinks: chosen, printed, sat, and only a marked one lies flat. */ lies: Lies; open: boolean; /** Its number was read, so that one press takes it. */ sure: boolean; off: string;
  found?: PaperCandidate; armed: boolean; noLine: boolean; refused: string; notFound: boolean; editing: boolean;
}
export interface DailyStand { slots: SlotStand[]; same: boolean; bothOff: string; both: boolean; /** Chosen, and not printed. */ toPrint: SlotStand[]; stopped: string }
export function dailyStand(job: OpenJob, c: Content, u: UnitView, ready: boolean): DailyStand {
  const s = stateOf(job), online = onlineOf(job), nums = [effectiveNumber(job, u.key, u.basic), effectiveNumber(job, u.key, u.advanced)];
  const same = !c.skip_advanced && DIGITS.test(nums[0]!) && nums[0] === nums[1];
  const slots = (c.skip_advanced ? [u.basic] : [u.basic, u.advanced]).map((slot): SlotStand => {
    const st = dailyStatus(job, u.key, slot), num = effectiveNumber(job, u.key, slot), digits = DIGITS.test(num), stored = isStoredNumber(slot, num), found = digits ? s.readPapers.get(num) : undefined;
    const noLine = digits && !stored && s.noLinePapers.has(num), refused = digits && !stored && !found ? s.refusedPapers.get(num) ?? "" : "", sure = isNumberVerified(job, slot, num);
    const off = !ready ? job.why || "being_made_ready" : !online ? "line_away" : job.heldForApproval(dailyObject(u.key, slot.level))
      || (!digits ? "paper_has_no_number" : same ? "lesson_steps.same_number" : !sure && !noLine ? refused || "lesson_steps.check_paper_first" : "");
    return {
      slot, level: slot.level, ...st, num, lies: PAPER_LIES[st.is], open: !isSlotFinished(st.is), sure, off, ...(found ? { found } : {}), noLine, refused,
      armed: noLine && job.typed.get(`confirm_unchecked:${u.key}:${slot.level}`) === num, notFound: digits && !stored && !found && s.notFoundPapers.has(num), editing: job.typed.get(`editing_num:${u.key}:${slot.level}`) === "yes",
    };
  });
  const chain = s.chains.get(u.key), running = Boolean(chain && !chain.secondTap && !chain.stoppedCode), both = slots.length === 2 && slots.every((x) => x.open);
  const bothOff = !ready ? job.why || "being_made_ready" : !online ? "line_away" : running ? "pressed_now"
    : slots.map((x) => job.heldForApproval(dailyObject(u.key, x.level))).find(Boolean) || (same ? "lesson_steps.same_number" : slots.every((x) => x.sure) ? "" : "lesson_steps.both_need_both");
  return { slots, same, both, bothOff, toPrint: slots.filter((x) => (x.is === "registered" || x.is === "kept") && x.paper !== ""), stopped: chain?.stoppedCode ?? "" };
}
/** Takes one paper. A number that nobody could read, without a line to the LMS, is asked about once. */
export function pressPaper(job: OpenJob, u: UnitView, x: SlotStand): void {
  if (x.off) return;
  if (x.noLine && !x.sure && !x.armed) { job.typed.set(`confirm_unchecked:${u.key}:${x.level}`, x.num); job.desk.touch(); return; }
  sendTakeTest(job, u, x.level, x.num);
}
/** Both papers with one press: the second goes only after the first is kept (R2). */
export function pressBoth(job: OpenJob, u: UnitView, d: DailyStand): void {
  const [basic, advanced] = d.slots;
  if (d.bothOff || !d.both || !basic || !advanced) return;
  const firstTap = sendTakeTest(job, u, "basic", basic.num);
  if (!firstTap) return;
  const chain: BothChain = { unit: u.key, firstTap, second: { unit: u, level: "advanced", num: advanced.num } }, first = job.desk.said.get(firstTap);
  stateOf(job).chains.set(u.key, chain);
  if (first?.how === "kept") { const tap = sendTakeTest(job, u, "advanced", advanced.num); if (tap) chain.secondTap = tap; }
  else if (first?.how === "refused" || first?.how === "question") chain.stoppedCode = first.answer && "code" in first.answer ? first.answer.code : "any_other";
  job.desk.touch();
}
/** A paper that he chose and that is not printed goes back into the drawer; one of another day asks once. */
export function letPaperGo(job: OpenJob, u: UnitView, x: SlotStand, ready: boolean): void {
  const object = dailyObject(u.key, x.level), id = `${u.key}:${x.level}`, mine = stateOf(job).tracked.find((t) => t.do === "take_test" && paperKey(t.tap) === x.paper);
  if (!ready || x.paper === "" || (x.is !== "registered" && x.is !== "kept") || job.heldForApproval(object)) return;
  if (mine ? mine.at !== undefined && job.desk.clock() - mine.at < HURRY_MS : !isArmed(job, id)) { if (!mine) arm(job, id); return; }
  job.typed.delete(armKey(id));
  sendLeavePaper(job, u, x);
}
function sendLeavePaper(job: OpenJob, u: UnitView, x: SlotStand, takesBack?: string): void {
  const tap = job.give({ do: "leave_out", what: "paper", object: x.paper, student: job.subject, on: job.day, in_force: true }, undefined, undefined, undefined, dailyObject(u.key, x.level));
  if (!tap) return;
  const s = stateOf(job), entry: TrackedTap = { tap, do: "leave_paper", unit: u.key, level: x.level, ...(takesBack ? { takesBack } : {}) };
  if (job.desk.said.get(tap)?.how === "kept") entry.keptDraft = job.shown;
  s.chains.delete(u.key);
  recordTap(job, entry);
  job.desk.touch();
}

type Level = (typeof STUCK_LEVELS)[number];
/** A stuck concept as it stands now, his press of just now included. */
export interface Crack {
  k: StuckView; level: Level;
  /** `due`: to be asked today; `asked`: asked today, still stuck; `mended`: he wrote it; `left`: he stopped asking; `open`: its day has not come; `new`: noted today; `again`: closed today, and still stuck after all. */
  is: "due" | "asked" | "mended" | "left" | "open" | "new" | "again";
  given: "" | "moment" | "now" | "line"; refused: string; reason: string;
  /** Only here, so that nothing can be pressed on it yet. */ loose: boolean;
  /** The frame can still take it back whole. */ back: boolean;
}
/** A concept that he put off to the next lesson today does not come back today because it is tied to this unit. */
const dueNow = (job: OpenJob, c: Content, k: StuckView): boolean => k.due && !(k.ask_on > job.day && k.ask_on === c.next_lesson);
function crackOf(job: OpenJob, c: Content, k: StuckView): Crack {
  const last = latestStuckTap(job, k.key), said = last && job.desk.said.get(last.tap), kept = last !== undefined && "keptDraft" in last, waits = said?.how === "waiting" || said?.how === "asking";
  const speaks = last !== undefined && (waits || isKeptBeforeNewDraft(job, last)), refused = !kept && said?.how === "refused" ? (said.answer && "code" in said.answer ? said.answer.code : "any_other") : "";
  const ended = speaks && last.do === "close_stuck" ? last.end ?? "" : speaks ? "" : k.ended_how, asked = last?.do === "ask_stuck" && last.takesBack === undefined && (speaks || kept);
  const again = stateOf(job).tracked.findLast((t) => t.do === "note_stuck" && t.stuckPoint === k.key), notAgain = again && !("keptDraft" in again) ? job.desk.said.get(again.tap) : undefined;
  return {
    k, level: (speaks && last.do === "ask_stuck" ? last.level : k.level) as Level, loose: false,
    refused: refused || (notAgain?.how === "refused" ? (notAgain.answer && "code" in notAgain.answer ? notAgain.answer.code : "any_other") : ""),
    is: ended ? (ended === "wrote_it" ? "mended" : "left") : asked ? "asked" : dueNow(job, c, k) ? "due" : k.found_on === job.day ? "new" : "open",
    given: !waits ? "" : job.desk.outbox.inMoment(last!.tap) ? "moment" : onlineOf(job) ? "now" : "line",
    reason: last?.do === "close_stuck" && last.reason && (waits || refused) ? last.reason : k.end_reason,
    back: waits && job.momentObjects().at(-1)?.tap === last!.tap,
  };
}
/** What he noted here and the draft does not have yet. */
function looseCracks(job: OpenJob, c: Content): Crack[] {
  return stateOf(job).tracked.filter((t) => t.do === "note_stuck").flatMap((t): Crack[] => {
    const how = job.desk.said.get(t.tap)?.how, waits = how === "waiting" || how === "asking", key = stuckKey(t.tap);
    if (!waits && !isKeptBeforeNewDraft(job, t)) return [];
    if ([...c.stuck_due, ...c.stuck_other, ...c.stuck_closed_today].some((k) => k.key === key)) return [];
    const title = (u: string | undefined): string => [...c.units, ...c.all_units].find((x) => x.key === u)?.title ?? "";
    return [{
      k: { key, revision: "", concept: t.concept ?? "", level: (t.level ?? "nothing") as Level, unit: t.unit ?? "", unit_title: title(t.unit), ask_unit: t.askUnit ?? "", ask_unit_title: title(t.askUnit), found_on: job.day, ask_on: t.askOn ?? c.next_lesson, due: false, ended_how: "", ended_on: "", end_reason: "" },
      level: (t.level ?? "nothing") as Level, is: "new", given: !waits ? "" : onlineOf(job) ? "now" : "line", refused: "", reason: "", loose: true, back: false,
    }];
  });
}
/** He took it away himself, here: its line goes with it. */
const isWithdrawn = (job: OpenJob, key: string): boolean => stateOf(job).tracked.some((t) => t.withdrawn === true && t.stuckPoint === key && counts(job, t));
function newerOf(job: OpenJob, all: readonly Crack[], x: Crack): Crack | undefined {
  const ended = x.is === "mended" || x.is === "left", t = stateOf(job).tracked.findLast((q) => q.do === "note_stuck" && (q.stuckPoint === x.k.key || q.mends?.key === x.k.key) && all.some((y) => y.k.key === stuckKey(q.tap)));
  // The old words stay in sight when only the new ones came through.
  if (t && !(t.mends && stateOf(job).tracked.some((q) => q.partOf === t.tap && !counts(job, q)))) return all.find((y) => y.k.key === stuckKey(t.tap));
  // On another device nothing is known of the press; the same line at the same unit, noted today and open, says it.
  return ended ? all.find((y) => y !== x && y.is !== "mended" && y.is !== "left" && y.k.found_on === job.day && y.k.concept === x.k.concept && y.k.unit === x.k.unit) : undefined;
}
/** Of what is to be asked today only so many lines stand in sight that the plates keep their place: the next ones that wait, and the answer he gave last. */
export function inView(job: OpenJob, today: readonly Crack[]): { shown: Crack[]; wide: ReadonlySet<string>; folded: number } {
  const s = stateOf(job), cap = job.size === "pc" ? 2 : 1, next = today.filter((x) => x.is === "due" && !x.given).slice(0, cap), wide = new Set(next.map((x) => x.k.key));
  const keys = s.tracked.slice(s.since).filter((t) => t.stuckPoint !== undefined && counts(job, t)).flatMap((t) => (t.do === "note_stuck" ? [stuckKey(t.tap)] : [t.stuckPoint!])), last = today.find((x) => x.k.key === keys.at(-1));
  const shown = today.length <= cap ? [...today] : today.filter((x) => next.includes(x) || x === last || x.refused !== "" || job.typed.get("stuck_at") === x.k.key || job.typed.get(`stuck_closing:${x.k.key}`) === "yes");
  return { shown: job.typed.get("stuck_all") === "yes" ? [...today] : shown.length > 0 ? shown : today.slice(0, 1), wide, folded: today.length - Math.max(1, shown.length) };
}
/** Above the tread what is asked today, in a place that stays; in its riser what broke at this step; the rest below. */
export function cracks(job: OpenJob, c: Content, at: string): { today: Crack[]; here: Crack[]; other: Crack[]; all: Crack[] } {
  const s = stateOf(job), every = [...[...c.stuck_due, ...c.stuck_other, ...c.stuck_closed_today].map((k) => crackOf(job, c, k)), ...looseCracks(job, c)].filter((x) => !isWithdrawn(job, x.k.key));
  // One line for one concept: where he noted it again, or mended its words, the newer one stands in the place of the older.
  const over = new Map<Crack, Crack>();
  for (const x of every) { const y = newerOf(job, every, x); if (y) { over.set(x, y); if (y.is === "new" && (x.is === "mended" || x.is === "left")) y.is = "again"; } }
  const all = every.filter((x) => !over.has(x));
  for (const x of all) if (x.is === "due" && !s.asked.includes(x.k.key)) s.asked.push(x.k.key);
  const today = [...new Set(s.asked.flatMap((key) => { let x = every.find((q) => q.k.key === key); for (let n = 0; x && over.has(x) && n < every.length; n++) x = over.get(x); return x && !over.has(x) ? [x] : []; }))], others = all.filter((x) => !today.includes(x));
  // What he wrote down last stands first: he looks there for it.
  const here = others.filter((x) => x.k.unit === at).sort((a, b) => Number(b.is === "new") - Number(a.is === "new") || Number(b.loose) - Number(a.loose) || b.k.found_on.localeCompare(a.k.found_on));
  return { today, here, other: others.filter((x) => x.k.unit !== at), all };
}
/** The last note that was refused, while its line lies in the form again. */
export function refusedNote(job: OpenJob): string {
  const t = stateOf(job).tracked.findLast((x) => x.do === "note_stuck" && !x.stuckPoint), said = t && job.desk.said.get(t.tap);
  return said?.how === "refused" ? (said.answer && "code" in said.answer ? said.answer.code : "any_other") : "";
}
/** Takes back the answer on a concept that still waits in its six seconds; a reason that he typed for it lies in its field again. */
export function backStuck(job: OpenJob, key: string): void {
  const t = latestStuckTap(job, key), s = stateOf(job);
  if (!t || job.momentObjects().at(-1)?.tap !== t.tap) return;
  const name = nameOf(job, t);
  if (!s.moment()) return;
  s.undone = name;
  if (t.reason) { job.typed.set(`stuck_closing:${key}`, "yes"); job.typed.set(`stuck_reason:${key}`, t.reason); }
  job.desk.touch();
}
/**
 * Ctrl+Z, once the newest thing does not wait in its moment: that one goes back, of whatever kind it is, by what the contract has for it.
 * Never an older one in its place: then he hears that nothing can be taken back here.
 */
export function letGo(job: OpenJob): boolean {
  const c = contentOf(job), t = newest(job), s = stateOf(job);
  if (!c || !t || !isReadable(job)) return false;
  const u = c.units.find((x) => x.key === t.unit), name = nameOf(job, t);
  // What goes back is seen: its step comes under his thumb.
  const seen = (): true => { if (u && unitAt(job, c)?.key !== u.key) goTo(job, u.key); return true; };
  // It is on its way, or the draft does not have it yet; `give` says itself why it took none.
  const soon = (): true => { job.stopped = "being_kept"; return true; };
  const went = (n: number): boolean => s.tracked.length > n || job.stopped !== "";
  const n = s.tracked.length;
  if (t.do === "keep_step") {
    if (!u || !t.step || stepOff(job, true) || stepStand(job, u, t.step).own !== t.tap) return false;
    sendStep(job, u.key, t.step, false, t.was ?? { is: "open", day: "" }, t.tap);
    return seen();
  }
  if (t.do === "take_test") {
    if (!u) return false;
    const chain = s.chains.get(u.key), taps = chain && (chain.firstTap === t.tap || chain.secondTap === t.tap) ? [chain.firstTap, chain.secondTap ?? ""].filter(Boolean) : [t.tap];
    const mine = dailyStand(job, c, u, true).slots.flatMap((x) => { const tap = taps.find((q) => paperKey(q) === x.paper); return tap && x.lies === "chosen" && x.is !== "waiting" ? [{ x, tap }] : []; });
    if (mine.length === 0) return howOf(job, t) === "kept" ? false : soon();
    if (mine.some(({ x }) => job.heldForApproval(dailyObject(u.key, x.level)) !== "")) return soon();
    for (const { x, tap } of mine) sendLeavePaper(job, u, x, tap);
    return went(n) && seen();
  }
  if (t.do === "leave_paper") {
    const x = u && dailyStand(job, c, u, true).slots.find((q) => q.level === t.level);
    if (!u || !x || !x.open || !x.sure || x.off) return false;
    sendTakeTest(job, u, x.level, x.num, t.tap);
    return went(n) && seen();
  }
  if (t.do === "note_stuck") {
    if (dropNote(job, t)) { s.undone = name; return true; }
    const k = stuckOf(c, stuckKey(t.tap));
    if (!k) return soon();
    if (t.mends) sendMendBack(job, t, k);
    else sendWithdraw(job, k, job.desk.word("lesson_steps.noted_wrongly"), { takesBack: t.tap });
    return went(n);
  }
  const k = stuckOf(c, t.stuckPoint ?? "");
  if (!k) return soon();
  if (t.do === "close_stuck") sendReopenStuck(job, c, k, t.tap);
  else if (t.do === "ask_stuck" && t.before && DAY_RE.test(t.before.askOn)) sendAskStuck(job, c, k, t.before.level as Level, { tap: t.tap, askOn: t.before.askOn });
  else return false;
  return went(n);
}
/** The old words come back in the same way as the new ones came. */
function sendMendBack(job: OpenJob, t: TrackedTap, k: StuckView): void {
  const old = t.mends!, askOn = old.ask_on || job.day;
  const tap = job.give({ do: "note_stuck", student: job.subject, concept: old.concept, level: old.level, ...(old.unit ? { unit: old.unit } : {}), on: job.day, ask_on: askOn, ...(old.ask_unit ? { ask_unit: old.ask_unit } : {}) });
  if (!tap) return;
  recordTap(job, { tap, do: "note_stuck", concept: old.concept, level: old.level, unit: old.unit, askUnit: old.ask_unit, askOn, mends: k, takesBack: t.tap, cleared: true });
}

/** What he pressed, by its name: the foot says of nothing only that "it" is saved. */
export function nameOf(job: OpenJob, t: TrackedTap): string {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), L = (code: string): string => w(`lesson_steps.${code}`), s = stateOf(job);
  const of = s.lastContent?.units.find((u) => u.key === t.unit), no = of ? unitNo(job, of.key, of.printed_no) : "";
  if (t.partOf) { const whole = s.tracked.find((x) => x.tap === t.partOf); return whole ? nameOf(job, whole) : ""; }
  if (t.do === "keep_step" && t.step) return [no, w(t.step), t.takesBack !== undefined ? L("undone") : t.done ? L(t.step === "preview" ? "step_seen" : "step_did") : w("step_not_done")].filter(Boolean).join(" ");
  if (t.do === "take_test" || t.do === "leave_paper") {
    const chain = [...s.chains.values()].find((x) => x.secondTap === t.tap), pair = chain !== undefined || (t.do === "leave_paper" && t.takesBack !== undefined && s.tracked.some((x) => x !== t && x.do === "leave_paper" && x.unit === t.unit && x.at === t.at && x.takesBack !== undefined));
    return [no, pair ? L("couple") : w(t.level ?? ""), L(t.do === "take_test" ? "so_chosen" : "put_back")].filter(Boolean).join(" ");
  }
  const letters = [...(t.concept ?? "")], room = job.size === "phone" ? 9 : 28, short = letters.length > room ? `${letters.slice(0, room).join("").trimEnd()}…` : letters.join("");
  const how = t.takesBack !== undefined ? L("undone") : t.do === "note_stuck" ? L(t.stuckPoint ? "still_stuck" : t.mends ? "mended" : "noted") : t.do === "close_stuck" ? L(t.end === "wrote_it" ? "wrote_it" : "closed_by_him_word") : w(LEVEL_WORD[(t.level ?? "nothing") as Level]);
  return `${short}: ${how}`;
}
/** The state in the foot, with the name of what it speaks of. */
export function footSays(job: OpenJob, is: StandName): string | undefined {
  const s = stateOf(job), w = (code: string): string => job.desk.word(code), { outbox } = job.desk;
  if (is === "idle") return s.undone && job.tap === "" && job.stopped === "" ? `${s.undone} · ${w("lesson_steps.undone")}` : undefined;
  const t = s.tracked.find((x) => x.tap === job.tap), what = t ? nameOf(job, t) : "";
  if (!t || !what || job.desk.why?.required) return undefined;
  const so = is === "kept" ? w("kept") : is === "refused" ? w("not_saved") : is === "kept_here" ? w(outbox.holds(t.tap) ? "not_sent_yet" : "not_kept_yet") : is === "pressed" ? w(outbox.inMoment(t.tap) ? "lesson_steps.in_a_moment" : "lesson_steps.now_kept") : "";
  return so ? `${what} · ${so}` : undefined;
}
/** Asks the LMS for this number and its neighbours. */
export function lookUp(job: OpenJob, num: string): void {
  const s = stateOf(job);
  s.clearedLookupFor = "";
  s.refusedPapers.delete(num);
  job.set({ lookup: { by: "set", paper: num } });
}
/** A lookup that brought no draft at all: what it says of the number is kept, and the draft is asked for once more without it. */
export function lookupFailed(job: OpenJob): boolean {
  const s = stateOf(job), l = job.edits["lookup"] as { by?: string; paper?: string } | undefined, code = job.answer?.code;
  if (l?.by !== "set" || !l.paper || !code || job.reading) return false;
  if (isNoLineCode(code)) { s.noLinePapers.add(l.paper); s.refusedPapers.delete(l.paper); } else { s.refusedPapers.set(l.paper, code); s.noLinePapers.delete(l.paper); }
  const guard = `${l.paper}:${code}`;
  if (!s.lastContent || s.clearedLookupFor === guard) return false;
  s.clearedLookupFor = guard;
  queueMicrotask(() => {
    if (!job.edits["lookup"]) return;
    const next = { ...job.edits };
    delete next["lookup"];
    job.edits = next;
    void job.ask();
  });
  return true;
}
