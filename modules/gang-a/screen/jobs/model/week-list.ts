/**
 * What the face of `week_list` draws (R50 to R52 of jobs.md): every decision as one line with what he chose, what he expected and what came, his word on it,
 * and which of them lies before him now. It decides nothing: a number that nobody has is null, and what the numbers speak for is only a leaning.
 */
import { translateExpected, type Content, type DueItem, type ExamNumberRow, type InspectedDecision, type JudgedItem, type RuleSummary } from "../../../contract/job/kinds/week-list.ts";
import { addDays, checkOn } from "../../../contract/rules.ts";
import { UNKNOWN_CAUSES } from "../../../contract/vocabulary.ts";
import type { OpenJob } from "../../job.ts";
import { knows } from "../../words.ts";

export type OutcomeChoice = "held" | "not_held" | "unknown";
type Cause = (typeof UNKNOWN_CAUSES)[number];
type Word = (code: string, fill?: Record<string, string | number>) => string;

export interface KeyModel { press: string; label: string; /** A second, small line on the key. */ small: string; off: string; off_label: string; active: boolean; pale: boolean; go: () => void }
/** The groove. `real` is where the ball came to rest and `mark` where the peg stands, both in percent right; null: nobody knows, and then neither is drawn. */
export interface Lane { real: number | null; mark: number | null; /** Too few items to say anything: an open ring instead of a ball. */ few: boolean; items: number; real_text: string; mark_text: string; why: string }
export interface ExamCell { number: number; expected: number | null; real: number | null; text: string; note: string }
export interface DecisionLine {
  key: string; student: string; who: string; here: boolean; note: string; kind: string;
  /** Where: the section, the paper or the day; and what he chose. */ title: string; choice: string; chosen_on: string; expected: string; reason: string;
  lane: Lane; cells: ExamCell[];
  guess: "held" | "not_held" | null; guess_state: DueItem["guess_state"] | "";
  rule: string; rule_note: string; rule_followed_done: boolean;
  /** `hand`: pressed and still on this device; `asks`: waits for his reason; `stands`: the store has it. */
  is: "open" | "hand" | "asks" | "stands"; verdict: OutcomeChoice | ""; cause: string; outcome_key: string;  /** He corrected the decision itself since then. */ corrected: string;
  asking_cause: boolean; keys: { held: KeyModel; not_held: KeyModel; unknown: KeyModel }; cause_keys: (KeyModel & { cause: Cause })[]; cancel_cause_key: KeyModel; inspect_key: KeyModel;
  /** The key of its section, "" for all else. */ section: string; reopen_key: KeyModel | null; reopen_note: string; take_key: KeyModel; undo_key: KeyModel | null;
}
export interface RuleCardModel { key: string; name: string; stopped: boolean; state_label: string; fault_word: string; same_text: string; same_percent: number | null; blind_text: string; start_key: KeyModel | null }
export interface InspectedModel { key: string; /** The day in Seoul, and the same in his words. */ decided_date_label: string; chosen_on: string; proposal_label: string; reason_label: string; notes: string[]; options: string[]; has_seen: boolean; seen: { label: string; value: string; read_at: string; read_on: string }[]; nothing_kept_text: string }
export interface WeekListModel {
  state: "reading" | "ready" | "error"; monday: boolean;
  /** The pupils of this lesson who are here, or everybody (always on a Monday). */ scope: "lesson" | "all"; others: number; others_key: KeyModel | null;
  due: DecisionLine[]; judged: DecisionLine[]; /** The last three that he judged here, the newest first: a slip is seen a pupil or two later. */ recent: DecisionLine[]; rules: RuleCardModel[];
  current: DecisionLine | null; last: DecisionLine | null; open: number;
  /** Why nothing lies before him, as a word. */ nothing: string;
  inspected: InspectedModel | null; inspect_not_found: string;
}

const outcomeWord = (v: string): string => (v === "held" ? "outcome.held" : v === "not_held" ? "outcome.not_held" : "unknown");
const PROVEN = ["done", "done_no_working"];

