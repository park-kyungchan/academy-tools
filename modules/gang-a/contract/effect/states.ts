/**
 * The life of one effect: something that happens outside our own store and that he pressed for.
 *
 * One effect object stands for exactly one press. The only way from `sending` back to `queued` is an answer
 * that proves that the call never began; any other second try is a new effect and needs a new press (rule E1).
 */

export const EFFECT_STATES = [
  "queued", "waiting", "sending", "confirmed", "uncertain", "refused", "replaced", "cancelled",
] as const;
export type EffectState = (typeof EFFECT_STATES)[number];

/** Open: it holds the place of its slot, so nothing else of the same slot can be pressed beside it. */
export const OPEN_STATES = ["queued", "waiting", "sending", "uncertain"] as const satisfies readonly EffectState[];
export const isOpen = (s: EffectState): boolean => (OPEN_STATES as readonly string[]).includes(s);

/** Who may cause a change. `restore` is the runner's first act after the store came back from a dump. */
export type Actor = "teacher" | "runner" | "restore";

export const EFFECT_EVENTS = [
  "turn", "still_yes", "replace", "cancel", "no_row", "row_empty", "refuse", "begin",
  "not_begun", "confirm", "there_already", "unclear", "not_there", "cannot_tell", "his_word", "sheets_counted", "restore", "checked_absent",
] as const;
export type EffectEventName = (typeof EFFECT_EVENTS)[number];

export type EffectEvent =
  /** This effect is next in the one queue of the runner; for a message the 60 seconds start here. */
  | { name: "turn" }
  /** He answers the question of the ten minutes, or of the two weeks: yes, still this text. */
  | { name: "still_yes" }
  /** A new press of his took this one's place, by name. */
  | { name: "replace"; by: string }
  | { name: "cancel" }
  /** The LMS has no row of this pupil for this very day. */
  | { name: "no_row" }
  /** The row of that very day has appeared and is empty. */
  | { name: "row_empty" }
  /** Proven that nothing happened: drift, a refusal of the LMS, a filled row, a dead printer before the first sheet. `there`: what stands on the other side, for him to read beside his own. */
  | { name: "refuse"; code: string; there?: string }
  /** Written before the call goes out, with the fresh plan and the directory in which its files lie. */
  | { name: "begin"; plan: FreshPlan; dir: string }
  /** Somebody else held the account or the printer, so the call never began. Plan, compare and begin again. */
  | { name: "not_begun"; code: string }
  /** Read back and equal. What the call gave back is kept in the same step (effect/trace.ts). */
  | { name: "confirm"; trace: Trace }
  /** Planning found that an earlier press, never settled, had done it after all: no call goes out. */
  | { name: "there_already"; trace: Trace }
  /** The call may have taken effect: a timeout, a dead process, an unreadable answer. */
  | { name: "unclear"; code: string }
  /** A reading after `unclear` found no trace. From a ledger of sends one is enough; else twice, a minute apart, gives him the button back. */
  | { name: "not_there"; ledger: boolean }
  /** No reading can settle it: edu-ops has no command that would know, or it answers either way. Said again it changes `why`, which is kept (`ask_why`). */
  | { name: "cannot_tell"; why: string }
  /** He looked himself, after the runner could not tell. Not there gives him the button back. The number is the one he saw on the LMS (R35). */
  | { name: "his_word"; happened: boolean; number?: string; no_number?: true }
  /** Print only: how many sheets came out, counted by him. `printer_stopped`: he switched it off or cleared its queue. */
  | { name: "sheets_counted"; sheets: number; printer_stopped: boolean }
  /** `begun`: the journal of the runner knows that its call went out after the dump was made. */
  | { name: "restore"; begun: boolean }
  /** After a restore: neither the ledger of edu-ops nor the LMS knows this effect, or the journal of the runner proves that it never began. */
  | { name: "checked_absent" };

/** What a call gave back: a number of the LMS, a batch of the printer. The form of each kind is in trace.ts. */
export type Trace = Readonly<Record<string, unknown>>;

/** What the runner compares directly before the call. All three must be what he saw. */
export interface FreshPlan { digest: string; base: string; revisions: Readonly<Record<string, string>> }

/** The kinds as the machine needs to know them; the names of kinds live with the jobs. */
export interface EffectRule {
  /** Seconds he can still cancel after its turn came. 60 for a message, 0 for all else. */
  cancelSeconds: number;
  /** May wait for a row the LMS does not have yet. */
  waitsForRow: boolean;
  /** Counted in sheets: only he can say what an unclear print did. */
  sheets: boolean;
  /** Only the ledger of sends in edu-ops can say that it is not there; no reading without it does (R14). */
  ledger: boolean;
}

