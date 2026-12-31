/** Small readings behind the clinic: why it is given, how many items the LMS will pick, and whether an item was met (R30 to R34 of jobs.md). */
import type { CLINIC_OCCASIONS, ClinicKind } from "../vocabulary.ts";

type Occasion = (typeof CLINIC_OCCASIONS)[number];
const BY_SOURCE: Readonly<Record<string, Occasion>> = {
  section: "book_or_lesson", daily_test: "book_or_lesson", book_unit_test: "unit_test", lms_unit_test: "unit_test", exam: "exam_common", workbook_test: "workbook_test", weak_concept: "weak_concept",
};
/** Lit beforehand from the source: the kind of its test, or `weak_concept` for the search without a test. One press of his changes it. */
export const occasionOf = (source: string, tray: ClinicKind): Occasion => (tray === "retest" ? "retest_ahead" : (Object.hasOwn(BY_SOURCE, source) ? BY_SOURCE[source]! : "spare_time"));

/** The LMS picks by type, not by wrong item: three wrong of one type are one item (`paper-merge.ts:1249` of edu-ops). */
export const lmsCount = (types: readonly string[], per_type = 1): number => new Set(types.filter((t) => t !== "")).size * per_type;

/** What `item-bank find --student-key` says of the days it could not look into (`missing.attempts`). */
export interface FindAnswer { missing: { attempts?: { daysNotRead: readonly { from: string; to: string }[] | string; sittingsWithoutItems: number; notInLms?: { count: number } } } }
export type MetWord = { word: "not_met" | "not_met_yesterday" | "not_known_yet" } | { word: "not_known_days" | "not_known_tests"; n: number };
/**
 * The word on an item found that is not among the pupil's answers. Only when nothing but today is unread it is "not met up to yesterday";
 * every other gap is named with its size, so that a new item is never promised where one test could hold it.
 */
export function metWord(a: FindAnswer, today: string): MetWord {
  const gap = a.missing.attempts;
  if (!gap) return { word: "not_met" };
  // Without the first day of the pupil nobody knows how many days there are to read.
  if (typeof gap.daysNotRead === "string") return { word: "not_known_yet" };
  // Ranges with both ends in them; the days are counted, not the ranges.
  const days = gap.daysNotRead.reduce((n, r) => n + (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1, 0);
  const onlyToday = days === 1 && gap.daysNotRead[0]?.from === today, tests = gap.sittingsWithoutItems + (gap.notInLms?.count ?? 0);
  if (days > 0 && !onlyToday) return { word: "not_known_days", n: days };
  if (tests > 0) return { word: "not_known_tests", n: tests };
  return { word: days ? "not_met_yesterday" : "not_met" };
}