// ---- His presses --------------------------------------------------------------------------------------------------

/** What this page saw of a decision stays while the tool is open: a judged one comes back from the store without its numbers. */
const SEEN = new WeakMap<OpenJob, Map<string, DueItem>>();
/** A plate that has just come to lie there takes no press for so long: it slides, and then it lies still (R13 of screen.md). */
export const REST_MS = 450;
const HURRY_MS = 350;
const RESTS = new WeakMap<OpenJob, number>();
function restUntil(job: OpenJob, at: number): void { RESTS.set(job, at); setTimeout(() => job.desk.touch(), Math.max(0, at - job.desk.clock()) + 5); }
/** What takes back rests too when it was used: what lies there then would take back, or bring up, the pupil before. */
const TOOK_BACK = new WeakMap<OpenJob, number>();
function undoLast(job: OpenJob, key: string): void {
  // What he takes back now lies before him, not what he took back before it.
  const trail = trailOf(job); job.typed.set("trail", JSON.stringify(trail.slice(0, trail.lastIndexOf(key) + 1)));
  TOOK_BACK.set(job, job.desk.clock() + REST_MS); setTimeout(() => job.desk.touch(), REST_MS + 5);
  job.desk.takeBack();
}
const footRests = (job: OpenJob): boolean => job.desk.clock() < (TOOK_BACK.get(job) ?? 0);
export const resting = (job: OpenJob): boolean => job.desk.clock() < (RESTS.get(job) ?? 0);
/** A press on what rests does nothing, and a hand that goes on tapping waits until it has paused. */
export function tooEarly(job: OpenJob): void {
  const until = job.desk.clock() + HURRY_MS;
  if (footRests(job)) { TOOK_BACK.set(job, Math.max(TOOK_BACK.get(job)!, until)); setTimeout(() => job.desk.touch(), HURRY_MS + 5); }
  if (resting(job)) restUntil(job, Math.max(RESTS.get(job)!, until));
}

const trailOf = (job: OpenJob): string[] => JSON.parse(job.typed.get("trail") ?? "[]") as string[];
const mayPress = (job: OpenJob): boolean => job.answer !== undefined && job.answer.code !== "reading";

function sendOutcome(job: OpenJob, x: DecisionLine, verdict: OutcomeChoice, next: string | null, cause?: Cause): void {
  if (!mayPress(job) || (verdict === "unknown" && !cause)) return;
  if (x.is === "stands" && x.verdict === verdict && (verdict !== "unknown" || x.cause === cause)) return;
  const press = { do: "record_outcome", decision: x.key, verdict, ...(cause ? { cause } : {}), evidence: [], excused: false, ...(x.outcome_key ? { supersedes: x.outcome_key } : {}) };
  const tap = job.give(press, x.outcome_key ? { is: "correction", was: outcomeWord(x.verdict), now: outcomeWord(verdict) } : undefined, undefined, [], `lesson_decision:${x.key}`, { moment: true });
  job.typed.delete(`cause:${x.key}`);
  if (tap) {
    job.typed.set("trail", JSON.stringify([...trailOf(job).filter((k) => k !== x.key), x.key]));
    // The next plate is named now, so that nothing that is read meanwhile puts another one under his thumb.
    if (next !== null) { job.typed.set("at", next); job.typed.delete("before"); if (next !== "") restUntil(job, job.desk.clock() + REST_MS); }
    else if (job.typed.has("before")) job.typed.set("mended", tap);
    if (job.edits["inspect"] !== undefined) job.set({ inspect: undefined });
  }
  job.desk.touch();
}

