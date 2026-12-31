/**
 * Every fixed choice of the system, once. The schema's value types, the messages and the table of words are
 * made from these lists, so a word cannot exist in one of them only.
 */
export { EFFECT_STATES, type EffectState } from "./effect/states.ts";

/**
 * How a section or an item stands. `open` is "not yet"; the other five are his verdicts. `assumed` finishes
 * nothing: it blocks until it is checked (his, L9).
 */
export const VERDICTS = ["open", "done", "done_no_working", "assumed", "waived", "checked_on_paper"] as const;
export type Verdict = (typeof VERDICTS)[number];
/** Verdicts that still leave work. */
export const UNFINISHED = ["open", "assumed"] as const satisfies readonly Verdict[];
/** Verdicts that say the pupil can do it; they need proof, `waived` and `checked_on_paper` are his word. */
export const PROVEN = ["done", "done_no_working"] as const satisfies readonly Verdict[];

/** One name for each decision action of the schema; the action of that name stamps it. */
export const DECISION_KINDS = [
  "judge_section", "judge_item", "choose_clinic", "set_homework", "choose_next", "choose_exam_items",
  "approve_text", "adopt_standard", "retire_standard",
] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

/** Why he chose something else than was proposed: one press (his, C4). */
export const REASON_CODES = [
  "far_too_easy", "too_easy", "too_hard", "far_too_hard", "no_time", "closed_or_absent", "checked_on_paper",
  "retest_ahead", "parent_asked", "other",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** Why an old decision gives way. Only `typo` is left out of learning (Z18). */
export const CORRECTIONS = ["typo", "new_fact", "changed_mind"] as const;
export const PROPOSERS = ["nobody", "code", "model"] as const;
export const OUTCOMES = ["held", "not_held", "unknown"] as const;
export const UNKNOWN_CAUSES = ["no_later_item", "not_graded", "not_comparable", "pupil_absent", "other"] as const;

/** The three clinics he tells apart (his, N3 and C1): the wrong items themselves, similar ones, a retest. */
export const CLINIC_KINDS = ["wrong_items", "similar_items", "retest"] as const;
export type ClinicKind = (typeof CLINIC_KINDS)[number];
export const PAPER_KINDS = [...CLINIC_KINDS, "daily_test", "exam"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];
/** How an item is answered, as the LMS says it. */
export const ITEM_FORMS = ["obj", "sbj", "des"] as const;
export const PAPER_STATES = ["draft", "chosen", "on_lms", "printed", "marked", "waived"] as const;
/**
 * Why he calls a paper marked although no result of it is entered here: an older record says that it was finished, its test lies on the LMS
 * under no name of ours, or he marked it on paper and will not enter it.
 */
export const MARKED_WHYS = ["old_record", "test_on_lms", "not_entered"] as const;
export const CLINIC_OCCASIONS = [
  "book_or_lesson", "unit_test", "weak_concept", "retest_ahead", "exam_common", "workbook_test", "spare_time",
] as const;

export const TEST_KINDS = [
  "section", "book_unit_test", "lms_unit_test", "daily_test", "clinic", "exam", "certification", "workbook_test", "other",
] as const;
/** Where a result was read: the LMS, his own marking on paper, or his word. */
export const RESULT_SOURCES = ["lms", "paper", "his_word"] as const;
export const DATE_STATES = ["known", "unknown"] as const;
export const RESULTS = ["right", "wrong", "blank", "unread"] as const;
export const TRIES = ["first", "later", "unknown"] as const;
export const HELP = ["alone", "helped", "unknown"] as const;
export const GRADINGS = ["graded", "ungraded"] as const;

export const UNIT_LEVELS = ["large", "middle", "small", "section"] as const;
export const BOOK_STATES = ["in_use", "finished", "reference", "taken_back"] as const;
export const HOMEWORK_STATES = ["given", "checked", "excused"] as const;
/** How a line of homework is to be done: worked, its wrong answers worked again, looked at beforehand, or a film of that sent in. More than one may hold. */
export const HOMEWORK_HOWS = ["solve", "correct", "preview", "preview_video"] as const;
export type HomeworkHow = (typeof HOMEWORK_HOWS)[number];
/** What a line of homework is about: a unit or section of a book, a test whose place in no book is known, or a paper. */
export const HOMEWORK_ON = ["book_unit", "sitting", "paper"] as const;
export type HomeworkOn = (typeof HOMEWORK_ON)[number];
export const STUCK_LEVELS = ["nothing", "partly", "spoken_only"] as const;
export const STUCK_ENDS = ["wrote_it", "closed_by_him"] as const;
export const NOTE_KINDS = ["talk", "thought"] as const;
/** A talk is his summary, spoken or typed; no sound is ever kept (his, S4). */
export const NOTE_WAYS = ["spoken", "typed"] as const;
export const PHOTO_KINDS = ["marked_sheet", "contents_page", "other"] as const;
export const RECORD_STATES = ["draft", "approved", "on_lms"] as const;
/** The six fields of a `lesson_record` that may be his own (`own_fields`). */
export const RECORD_OWN = ["progress", "homework", "lesson_memo", "attendance", "daily_test", "previous_homework"] as const;
export const STANDARD_STATES = ["in_use", "stopped", "retired"] as const;
/** `as_usual` takes the place of a closed day of the same scope, for one pupil also that of a day closed for all, and is no closed day. */
export const CALENDAR_KINDS = ["closed", "extra_lesson", "moved_lesson", "exam", "as_usual"] as const;
/** The label of a day without a reason of his. Parents read labels, so it is Korean on every page: closed, extra lesson, moved lesson, month exam, lesson as usual. No label is empty in the store. */
export const DAY_LABELS: Readonly<Record<(typeof CALENDAR_KINDS)[number], string>> = { closed: "휴원", extra_lesson: "보강", moved_lesson: "수업 이동", exam: "월말평가", as_usual: "정상 수업" };
const PLAIN_LABEL = new RegExp(`^(?:closed|exam|extra lesson|lesson day|moved lesson|as usual|${Object.values(DAY_LABELS).join("|")})$`, "i");
/** The reason in the label of a day; "" when it says no more than its kind does. */
export const dayReason = (label: string): string => (PLAIN_LABEL.test(label.trim()) ? "" : label.trim());
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const REPORT_STATES = ["draft", "held_back", "on_drive", "printed", "submitted"] as const;

/** Where a call was found that the restored store does not know. */
export const STRAY_SOURCES = ["journal", "print_queue", "attempts"] as const;

/** The two small steps of a unit that he only ticks (`lesson_step`). */
export const STEP_KINDS = ["preview", "blank_test"] as const;
/** The two papers of a DailyTest: 기본 (basic) and 발전 (advanced). */
export const TEST_LEVELS = ["basic", "advanced"] as const;
export type TestLevel = (typeof TEST_LEVELS)[number];
/** What he may say will not be done; everything else hangs out until the deed (R59). */
export const LEFT_KINDS = ["report", "message", "hand_in", "paper", "homework", "week", "exam_marks"] as const;
export type LeftKind = (typeof LEFT_KINDS)[number];
/** The two kinds of `reminder_kind` of version 6 that he makes on the screen (R62). */
export const REMINDER_KINDS = ["follow_up", "parent_notice"] as const;
/** What can be different for one pupil until his book ends (his, O3 and L3 of round 5). */
export const EXCEPTION_KINDS = ["daily_test_advanced", "clinic_hardest"] as const;
/** Why a pupil was not here (R16 of jobs.md): a key, never a word of one language. The page shows its word. */
export const ABSENT_REASONS = ["ill", "said_today", "other"] as const;
/** Texts he can take over as they stand on the LMS (`keep_there`). */
export const THERE_KINDS = ["lesson_record", "cism_week"] as const;

/** Everything that happens outside our store. A counselling and a homework check have no effect. */
export const EFFECT_KINDS = [
  "daily_record", "clinic", "print", "study_report", "alimtalk", "exam_paper", "exam_assign", "cism", "drive",
] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];
/** Kinds whose content is a text he read; only `approve_text` puts them in the queue. */
export const TEXT_EFFECTS = ["daily_record", "study_report", "alimtalk", "cism"] as const satisfies readonly EffectKind[];
/** All else goes by `request_effect`. */
export const OTHER_EFFECTS = ["clinic", "print", "exam_paper", "exam_assign", "drive"] as const satisfies readonly EffectKind[];

