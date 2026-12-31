/** Rules of his that more than one lane needs, as pure functions. Those of single jobs stand in `rules/`. */
import { ruleName } from "./rules/propose.ts";
export * from "./rules/check-day.ts";
export * from "./rules/clinic.ts";
export * from "./rules/homework-how.ts";
export * from "./rules/kept.ts";
export * from "./rules/learn.ts";
export * from "./rules/propose.ts";
export * from "./rules/record.ts";
export * from "./rules/replayable.ts";
export * from "./rules/tools.ts";

/** At least `wrong` wrong of `items` when each is wrong with chance `rate`. */
export function chanceOfAsManyWrong(items: number, wrong: number, rate: number): number {
  let sum = 0;
  for (let k = wrong; k <= items; k++) {
    let ways = 1;
    for (let i = 0; i < k; i++) ways = (ways * (items - i)) / (i + 1);
    sum += ways * rate ** k * (1 - rate) ** (items - k);
  }
  return sum;
}

export const RATE_DAYS = 90, RATE_ITEMS = 20, DONE_ITEMS = 8, DONE_CHANCE = 0.06;
export interface Tries { items: number; wrong: number }

/**
 * May a done be wrong (his, D1)? `after`: first tries in that section since the done; `own`: all first tries of
 * the pupil in the last 90 days. The tries under question are taken out of the pupil's own rate, or a wrong
 * done would excuse itself.
 */
export function doneMayBeWrong(after: Tries, own: Tries): "too_few_tries" | "not_known_yet" | "holds" | "may_be_wrong" {
  if (after.items < DONE_ITEMS) return "too_few_tries";
  const items = own.items - after.items, wrong = Math.max(0, own.wrong - after.wrong);
  if (items < RATE_ITEMS) return "not_known_yet";
  return chanceOfAsManyWrong(after.items, after.wrong, wrong / items) <= DONE_CHANCE ? "may_be_wrong" : "holds";
}

/** A day of the calendar moved by whole days; no clock and no zone takes part. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** When a choice is looked at again, by its kind (his, C3). `next`: the pupil's next lesson. */
export function checkOn(kind: "judge_section" | "judge_item" | "choose_clinic" | "set_homework" | "choose_next" | "choose_exam_items", today: string, next: string): string {
  if (kind === "set_homework" || kind === "choose_next") return next;
  return addDays(today, kind === "choose_clinic" || kind === "choose_exam_items" ? 21 : 42);
}

/**
 * Is the proposal hidden this time? One in four, and never a choice he made on paper before. `seed` is that of `hidingSeed`: drawn
 * before he sees anything, so every device and every reload hide the same.
 */
export function hideProposal(seed: string, onPaperFirst: boolean): boolean {
  if (onPaperFirst) return false;
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return ((h ^ (h >>> 13)) >>> 0) % 4 === 0;
}

/**
 * Is the proposal hidden this time, by rule name (his word, round 10)? `homework_amount` one in four as today by the same seed;
 * `all_done_a` always; `done_all_solved` and `clinic_from_wrong` never. Never a choice he made on paper before.
 */
export function hideProposalForRule(rule: string, seed: string, onPaperFirst = false): boolean {
  if (onPaperFirst) return false;
  const name = ruleName(rule);
  if (name === "all_done_a") return true;
  if (name === "homework_amount") return hideProposal(seed, false);
  return false;
}

/** What a draw hangs on (R33): the rule, the object and the decision that stands on it; for a choice about no judged object the pupil and the day. */
export const hidingSeed = (rule: string, about: { object: string; decision?: string | undefined } | { pupil: string; day: string }): string =>
  JSON.stringify("object" in about ? [rule, about.object, about.decision ?? ""] : [rule, about.pupil, about.day]);

/** The limit of one text field of a record, and how the LMS counts it (apps/academy/dc-gang-a/src/lms/lessonJournalTemplates.ts:34). */
export const TEXT_LIMIT = 400;
export const textWidth = (s: string): number => [...Array(s.length).keys()].reduce((n, i) => n + (s.charCodeAt(i) > 127 ? 2 : 1), 0);

/** A new verdict must not be hit by the second tap of the last one: a card that moves takes no press this long. */
export const NO_PRESS_WHILE_MOVING_MS = 600;
