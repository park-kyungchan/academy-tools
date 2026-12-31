/**
 * The rules that can learn, in one place (Q11 to Q14 of loop.md): how one is run again on what was kept, which single steps its settings
 * can take, and the sentence for each. `done_all_solved` is never here: it is not loosened this way (Q12).
 */
import type { Replayable } from "./learn.ts";
import { HOMEWORK_START, homeworkSteps, normalizeHomeworkUnits, type HomeworkInput, type HomeworkSettings } from "./propose.ts";

export const DAYS_PER_UNIT_STEPS = [1, 1.5, 2, 2.5, 3, 4, 7] as const;
export const MOST_UNITS_MIN = 1;
export const MOST_UNITS_MAX = 4;

export const homeworkSentence = (s: HomeworkSettings): string =>
  `1 small unit per ${s.days_per_unit} days, at most ${s.most_units}`;

export function homeworkStepsOf(s: HomeworkSettings): { settings: HomeworkSettings; sentence: string }[] {
  const out: { settings: HomeworkSettings; sentence: string }[] = [];
  const idx = DAYS_PER_UNIT_STEPS.indexOf(s.days_per_unit as (typeof DAYS_PER_UNIT_STEPS)[number]);
  if (idx >= 0) {
    if (idx > 0) {
      const next = { ...s, days_per_unit: DAYS_PER_UNIT_STEPS[idx - 1]! };
      out.push({ settings: next, sentence: homeworkSentence(next) });
    }
    if (idx < DAYS_PER_UNIT_STEPS.length - 1) {
      const next = { ...s, days_per_unit: DAYS_PER_UNIT_STEPS[idx + 1]! };
      out.push({ settings: next, sentence: homeworkSentence(next) });
    }
  }
  if (s.most_units > MOST_UNITS_MIN) {
    const next = { ...s, most_units: s.most_units - 1 };
    out.push({ settings: next, sentence: homeworkSentence(next) });
  }
  if (s.most_units < MOST_UNITS_MAX) {
    const next = { ...s, most_units: s.most_units + 1 };
    out.push({ settings: next, sentence: homeworkSentence(next) });
  }
  return out;
}

/** A small unit and all its sections are one choice; which sections it has stands in what was kept. */
const sameUnits = (a: readonly string[], b: readonly string[], basis: unknown): boolean => {
  const book = (basis as Partial<HomeworkInput> | null)?.book ?? [], own = (xs: readonly string[]): string => normalizeHomeworkUnits(xs, book).join("\n");
  return own(a) === own(b);
};

export const homeworkReplayable: Replayable<HomeworkSettings> = {
  name: "homework_amount",
  start: HOMEWORK_START,
  sentence: homeworkSentence,
  steps: homeworkStepsOf,
  run: (basis, settings) => homeworkSteps(basis as HomeworkInput, settings),
  same: sameUnits,
};

/** Rules that can learn. `done_all_solved` is never in this list (Q12). */
export const REPLAYABLE: Readonly<Record<string, Replayable<HomeworkSettings>>> = {
  homework_amount: homeworkReplayable,
};