/** Every kind of work of his day; one opens another only by this word. */
export const JOB_KINDS = [
  "homework_check", "daily_record", "clinic", "print", "study_report", "alimtalk", "exam_paper", "cism",
  "counselling", "book_report", "next_time", "lesson_steps", "marks", "week_list", "on_the_way", "pupil_card",
] as const;
export type JobKindId = (typeof JOB_KINDS)[number];

/** How far a kind of effect is opened (R17): the same three words in store, service, runner and board. */
export const GATES = ["locked", "first", "open"] as const;
export type Gate = (typeof GATES)[number];
/** What the store keeps of it: a kind that is `locked` has no `effect_gate`. */
export const GATE_STATES = ["first", "open"] as const satisfies readonly Gate[];
/** What `sql_gate` answers, by its number. */
export const GATE_ANSWERS = ["goes", "kind_locked", "kind_first_only"] as const;

/** The rules that propose (R47); `rules.ts` holds each with its version, and `<name>@<version>` is how a page names it. */
export const PROPOSING_RULES = ["all_done_a", "homework_amount", "done_all_solved", "clinic_from_wrong"] as const;
export type ProposingRule = (typeof PROPOSING_RULES)[number];
export const RULE_STATES = ["in_use", "stopped"] as const;
/** Why a rule stopped. `sql_rule_failing` answers 0 when it holds, else the place in this list, counted from 1. */
export const RULE_FAULTS = ["blind_cases", "wrong_done"] as const;