function sendReopen(job: OpenJob, key: string, revision: string, decision: string, was: string): void {
  if (!mayPress(job) || !key) return;
  // The outcome that this answers goes first.
  job.desk.flushMoments();
  const day = job.day || job.desk.board?.day || "", object = `section_state:${key}`, saw = revision || job.answer!.saw?.[object] || job.desk.revisionOf(object);
  job.give({
    do: "judge_section", section_state: key, verdict: "open", on: day, with_items: [], saw: { [object]: saw },
    decided: { proposal_by: "nobody", seen: [], options: ["open"], blind: false, on_paper_first: false, expected: "section open for work again", check_on: checkOn("judge_section", day, addDays(day, 7)), supersedes: decision },
  }, { is: "correction", was: was === "done_no_working" ? was : "done", now: "open" }, undefined, [], object);
  job.desk.touch();
}
function sendStartRule(job: OpenJob, r: RuleSummary): void {
  if (!mayPress(job)) return;
  const object = `proposing_rule:${r.key}`;
  job.give({ do: "start_rule", rule: r.key, saw: { [object]: r.revision || job.answer!.saw?.[object] || job.desk.revisionOf(object) } }, undefined, undefined, [], object);
  job.desk.touch();
}

/** Once his correction is given, with its reason where one is asked, the plate lies there again that lay there before. One that he dropped changes nothing. */
function goBack(job: OpenJob): void {
  const tap = job.typed.get("mended");
  if (!tap || job.desk.why?.tap === tap) return;
  job.typed.delete("mended");
  if (!job.desk.said.has(tap)) return;
  job.typed.set("at", job.typed.get("before") ?? ""); job.typed.delete("before");
  restUntil(job, job.desk.clock() + REST_MS);
}

// ---- Words and numbers ---------------------------------------------------------------------------------------------

const dayWord = (w: Word, day: string): string => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(day); return m ? w("wl_day", { m: Number(m[1]), d: Number(m[2]) }) : day; };
/** The day in Seoul: a press after midnight belongs to the new day. */
const dayOfPress = (at: string): string => (at.length > 10 ? new Date(Date.parse(at) + 9 * 3_600_000).toISOString().slice(0, 10) : at);

/** What he chose, as he would say it: never a template or a key of the store. */
function chosen(w: Word, kind: string, raw: string, x: { unit_title?: string; item_label?: string; paper_title?: string }): { title: string; choice: string } {
  const unit = x.unit_title ?? "", known = (code: string): string => (knows(code) ? w(code) : w("not_known"));
  if (kind === "judge_section") return { title: unit, choice: known(raw) };
  if (kind === "judge_item") return { title: [unit, x.item_label ? w("item_n", { n: x.item_label }) : ""].filter(Boolean).join(" · "), choice: known(raw) };
  if (kind === "set_homework") {
    const m = /^(\d+)\s+items(?:\s+until\s+(\d{4}-\d{2}-\d{2}))?$/.exec(raw);
    return { title: unit || (m?.[2] ? w("wl_until", { day: dayWord(w, m[2]) }) : ""), choice: m ? w("wl_homework_n", { n: Number(m[1]) }) : w("homework") };
  }
  if (kind === "choose_clinic") {
    const m = /^(wrong_items|similar_items|retest):\s*(\d+)$/.exec(raw);
    return { title: unit || (x.paper_title ?? ""), choice: m ? w("wl_clinic_n", { kind: w(m[1]!), n: Number(m[2]) }) : w("clinic") };
  }
  if (kind === "choose_next") return { title: unit, choice: w("choose_next") };
  if (kind === "choose_exam_items") { const m = /^(\d+)\s+items$/.exec(raw); return { title: x.paper_title ?? "", choice: m ? w("wl_exam_n", { n: Number(m[1]) }) : w("exam") }; }
  return { title: unit, choice: known(kind) };
}

