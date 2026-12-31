/**
 * Everything that the report may list under "Not entered", each kind with the rule that lets it stand there. No other kind can be counted: the
 * type of `miss` in `derive.ts` and of `unread` in `sources.ts` is this list. None of the rules is a list of the LMS, a silence or a day: where a source
 * does not say something, the kind says just that.
 */
export const RULES = {
  no_place: "the source does not say what the new store asks for, or that store has no place for it",
  not_his: "it belongs to none of his pupils, or to no pupil at all",
  not_given: "the ledger of the day says that it never went out to a pupil, or which sheet went out in its place; an answer sheet is known by the pdf.variant of its file",
  lms_mark: "the LMS marked this answer as right",
  version_6: "version 6 itself had closed or withdrawn it",
  waits_for_him: "it stands open or waits, and he is asked or does it with his own hand",
  left_pupil: "the pupil has left: what is open is in the store, and only what a class needs is not made",
  remark: "the thing itself is in the store; this counts what is not known of it",
} as const;
export type Rule = keyof typeof RULES;
interface Kind { rule: Rule; text: string }
const all = <K extends string>(x: Record<K, Kind>): Record<K, Kind> => x;
export const KINDS = all({
  withdrawn: { rule: "version_6", text: "object that was withdrawn in version 6 (its history stays in the old store)" },
  retired_binding: { rule: "version_6", text: "retired textbook binding (kept as it was in version 6; nothing says finished or reference)" },
  hollow_field: { rule: "no_place", text: "field of version 6 that holds no plain value" },
  no_lms_number: { rule: "no_place", text: "pupil of version 6 without a number of the LMS: none of his tests and records can be found" },
  course_without_key: { rule: "no_place", text: "course that the LMS lists without a key: nobody can say which book it is" },
  course_without_units: { rule: "waits_for_him", text: "course on the LMS whose units are in no structure file" },
  binding_without_book: { rule: "waits_for_him", text: "active textbook binding whose book nobody can tell" },
  book_asked: { rule: "waits_for_him", text: "book that is not certain to be in use: its answers stand open, and it waits for his answer (`questions`)" },
  book_left: { rule: "left_pupil", text: "book of a pupil who left: not asked about, its answers stand open" },
  workbook: { rule: "no_place", text: "workbook without a list of its units" },
  step_unseen: { rule: "no_place", text: "step of a unit of which no paper was ever seen (it may not be printed in the book)" },
  book_without_unit: { rule: "remark", text: "book in use whose unit of today no record names" },
  book_without_day: { rule: "no_place", text: "book in use without the day it was registered" },
  record_empty: { rule: "no_place", text: "row of the LMS for a lesson without any text" },
  record_cut: { rule: "no_place", text: "record whose text the cache holds only in part" },
  class_unread: { rule: "no_place", text: "class whose days and lesson part could not be read" },
  class_without_day: { rule: "no_place", text: "class of a pupil of whom no day is known" },
  test_nameless: { rule: "no_place", text: "test of which the cache holds the answers and neither name nor day (named below)" },
  answer_nameless: { rule: "no_place", text: "answer of such a test" },
  answer_ownerless: { rule: "no_place", text: "answer that the cache holds without saying whose it is (named below)" },
  test_uncounted: { rule: "no_place", text: "test with a score but without the number of wrong answers" },
  test_never_completed: { rule: "remark", text: "test that lacks answers, from before the first day of the class or of a pupil who left: no later reading completes it (named below)" },
  final_differs: { rule: "remark", text: "final score that is not the score of the LMS, in a test without a written answer that could say why" },
  answer_right: { rule: "lms_mark", text: "answer that the LMS counts as right: only its test counts it" },
  paper_unprinted: { rule: "not_given", text: "paper file that was not printed" },
  paper_unsaid: { rule: "waits_for_him", text: "paper file of which the ledger does not say whether it was printed (named below, and in `questions`)" },
  paper_replaced: { rule: "not_given", text: "paper file that another one replaced" },
  paper_unexplained: { rule: "no_place", text: "clinic on paper whose occasion nothing says" },
  paper_of_nobody: { rule: "not_his", text: "paper file of somebody who is no pupil of version 6" },
  exam_file: { rule: "not_his", text: "paper of no pupil (an exam in a file)" },
  answer_sheet: { rule: "not_given", text: "paper file of an answer sheet" },
  file_without_items: { rule: "no_place", text: "paper file without items" },
  row_without_file: { rule: "not_given", text: "row of the paper ledger without a file" },
  row_unsaid: { rule: "no_place", text: "row of the paper ledger without a file, which does not say whether it was printed (named below)" },
  sheet_without_file: { rule: "no_place", text: "printed sheet without a file of its items" },
  clinic_undated: { rule: "remark", text: "clinic left open: the LMS has a test with its number, of a day not known" },
  clinic_more_sheets: { rule: "remark", text: "clinic left open: more sheets with its number are out, or may be, than the LMS has graded tests of it" },
  clinic_source: { rule: "remark", text: "test behind a clinic that is not in the cache" },
  clinic_attempts: { rule: "remark", text: "attempt of `edu-ops` behind a clinic that several of them made (a paper holds one)" },
  homework_earlier: { rule: "waits_for_him", text: "homework of an earlier lesson that is due after the last one" },
  homework_past: { rule: "remark", text: "homework of an earlier lesson that was due by the last one, or names no day: it stands in its record alone" },
  homework_undated: { rule: "waits_for_him", text: "homework of the last lesson without the day it is due" },
  homework_closed_day: { rule: "waits_for_him", text: "homework due on a closed day" },
  homework_left: { rule: "left_pupil", text: "homework of the last lesson of a pupil who left: it stands in its record alone" },
  sentence_asked: { rule: "waits_for_him", text: "sentence about finished work that waits for his answer (`questions`)" },
  entry_refused: { rule: "waits_for_him", text: "entry of readings.json that was refused" },
});
export type Left = keyof typeof KINDS;
/** As it stands in the report. `detail`: what of the kind, never a name. */
export const leftText = (kind: Left, detail = ""): string => `${KINDS[kind].text}${detail ? ` (${detail})` : ""}`;
const ruleBy = new Map(Object.values(KINDS).map((k) => [k.text, k.rule]));
/** The rule of a line of the report; a line without one is a fault of this command. */
export function ruleOf(line: string): Rule {
  const rule = ruleBy.get(line) ?? ruleBy.get(line.replace(/ \([^()]*\)$/, ""));
  if (!rule) throw new Error("a kind without a rule");
  return rule;
}