export interface Effect {
  id: string;
  kind: string;
  /** The job that carries it out, from the view behind the digest; the runner finds it by job and kind. */
  job: string;
  /** Pupil key, or `teacher:<key>` / `class:<name>` where no pupil is meant. */
  subject: string;
  /** The paper or file for kinds that can happen several times a day for one pupil; "" for texts. */
  thing: string;
  day: string;
  recipient: string;
  /** What he approved: `approvalDigest` over kind, subject, thing, day, recipient and exact content. */
  digest: string;
  /** Digest of the row as it stood on the LMS when he pressed; "" when the kind has no base. */
  base: string;
  /** Revision of every decision and record the content was made from, by object key. */
  revisions: Readonly<Record<string, string>>;
  state: EffectState;
  /** When he last said yes: the press, or a later `still_yes`. */
  yesAt: number;
  /** When its turn came; null until then. */
  turnAt: number | null;
  /** The store came back from a dump: nothing moves before the runner has looked whether it already happened. */
  held: boolean;
  /** First of the two readings that found nothing. */
  notThereAt: number | null;
  /** Reading cannot settle it, so the screen asks him. */
  askHim: boolean;
  /** Which question that is: one of `SHEET_QUESTIONS`, or why the look could not tell; "" while nothing is asked. */
  askWhy: string;
  /** How often a call went out. The machine never lets it pass 1. */
  calls: number;
  sheetsTotal: number;
  /** Sheets proven to be out; null while nobody knows. */
  sheetsOut: number | null;
  reason: string;
  replacedBy: string;
  /** Where the files of the plan lie, for a look after a crash; "" before `begin`. */
  planDir: string;
  /** The paper that is made or assigned, by key; "" for none. */
  paper: string;
  /** The papers that a print or a file holds, by key, in printed order. */
  papers: readonly string[];
  /** What stood on the other side when it was refused; "" when nothing is to be shown. */
  there: string;
}

export const ASK_AGAIN_AFTER_MS = 10 * 60_000;
export const SECOND_LOOK_AFTER_MS = 60_000;
/** So long after the 60 seconds of a message the runner may still begin; without it the last yes would be too old by a blink. */
export const BEGIN_WITHIN_MS = 60_000;
/** A record that waited longer asks him before it goes out (his, D6). */
export const ROW_WAIT_MS = 14 * 24 * 3_600_000;

export type Step = { ok: true; effect: Effect } | { ok: false; code: StepRefusal };
export type StepRefusal =
  | "not_allowed_here"      // no such change from this state
  | "not_yours"             // this actor may not cause it
  | "held_after_restore"    // look first, then go on
  | "he_must_say_again"     // ten minutes in the queue, or two weeks waiting
  | "its_turn_first"        // `begin` without `turn`
  | "still_cancellable"     // the 60 seconds of a message are running
  | "plan_differs"          // text, base or a decision changed; the runner then sends `refuse`
  | "keep_reading"          // his word counts only after the runner said that it cannot tell
  | "kind_does_not_wait"
  | "kind_has_no_sheets"
  | "sheets_wrong"
  | "sheets_need_his_count" // no reading counts paper: he is asked
  | "printer_may_still_print" // first the printer is switched off or its queue cleared, then he counts
  | "trace_wrong"           // a confirm without what the call gave back
  | "ledger_decides"        // "not there" of a send without its ledger, or by a ledger for a kind that has none
  | "too_soon";             // the second look came within a minute

interface Transition {
  event: EffectEventName;
  by: readonly Actor[];
  from: readonly EffectState[];
  to: readonly EffectState[];
  why: string;
}

/**
 * The one table of all allowed changes. The schema's effect actions take their criteria from it
 * (schema/build.ts), so the store refuses exactly what this file refuses.
 */