const share = (right: number, of: number): number => Math.round((100 * right) / of);
function laneOf(w: Word, r: DueItem, cells: readonly ExamCell[]): Lane {
  const none = (code: string): Lane => ({ real: null, mark: null, few: false, items: 0, real_text: w(code), mark_text: "", why: "" });
  if (r.kind === "judge_section" || r.kind === "judge_item") {
    if (r.items === null || r.wrong === null) return none("wl_none_counted");
    const usual = Math.max(0, (r.own_items ?? 0) - r.items), usualWrong = Math.min(usual, Math.max(0, (r.own_wrong ?? 0) - r.wrong));
    // Of too few items his usual is no usual: then there is no peg to measure by.
    const peg = usual > 0 && r.guess_state !== "not_known_yet" ? { mark: share(usual - usualWrong, usual), mark_text: w("wl_usual", { items: usual, right: usual - usualWrong }) } : { mark: null, mark_text: "" };
    if (r.items === 0) return { ...none("wl_none_solved"), ...peg };
    const real = share(r.items - r.wrong, r.items);
    const why = r.guess_state === "too_few_tries" ? w("wl_why_few", { n: r.missing_tries }) : r.guess_state === "not_known_yet" ? w("wl_why_no_usual") : r.guess === "not_held" ? w("wl_why_far")
      : r.guess === "held" ? w(peg.mark !== null && real < peg.mark ? "wl_why_common" : "wl_why_usual") : "";
    return { ...peg, real, items: r.items, few: r.guess_state === "too_few_tries", real_text: w("wl_right_of", { items: r.items, right: r.items - r.wrong }), why };
  }
  if (r.kind === "set_homework") {
    const whole = r.expected_raw.trim().toLowerCase() === "all done" ? { mark: 100, mark_text: w("wl_all_of_it") } : { mark: null, mark_text: "" };
    if (r.excused) return { ...none("wl_hw_excused"), ...whole };
    if (r.done_percent === null) return { ...none("wl_hw_not_checked"), ...whole };
    const c = r.done_count, came = c ? { real: share(c.done, c.of), items: c.of, real_text: w(c.unit === "items" ? "wl_hw_items" : "wl_hw_lines", { items: c.of, done: c.done }) } : { real: r.done_percent, items: 0, real_text: w("wl_hw_share", { n: r.done_percent }) };
    return { ...whole, ...came, few: false, why: r.guess === "held" ? "" : w(r.guess === "not_held" ? "wl_why_hw_short" : "wl_why_hw_almost") };
  }
  if (r.kind === "choose_clinic") {
    if (r.guess_state === "waived") return none("wl_clinic_waived");
    if (r.guess_state === "ungraded") return none("wl_none_marked");
    if (r.items_total === null || r.items_wrong === null) return none("wl_none_yet");
    return { real: share(r.items_total - r.items_wrong, r.items_total), mark: null, few: false, items: r.items_total, mark_text: "", real_text: w("wl_right_of", { items: r.items_total, right: r.items_total - r.items_wrong }), why: w(r.guess === "held" ? "wl_why_clinic_good" : "wl_why_clinic_short") };
  }
  if (r.kind === "choose_exam_items") {
    const both = cells.filter((c) => c.expected !== null && c.real !== null), mean = (of: (c: ExamCell) => number): number => Math.round(both.reduce((n, c) => n + of(c), 0) / both.length);
    if (both.length === 0) return none(r.exam_rows.some((x) => x.sat > 0) ? "wl_none_compared" : "wl_none_sat");
    const real = mean((c) => c.real!), mark = mean((c) => c.expected!);
    return { real, mark, few: false, items: 0, real_text: w("wl_exam_real", { n: real }), mark_text: w("wl_exam_hoped", { n: mark }), why: both.length < cells.length ? w("wl_exam_some", { n: both.length, of: cells.length }) : "" };
  }
  return none("wl_none_counted");
}
const cellOf = (w: Word, x: ExamNumberRow): ExamCell => ({
  number: x.number, expected: x.expected_percent, real: x.real_percent, text: `${x.expected_percent ?? "?"}→${x.real_percent ?? "?"}`,
  note: x.sat === 0 ? w("wl_none_sat") : x.ungraded ? w("wl_exam_ungraded_n", { n: x.ungraded }) : x.unsolved ? w("wl_exam_unsolved_n", { n: x.unsolved }) : "",
});