/** The two questions about sheets (R51), as `ask_why` keeps them; every other look has a reason of its own. */
export const SHEET_QUESTIONS = ["how_many_sheets", "printer_may_still_print"] as const;

/**
 * Refusals that version 7 brings beside those it has. Each stands here once, so that store, service and table of words can be built
 * side by side. The first list is of criteria of actions, the second of the service before it asks the store, the third is what the
 * runner says of an effect, a look or a reading.
 */
export const STORE_REFUSALS = [
  "kind_first_only", "first_effect_open", "first_not_confirmed", "restore_unseen", "is_a_pool", "paper_has_no_number", "not_chosen_yet", "number_of_other_kind",
  "not_from_lms", "marked_already", "points_missing", "points_of_daily_test_only", "who_missing", "homework_replaced", "homework_given_already", "not_made_yet", "printed_already", "exam_for_whom", "handed_in_already",
  "same_version", "rule_not_in_use", "rule_holds", "rule_in_use", "printer_may_still_print", "not_checked_yet", "ledger_decides", "not_marked_yet", "notice_not_told", "copied_unclear",
  "clinic_chosen_already", "clinic_made_already", "paper_in_use", "other_unit", "other_step", "taken_back_already", "is_a_take_back", "book_has_work", "not_ended",
  "not_his_book", "paper_no_differs", "paper_no_twice", "not_handed_in", "paper_waived", "not_an_exam", "exam_done", "until_before_due",
] as const;
export const SERVICE_REFUSALS = [
  "points_over_100", "sittings_not_named", "page_not_shown", "number_missing", "content_too_long", "clinic_too_large", "sheet_incomplete", "student_known_already", "in_class_already", "class_begins_later", "test_open_already", "item_row_missing", "item_form_unknown", "pool_choice_item", "target_unknown", "book_no_missing",
  "seen_reserved", "too_early", "offer_moved",
] as const;
export const RUNNER_REASONS = [
  "not_there_in_ledger", "earlier_clinic_found", "other_clinic_found", "still_printing", "printer_not_reachable", "print_earlier_unclear", "reading",
] as const;
export type NewCode = (typeof STORE_REFUSALS)[number] | (typeof SERVICE_REFUSALS)[number] | (typeof RUNNER_REASONS)[number];

/** Stands where a form is there and its rule is not built yet. Nothing goes on past it, so a gap can never look like an answer. */
export function notBuilt(rule: string): never { throw new Error(`not built yet: ${rule}`); }

/** A verdict that lets the section or item rest. */
export const isFinished = (v: Verdict): boolean => !(UNFINISHED as readonly string[]).includes(v);