export const TRANSITIONS: readonly Transition[] = [
  { event: "turn", by: ["runner"], from: ["queued"], to: ["queued"], why: "it is next in the queue" },
  { event: "still_yes", by: ["teacher"], from: ["queued", "waiting"], to: ["queued", "waiting"], why: "he answers: still this text" },
  { event: "replace", by: ["teacher"], from: ["queued", "waiting"], to: ["replaced"], why: "a new press of the same slot names it" },
  { event: "cancel", by: ["teacher"], from: ["queued", "waiting"], to: ["cancelled"], why: "until sending is written" },
  { event: "no_row", by: ["runner"], from: ["queued"], to: ["waiting"], why: "the pupil is not yet in his class" },
  { event: "row_empty", by: ["runner"], from: ["waiting"], to: ["queued"], why: "the row of that very day is there and empty" },
  { event: "refuse", by: ["runner"], from: ["queued", "waiting", "sending"], to: ["refused"], why: "proven: nothing happened" },
  { event: "begin", by: ["runner"], from: ["queued"], to: ["sending"], why: "written before the call goes out" },
  { event: "not_begun", by: ["runner"], from: ["sending"], to: ["queued"], why: "proven that the call never began: the account or the printer was held" },
  { event: "there_already", by: ["runner"], from: ["queued"], to: ["confirmed"], why: "an earlier press, never settled, had done it" },
  { event: "confirm", by: ["runner"], from: ["queued", "waiting", "sending", "uncertain"], to: ["confirmed"], why: "read back; from queued or waiting only after a restore" },
  { event: "unclear", by: ["runner"], from: ["sending"], to: ["uncertain"], why: "it may have happened; from now on only reading" },
  { event: "not_there", by: ["runner"], from: ["uncertain"], to: ["uncertain", "refused"], why: "from a ledger once, else twice, a minute apart, gives the button back" },
  { event: "cannot_tell", by: ["runner"], from: ["queued", "waiting", "uncertain"], to: ["queued", "waiting", "uncertain"], why: "no reading can settle it; the screen asks him; before a call only after a restore" },
  { event: "his_word", by: ["teacher"], from: ["queued", "waiting", "uncertain"], to: ["confirmed", "refused"], why: "he looked himself" },
  { event: "sheets_counted", by: ["teacher"], from: ["queued", "waiting", "uncertain"], to: ["confirmed", "refused"], why: "he counted the sheets of an unclear print" },
  { event: "restore", by: ["restore"], from: ["queued", "waiting", "sending", "uncertain"], to: ["queued", "waiting", "uncertain"], why: "a dump may be older than the world" },
  { event: "checked_absent", by: ["runner"], from: ["queued", "waiting"], to: ["refused"], why: "after a restore: nothing had gone out, and no old yes sends anything" },
];

const row = (event: EffectEventName): Transition => {
  const t = TRANSITIONS.find((x) => x.event === event);
  if (!t) throw new Error(`no transition for ${event}`);
  return t;
};

const no = (code: StepRefusal): Step => ({ ok: false, code });

/** The first act of the runner at every start: a call that nobody waits for any more may have taken effect. No exception. */
export const atStart = (e: Effect): EffectEvent | null => (e.state === "sending" ? { name: "unclear", code: "runner_crashed" } : null);

/**
 * Ten minutes in the queue, or two weeks without a row: his yes has aged and must be given again. That its turn came is no yes (R13).
 * For a message the ten minutes are judged at its turn: its 60 seconds then run out without asking again, for he sees them run.
 */
export function needsHisWord(e: Effect, rule: EffectRule, now: number): boolean {
  if (e.state === "queued") {
    if (e.turnAt !== null && rule.cancelSeconds > 0 && now <= e.turnAt + rule.cancelSeconds * 1000 + BEGIN_WITHIN_MS) return false;
    return now - e.yesAt > ASK_AGAIN_AFTER_MS;
  }
  return e.state === "waiting" && now - e.yesAt > ROW_WAIT_MS;
}

/** Seconds he still has to take a message back; 0 when there is nothing to take back. */
export function cancelSecondsLeft(e: Effect, rule: EffectRule, now: number): number {
  if (e.state !== "queued" || e.turnAt === null) return 0;
  return Math.max(0, Math.ceil((e.turnAt + rule.cancelSeconds * 1000 - now) / 1000));
}

export function samePlan(e: Effect, p: FreshPlan): boolean {
  const seen = Object.keys(e.revisions).sort();
  const now = Object.keys(p.revisions).sort();
  return p.digest === e.digest && p.base === e.base && seen.length === now.length
    && seen.every((k, i) => k === now[i] && e.revisions[k] === p.revisions[k]);
}