/** Why nothing is known, where the facts say it themselves: then "Unknown" is one press. Anything else he is asked. */
const knownCause = (r: DueItem | undefined): Cause | "" => (r === undefined ? "" : r.guess_state === "ungraded" ? "not_graded" : r.kind === "judge_section" && r.items === 0 ? "no_later_item" : "");

interface Given { is: "hand" | "asks" | "stands"; verdict: OutcomeChoice; cause: string; back: boolean }
/** His last word on a decision that this page knows of; what was refused or is asked about says nothing. */
function wordOn(job: OpenJob, decision: string): Given | null {
  const { desk } = job;
  let found: Given | null = null;
  for (const [tap, s] of desk.said) {
    if (s.press.do !== "record_outcome" || s.press.decision !== decision || !["waiting", "asking", "kept"].includes(s.how)) continue;
    const asks = desk.why?.required === true && desk.why.tap === tap;
    found = { is: asks ? "asks" : s.how === "kept" ? "stands" : "hand", verdict: s.press.verdict, cause: s.press.cause ?? "", back: !asks && desk.outbox.inMoment(tap) && desk.outbox.canCancel(tap) };
  }
  return found;
}
/** He opened this section again on this page: on its way, or in the store. */
function openedAgain(job: OpenJob, section: string): "" | "waits" | "kept" {
  let found: "" | "waits" | "kept" = "";
  for (const [tap, s] of job.desk.said) {
    if (s.press.do !== "judge_section" || s.press.section_state !== section || s.press.verdict !== "open") continue;
    const asks = job.desk.why?.required === true && job.desk.why.tap === tap;
    found = s.how === "kept" ? "kept" : !asks && (s.how === "waiting" || s.how === "asking") ? "waits" : "";
  }
  return found;
}

// ---- The model -----------------------------------------------------------------------------------------------------