/** The whole machine. Pure: the caller keeps the result, in one transaction, before it acts on it. */
export function step(e: Effect, event: EffectEvent, by: Actor, rule: EffectRule, now: number): Step {
  const t = row(event.name);
  if (!t.by.includes(by)) return no("not_yours");
  if (!t.from.includes(e.state)) return no("not_allowed_here");
  // It may have gone out after the dump was made, so even his own cancel or a new press must wait for the look.
  if (e.held && !["restore", "confirm", "checked_absent", "refuse", "cannot_tell", "his_word", "sheets_counted"].includes(event.name)) return no("held_after_restore");
  // His word and his count answer a question; outside `uncertain` only a restore asks it.
  if (["cannot_tell", "his_word", "sheets_counted"].includes(event.name) && e.state !== "uncertain" && !e.held) return no("not_allowed_here");
  const to = (state: EffectState, change: Partial<Effect> = {}): Step => ({ ok: true, effect: { ...e, ...change, state } });

  switch (event.name) {
    case "turn":
      if (needsHisWord(e, rule, now)) return no("he_must_say_again");
      // A second `turn` must not restart the 60 seconds.
      return to("queued", { turnAt: e.turnAt ?? now });
    case "still_yes":
      // A message gets its 60 seconds anew.
      return to(e.state, { yesAt: now, turnAt: null });
    case "replace":
      return to("replaced", { replacedBy: event.by });
    case "cancel":
      return to("cancelled");
    case "no_row":
      if (!rule.waitsForRow) return no("kind_does_not_wait");
      return to("waiting", { turnAt: null });
    case "row_empty":
      if (needsHisWord(e, rule, now)) return no("he_must_say_again");
      // His press approved exactly this text for exactly this day, so the ten minutes start anew.
      return to("queued", { yesAt: now, turnAt: null });
    case "refuse":
      return to("refused", { held: false, askHim: false, askWhy: "", reason: event.code, there: event.there ?? "" });
    case "begin":
      if (e.turnAt === null) return no("its_turn_first");
      if (needsHisWord(e, rule, now)) return no("he_must_say_again");
      if (cancelSecondsLeft(e, rule, now) > 0) return no("still_cancellable");
      if (!samePlan(e, event.plan)) return no("plan_differs");
      return to("sending", { calls: e.calls + 1, planDir: event.dir });
    case "not_begun":
      // `turnAt` stays: he sees it in the queue, can take it back, and is asked again after ten minutes.
      return to("queued", { calls: e.calls - 1, planDir: "", reason: event.code });
    case "there_already":
      if (rule.sheets) return no("sheets_need_his_count");
      return to("confirmed", { reason: "there_already" });
    case "confirm":
      // Before a call only a restored dump can hide that it had already happened.
      if ((e.state === "queued" || e.state === "waiting") && !e.held) return no("not_allowed_here");
      // Only the answer of the call itself says that all sheets are out. A look, or a found row, never does: he counts (R51).
      if (rule.sheets && e.state !== "sending") return no("sheets_need_his_count");
      return to("confirmed", { held: false, askHim: false, askWhy: "", sheetsOut: rule.sheets ? e.sheetsTotal : null });
    case "unclear":
      // A print too: he is asked for the sheets only when the printer has ended or does not answer (R51), and that the runner says.
      return to("uncertain", { reason: event.code, notThereAt: null, askHim: false, askWhy: "" });
    case "not_there":
      if (rule.sheets) return no("sheets_need_his_count");
      if (event.ledger !== rule.ledger) return no("ledger_decides");
      // The ledger closes the attempt with this answer, so a second look would find nothing to say.
      if (event.ledger) return to("refused", { reason: "not_there_in_ledger", askHim: false, askWhy: "" });
      if (e.notThereAt === null) return to("uncertain", { notThereAt: now });
      if (now - e.notThereAt < SECOND_LOOK_AFTER_MS) return no("too_soon");
      return to("refused", { reason: "not_there_twice", askHim: false, askWhy: "" });
    case "cannot_tell":
      return to(e.state, { askHim: true, askWhy: event.why });
    case "his_word":
      if (rule.sheets) return no("sheets_need_his_count");
      if (!e.askHim) return no("keep_reading");
      return to(event.happened ? "confirmed" : "refused", { held: false, askHim: false, askWhy: "", reason: "his_word" });
    case "sheets_counted": {
      if (!rule.sheets) return no("kind_has_no_sheets");
      if (!Number.isInteger(event.sheets) || event.sheets < 0 || event.sheets > e.sheetsTotal) return no("sheets_wrong");
      if (!e.askHim) return no("keep_reading");
      // Counted while the printer goes on, the rest would come out twice. Only `how_many_sheets` says that it has ended.
      if (e.askWhy !== "how_many_sheets" && !event.printer_stopped) return no("printer_may_still_print");
      if (event.sheets === e.sheetsTotal) return to("confirmed", { held: false, askHim: false, askWhy: "", sheetsOut: event.sheets, reason: "sheets_counted" });
      return to("refused", { held: false, askHim: false, askWhy: "", sheetsOut: event.sheets, reason: "sheets_missing" });
    }
    case "restore":
      // A question from before the dump may be answered since: first the look, then it is asked anew (R15).
      if (e.state === "uncertain" || e.state === "sending" || event.begun) return to("uncertain", { reason: "restored", notThereAt: null, askHim: false, askWhy: "", held: false });
      return to(e.state, { held: true, turnAt: null, askHim: false, askWhy: "" });
    case "checked_absent":
      if (!e.held) return no("not_allowed_here");
      // For every kind, a waiting record and a print included: what he said since the dump is not known here, so he presses again (R15).
      return to("refused", { held: false, askHim: false, askWhy: "", reason: "restored" });
  }
}