export function model(job: OpenJob): WeekListModel {
  const { desk } = job, w: Word = (code, fill) => (knows(code) ? desk.word(code, fill) : desk.word("not_known")), lang = desk.settings.language;
  const key = (press: string, label: string, off: string, go: () => void, x: Partial<Pick<KeyModel, "active" | "pale" | "small">> = {}): KeyModel =>
    ({ press, label, small: x.small ?? "", off, off_label: off ? w(off) : "", active: x.active ?? false, pale: x.pale ?? false, go: () => { if (!off) go(); } });
  const raw = job.answer?.content as Partial<Content> | undefined, loaded = job.answer !== undefined && job.answer.code !== "reading" && Array.isArray(raw?.due);
  if (!loaded) return { state: (!job.answer || job.answer.code === "reading") && !job.why ? "reading" : "error", monday: false, scope: "all", others: 0, others_key: null, due: [], judged: [], recent: [], rules: [], current: null, last: null, open: 0, nothing: "", inspected: null, inspect_not_found: "" };
  const c = raw as Content, seen = SEEN.get(job) ?? new Map<string, DueItem>();
  SEEN.set(job, seen); for (const r of c.due) seen.set(r.key, r);

  goBack(job);
  const stored = new Map(c.judged.map((j) => [j.key, j])), given = (k: string): boolean => stored.has(k) || wordOn(job, k) !== null;
  const trail = trailOf(job), top = trail.at(-1) ?? "", at = job.typed.get("at");
  // Who sits here now comes first, in the order of the board; who is not here today comes after them.
  const seat = new Map(desk.pupils().filter((p) => !p.toCome).map((p, i) => [p.key, i])), hereNow = (student: string): boolean => seat.has(student) && desk.absenceOf(student) === null;
  // One pupil after the other: he thinks of one at a time. Within a pupil the newest section stays first.
  const first = new Map<string, number>(); c.due.forEach((r, i) => { if (!first.has(r.student)) first.set(r.student, i); });
  const rank = (r: DueItem): number => (hereNow(r.student) ? 0 : r.left ? 4 : seat.has(r.student) ? 1 : r.in_lesson ? 2 : 3);
  const ordered = c.due.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || (seat.get(a.r.student) ?? 99) - (seat.get(b.r.student) ?? 99) || first.get(a.r.student)! - first.get(b.r.student)! || a.i - b.i).map((x) => x.r);
  // At a lesson those who sit here; on a Monday, or when he asks for the others, everybody (R50).
  const scope: "lesson" | "all" = c.monday || desk.stands === "no_lesson" || job.typed.get("scope") === "all" ? "all" : "lesson", inScope = ordered.filter((r) => scope === "all" || hereNow(r.student)), openHere = inScope.filter((r) => !given(r.key));
  const nextAfter = (k: string): string => { const i = inScope.findIndex((r) => r.key === k); return [...inScope.slice(i + 1), ...inScope.slice(0, Math.max(0, i))].find((r) => r.key !== k && !given(r.key))?.key ?? ""; };
  const rest = resting(job), footRest = footRests(job) ? "wl_rests" : "", asks = desk.why?.required === true;

  const line = (r: DueItem | JudgedItem, due: DueItem | undefined, judged: JudgedItem | undefined): DecisionLine => {
    const mine = wordOn(job, r.key), kept = judged && (!mine || mine.is === "stands") ? judged : undefined;
    const is = kept ? "stands" : mine?.is ?? "open", verdict = kept?.verdict ?? mine?.verdict ?? "", cause = kept?.cause ?? mine?.cause ?? "";
    const about = `lesson_decision:${r.key}`, held = job.held(about), blocked = held !== "" && !job.canReplace(about, "record_outcome") ? held : asks ? "say_why_first" : "";
    const cells = (due?.exam_rows ?? []).map((x) => cellOf(w, x)), { title, choice } = chosen(w, r.kind, r.choice_raw, due ?? { unit_title: r.unit_title });
    const lane: Lane = due ? laneOf(w, due, cells) : { real: null, mark: null, few: false, items: 0, real_text: w("wl_numbers_gone"), mark_text: "", why: "" };
    const guess = is === "open" ? due?.guess ?? null : null, fact = is === "open" ? knownCause(due) : "", asking = job.typed.get(`cause:${r.key}`) === "yes";
    const off = (v: OutcomeChoice): string => blocked || (rest && is === "open" ? "wl_rests" : is !== "open" && v !== "unknown" && verdict === v ? "nothing_changed" : "");
    const give = (v: OutcomeChoice, why?: Cause) => (): void => sendOutcome(job, made, v, is === "open" ? nextAfter(r.key) : null, why);
    const keyOf = (v: "held" | "not_held"): KeyModel => key(`outcome:${r.key}:${v}`, w(outcomeWord(v)), off(v), give(v), { active: is !== "open" && verdict === v, pale: guess === v, small: guess === v ? w("wl_by_numbers") : "" });
    const sec = { key: judged?.section_state_key || due?.section_state_key || "", revision: judged?.section_state_revision || due?.section_state_revision || "" };
    const again = sec.key ? openedAgain(job, sec.key) : "", fell = r.kind === "judge_section" && PROVEN.includes(r.choice_raw) && verdict === "not_held" && (is === "stands" || is === "hand");
    const stillDone = judged ? judged.section_state_key !== "" && judged.section_state !== "open" && judged.corrected === "" : due?.standing_decision === r.key;
    const unknownSmall = fact ? w(`wl_cause.${fact}`) : is !== "open" && verdict === "unknown" && cause ? w(`wl_cause.${cause}`) : "";
    const made: DecisionLine = {
      key: r.key, student: r.student, kind: r.kind, section: sec.key, title, choice, cells, lane, guess, verdict, cause, is, rule: r.rule,
      // No pupil at all is an exam of the class. A pupil whose name nobody could say is said to be one.
      who: r.student === "" ? w("wl_class_exam") : r.student_name || desk.nameOf(r.student) || seen.get(r.key)?.student_name || w("wl_name_unknown"),
      here: hereNow(r.student), note: due?.left ? w("wl_left") : seat.has(r.student) && !hereNow(r.student) ? w("wl_not_here") : "",
      chosen_on: r.decided_at ? w("wl_chosen_on", { day: dayWord(w, dayOfPress(r.decided_at)) }) : "", expected: r.expected_raw ? translateExpected(r.expected_raw, lang) : "",
      reason: judged?.reason_code ? w(judged.reason_code) : "", guess_state: due?.guess_state ?? "",
      rule_note: !r.rule ? "" : r.agrees === true ? w("wl_rule_followed", { rule: w(r.rule) }) : r.agrees === false ? w("wl_rule_differed", { rule: w(r.rule) }) : w(r.rule), rule_followed_done: r.rule_followed_done,
      outcome_key: judged?.outcome_key ?? "", corrected: judged?.corrected ? w("wl_corrected") : "", asking_cause: asking,
      keys: {
        held: keyOf("held"), not_held: keyOf("not_held"),
        unknown: key(`outcome:${r.key}:unknown`, w("unknown"), off("unknown"), fact ? give("unknown", fact) : () => { job.typed.set(`cause:${r.key}`, asking ? "" : "yes"); desk.touch(); }, { active: is !== "open" && verdict === "unknown", pale: fact !== "", small: unknownSmall }),
      },
      cause_keys: UNKNOWN_CAUSES.map((x) => ({ cause: x, ...key(`cause:${r.key}:${x}`, w(`wl_cause.${x}`), off("unknown") || (is !== "open" && verdict === "unknown" && cause === x ? "nothing_changed" : ""), give("unknown", x), { active: is !== "open" && verdict === "unknown" && cause === x }) })),
      cancel_cause_key: key(`cause_cancel:${r.key}`, w("wl_cause_back"), "", () => { job.typed.delete(`cause:${r.key}`); restUntil(job, desk.clock() + REST_MS); desk.touch(); }),
      inspect_key: job.edits["inspect"] === r.key ? key("inspect:close", w("wl_back_to_now"), "", () => { job.set({ inspect: undefined }); desk.touch(); }) : key(`inspect:${r.key}`, w("that_screen"), "", () => { job.set({ inspect: r.key }); desk.touch(); }),
      reopen_key: fell && stillDone && sec.key && again === "" ? key(`reopen:${r.key}`, w("section_again"), asks ? "say_why_first" : footRest || job.held(`section_state:${sec.key}`), () => sendReopen(job, sec.key, sec.revision, r.key, r.choice_raw)) : null,
      reopen_note: again === "waits" ? w("wl_section_opening") : fell && again === "kept" ? w("wl_section_open") : "",
      undo_key: mine?.is === "hand" && mine.back ? key("undo", w("wl_undo"), footRest, () => undoLast(job, r.key)) : null,
      take_key: key(`take:${r.key}`, choice, footRest, () => {
        // What lay there comes back after a correction; a second judged one keeps the plate of the first.
        if (is === "open") job.typed.delete("before"); else if (!current || current.is === "open") job.typed.set("before", current?.key ?? "");
        job.typed.set("at", r.key); RESTS.delete(job); // he asked for this one
        // One that he took back lies on top until he turns to another.
        if (top !== "" && !given(top)) job.typed.set("trail", JSON.stringify(trail.slice(0, -1)));
        if (job.edits["inspect"] !== undefined && job.edits["inspect"] !== r.key) job.set({ inspect: undefined });
        desk.touch();
      }),
    };
    return made;
  };

  const due = ordered.map((r) => line(r, r, stored.get(r.key))), judged = c.judged.filter((j) => !c.due.some((r) => r.key === j.key)).map((j) => line(j, seen.get(j.key), j));
  const all = new Map([...due, ...judged].map((x) => [x.key, x]));
  // What he took back, or what was refused, lies before him again; else what he brought up; else the first that is open.
  const current = (top !== "" && !given(top) ? all.get(top) : undefined) ?? (at ? all.get(at) : undefined) ?? (openHere[0] ? all.get(openHere[0].key) : undefined) ?? null;
  const last = trail.map((k) => all.get(k)).findLast((x) => x !== undefined && x.is !== "open") ?? null, others = ordered.filter((r) => !given(r.key)).length - openHere.length;

  const recent = trail.slice(-3).reverse().map((k) => all.get(k)).filter((x): x is DecisionLine => x !== undefined && x.is !== "open" && x.key !== current?.key);

  const rules = c.rules.map((r): RuleCardModel => {
    const stopped = r.state === "stopped", fault = stopped ? w(r.fault || "not_known") : "";
    return {
      key: r.key, name: w(r.key), stopped, fault_word: fault, state_label: stopped ? w("wl_rule_stopped_why", { why: fault }) : "",
      same_text: r.cases > 0 ? w("wl_rule_same_n", { same: r.same, cases: r.cases }) : w("wl_rule_no_cases"), same_percent: r.cases > 0 ? share(r.same, r.cases) : null,
      blind_text: r.blind > 0 ? w("wl_rule_blind_n", { differ: r.blind_differ, blind: r.blind }) : w("wl_rule_no_blind"),
      start_key: stopped ? key(`start_rule:${r.key}`, w("start_rule"), job.held(`proposing_rule:${r.key}`), () => sendStartRule(job, r)) : null,
    };
  });
  return {
    state: "ready", monday: c.monday, scope, others, due, judged, recent, rules, current, last, open: openHere.length,
    nothing: ordered.length === 0 && last === null ? w("wl_no_due") : scope === "all" ? w("wl_all_judged") : last !== null || inScope.length > 0 ? w("wl_all_judged_here") : w("wl_none_here"),
    others_key: others > 0 && scope === "lesson" ? key("scope:all", w("wl_others_n", { n: others }), "", () => { job.typed.set("scope", "all"); restUntil(job, desk.clock() + REST_MS); desk.touch(); }) : null,
    inspected: c.inspected ? insideOf(w, c.inspected) : null, inspect_not_found: c.inspect_requested && !c.inspected ? w("wl_screen_not_found") : "",
  };
}

/** That screen back then, from what was kept of it and from nothing else. */
function insideOf(w: Word, x: InspectedDecision): InspectedModel {
  const said = (code: string): string => (knows(code) ? w(code) : code);
  // The board writes a state and its age ("open, 14 days").
  const value = (v: string): string => { const m = /^(\w+), (\d+) days$/.exec(v); return m ? `${said(m[1]!)}, ${w("days_n", { n: Number(m[2]) })}` : v; };
  // What the rule knew lies beside what he saw, for the nightly reading; it is no row of a screen.
  const saw = x.seen.filter((s) => !/^(rule|text|shown)\./.test(s.what));
  return {
    key: x.key, decided_date_label: x.decided_at ? dayOfPress(x.decided_at) : "", chosen_on: x.decided_at ? dayWord(w, dayOfPress(x.decided_at)) : "",
    proposal_label: x.rule ? w(x.agrees === false ? "wl_rule_differed" : "wl_rule_followed", { rule: w(x.rule) }) : x.proposal_by === "nobody" ? w("nobody") : said(x.proposal_by),
    reason_label: x.reason_code ? w(x.reason_code) : x.reason_text, notes: [x.blind ? w("wl_screen_blind") : "", x.on_paper_first ? w("wl_screen_paper_first") : ""].filter(Boolean),
    options: x.options.map(said), has_seen: saw.length > 0, seen: saw.map((s) => ({ label: said(s.what), value: value(s.value), read_at: s.read_at ? dayOfPress(s.read_at) : "", read_on: s.read_at ? dayWord(w, dayOfPress(s.read_at)) : "" })), nothing_kept_text: w("wl_screen_empty"),
  };
}