/** How the `thing` of an upload begins that is neither a paper nor a report but a file of its own, such as one for a class. */
export const FILE_THING = "file:";
/**
 * Whether a second one on another day is a second act. It is for a text, which is said for its day, and for a file on Drive, which has a
 * new content each time. A paper, a pool, an assignment, a print and a report are the same thing on every day: one that may be out there
 * would be made twice, and only his word ends that (R11).
 */
const dayCounts = (e: Pick<Effect, "kind" | "thing">): boolean => e.thing === "" || (e.kind === "drive" && e.thing.startsWith(FILE_THING));
/** One open effect for each slot: kind, pupil and thing, and the day where it counts. `sql_open_effects` asks the same. */
export const slotOf = (e: Pick<Effect, "kind" | "subject" | "thing" | "day">): string =>
  JSON.stringify([e.kind, e.subject, e.thing, dayCounts(e) ? e.day : ""]);

/** May these two not be open together? The same slot, or two prints of which each holds a paper of the other (R11). */
export const inTheWay = (a: Pick<Effect, "kind" | "subject" | "thing" | "day" | "papers">, b: Pick<Effect, "kind" | "subject" | "thing" | "day" | "papers">, rule: EffectRule): boolean =>
  slotOf(a) === slotOf(b) || (rule.sheets && a.kind === b.kind && a.papers.some((p) => b.papers.includes(p)));

export type PressRefusal = "slot_taken" | "slot_uncertain" | "slot_sending" | "slot_unchecked" | "replaces_other";
/** `open`: the effect in its way; null when nothing is, and he named one that is no longer open. */
export type Enqueued = { ok: true; effects: Effect[] } | { ok: false; code: PressRefusal; open: Effect | null };

/**
 * His press puts a new effect in the queue. An open one of the same slot must be named, and only one that
 * has not gone out can give way; one that may have happened keeps its place until it is settled. A print can meet several open ones;
 * a press names one, so the others are in its way.
 */
export function enqueue(all: readonly Effect[], next: Effect, replaces: string | null, rule: EffectRule, now: number): Enqueued {
  const inWay = all.filter((e) => isOpen(e.state) && inTheWay(e, next, rule));
  const open = inWay.find((e) => e.id !== replaces) ?? inWay[0];
  // He means to change one that has ended since: it may have gone out, and a second one beside it is not what he pressed for (R11).
  if (!open) return replaces === null ? { ok: true, effects: [...all, next] } : { ok: false, code: "replaces_other", open: null };
  if (open.state === "sending") return { ok: false, code: "slot_sending", open };
  if (open.state === "uncertain") return { ok: false, code: "slot_uncertain", open };
  if (open.held) return { ok: false, code: "slot_unchecked", open };
  if (replaces === null) return { ok: false, code: "slot_taken", open };
  if (replaces !== open.id) return { ok: false, code: inWay.some((e) => e.id === replaces) ? "slot_taken" : "replaces_other", open };
  const gone = step(open, { name: "replace", by: next.id }, "teacher", rule, now);
  if (!gone.ok) return { ok: false, code: "slot_taken", open };
  return { ok: true, effects: [...all.map((e) => (e.id === open.id ? gone.effect : e)), next] };
}

/** A new effect, as his press makes it. */
export function newEffect(
  p: Pick<Effect, "id" | "kind" | "job" | "subject" | "thing" | "day" | "recipient" | "digest" | "base" | "revisions"> & { sheetsTotal?: number; paper?: string; papers?: readonly string[] },
  now: number,
): Effect {
  return {
    ...p, sheetsTotal: p.sheetsTotal ?? 0, paper: p.paper ?? "", papers: p.papers ?? [], planDir: "", state: "queued", yesAt: now, turnAt: null, held: false, notThereAt: null, askHim: false, askWhy: "",
    calls: 0, sheetsOut: null, reason: "", replacedBy: "", there: "",
  };
}
