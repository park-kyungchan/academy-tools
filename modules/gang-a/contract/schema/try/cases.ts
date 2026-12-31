/**
 * For each action that version 7 adds: one call that is accepted on the seeded class, and for each of its
 * criteria one call that is refused by exactly that name. A criterion without a case is an error here, so a
 * new rule cannot come in without its refusal being shown.
 */
import { BYTES } from "../../bounds.ts";
import { WEEKDAYS } from "../../vocabulary.ts";
import { SECTION, TRY } from "./names.ts";
import { answerKey, COPIED_DECISION, recordKey, sectionStateKey, storeRef as ref, studentBookKey } from "../../keys.ts";
import type { StoreAction } from "../../effect/store.ts";
import { EXAM, HOMEWORK, itemKey, ITEM_TYPES, NEXT_LESSON, OLD_DONE, PUPILS, SEED_TIME, SITTINGS, STUCK, TEACHER, TODAY } from "../../invented/class.ts";

type Params = Record<string, unknown>;
interface Good { before?: StoreAction[]; parameters: Params }
/** What is changed on the good call; `undefined` leaves a parameter out. `before` takes the place of the good one's. */
interface Change { before?: StoreAction[]; with: Params }
export interface Case { action: string; code: string; steps: StoreAction[] }

const P = PUPILS;
const st = (p: keyof typeof PUPILS): unknown => ref("student", P[p].key);
const act = (action_type: string, parameters: Params): StoreAction => ({ action_type, parameters });
const items = (...n: number[]): unknown[] => n.map((x) => ref("item", itemKey(x)));
const D = (key: string): unknown => ref("lesson_decision", key);
const WHO: Params = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME };
const HW_ALTAIR = "d-invented-hw-altair", HW_VEGA = "d-invented-hw-vega";
const digest = "a".repeat(64), other = "b".repeat(64);

const core = (key: string = TRY.decision): Params => ({ this: D(key), ...WHO, proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "one of them", blind: false, on_paper_first: false });
/** The parts of a decision that a rule proposed and that was hidden from him; he chose something else. */
const ruled = { proposal_by: "code", proposal: "{}", proposal_version: "1", rule: ref("proposing_rule", "all_done_a"), agrees: false, blind: true };
const check: Params = { expected: "right later", check_on: "2027-02-22" };

// ---- An effect in a given state ----------------------------------------------------------------------------
const E = ref("effect", TRY.effect);
/** A kind opened for one subject; without it nothing of the kind is pressed (R17). */
const named = (kind: string, subject: string = P.altair.key): StoreAction => act("name_first", { this: ref("effect_gate", kind), kind, subject, teacher: ref("teacher", TEACHER) });
const jobOf = (kind: string): string => (kind === "exam_assign" ? "exam_paper" : kind === "drive" ? "print" : kind);
const approveText = (kind: string, more: Params = {}): StoreAction => act("approve_text", { ...core("d-try-text"), kind, job: jobOf(kind), subject: P.altair.key, student: st("altair"), day: TODAY, recipient: "lms:record", digest, base: "", content: "{}", uses: [], text: ref("text_version", "x-try"), effect: E, decisions: [], sittings: [], ...more });
const request = (kind: string, more: Params = {}): StoreAction => act("request_effect", { this: E, kind, job: jobOf(kind), subject: P.altair.key, student: st("altair"), thing: "c-try", day: TODAY, recipient: "bench", digest, base: "", content: "{}", uses: [], ...WHO, papers: [], sheets_total: kind === "print" ? 5 : 0, ...more });
const on = (action: string, more: Params = {}): StoreAction => act(action, { effect: E, ...more });
const turn = on("take_turn"), begin = on("begin_effect", { digest, base: "", plan_dir: "/invented/plan" }), doubt = on("doubt_effect", { reason: "timeout" }), hold = on("hold_effect"), ask = (why: string): StoreAction => on("ask_him", { why });
const queued = [named("clinic"), request("clinic")], sending = [...queued, turn, begin], uncertain = [...sending, doubt], confirmed = [...sending, on("confirm_effect", { readback: "{}" })];
const record = [named("daily_record"), approveText("daily_record")], printQueued = [named("print"), request("print")], printUncertain = [...printQueued, turn, begin, doubt];
const reportUncertain = [named("study_report"), approveText("study_report"), turn, begin, doubt];
/** A notice for the parent, and a record that was read back and names it. */
const toldNotice = [act("open_reminder", { reminder: ref("reminder", "n-try"), student: st("altair"), text: "Bring the book", kind: "parent_notice" }), named("daily_record"), approveText("daily_record", { uses: [{ type: "reminder", key: "n-try", revision: "" }] }), hold, on("confirm_effect", { readback: "{}" })];
const restored: Params = { this: ref("store_restore", `r-${SEED_TIME}`), since: SEED_TIME, found_at: SEED_TIME, lost: 1, presses: [{ at: SEED_TIME, do: "judge_section", object: "", student: P.altair.key }] };
const stray: Params = { this: ref("stray_effect", "journal:e-try"), kind: "clinic", source: "journal", subject: P.altair.key, day: TODAY, what: "a clinic after the dump", found_at: SEED_TIME };

const effects: Record<string, Good> = {
  take_turn: { before: queued, parameters: {} }, still_yes: { before: queued, parameters: {} }, replace_effect: { before: queued, parameters: { by: "e-next" } }, cancel_effect: { before: queued, parameters: {} },
  wait_for_row: { before: record, parameters: {} }, row_is_there: { before: [...record, on("wait_for_row")], parameters: {} }, refuse_effect: { before: queued, parameters: { reason: "dailyrecord_drift" } },
  begin_effect: { before: [...queued, turn], parameters: { digest, base: "", plan_dir: "/invented/plan" } }, call_back: { before: sending, parameters: { reason: "owner_account_busy" } }, found_there: { before: [...queued, turn], parameters: { readback: "{}" } }, confirm_effect: { before: sending, parameters: { readback: "{}" } }, doubt_effect: { before: sending, parameters: { reason: "timeout" } },
  note_not_there: { before: uncertain, parameters: {} }, give_back: { before: [...uncertain, on("note_not_there")], parameters: { ledger: false, reason: "not_there_twice" } }, ask_him: { before: uncertain, parameters: { why: "not_known_there" } },
  take_his_word: { before: [...uncertain, ask("not_known_there")], parameters: { result: "confirmed" } }, count_sheets: { before: [...printUncertain, ask("how_many_sheets")], parameters: { sheets_out: 3, result: "refused", printer_stopped: false } },
  hold_effect: { before: queued, parameters: {} }, doubt_restored: { before: sending, parameters: {} },
};

const section = (key: string): Params => ({ section_state: ref("section_state", key) });
const choose = (more: Params = {}, key = "d-try-0"): StoreAction => act("choose_clinic", { ...core(key), ...check, ...clinic, ...more });
/** A clinic whose items the LMS picks: until it is made there, nothing can be rendered of it. */
const byType: Params = { items: [], types: [ref("item_type", ITEM_TYPES[0].key)], per_type: 1 };
const paper = ref("paper", "c-try"), exam = ref("paper", EXAM);
const clinic: Params = { paper: ref("paper", "c-try"), student: st("mira"), kind: "similar_items", occasion: "weak_concept", title: "Clinic", sources: [ref("sitting", SITTINGS.mira_mid)], items: items(11, 14, 17), types: [], dropped: [], made_on: TODAY };
const openStandard = act("open_standard", { this: ref("standard", "s-try"), title: "Clinic after three wrong", decides: "choose_clinic" });
const adopt: Params = { standard: ref("standard", "s-try"), version: ref("standard_version", "s-try|1"), number: 1, text: "Three wrong: a clinic" };
const exception = act("set_exception", { this: ref("standard_exception", "x-try"), student: st("altair"), about: "daily_test_advanced", text: "Basic part only" });
const sittingOf = (key: string): unknown => ref("sitting", key);
const answerOf = (key: string, n: number): unknown => ref("attempt_item", answerKey(key, n));
const markOf = (key: string): unknown => ref("answer_mark", key);
const rule = ref("proposing_rule", "all_done_a"), registered = act("register_rule", { this: rule, by: "code", version: "1" });
/** A done that followed it did not hold: the rule has failed. */
const failed = [
  registered,
  act("judge_section", { ...core("d-try-rule-0"), ...ruled, agrees: true, blind: false, ...check, ...section(SECTION.spica), verdict: "done", since_on: TODAY }),
  act("record_outcome", { decision: D("d-try-rule-0"), verdict: "not_held", evidence: [], excused: false, ...WHO }),
];
const stopped = [...failed, act("stop_rule", { this: rule, fault: "wrong_done" })];
const slotOf = (n: number, more: Params = {}): StoreAction => act("set_exam_slot", { this: ref("exam_slot", `${EXAM}|${n}`), paper: exam, number: n, candidates: items(20 + n), item: ref("item", itemKey(20 + n)), meant_to_catch: "One divisor too many", expected_percent: 60, ...more });
const onPaper: Params = { student: st("vega"), label: "Test", kind: "daily_test", source: "paper", date_state: "known", taken_on: TODAY, read_at: SEED_TIME, try_state: "first", items_total: 10, items_wrong: 1, grading: "graded", ...WHO };
const { source: _s, teacher: _t, device: _d, tapped_at: _a, ...fromLms } = onPaper;
const reportOf = ref("book_report", studentBookKey(P.deneb.key, "ZZ02"));
/** A test that was first read without its items. */
const LATE = "lms:910000000098";
const lateAnswer = (n: number, more: Params = {}): StoreAction => act("read_answer", { this: answerOf(LATE, n), student: st("vega"), sitting: sittingOf(LATE), number: n, label: String(n), result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY, ...more });
const excuse = (p: "altair" | "vega", key: string): StoreAction => act("check_homework", { this: ref("homework", HOMEWORK[p]), check: ref("homework_check", key), state: "excused", absent_reason: "ill", blind: false, ...WHO });

const good: Record<string, Good> = {
  judge_section: { parameters: { ...core(), ...check, ...section(SECTION.spica), verdict: "done", since_on: TODAY } },
  judge_item: { parameters: { ...core(), ...check, attempt_item: answerOf(SITTINGS.altair, 6), verdict: "done", solved_again: true } },
  choose_clinic: { parameters: { ...core(), ...check, ...clinic } },
  set_homework: { parameters: { ...core(), ...check, homework: ref("homework", "h-try"), student: st("altair"), given_on: TODAY, due_on: NEXT_LESSON, text: "Step 1", units: [ref("book_unit", "ZZ01|21|1")], item_count: 6, free_days: 5 } },
  choose_next: { parameters: { ...core(), ...check, student_book: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), unit: ref("book_unit", "ZZ01|21"), for_on: NEXT_LESSON } },
  choose_exam_items: { before: [slotOf(3)], parameters: { ...core(), ...check, paper: exam, items: items(21, 22, 23) } },
  approve_text: { before: [named("study_report")], parameters: { ...approveText("study_report").parameters } },
  adopt_standard: { before: [openStandard], parameters: { ...core(), ...adopt } },
  retire_standard: { before: [openStandard], parameters: { ...core(), standard: ref("standard", "s-try"), why: "not needed" } },
  record_teacher: { parameters: { this: ref("teacher", "t-3"), name: "Teacher Three", active: true } },
  enroll_student: { parameters: { this: ref("enrollment", "n-try"), student: st("vega"), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: ["fri"], from_on: TODAY } },
  end_enrollment: { parameters: { this: ref("enrollment", `${P.vega.key}|${TEACHER}|${P.vega.from}`), until_on: NEXT_LESSON } },
  stay_in_class: { before: [act("end_enrollment", { this: ref("enrollment", `${P.vega.key}|${TEACHER}|${P.vega.from}`), until_on: NEXT_LESSON })], parameters: { this: ref("enrollment", `${P.vega.key}|${TEACHER}|${P.vega.from}`), stayed_by: WHO["teacher"], stayed_device: "pc", stayed_at: SEED_TIME } },
  record_book: { parameters: { this: ref("book", "b-try"), title: "Third" } },
  record_edition: { parameters: { this: ref("book_edition", "ZZ03"), book: ref("book", "b-orrery"), label: "Orrery, second edition" } },
  record_unit: { parameters: { this: ref("book_unit", "ZZ01|99"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|10"), level: "small", title: "More", position: 99 } },
  give_book: { parameters: { this: ref("student_book", "q-try"), student: st("vega"), edition: ref("book_edition", "ZZ02"), role: "review", from_on: TODAY } },
  unbegin_book: { before: [act("give_book", { this: ref("student_book", studentBookKey(P.spica.key, "ZZ02")), student: st("spica"), edition: ref("book_edition", "ZZ02"), role: "extra", from_on: TODAY })], parameters: { this: ref("student_book", studentBookKey(P.spica.key, "ZZ02")), ...WHO } },
  set_book_role: { parameters: { this: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), role: "review", role_on: TODAY, ...WHO } },
  end_book: { parameters: { this: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), state: "finished", until_on: TODAY } },
  note_book_no: { parameters: { this: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), book_no: "900000002001" } },
  record_item_type: { parameters: { this: ref("item_type", "900000003009"), label: "Another", unit: ref("book_unit", "ZZ01|11") } },
  record_item: { parameters: { this: ref("item", itemKey(99)), label: "Another", unit: ref("book_unit", "ZZ01|11"), item_type: ref("item_type", ITEM_TYPES[0].key), written: false } },
  note_daily_papers: { parameters: { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" } },
  record_sitting: { parameters: { this: sittingOf("own:try"), ...onPaper } },
  read_sitting: { parameters: { this: sittingOf("lms:910000000099"), ...fromLms, lms_paper_no: "940000000011" } },
  mark_sitting: { parameters: { this: sittingOf(SITTINGS.vega_old), items_wrong: 8 } },
  record_answer: { parameters: { this: answerOf(SITTINGS.altair, 9), student: st("altair"), sitting: sittingOf(SITTINGS.altair), number: 9, label: "9", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY, unsolved: true } },
  read_answer: { parameters: { this: answerOf(SITTINGS.altair, 9), student: st("altair"), sitting: sittingOf(SITTINGS.altair), item: ref("item", itemKey(9)), number: 9, label: "9", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY, points: "4.5" } },
  mark_answer: { parameters: { this: answerOf(SITTINGS.rigel, 7), result: "wrong", mark: markOf("m-try.1"), ...WHO } },
  mark_new_answer: { parameters: { this: answerOf(SITTINGS.altair, 9), student: st("altair"), sitting: sittingOf(SITTINGS.altair), number: 9, label: "9", result: "wrong", was: "right", try_state: "first", help: "alone", opened_on: TODAY, mark: markOf("m-try.1"), correction: "typo", ...WHO } },
  complete_sitting: { before: [act("read_sitting", { this: sittingOf(LATE), ...fromLms, grading: "ungraded", wrong_unlisted: 1 }), lateAnswer(3)], parameters: { this: sittingOf(LATE), items_wrong: 1, grading: "graded" } },
  mark_unsolved: { parameters: { this: answerOf(SITTINGS.altair, 6), mark: markOf("m-try.1"), unsolved: true, correction: "typo", ...WHO } },
  give_homework_back: { before: [excuse("altair", "q-try-0")], parameters: { this: ref("homework", HOMEWORK.altair), check: ref("homework_check", "q-try"), corrects: ref("homework_check", "q-try-0"), correction: "new_fact", ...WHO } },
  open_section: { parameters: { this: ref("section_state", "s-try"), student: st("vega"), section: ref("book_unit", "ZZ01|21|2"), since_on: TODAY } },
  move_paper: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) })], parameters: { this: ref("paper", EXAM), state: "printed" } }, waive_paper: { parameters: { this: ref("paper", EXAM) } },
  call_marked: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) }), act("move_paper", { this: ref("paper", EXAM), state: "printed" })], parameters: { this: ref("paper", EXAM), why: "old_record", ...WHO } },
  register_paper: { parameters: { this: paper, title: "DailyTest", student: st("vega"), section: ref("book_unit", "ZZ01|11"), level: "basic", lms_paper_no: "940000000011", made_on: TODAY, ...WHO } },
  fill_paper: { before: [choose()], parameters: { this: paper, items: items(11, 14), dropped: items(17) } },
  fill_answer_item: { before: [act("record_sitting", { this: ref("sitting", "own:try-fill"), student: st("vega"), label: "DT", kind: "daily_test", source: "paper", date_state: "known", taken_on: TODAY, read_at: SEED_TIME, try_state: "first", items_total: 1, items_wrong: 1, grading: "graded", ...WHO }), act("record_answer", { this: ref("attempt_item", "own:try-fill|1"), student: st("vega"), sitting: ref("sitting", "own:try-fill"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY })], parameters: { this: ref("attempt_item", "own:try-fill|1"), item: ref("item", itemKey(11)) } },
  draft_exam: { parameters: { this: ref("paper", "c-try-exam"), title: "Exam", grade: "M1", items: [], types: [], dropped: [], pupils: [st("vega")], made_on: TODAY, ...WHO } },
  set_exam_slot: { parameters: { this: ref("exam_slot", `${EXAM}|4`), paper: exam, number: 4, candidates: items(24), item: ref("item", itemKey(24)) } },
  record_print: { before: queued, parameters: { this: ref("print", TRY.effect), effect: E, papers: [], title: "Clinic", printer: "bench", sheets_total: 2, sheets_out: 2, printed_at: SEED_TIME } },
  check_homework: { parameters: { this: ref("homework", HOMEWORK.altair), check: ref("homework_check", "q-try"), state: "checked", done_percent: 100, blind: false, ...WHO } },
  write_record: { parameters: { this: ref("lesson_record", recordKey(P.vega.key, TODAY)), student: st("vega"), lesson_on: TODAY, progress: "Step 1", version: 1, written_at: SEED_TIME } },
  settle_record: { before: [act("write_record", { this: ref("lesson_record", "r-try"), student: st("vega"), lesson_on: TODAY, version: 1, written_at: SEED_TIME })], parameters: { this: ref("lesson_record", "r-try"), state: "on_lms" } }, approve_record: { before: [act("write_record", { this: ref("lesson_record", "r-try"), student: st("vega"), lesson_on: TODAY, version: 1, written_at: SEED_TIME })], parameters: { this: ref("lesson_record", "r-try") } },
  record_outcome: { parameters: { decision: D(HW_ALTAIR), verdict: "held", evidence: [], excused: false, ...WHO } },
  record_stuck_point: { parameters: { this: ref("stuck_point", "k-try"), student: st("vega"), concept: "Why", level: "partly", found_on: TODAY, ask_on: NEXT_LESSON, ask_unit: ref("book_unit", "ZZ01|21"), ...WHO } },
  ask_stuck_again: { parameters: { this: ref("stuck_point", STUCK), level: "partly", ask_on: NEXT_LESSON, ...WHO } },
  close_stuck_point: { parameters: { this: ref("stuck_point", STUCK), end: "wrote_it", ended_on: TODAY, ...WHO } },
  open_standard: { parameters: { ...openStandard.parameters } },
  note_stray: { parameters: stray }, see_stray: { before: [act("note_stray", stray)], parameters: { this: stray["this"] } },
  set_exception: { parameters: { ...exception.parameters } },
  end_exception: { before: [exception], parameters: { this: ref("standard_exception", "x-try") } },
  set_calendar_day: { parameters: { this: ref("calendar_day", "2027-01-20|all"), day: "2027-01-20", kind: "closed", label: "Closed" } },
  keep_field_note: { parameters: { this: ref("field_note", "n-try"), student: st("vega"), kind: "talk", way: "typed", text: "Tired", noted_at: SEED_TIME, unit: ref("book_unit", "ZZ01|11"), teacher: WHO["teacher"], device: "phone" } },
  see_field_note: { parameters: { this: ref("field_note", "n-invented-1") } },
  keep_photo: { parameters: { this: ref("photo", digest), student: st("vega"), kind: "marked_sheet", digest, file: "aa/a", taken_at: SEED_TIME, teacher: WHO["teacher"], device: "phone" } },
  keep_photo_again: { before: [act("keep_photo", { this: ref("photo", digest), kind: "other", digest, file: "aa/a", taken_at: SEED_TIME, teacher: WHO["teacher"], device: "phone" })], parameters: { this: ref("photo", digest), student: st("vega"), kind: "marked_sheet", taken_at: SEED_TIME, teacher: WHO["teacher"], device: "phone" } },
  see_photo: { before: [act("keep_photo", { this: ref("photo", other), kind: "other", digest: other, file: "bb/b", taken_at: SEED_TIME, teacher: WHO["teacher"], device: "phone" })], parameters: { this: ref("photo", other) } },
  write_cism_week: { parameters: { this: ref("cism_week", "w-try"), teacher: ref("teacher", TEACHER), week: TODAY, fields: [], written_at: SEED_TIME } },
  settle_cism_week: { parameters: { this: ref("cism_week", `${TEACHER}|${TODAY}`), state: "on_lms" } }, approve_cism_week: { parameters: { this: ref("cism_week", `${TEACHER}|${TODAY}`) } },
  draft_book_report: { parameters: { this: ref("book_report", "b-try"), student: st("vega"), student_book: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), missing: [], made_at: SEED_TIME } },
  move_book_report: { parameters: { this: ref("book_report", studentBookKey(P.deneb.key, "ZZ02")), state: "on_drive" } }, hold_back_report: { parameters: { this: reportOf } }, redraft_book_report: { parameters: { this: reportOf, made_at: SEED_TIME } }, hand_in_report: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] })], parameters: { this: reportOf, submitted_on: TODAY } }, take_back_report: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: reportOf, submitted_on: TODAY })], parameters: { this: reportOf, state: "on_drive" } },
  tell_notice: { before: toldNotice, parameters: { this: ref("reminder", "n-try"), effect: E, updated_at: SEED_TIME } },
  edit_reminder: { before: [act("open_reminder", { reminder: ref("reminder", "n-edit"), text: "Before", kind: "parent_notice", due: TODAY })], parameters: { this: ref("reminder", "n-edit"), text: "After", due: TODAY, until_on: NEXT_LESSON, updated_at: SEED_TIME } },
  tick_counseling_entered: { before: [act("record_counseling", { counseling: ref("counseling", recordKey(P.altair.key, "2027-01-12")), result: "Said" })], parameters: { this: ref("counseling", recordKey(P.altair.key, "2027-01-12")), entered_on: "2027-01-12" } },
  request_effect: { before: [named("clinic")], parameters: { ...request("clinic").parameters } },
  name_first: { parameters: { ...named("clinic").parameters } }, open_kind: { before: confirmed, parameters: { this: ref("effect_gate", "clinic") } },
  note_restore: { parameters: restored }, see_restore: { before: [act("note_restore", restored)], parameters: { this: restored["this"] } },
  register_rule: { parameters: { ...registered.parameters } }, renew_rule: { before: [registered], parameters: { this: rule, version: "2" } },
  stop_rule: { before: failed, parameters: { this: rule, fault: "wrong_done" } }, start_rule: { before: stopped, parameters: { this: rule } },
  keep_step: { parameters: { this: ref("lesson_step", "s-try"), student: st("vega"), unit: ref("book_unit", "ZZ01|11"), step: "preview", done: true, on_day: TODAY, ...WHO } },
  leave_out: { parameters: { this: ref("left_out", `report|${recordKey(P.vega.key, TODAY)}`), what: "report", object: recordKey(P.vega.key, TODAY), student: st("vega"), on_day: TODAY, in_force: true, ...WHO } },
  unwaive_paper: { before: [act("waive_paper", { this: exam })], parameters: { this: exam } },
  reopen_exam: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) }), act("record_sitting", { ...onPaper, this: sittingOf("own:try-0"), kind: "exam", paper: exam }), act("move_paper", { this: exam, state: "marked" })], parameters: { this: exam } },
  accept_gaps: { parameters: { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] } },
  ...Object.fromEntries(Object.entries(effects).map(([n, g]) => [n, { ...g, parameters: { effect: E, ...g.parameters } }])),
};
export const goodCall = (action: string): StoreAction[] => {
  const g = good[action];
  if (!g) throw new Error(`no accepted call for ${action}`);
  return [...(g.before ?? []), act(action, g.parameters)];
};

/** Outcomes get their keys from the store, so the two that the cases correct are made first: first, then its correction. */
export interface Outcomes { first: string; second: string }
export const FIRST_OUTCOME = act("record_outcome", { decision: D(OLD_DONE), verdict: "not_held", evidence: [], excused: false, ...WHO });
export const secondOutcome = (first: string): StoreAction => act("record_outcome", { decision: D(OLD_DONE), verdict: "held", evidence: [], excused: false, supersedes: ref("outcome", first), correction: "typo", ...WHO });

/** A criterion that nothing can reach through the actions, and why it stands all the same. S8 counts these. */
export const UNREACHED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  begin_effect: { kind_locked: "no action takes a gate away, so an effect that was pressed has one; a store put together by hand may not" },
};
const special = (o: Outcomes): Record<string, Record<string, Change>> => ({
  judge_section: { judged_already: { with: { ...section(SECTION.vega), verdict: "open" } }, items_open: { with: section(SECTION.altair) }, answers_unmarked: { with: section(SECTION.rigel) } },
  judge_item: { judged_already: { before: [act("judge_item", { ...good["judge_item"]!.parameters, ...core("d-try-0") })], with: {} }, not_solved_again: { with: { solved_again: false } }, answer_unmarked: { with: { attempt_item: answerOf(SITTINGS.rigel, 7) } } },
  choose_clinic: {
    text_empty: { with: { title: "   " } },
    not_a_clinic: { with: { kind: "exam" } },
    clinic_empty: { with: { items: [] } },
    met_before: { with: { items: items(5) } },
    paper_in_use: { before: [choose(), act("move_paper", { this: paper, state: "printed" })], with: { paper: ref("paper", "c-try-2"), items: items(12), replaces: paper } },
    clinic_chosen_already: { before: [choose()], with: { paper: ref("paper", "c-try-2"), items: items(12) } },
    not_his_book: { with: { sources: [], section: ref("book_unit", "ZZ02|10") } },
  },
  set_homework: { text_empty: { with: { text: "   " } }, due_before_given: { with: { due_on: TODAY } }, due_on_closed_day: { with: { due_on: "2027-01-13" } },
    homework_given_already: { before: [act("set_homework", { ...good["set_homework"]!.parameters, ...core("d-try-0"), homework: ref("homework", "h-try-0") })], with: {} },
    not_his_book: { with: { units: [ref("book_unit", "ZZ02|10")] } } },
  choose_next: { unit_of_other_book: { with: { unit: ref("book_unit", "ZZ02|10") } }, book_not_in_use: { with: { student_book: ref("student_book", studentBookKey(P.deneb.key, "ZZ02")), unit: ref("book_unit", "ZZ02|10") } }, not_his_book: { with: { unit: ref("book_unit", "ZZ02|10") } } },
  choose_exam_items: { not_an_exam_draft: { before: [choose()], with: { paper } }, exam_empty: { with: { items: [] } }, purpose_missing: { before: [], with: {} }, exam_items_differ: { with: { items: items(22, 21, 23) } } },
  approve_text: {
    not_a_text: { with: { kind: "print" } }, score_not_marked: { with: { sittings: [sittingOf(SITTINGS.rigel)] } },
    text_not_proven: { before: [named("study_report"), act("judge_section", { ...core("d-try-0"), ...check, ...section(SECTION.altair), verdict: "assumed", since_on: TODAY })], with: { decisions: [D("d-try-0")] } },
    kind_locked: { before: [], with: {} }, kind_first_only: { before: [named("study_report", P.vega.key)], with: {} }, restore_unseen: { before: [named("study_report"), act("note_restore", restored)], with: {} },
    slot_taken: { before: [named("study_report"), approveText("study_report", { ...core("d-try-0"), text: ref("text_version", "x-try-0"), effect: ref("effect", "e-try-0") })], with: {} },
  },
  adopt_standard: { text_empty: { with: { text: "   " } } },
  retire_standard: { retired_already: { before: [openStandard, act("retire_standard", { ...core("d-try-0"), standard: ref("standard", "s-try"), why: "x" })], with: {} }, reason_missing: { with: { why: "   " } } },
  enroll_student: { part_unknown: { with: { part: 3 } } },
  end_enrollment: { not_backwards: { with: { until_on: "2026-09-06" } } },
  stay_in_class: {
    not_ended: { before: [], with: {} },
    in_class_already: { before: [act("end_enrollment", { this: ref("enrollment", `${P.vega.key}|${TEACHER}|${P.vega.from}`), until_on: "2027-01-04" }), act("enroll_student", { this: ref("enrollment", `${P.vega.key}|${TEACHER}|2027-01-05`), student: st("vega"), teacher: ref("teacher", TEACHER), class_label: "Part 2", part: 2, weekdays: ["tue"], from_on: "2027-01-05" })], with: {} },
  },
  give_book: { student_book_exists_already: { before: goodCall("give_book"), with: {} } },
  unbegin_book: {
    book_not_in_use: { before: [], with: { this: ref("student_book", studentBookKey(P.deneb.key, "ZZ02")) } },
    book_has_work: { before: [], with: { this: ref("student_book", studentBookKey(P.vega.key, "ZZ01")) } },
  },
  end_book: { still_in_use: { with: { state: "in_use" } } },
  record_sitting: { day_unclear: { with: { taken_on: undefined } }, counts_wrong: { with: { items_wrong: 11 } }, who_missing: { with: { device: undefined } },
    paper_waived: { before: [choose(), act("waive_paper", { this: paper })], with: { student: st("mira"), paper } },
    marked_already: { before: [choose(), act("record_sitting", { ...onPaper, this: sittingOf("own:try-0"), student: st("mira"), paper })], with: { student: st("mira"), paper } } },
  read_sitting: { day_unclear: { with: { taken_on: undefined } }, counts_wrong: { with: { wrong_unlisted: 2 } },
    marked_already: { before: [choose(), act("read_sitting", { ...fromLms, this: sittingOf("lms:910000000097"), student: st("mira"), paper, lms_paper_no: "940000000011" })], with: { student: st("mira"), paper } } },
  mark_sitting: { answers_unmarked: { with: { this: sittingOf(SITTINGS.rigel) } }, counts_wrong: { with: { items_wrong: 7 } }, points_missing: { before: [act("mark_sitting", { this: sittingOf(SITTINGS.vega_old), items_wrong: 8, final_points: "80" })], with: {} }, points_of_daily_test_only: { with: { share_counts: true } } },
  complete_sitting: { not_from_lms: { before: [act("record_sitting", { ...onPaper, this: sittingOf("own:try"), grading: "ungraded", items_wrong: 0 })], with: { this: sittingOf("own:try"), items_wrong: 0 } }, marked_already: { before: [...good["complete_sitting"]!.before!, act("complete_sitting", good["complete_sitting"]!.parameters)], with: {} },
    counts_wrong: { with: { items_wrong: 2 } }, answers_unmarked: { before: [...good["complete_sitting"]!.before!, lateAnswer(4, { result: "unread", grading: "ungraded" })], with: {} } },
  mark_unsolved: { judged_already: { before: [act("mark_unsolved", good["mark_unsolved"]!.parameters)], with: { mark: markOf("m-try.2") } } },
  give_homework_back: { not_checked_yet: { before: [], with: {} }, judged_already: { before: [excuse("altair", "q-try-0"), excuse("vega", "q-try-1")], with: { corrects: ref("homework_check", "q-try-1") } },
    homework_replaced: { before: [excuse("altair", "q-try-0"), act("set_homework", { ...good["set_homework"]!.parameters, ...core("d-try-0"), homework: ref("homework", "h-try-0"), supersedes: D(HW_ALTAIR), correction: "changed_mind" })], with: {} } },
  record_answer: { sitting_of_other_pupil: { with: { student: st("vega") } }, marked_already: { with: unmarked } }, mark_new_answer: { sitting_of_other_pupil: { with: { student: st("vega") } } },
  read_answer: { sitting_of_other_pupil: { with: { student: st("vega") } }, marked_already: { with: unmarked }, not_from_lms: { before: [act("record_sitting", { ...onPaper, this: sittingOf("own:try"), student: st("altair") })], with: { sitting: sittingOf("own:try") } } },
  mark_answer: { judged_already: { before: [act("mark_answer", { ...good["mark_answer"]!.parameters })], with: { mark: markOf("m-try.2") } }, correction_missing: { before: [act("mark_answer", { ...good["mark_answer"]!.parameters })], with: { mark: markOf("m-try.2"), corrects: markOf("m-try.1") } } },
  waive_paper: { marked_already: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) }), act("record_sitting", { ...onPaper, this: sittingOf("own:try-0"), kind: "exam", paper: exam }), act("move_paper", { this: exam, state: "marked" })], with: {} } }, tell_notice: { notice_not_told: { before: queued, with: { this: ref("reminder", "n-try") } } },
  edit_reminder: {
    reminder_not_open: { before: [act("open_reminder", { reminder: ref("reminder", "n-edit"), text: "Before", kind: "parent_notice", due: TODAY }), act("close_reminder", { reminder: ref("reminder", "n-edit") })], with: {} },
    until_before_due: { with: { due: NEXT_LESSON, until_on: TODAY } },
  },
  unwaive_paper: {
    not_backwards: { before: [], with: {} },
    clinic_chosen_already: { before: [choose(), act("waive_paper", { this: paper }), choose({ paper: ref("paper", "c-try-2"), items: items(12) }, "d-try-2")], with: { this: paper } },
    test_open_already: { before: [act("register_paper", good["register_paper"]!.parameters), act("waive_paper", { this: paper }), act("register_paper", { ...good["register_paper"]!.parameters, this: ref("paper", "c-try-2") })], with: { this: paper } },
  },
  reopen_exam: {
    not_an_exam: { before: [choose()], with: { this: paper } },
    not_marked_yet: { before: [], with: {} },
    exam_done: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) }), act("record_sitting", { ...onPaper, this: sittingOf("own:try-0"), kind: "exam", paper: exam }), act("leave_out", { this: ref("left_out", `exam_marks|${EXAM}|${P.rigel.key}`), what: "exam_marks", object: `${EXAM}|${P.rigel.key}`, student: st("rigel"), on_day: TODAY, in_force: true, ...WHO }), act("leave_out", { this: ref("left_out", `exam_marks|${EXAM}|${P.mira.key}`), what: "exam_marks", object: `${EXAM}|${P.mira.key}`, student: st("mira"), on_day: TODAY, in_force: true, ...WHO }), act("move_paper", { this: exam, state: "marked" })], with: {} },
  },
  call_marked: { not_backwards: { before: [act("waive_paper", { this: exam })], with: {} }, marked_already: { before: [slotOf(3), act("choose_exam_items", { ...core("d-try-ex"), ...check, paper: exam, items: items(21, 22, 23) }), act("move_paper", { this: exam, state: "printed" }), act("call_marked", { this: exam, why: "not_entered", ...WHO })], with: {} }, not_chosen_yet: { before: [], with: {} } },
  move_paper: { not_backwards: { with: { state: "waived" } }, not_marked_yet: { with: { state: "marked" } }, not_chosen_yet: { before: [act("record_sitting", { ...onPaper, this: sittingOf("own:try-d"), kind: "exam", paper: exam })], with: { state: "marked" } }, number_of_other_kind: { with: { clinic_attempt: "attempt-1" } } }, draft_exam: { text_empty: { with: { title: "   " } }, exam_for_whom: { with: { student: st("vega") } } },
  fill_paper: { not_made_yet: { before: [choose(byType)], with: {} }, printed_already: { before: [choose(), named("print"), request("print", { papers: [paper] })], with: {} } },
  fill_answer_item: { exists_already: { with: { this: ref("attempt_item", answerKey(SITTINGS.mira_mid, 5)) } } },
  set_exam_slot: { not_an_exam_draft: { before: [choose()], with: { paper } }, paper_made_already: { before: [act("move_paper", { this: exam, lms_pool_no: "950000000001" })], with: {} } },
  check_homework: {
    judged_already: { before: [act("check_homework", { ...good["check_homework"]!.parameters, check: ref("homework_check", "q-try-0") })], with: {} }, correction_missing: { before: [act("check_homework", { ...good["check_homework"]!.parameters, check: ref("homework_check", "q-try-0") })], with: { corrects: ref("homework_check", "q-try-0") } },
    homework_replaced: { before: [act("set_homework", { ...good["set_homework"]!.parameters, ...core("d-try-0"), homework: ref("homework", "h-try-0"), supersedes: D(HW_ALTAIR), correction: "changed_mind" })], with: {} }, proposal_missing: { with: { blind: true } }, not_a_check: { with: { state: "given" } }, share_missing: { with: { done_percent: undefined } }, excuse_missing: { with: { state: "excused" } } },
  settle_record: { not_settled: { with: { state: "approved" } } }, settle_cism_week: { not_settled: { with: { state: "approved" } } },
  note_daily_papers: {
    paper_no_differs: { before: [act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" })], with: { daily_basic: "940000000099", daily_advanced: undefined } },
    paper_no_twice: { with: { daily_basic: "940000000011", daily_advanced: "940000000011" } },
  },
  register_paper: {
    text_empty: { with: { title: "   " } },
    not_his_book: { with: { section: ref("book_unit", "ZZ02|10") } },
    paper_no_twice: { before: [act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_advanced: "940000000011" })], with: {} },
  },
  keep_step: {
    other_pupil: { before: [act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-0") })], with: { student: st("altair"), takes_back: ref("lesson_step", "s-try-0") } },
    other_unit: { before: [act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-0") })], with: { unit: ref("book_unit", "ZZ01|12"), takes_back: ref("lesson_step", "s-try-0") } },
    other_step: { before: [act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-0") })], with: { step: "blank_test", takes_back: ref("lesson_step", "s-try-0") } },
    taken_back_already: { before: [act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-0") }), act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-1"), takes_back: ref("lesson_step", "s-try-0") })], with: { takes_back: ref("lesson_step", "s-try-0") } },
    is_a_take_back: { before: [act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-0") }), act("keep_step", { ...good["keep_step"]!.parameters, this: ref("lesson_step", "s-try-1"), takes_back: ref("lesson_step", "s-try-0") })], with: { takes_back: ref("lesson_step", "s-try-1") } },
    not_his_book: { with: { unit: ref("book_unit", "ZZ02|10") } },
  },
  record_outcome: {
    cause_missing: { with: { verdict: "unknown" } }, judged_already: { with: { decision: D(OLD_DONE) } }, correction_missing: { with: { decision: D(OLD_DONE), supersedes: ref("outcome", o.second) } },
    corrected_already: { with: { decision: D(OLD_DONE), supersedes: ref("outcome", o.first), correction: "typo" } }, other_decision: { with: { supersedes: ref("outcome", o.second), correction: "typo" } },
    text_empty: { with: { text: "   " } },
  },
  record_stuck_point: { text_empty: { with: { concept: "   " } }, not_his_book: { with: { unit: ref("book_unit", "ZZ02|10") } } },
  ask_stuck_again: { not_open: { before: [act("close_stuck_point", good["close_stuck_point"]!.parameters)], with: {} }, not_his_book: { with: { ask_unit: ref("book_unit", "ZZ02|10") } } },
  close_stuck_point: { not_open: { before: [act("close_stuck_point", good["close_stuck_point"]!.parameters)], with: {} }, reason_missing: { with: { end: "closed_by_him" } } },
  open_standard: { text_empty: { with: { title: "   " } } },
  set_exception: { text_empty: { with: { text: "   " } } },
  set_calendar_day: { text_empty: { with: { label: "   " } } },
  keep_field_note: { talk_needs_pupil: { with: { student: undefined } }, text_empty: { with: { text: "   \t\n" } } },
  keep_photo_again: { this_missing: { before: [], with: {} }, sheet_needs_pupil: { with: { student: undefined } }, contents_need_book: { with: { kind: "contents_page" } } },
  ...Object.fromEntries(["redraft_book_report", "accept_gaps", "hold_back_report"].map((a) => [a, { handed_in_already: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: reportOf, submitted_on: TODAY })], with: {} } }])),
  hand_in_report: {
    handed_in_already: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: reportOf, submitted_on: TODAY })], with: {} },
    sections_without_result: { before: [], with: {} },
  },
  keep_photo: { sheet_needs_pupil: { with: { student: undefined } }, contents_need_book: { with: { kind: "contents_page" } } },
  take_back_report: { not_handed_in: { before: [], with: {} }, not_backwards: { with: { state: "draft" } } },
  move_book_report: { not_backwards: { with: { state: "held_back" } }, handed_in_already: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: reportOf, submitted_on: TODAY })], with: {} } }, tick_counseling_entered: { not_held: { before: [], with: {} } },
  draft_book_report: {
    handed_in_already: { before: [act("accept_gaps", { this: reportOf, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: reportOf, submitted_on: TODAY })], with: { this: reportOf, student: st("deneb") } },
    book_not_in_use: { before: [act("give_book", { this: ref("student_book", studentBookKey(P.spica.key, "ZZ02")), student: st("spica"), edition: ref("book_edition", "ZZ02"), role: "extra", from_on: TODAY }), act("unbegin_book", { this: ref("student_book", studentBookKey(P.spica.key, "ZZ02")), ...WHO })], with: { this: ref("book_report", studentBookKey(P.spica.key, "ZZ02")), student: st("spica"), student_book: ref("student_book", studentBookKey(P.spica.key, "ZZ02")) } },
  },
  request_effect: {
    paper_made_already: { before: [named("exam_paper"), act("move_paper", { this: exam, lms_pool_no: "950000000001" })], with: { kind: "exam_paper", paper: exam } }, text_needs_approval: { with: { kind: "alimtalk" } }, thing_missing: { with: { thing: "" } },
    clinic_made_already: { before: [named("clinic", P.mira.key), choose(), act("choose_clinic", { ...core(`${COPIED_DECISION}k4c2`), ...check, ...clinic, copied_day: "2027-01-06", device: "terminal", paper: ref("paper", "c-try-2"), items: items(12) }), request("clinic", { this: ref("effect", "e-try-0"), subject: P.mira.key, student: st("mira"), thing: "c-try", paper })], with: { subject: P.mira.key, student: st("mira"), thing: "c-try-2", paper: ref("paper", "c-try-2") } },
    is_a_pool: { before: [named("exam_assign"), act("move_paper", { this: exam, lms_pool_no: "950000000001" })], with: { kind: "exam_assign", paper: exam } }, paper_has_no_number: { before: [named("print"), choose(byType)], with: { kind: "print", papers: [paper] } },
    not_chosen_yet: { before: [named("print")], with: { kind: "print", papers: [exam] } }, slot_taken: { before: [named("clinic"), request("clinic", { this: ref("effect", "e-try-0") })], with: {} },
    kind_locked: { before: [], with: {} }, kind_first_only: { before: [named("clinic", P.vega.key)], with: {} }, restore_unseen: { before: [named("clinic"), act("note_restore", restored)], with: {} },
  },
  name_first: { first_effect_open: { before: queued, with: {} } }, open_kind: { first_not_confirmed: { before: queued, with: {} } },
  renew_rule: { same_version: { with: { version: "1" } } }, stop_rule: { rule_not_in_use: { before: stopped, with: {} }, rule_holds: { before: [registered], with: {} } }, start_rule: { rule_in_use: { before: [registered], with: {} } },
  take_turn: { turn_taken: { before: [...queued, turn], with: {} } }, wait_for_row: { kind_does_not_wait: { before: queued, with: {} } },
  begin_effect: { its_turn_first: { before: queued, with: {} }, plan_differs: { with: { digest: other } }, decision_changed: { before: [named("clinic"), request("clinic", { uses: [{ type: "section_state", key: SECTION.vega, revision: "an older one" }] }), turn], with: {} }, stray_unseen: { before: [...queued, turn, act("note_stray", stray)], with: {} },
    // The record waited for its row; meanwhile he named another pupil.
    kind_first_only: { before: [...record, on("wait_for_row"), named("daily_record", P.vega.key), on("row_is_there"), turn], with: {} } },
  ask_him: { only_after_restore: { before: queued, with: {} } },
  found_there: { sheets_need_his_count: { before: [...printQueued, turn], with: {} } },
  confirm_effect: { nothing_was_sent: { before: queued, with: {} }, sheets_need_his_count: { before: printUncertain, with: {} } },
  note_not_there: { sheets_need_his_count: { before: printUncertain, with: {} }, ledger_decides: { before: reportUncertain, with: {} }, looked_once: { before: [...uncertain, on("note_not_there")], with: {} } },
  give_back: { sheets_need_his_count: { before: printUncertain, with: {} }, ledger_decides: { before: reportUncertain, with: {} }, look_once_first: { before: uncertain, with: {} } },
  take_his_word: { keep_reading: { before: uncertain, with: {} }, sheets_need_his_count: { before: printUncertain, with: {} }, not_a_word: { with: { result: "sending" } } },
  count_sheets: { keep_reading: { before: printUncertain, with: {} }, kind_has_no_sheets: { before: [...uncertain, ask("not_known_there")], with: {} }, sheets_wrong: { with: { sheets_out: 9 } }, printer_may_still_print: { before: [...printUncertain, ask("printer_may_still_print")], with: {} } },
});

/** Codes that many actions share. */
function shared(action: string, code: string, params: Record<string, { type: unknown }>): Change | null {
  if (code === "not_allowed_here") return { before: confirmed, with: {} };
  if (code === "held_after_restore") return { before: [...queued, hold], with: {} };
  // The same call twice: the second finds every key taken.
  if (code.endsWith("exists_already")) return { before: goodCall(action), with: {} };
  if (code === "copied_unclear") return { with: { this: D(`${COPIED_DECISION}try`) } };
  if (code === "proposal_missing") return { with: { proposal_by: "code", proposal: "{}", proposal_version: "1" } };
  if (code === "correction_missing") return { with: { supersedes: D(HW_VEGA) } };
  if (code === "correction_of_nothing") return { with: { correction: "typo" } };
  if (code === "other_kind") return { with: { supersedes: D(action === "judge_section" ? HW_VEGA : OLD_DONE), correction: "typo" } };
  if (code === "other_pupil") return { with: { supersedes: D(action === "choose_next" ? HW_ALTAIR : HW_VEGA), correction: "typo" } };
  if (code === "corrected_already") {
    const correcting = act("set_homework", { ...good["set_homework"]!.parameters, ...core("d-try-0"), homework: ref("homework", "h-try-0"), student: st("vega"), supersedes: D(HW_VEGA), correction: "typo" });
    return { before: [...(good[action]!.before ?? []), correcting], with: { supersedes: D(HW_VEGA), correction: "typo" } };
  }
  const name = code.replace(/_(missing|unknown)$/, ""), type = params[name]?.type as { ref?: string; array?: { ref: string } } | undefined;
  if (type?.ref) return { with: { [name]: ref(type.ref, "nobody") } };
  return type?.array ? { with: { [name]: [ref(type.array.ref, "nobody")] } } : null;
}

export function casesOf(schema: { action_types: Record<string, { parameters: Record<string, { type: unknown }>; submission_criteria: { code: string }[] }> }, action: string, o: Outcomes): Case[] {
  const g = good[action]!, own = special(o)[action] ?? {};
  return schema.action_types[action]!.submission_criteria.filter(({ code }) => !UNREACHED[action]?.[code]).map(({ code }) => {
    const c = own[code] ?? shared(action, code, schema.action_types[action]!.parameters);
    if (!c) throw new Error(`${action}: no case shows ${code}`);
    const parameters = Object.fromEntries(Object.entries({ ...g.parameters, ...c.with }).filter(([, v]) => v !== undefined));
    return { action, code, steps: [...(c.before ?? g.before ?? []), act(action, parameters)] };
  });
}

// ---- Stories -----------------------------------------------------------------------------------------------
/** What `service/beside.ts` asks `sql_weeks_open` on this day of the week of the 11th. */
const weeksAsked = (teacher: string, weeks: unknown[], today: string): Record<string, unknown> =>
  ({ teacher, weeks, this_week: TODAY, today, days: WEEKDAYS.map((weekday, i) => ({ day: `2027-01-${11 + i}`, weekday })) });
/** A class of the other teacher. */
const joins = (p: Pupil, from: string, weekdays: string[]): StoreAction => act("enroll_student", { this: ref("enrollment", `${P[p].key}|t-2|${from}`), student: st(p), teacher: ref("teacher", "t-2"), class_label: "Part 1", part: 1, weekdays, from_on: from });
/** The invented Wednesday is closed; here it is a day like any other. */
const openWednesday = (): StoreAction => act("set_calendar_day", { this: ref("calendar_day", "2027-01-13|all"), day: "2027-01-13", kind: "as_usual", label: "Open after all" });
const leaves = (p: Pupil, from: string, until_on: string): StoreAction => act("end_enrollment", { this: ref("enrollment", `${P[p].key}|t-2|${from}`), until_on });

/**
 * What a single refusal cannot show: that the store counts, leaves out and lets go as the contract says over a whole course of things. Each runs
 * on a seeded store of its own; `tests/schema.test.ts` runs them in memory, `rules.ts` on both engines too.
 */
export interface StoryStore {
  batch(b: { request_id: string; actions: (StoreAction & { request_id: string })[] }, now: string): { ok: true; edits: { type: string; key: string; revision: string }[] } | { ok: false; code: string; failed: string[]; item: number; field?: string };
  fn(name: string, args: Record<string, unknown>): unknown;
  get(type: string, key: string): { revision: string; props: Record<string, unknown> } | null;
}
export interface Told { what: string; ok: boolean; got: string }
type Row = Record<string, unknown>;
const text = (x: unknown): string => JSON.stringify(x) ?? "nothing";

export class Teller {
  readonly told: Told[] = [];
  #n = 0;
  #minute = 0;
  constructor(readonly store: StoryStore, readonly name: string) {}
  /** The clock of a story: 9:00 of the lesson day, a minute later at each batch, so that "since" has an order. */
  get now(): string { return new Date(Date.parse(`${TODAY}T00:00:00Z`) + this.#minute * 60_000).toISOString().replace(".000", ""); }
  /** The next batch is kept at this time, and the clock goes on from there. */
  from(time: string): void { this.#minute = (Date.parse(time) - Date.parse(`${TODAY}T00:00:00Z`)) / 60_000 - 1; }
  #send(actions: StoreAction[]): ReturnType<StoryStore["batch"]> {
    this.#minute++;
    return this.store.batch({ request_id: `story-${this.name}-${++this.#n}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, this.now);
  }
  #tell(what: string, ok: boolean, got: unknown): void { this.told.push({ what, ok, got: text(got) }); }
  /** The next batch comes so many minutes after midnight UTC of the lesson day; a story only goes forward. */
  clock(minute: number): void { this.#minute = minute - 1; }
  /** One batch that is taken. Answers the key of its last edit. */
  yes(what: string, ...actions: StoreAction[]): string {
    const r = this.#send(actions);
    this.#tell(`${what}: taken`, r.ok, r.ok ? "taken" : [r.item, r.code, ...r.failed, r.field ?? ""]);
    return r.ok ? r.edits.at(-1)?.key ?? "" : "";
  }
  /** One batch that is refused, with this code first: the first is what he reads. */
  no(what: string, wanted: string, ...actions: StoreAction[]): void {
    const r = this.#send(actions), got = r.ok ? ["taken"] : r.failed.length ? r.failed : [r.code];
    this.#tell(`${what}: ${wanted}`, got[0] === wanted, got);
  }
  is(what: string, got: unknown, wanted: unknown): void { this.#tell(`${what}: ${text(wanted)}`, text(got) === text(wanted), got); }
  ask(what: string, fn: string, args: Record<string, unknown>, wanted: unknown): void { this.is(what, this.store.fn(fn, args), wanted); }
  rows(fn: string, args: Record<string, unknown>): Row[] { return this.store.fn(fn, args) as Row[]; }
  prop(type: string, key: string, name: string): unknown { return this.store.get(type, key)?.props[name] ?? null; }
  revision(type: string, key: string): string { return this.store.get(type, key)?.revision ?? ""; }
  board(part: string, pupil: keyof typeof PUPILS): Row[] { return this.rows("sql_board", { students: [P[pupil].key], today: TODAY, recent: "2027-01-04" }).filter((r) => r["part"] === part); }
}

type Pupil = keyof typeof PUPILS;
const who = (at: string = SEED_TIME, device = "pc"): Params => ({ teacher: ref("teacher", TEACHER), device, tapped_at: at });
const eff = (tag: string): unknown => ref("effect", `e-${tag}`);
/** A text or another effect of its own key; `go` takes it to its end. */
const say = (tag: string, kind: string, p: Pupil, more: Params = {}): StoreAction => approveText(kind, { this: D(`d-${tag}`), text: ref("text_version", `x-${tag}`), effect: eff(tag), subject: P[p].key, student: st(p), ...more });
const press = (tag: string, kind: string, p: Pupil, more: Params = {}): StoreAction => request(kind, { this: eff(tag), subject: P[p].key, student: st(p), ...more });
const step = (tag: string, action: string, more: Params = {}): StoreAction => act(action, { effect: eff(tag), ...more });
const out = (tag: string): StoreAction[] => [step(tag, "take_turn"), step(tag, "begin_effect", { digest, base: "", plan_dir: "/invented/plan" })];
const done = (tag: string): StoreAction[] => [...out(tag), step(tag, "confirm_effect", { readback: "{}" })];
const nameFor = (kind: string, p: Pupil): StoreAction => named(kind, P[p].key);
const openFor = (kind: string): StoreAction => act("open_kind", { this: ref("effect_gate", kind) });
const openAll = (t: Teller, ...kinds: string[]): void => {
  for (const [i, kind] of kinds.entries()) {
    const one: Params = { subject: "class:first", student: undefined, day: "2026-12-30", ...(kind === "exam_assign" ? { paper: ref("paper", "c-first") } : {}) };
    if (kind === "exam_assign") t.yes("a daily test to assign", act("register_paper", { ...good["register_paper"]!.parameters, this: ref("paper", "c-first") }));
    t.yes(`${kind} opened`, named(kind, "class:first"), clean(["daily_record", "study_report", "alimtalk", "cism"].includes(kind) ? say(`first-${i}`, kind, "vega", one) : press(`first-${i}`, kind, "vega", one)), ...done(`first-${i}`), openFor(kind));
  }
};
const clean = (a: StoreAction): StoreAction => ({ ...a, parameters: Object.fromEntries(Object.entries(a.parameters).filter(([, v]) => v !== undefined)) });
const clinicOf = (tag: string, p: Pupil, ns: number[], more: Params = {}): StoreAction => clean(act("choose_clinic", { ...core(`d-${tag}`), ...check, ...clinic, paper: ref("paper", `c-${tag}`), student: st(p), sources: [], items: items(...ns), ...more }));
const paperOf = (tag: string): unknown => ref("paper", `c-${tag}`);
const nextOf = (tag: string, p: Pupil, more: Params = {}): StoreAction => act("choose_next", { ...core(`d-${tag}`), ...check, student_book: ref("student_book", studentBookKey(P[p].key, "ZZ01")), unit: ref("book_unit", "ZZ01|21"), for_on: NEXT_LESSON, ...more });
const homeworkOf = (tag: string, p: Pupil, more: Params = {}): StoreAction => act("set_homework", { ...good["set_homework"]!.parameters, ...core(`d-${tag}`), homework: ref("homework", `h-${tag}`), student: st(p), ...more });
const checkOf = (homework: string, key: string, percent: number, more: Params = {}): StoreAction => act("check_homework", { this: ref("homework", homework), check: ref("homework_check", key), state: "checked", done_percent: percent, blind: false, ...WHO, ...more });
const recordOf = (p: Pupil, day: string, more: Params = {}): StoreAction => act("write_record", { this: ref("lesson_record", recordKey(P[p].key, day)), student: st(p), lesson_on: day, progress: "Step 1", version: 1, written_at: SEED_TIME, ...more });
const settled = (p: Pupil, day: string): StoreAction => act("settle_record", { this: ref("lesson_record", recordKey(P[p].key, day)), state: "on_lms" });
const answer = (sitting: string, n: number, p: Pupil, more: Params = {}): StoreAction => act("record_answer", { this: answerOf(sitting, n), student: st(p), sitting: sittingOf(sitting), number: n, label: String(n), result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY, ...more });
const unmarked: Params = { result: "unread", grading: "ungraded" };
const mark = (sitting: string, n: number, key: string, result: string, more: Params = {}): StoreAction => act("mark_answer", { this: answerOf(sitting, n), result, mark: markOf(key), ...WHO, ...more });
const pick = (rows: Row[], ...cols: string[]): unknown[] => rows.map((r) => (cols.length === 1 ? r[cols[0]!] ?? null : cols.map((c) => r[c] ?? null)));
const students = (...p: Pupil[]): string[] => p.map((x) => P[x].key);
const weekdaysAfter = (today: string, days: number[], closed: string[]): Row[] => Array.from({ length: 28 }, (_, i) => new Date(Date.parse(`${today}T00:00:00Z`) + (i + 1) * 86_400_000)).filter((d) => days.includes(d.getUTCDay()) || closed.includes(d.toISOString().slice(0, 10)))
  .map((d) => d.toISOString().slice(0, 10)).map((day) => ({ day, what: closed.includes(day) ? "closed" : "lesson" }));

export const STORIES: Readonly<Record<string, (t: Teller) => void>> = {
  "R17 a kind opens for one subject, once, and for all only after that one was read back": (t) => {
    const gate = (p: Pupil, but = ""): unknown => t.store.fn("sql_gate", { kind: "daily_record", subject: P[p].key, but });
    t.is("nobody named it", gate("altair"), 1);
    t.no("no gate", "kind_locked", say("a", "daily_record", "altair"));
    t.yes("named", nameFor("daily_record", "altair"));
    t.is("the named one", gate("altair"), 0); t.is("another", gate("vega"), 2);
    t.no("another subject", "kind_first_only", say("v", "daily_record", "vega"));
    t.yes("the first", say("a", "daily_record", "altair"));
    t.is("itself does not stand in its way", gate("altair", "e-a"), 0);
    t.no("a second while the first is open", "kind_first_only", say("a2", "daily_record", "altair", { day: NEXT_LESSON }));
    t.no("before the readback", "first_not_confirmed", openFor("daily_record"));
    t.no("one is on its way", "first_effect_open", nameFor("daily_record", "vega"));
    t.yes("read back", ...done("a"));
    t.no("a second after it", "kind_first_only", say("a2", "daily_record", "altair", { day: NEXT_LESSON }));
    t.is("the board", pick(t.rows("sql_gates", {}), "kind", "state", "subject", "confirmed"), [["daily_record", "first", P.altair.key, 1]]);
    t.yes("open for all", openFor("daily_record"));
    t.yes("then the other", say("v", "daily_record", "vega"), step("v", "take_turn"), step("v", "wait_for_row"));
    t.yes("a waiting record does not hinder a new name", nameFor("daily_record", "mira"));
    t.is("only what was requested after it counts", gate("mira"), 0);
    t.yes("its row appears", step("v", "row_is_there"), step("v", "take_turn"));
    t.no("the gate leaves it out", "kind_first_only", step("v", "begin_effect", { digest, base: "", plan_dir: "/invented/plan" }));
    // Named again while an earlier record of the same pupil waits: that one is the first, and no second goes out beside it or after it.
    t.yes("he lets it be, and a record of the named one waits", step("v", "cancel_effect"), say("m", "daily_record", "mira"), step("m", "take_turn"), step("m", "wait_for_row"));
    t.yes("named once more", nameFor("daily_record", "mira")); t.is("the waiting one may go", gate("mira", "e-m"), 0);
    t.no("a second beside it", "kind_first_only", say("m2", "daily_record", "mira", { day: NEXT_LESSON }));
    t.yes("it goes out", step("m", "row_is_there"), ...out("m"), step("m", "confirm_effect", { readback: "{}" })); t.no("a second after it", "kind_first_only", say("m2", "daily_record", "mira", { day: NEXT_LESSON }));
    t.is("it counts as the first", pick(t.rows("sql_gates", {}), "kind", "confirmed"), [["daily_record", 1]]); t.yes("so the kind can be opened", openFor("daily_record"));
    t.yes("a clinic, refused", nameFor("clinic", "vega"), press("c", "clinic", "vega"), step("c", "refuse_effect", { reason: "earlier_clinic_found", there: "{}" }));
    t.yes("the same subject again", press("c2", "clinic", "vega"));
  },
  "R11 R60 papers of one pupil go out as one sheet and are in the way of each other": (t) => {
    openAll(t, "print", "drive");
    t.yes("three clinics", clinicOf("a", "mira", [11, 12, 13, 14, 15]), clinicOf("b", "mira", [16, 17, 18, 19]), clinicOf("c", "mira", [20, 21, 22, 23, 24, 25]));
    t.yes("one print of all", press("p", "print", "mira", { thing: "c-a", papers: [paperOf("a"), paperOf("b"), paperOf("c")] }));
    t.no("the second alone", "slot_taken", press("q", "print", "mira", { thing: "c-b", papers: [paperOf("b")] }));
    t.no("nothing is taken out while it is open", "printed_already", act("fill_paper", { this: paperOf("b"), items: items(16, 17, 18), dropped: items(19) }));
    t.yes("out", ...done("p"), act("record_print", { this: ref("print", "e-p"), effect: eff("p"), papers: [paperOf("a"), paperOf("b"), paperOf("c")], title: "Clinics", printer: "bench", sheets_total: 3, sheets_out: 3, printed_at: t.now }),
      ...([["a", 1], ["b", 6], ["c", 10]] as const).map(([x, n]) => act("move_paper", { this: paperOf(x), state: "printed", first_no: n })));
    t.is("where each begins, and on which sheet", pick(t.board("paper", "mira"), "key", "state", "n", "text"), [["c-a", "printed", 1, "e-p"], ["c-b", "printed", 6, "e-p"], ["c-c", "printed", 10, "e-p"]]);
    t.is("the order it was printed in", (t.prop("print", "e-p", "papers") as Row[]).map((p) => p["native_key"]), ["c-a", "c-b", "c-c"]);
    t.ask("all three stand", "sql_papers_printed", { papers: [paperOf("a"), paperOf("b"), paperOf("c")] }, 3);
    t.no("nothing is taken out any more", "printed_already", act("fill_paper", { this: paperOf("a"), items: items(11), dropped: items(12) }));
    t.yes("a fourth is uploaded only", clinicOf("d", "mira", [26, 27, 28]), press("u", "drive", "mira", { thing: "c-d", papers: [paperOf("d")] }));
    t.ask("an upload counts like a print", "sql_papers_printed", { papers: [paperOf("d")] }, 1);
    t.no("so nothing is taken out", "printed_already", act("fill_paper", { this: paperOf("d"), items: items(26), dropped: items(27, 28) }));
    t.yes("the upload is refused", step("u", "refuse_effect", { reason: "drive_refused" }));
    t.yes("then he may", act("fill_paper", { this: paperOf("d"), items: items(26), dropped: items(27, 28) }));
    t.is("a refused upload holds no sheet", t.rows("sql_sheet_of_paper", { paper: "c-d" }), []);
    t.yes("another print goes out later", press("p2", "print", "mira", { thing: "c-d", papers: [paperOf("d")] }), ...done("p2"));
    t.is("each paper still finds its own sheet", ["c-b", "c-d"].map((k) => pick(t.rows("sql_sheet_of_paper", { paper: k }), "key", "kind")), [[["e-p", "print"]], [["e-p2", "print"]]]);
  },
  "R11 R50 what may be out there keeps its place on every day": (t) => {
    openAll(t, "clinic", "print", "drive", "study_report");
    const later = { day: NEXT_LESSON }, doubt = (x: string): StoreAction[] => [...out(x), step(x, "doubt_effect", { reason: "timeout" }), step(x, "ask_him", { why: "not_known_there" })];
    t.yes("a clinic whose answer was lost", clinicOf("k", "mira", [], byType), press("k", "clinic", "mira", { thing: "c-k", paper: paperOf("k") }), ...doubt("k"));
    t.no("the next day the same one", "paper_made_already", press("k2", "clinic", "mira", { thing: "c-k", paper: paperOf("k"), ...later }));
    t.no("nor under another subject", "paper_made_already", press("k3", "clinic", "mira", { subject: "class:m1", thing: "c-k", paper: paperOf("k"), ...later }));
    t.yes("he looked: not there", step("k", "take_his_word", { result: "refused" })); t.yes("now it goes, also on another day", press("k4", "clinic", "mira", { thing: "c-k", paper: paperOf("k"), ...later }));
    t.yes("a print without a paper", press("p", "print", "mira", { thing: "report:b-1", papers: [] }), ...doubt("p"));
    t.no("the next day the same sheets", "slot_taken", press("p2", "print", "mira", { thing: "report:b-1", papers: [], ...later }));
    t.yes("a report on Drive", press("u", "drive", "mira", { thing: "b-1" }), ...doubt("u")); t.no("the next day the same report", "slot_taken", press("u2", "drive", "mira", { thing: "b-1", ...later }));
    t.yes("a file on Drive", press("f", "drive", "mira", { thing: "file:notes" }), ...doubt("f")); t.no("once more for this day", "slot_taken", press("f1", "drive", "mira", { thing: "file:notes" })); t.yes("that of the next lesson is another one", press("f2", "drive", "mira", { thing: "file:notes", ...later }));
    t.yes("a report to the parent", say("r", "study_report", "vega"), ...doubt("r")); t.yes("that of the next lesson is another one too", say("r2", "study_report", "vega", later));
  },
  "R64 the items of an exam are those of its numbers": (t) => {
    openAll(t, "print", "exam_paper");
    const choose3 = (tag: string, ...n: number[]): StoreAction => act("choose_exam_items", { ...core(`d-${tag}`), ...check, paper: exam, items: items(...n) });
    t.yes("the third gets its purpose", slotOf(3));
    t.no("in another order", "exam_items_differ", choose3("x0", 21, 23, 22));
    t.no("one left out", "exam_items_differ", choose3("x1", 21, 22));
    t.yes("chosen", choose3("x2", 21, 22, 23)); t.is("its state", t.prop("paper", EXAM, "state"), "chosen");
    t.yes("printed", press("p", "print", "vega", { subject: "class:m1", student: undefined, thing: EXAM, papers: [exam] } as Params), ...done("p"), act("move_paper", { this: exam, state: "printed" }));
    t.yes("another item at 3", slotOf(3, { item: ref("item", itemKey(26)), candidates: items(26) })); t.is("a draft again", t.prop("paper", EXAM, "state"), "draft");
    t.no("no pool", "not_chosen_yet", press("m", "exam_paper", "vega", { thing: EXAM, paper: exam }));
    t.no("no print", "not_chosen_yet", press("p2", "print", "vega", { thing: EXAM, papers: [exam] }));
    t.yes("chosen anew", choose3("x3", 21, 22, 26));
    t.yes("then the pool", press("m", "exam_paper", "vega", { thing: EXAM, paper: exam }));
    t.no("no change while it is made", "paper_made_already", slotOf(3));
    t.yes("made", ...done("m"), act("move_paper", { this: exam, lms_pool_no: "950000000001" }));
    t.is("the state stays where it was", t.prop("paper", EXAM, "state"), "chosen");
    t.no("nor after it", "paper_made_already", slotOf(3));
    t.is("the items of the file", (t.prop("paper", EXAM, "items") as Row[]).map((i) => i["native_key"]), [21, 22, 26].map(itemKey));
  },
  "R50 three numbers, and none of them for another": (t) => {
    openAll(t, "clinic", "print", "exam_assign", "exam_paper");
    t.yes("a pool", act("move_paper", { this: exam, state: "on_lms", lms_pool_no: "950000000001" }));
    t.no("a pool is not assigned", "is_a_pool", press("g", "exam_assign", "vega", { thing: EXAM, paper: exam }));
    t.yes("an exam for one, without a number", act("draft_exam", { this: paperOf("one"), title: "One", student: st("vega"), items: [], types: [], dropped: [], pupils: [st("vega")], made_on: TODAY, ...WHO }), act("set_exam_slot", { this: ref("exam_slot", "c-one|1"), paper: paperOf("one"), number: 1, candidates: items(21), item: ref("item", itemKey(21)), meant_to_catch: "x", expected_percent: 60 }), act("choose_exam_items", { ...core("d-one"), ...check, paper: paperOf("one"), items: items(21) }));
    t.no("nothing to assign", "paper_has_no_number", press("g", "exam_assign", "vega", { thing: "c-one", paper: paperOf("one") }));
    t.yes("but it can be printed", press("p", "print", "vega", { thing: "c-one", papers: [paperOf("one")] }));
    t.yes("a clinic by types", clinicOf("k", "mira", [], byType)); t.no("nothing to print", "paper_has_no_number", press("q", "print", "mira", { thing: "c-k", papers: [paperOf("k")] }));
    t.yes("made there, but it shows no number", press("k", "clinic", "mira", { thing: "c-k", paper: paperOf("k") }), ...out("k"), step("k", "doubt_effect", { reason: "timeout" }), step("k", "ask_him", { why: "other_clinic_found" }), step("k", "take_his_word", { result: "confirmed" }));
    t.no("a second press would make a second one", "paper_made_already", press("k2", "clinic", "mira", { thing: "c-k", paper: paperOf("k") }));
    t.no("and it cannot be printed", "paper_has_no_number", press("q", "print", "mira", { thing: "c-k", papers: [paperOf("k")] }));
    t.yes("he finds its number", act("move_paper", { this: paperOf("k"), lms_paper_no: "940000000021" })); t.yes("then it can", press("q", "print", "mira", { thing: "c-k", papers: [paperOf("k")] }));
    t.yes("a clinic of our own items, printed first", clinicOf("o", "mira", [12]), press("r", "print", "mira", { thing: "c-o", day: NEXT_LESSON, papers: [paperOf("o")] }), ...done("r"), act("move_paper", { this: paperOf("o"), state: "printed" }));
    t.yes("may still be made there", press("o", "clinic", "mira", { thing: "c-o", paper: paperOf("o") }), ...done("o"), act("move_paper", { this: paperOf("o"), clinic_attempt: "attempt-1" })); t.is("and stays printed", t.prop("paper", "c-o", "state"), "printed");
  },
  "R14 R51 what the runner asks, and what he may answer": (t) => {
    openAll(t, "print", "daily_record", "study_report");
    t.yes("a report without an answer", say("r", "study_report", "vega"), ...out("r"), step("r", "doubt_effect", { reason: "timeout" }));
    t.no("a page without it says nothing", "ledger_decides", step("r", "note_not_there")); t.no("however often", "ledger_decides", step("r", "give_back", { ledger: false, reason: "not_there_twice" }));
    t.yes("the ledger says it never went out", step("r", "give_back", { ledger: true, reason: "not_there_in_ledger" })); t.is("the button is back", [t.prop("effect", "e-r", "state"), t.prop("effect", "e-r", "reason")], ["refused", "not_there_in_ledger"]);
    t.yes("a record without an answer", say("d", "daily_record", "vega"), ...out("d"), step("d", "doubt_effect", { reason: "timeout" })); t.no("it has no such ledger", "ledger_decides", step("d", "give_back", { ledger: true, reason: "not_there_in_ledger" }));
    t.no("one look", "look_once_first", step("d", "give_back", { ledger: false, reason: "not_there_twice" })); t.yes("noted", step("d", "note_not_there")); t.yes("two looks", step("d", "give_back", { ledger: false, reason: "not_there_twice" }));
    t.yes("a print without an answer", press("p", "print", "vega"), ...out("p"), step("p", "doubt_effect", { reason: "timeout" })); t.is("no question yet", [t.prop("effect", "e-p", "ask_him"), t.prop("effect", "e-p", "ask_why")], [false, ""]);
    t.no("the count is off", "keep_reading", step("p", "count_sheets", { sheets_out: 3, result: "refused", printer_stopped: true }));
    t.yes("the printer is away for ten minutes", step("p", "ask_him", { why: "printer_may_still_print" }));
    t.no("not switched off", "printer_may_still_print", step("p", "count_sheets", { sheets_out: 3, result: "refused", printer_stopped: false }));
    t.yes("it answers, its list is empty", step("p", "ask_him", { why: "how_many_sheets" })); t.is("the plain question", t.prop("effect", "e-p", "ask_why"), "how_many_sheets");
    t.yes("counted", step("p", "count_sheets", { sheets_out: 3, result: "refused", printer_stopped: false })); t.is("the rest is offered", ["state", "reason", "sheets_out", "ask_him", "ask_why"].map((n) => t.prop("effect", "e-p", n)), ["refused", "sheets_missing", 3, false, ""]);
    t.no("no look says that it came out whole", "sheets_need_his_count", press("p1", "print", "vega"), ...out("p1"), step("p1", "doubt_effect", { reason: "timeout" }), step("p1", "confirm_effect", { readback: "{}" }));
    t.yes("again, and he switches it off", press("p2", "print", "vega"), ...out("p2"), step("p2", "doubt_effect", { reason: "timeout" }), step("p2", "ask_him", { why: "printer_may_still_print" }), step("p2", "count_sheets", { sheets_out: 5, result: "confirmed", printer_stopped: true })); t.is("all out", t.prop("effect", "e-p2", "reason"), "sheets_counted");
  },
  "R15 R53 after a restore no old yes sends anything, and he looks first": (t) => {
    openAll(t, "print", "daily_record", "clinic");
    t.yes("a record that waits and a print in the queue", say("w", "daily_record", "vega"), step("w", "wait_for_row"), press("p", "print", "vega"));
    t.yes("both are held", step("w", "hold_effect"), step("p", "hold_effect"));
    t.no("nothing takes its place before the look", "held_after_restore", step("w", "replace_effect", { by: "e-x" })); t.no("nor is it taken back", "held_after_restore", step("w", "cancel_effect")); t.no("nor does its row bring it on", "held_after_restore", step("w", "row_is_there"));
    t.yes("neither is found", step("w", "refuse_effect", { reason: "restored" }), step("p", "refuse_effect", { reason: "restored" })); t.is("both ended", ["e-w", "e-p"].map((k) => [t.prop("effect", k, "state"), t.prop("effect", k, "reason"), t.prop("effect", k, "held")]), [["refused", "restored", false], ["refused", "restored", false]]);
    t.yes("the lost presses", act("note_restore", restored)); t.ask("one to look at", "sql_restores_open", {}, 1);
    t.is("what was lost", t.rows("sql_restores", {}).map((r) => [r["lost"], (JSON.parse(String(r["presses"])) as Row[]).map((x) => x["do"])]), [[1, ["judge_section"]]]);
    t.no("no text", "restore_unseen", say("w2", "daily_record", "vega")); t.no("no request", "restore_unseen", press("p2", "print", "vega"));
    t.yes("he looked", act("see_restore", { this: restored["this"] })); t.yes("then both", say("w2", "daily_record", "vega"), press("p2", "print", "vega")); t.is("none is left", t.rows("sql_restores", {}).length, 0);
    t.ask("the newest time is the store's own", "sql_newest_time", {}, t.now);
    t.yes("a print that was asked about before the dump", press("p3", "print", "mira", { thing: "c-9" }), ...out("p3"), step("p3", "doubt_effect", { reason: "timeout" }), step("p3", "ask_him", { why: "how_many_sheets" }), step("p3", "doubt_restored"));
    t.is("is looked at first", ["state", "ask_him", "ask_why"].map((n) => t.prop("effect", "e-p3", n)), ["uncertain", false, ""]); t.no("so the old question takes no count", "keep_reading", step("p3", "count_sheets", { sheets_out: 3, result: "refused", printer_stopped: true }));
    t.yes("a stray clinic", act("note_stray", { ...stray, subject: P.mira.key }), press("c", "clinic", "mira")); t.no("none goes out before he looks", "stray_unseen", ...out("c")); t.yes("he looks", act("see_stray", { this: stray["this"] }), ...out("c"));
  },
  "R42 a mark is corrected and the old one can still be read": (t) => {
    const s = "own:story", ws = sittingOf(s), wrong = (n: number): void => t.ask(`${n} wrong`, "sql_wrong_in_sitting", { sitting: ws }, n);
    const total = (n: number, more: Params = {}): StoreAction => act("mark_sitting", { this: ws, items_wrong: n, ...more });
    t.yes("three wrong, two to mark", act("record_sitting", { this: ws, ...onPaper, items_wrong: 3, grading: "ungraded" }), ...[1, 2, 3].map((n) => answer(s, n, "vega")), ...[4, 5].map((n) => answer(s, n, "vega", unmarked))); wrong(3);
    t.no("two are not marked", "answers_unmarked", total(3));
    t.yes("both wrong", mark(s, 4, "m-1.4", "wrong"), mark(s, 5, "m-1.5", "wrong"), total(5, { final_points: "50" })); wrong(5);
    t.no("another number", "counts_wrong", total(6, { final_points: "50" })); t.no("the points again", "points_missing", total(5));
    t.no("without its mark", "judged_already", mark(s, 4, "m-2.4", "right", { correction: "typo" })); t.no("without a reason", "correction_missing", mark(s, 4, "m-2.4", "right", { corrects: markOf("m-1.4") }));
    t.yes("one is right", mark(s, 4, "m-2.4", "right", { corrects: markOf("m-1.4"), correction: "typo" }), total(4, { final_points: "60" })); wrong(4);
    t.is("it is no open work", pick(t.board("item", "vega").filter((r) => String(r["key"]).startsWith(s)), "n"), [1, 2, 3, 5]);
    t.yes("and back", mark(s, 4, "m-3.4", "wrong", { corrects: markOf("m-2.4"), correction: "new_fact" }), total(5, { final_points: "50" })); wrong(5);
    t.is("each mark with what stood there and why", ["m-1.4", "m-2.4", "m-3.4"].map((k) => ["was", "result", "correction"].map((n) => t.prop("answer_mark", k, n))), [["unread", "wrong", null], ["wrong", "right", "typo"], ["right", "wrong", "new_fact"]]);
    // On paper {2, 5}, later {2, 7}.
    const p = "own:paper", ps = sittingOf(p);
    t.yes("a marked paper", clinicOf("w", "vega", [11, 14, 17, 20, 23, 26, 29]), act("record_sitting", { this: ps, ...onPaper, kind: "clinic", items_total: 7, items_wrong: 2, paper: paperOf("w") }), answer(p, 2, "vega"), answer(p, 5, "vega"), act("move_paper", { this: paperOf("w"), state: "marked" }));
    t.no("a second test of the same paper", "marked_already", act("record_sitting", { this: sittingOf("own:paper-2"), ...onPaper, paper: paperOf("w") }));
    t.no("a number taken out needs its reason", "correction_missing", mark(p, 5, "m-4.5", "right"));
    const { grading: _g, ...newAnswer7 } = answer(p, 7, "vega").parameters;
    t.yes("5 is right, 7 is wrong", mark(p, 5, "m-4.5", "right", { correction: "typo" }), act("mark_new_answer", { ...newAnswer7, was: "right", mark: markOf("m-4.7"), correction: "typo", ...WHO }), act("mark_sitting", { this: ps, items_wrong: 2 }));
    t.is("the added answer is graded", t.prop("attempt_item", answerKey(p, 7), "grading"), "graded");
    t.no("mark_new_answer takes no grading", "invalid_parameter", act("mark_new_answer", { ...answer(p, 8, "vega").parameters, was: "right", mark: markOf("m-4.8"), correction: "typo", ...WHO }));
    t.is("its answers", pick(t.rows("sql_answers_of_sitting", { sitting: p }), "number", "result", "mark"), [[2, "wrong", ""], [5, "right", "m-4.5"], [7, "wrong", "m-4.7"]]);
    t.is("one test", pick(t.rows("sql_sittings_of_paper", { paper: "c-w", student: P.vega.key }), "key"), [p]);
    // An answer that becomes wrong is work again, also where he said done.
    t.yes("an answer that he called done", act("judge_item", { ...core("d-item"), ...check, attempt_item: answerOf(s, 1), verdict: "done", solved_again: true }), mark(s, 1, "m-5.1", "right", { correction: "typo" })); t.is("it stays done", t.prop("attempt_item", answerKey(s, 1), "state"), "done");
    t.yes("wrong after all", mark(s, 1, "m-6.1", "wrong", { corrects: markOf("m-5.1"), correction: "changed_mind" })); t.is("it is open", t.prop("attempt_item", answerKey(s, 1), "state"), "open");
    // Only counted, not named.
    t.yes("the source only counted two", act("read_sitting", { this: sittingOf("lms:910000000050"), ...fromLms, items_wrong: 3, wrong_unlisted: 2 }), act("read_answer", { ...answer("lms:910000000050", 1, "vega").parameters })); t.ask("one named, two counted", "sql_wrong_in_sitting", { sitting: sittingOf("lms:910000000050") }, 3);
  },
  "R23 points typed for a DailyTest on paper, given back to the share right, and typed again": (t) => {
    const p = "own:points", ps = sittingOf(p), of = (n: number, more: Params = {}): StoreAction => act("mark_sitting", { this: ps, items_wrong: n, ...more });
    const points = (what: string, want: string): void => t.is(what, [t.rows("sql_tests_of_day", { student: P.vega.key, day: TODAY }).filter((r) => r["key"] === p)[0]?.["points"], t.rows("sql_papers_marked_on", { students: [P.vega.key], day: SEED_TIME.slice(0, 10) }).filter((r) => r["sitting"] === p)[0]?.["final_points"], t.rows("sql_sittings_of_paper", { paper: "c-try", student: P.vega.key })[0]?.["points"]], [want, want, want]);
    t.yes("a DailyTest on paper", act("register_paper", { ...good["register_paper"]!.parameters }), act("record_sitting", { this: ps, ...onPaper, kind: "daily_test", items_total: 5, items_wrong: 2, paper, final_points: "75" }), answer(p, 1, "vega"), answer(p, 2, "vega"));
    points("his points", "75");
    t.no("other marks and no word of the points", "points_missing", of(2));
    t.yes("given back", of(2, { share_counts: true, points_why: "typo" })); points("the share counts", "");
    t.is("why", t.prop("sitting", p, "points_why"), "typo");
    t.yes("typed again", of(2, { final_points: "80", share_counts: false, points_why: "changed_mind" })); points("his again", "80");
  },
  "R42 a homework check is corrected, and a corrected choice takes along what it had made": (t) => {
    t.yes("75 of 100", checkOf(HOMEWORK.altair, "q-1", 75, { not_done: ["7", "8"] })); t.no("without its check", "judged_already", checkOf(HOMEWORK.altair, "q-2", 100, { correction: "typo" })); t.no("without a reason", "correction_missing", checkOf(HOMEWORK.altair, "q-2", 100, { corrects: ref("homework_check", "q-1") }));
    t.yes("all of it", checkOf(HOMEWORK.altair, "q-2", 100, { corrects: ref("homework_check", "q-1"), correction: "new_fact" })); t.is("both can be read", ["q-1", "q-2"].map((k) => [t.prop("homework_check", k, "done_percent"), t.prop("homework_check", k, "correction")]), [[75, null], [100, "new_fact"]]);
    t.yes("one excused", act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-9"), state: "excused", absent_reason: "ill", blind: false, ...WHO, tapped_at: t.now })); t.is("an excused one has no share", pick(t.rows("sql_homework_past", { student: P.vega.key }), "done_percent"), [-1]);
    t.is("the last ones that came back", pick(t.rows("sql_homework_past", { student: P.altair.key }), "key", "done_percent"), [[HOMEWORK.altair, 100]]);
    t.is("what the day told", t.rows("sql_day_told", { student: P.altair.key, day: SEED_TIME.slice(0, 10) }).map((r) => [r["what"], r["key"], r["n"]]), [["check", "q-2", "100"]]);
    t.yes("the homework of today", homeworkOf("n", "vega")); t.is("it is on the board, beside the one excused today", pick(t.board("homework", "vega"), "key", "state"), [[HOMEWORK.vega, "excused"], ["h-n", "given"]]);
    t.yes("he meant another", homeworkOf("m", "vega", { item_count: 4, supersedes: D("d-n"), correction: "typo" })); t.is("the old one is gone", pick(t.board("homework", "vega"), "key", "state"), [[HOMEWORK.vega, "excused"], ["h-m", "given"]]);
    t.is("from the day too", t.rows("sql_day_told", { student: P.vega.key, day: TODAY }).map((r) => [r["what"], r["key"], r["n"]]), [["check", "q-9", "0"], ["homework", "h-m", "4"]]); t.no("nobody checks it", "homework_replaced", checkOf("h-n", "q-3", 100));
    t.yes("a clinic of 5", clinicOf("five", "mira", [11, 12, 13, 14, 15]));
    t.yes("four of them, in one batch with the old one", act("waive_paper", { this: paperOf("five") }), clinicOf("four", "mira", [11, 12, 13, 14], { supersedes: D("d-five"), correction: "changed_mind" })); t.is("one paper on the board", pick(t.board("paper", "mira"), "key"), ["c-four"]);
    t.is("a clinic that is only chosen was given to nobody", t.rows("sql_day_told", { student: P.mira.key, day: TODAY }), []); t.yes("printed", act("move_paper", { this: paperOf("four"), state: "printed" }));
    t.is("one clinic told", t.rows("sql_day_told", { student: P.mira.key, day: TODAY }).map((r) => [r["what"], r["key"], r["text"], r["n"]]), [["clinic", "c-four", "similar_items", "4"]]);
    t.yes("a corrected choice whose paper was left", clinicOf("other", "mira", [20], { supersedes: D("d-four"), correction: "typo" })); t.is("does not bring it back", pick(t.board("paper", "mira"), "key"), ["c-other"]);
  },
  "R47 a rule that fails stops, and only he starts it": (t) => {
    const r = "homework_amount", its = ref("proposing_rule", r), by = (agrees: boolean, more: Params = {}): Params => ({ proposal_by: "code", proposal: "{}", proposal_version: "1", rule: its, agrees, blind: true, ...more });
    const failing = (n: number): void => t.ask("is it failing", "sql_rule_failing", { rule: its }, n), stop = (fault: string): StoreAction => act("stop_rule", { this: its, fault });
    t.no("no store without its rules", "rule_missing", nextOf("0", "vega", by(true)));
    t.yes("registered and named in one batch", act("register_rule", { this: its, by: "code", version: "1" }), nextOf("0", "vega", by(true)));
    t.yes("one differs, and one in sight does not count", nextOf("1", "vega", by(false)), nextOf("2", "vega", by(false, { blind: false }))); failing(0); t.no("it holds", "rule_holds", stop("blind_cases"));
    t.yes("one differs and was a slip", nextOf("3", "mira", by(false)), nextOf("4", "mira", { supersedes: D("d-3"), correction: "typo" })); failing(0);
    t.yes("the second", nextOf("5", "vega", by(false))); failing(0); t.no("blind disagreements no longer stop it", "rule_holds", stop("blind_cases")); t.no("not for wrong_done either", "rule_holds", stop("wrong_done"));
    t.is("and counts stay in sql_rules", t.rows("sql_rules", {}).map((x) => [x["state"], x["fault"], x["cases"], x["same"], x["blind"], x["blind_differ"]]), [["in_use", "", 4, 1, 3, 2]]);
    t.yes("a new version", act("renew_rule", { this: its, version: "2" })); failing(0); t.is("nothing is counted yet", t.rows("sql_rules", {}).map((x) => [x["state"], x["fault"], x["cases"]]), [["in_use", "", 0]]);
    // A done that followed its proposal and did not hold.
    const d = "done_all_solved", done1 = ref("proposing_rule", d);
    t.yes("a done that it proposed", act("register_rule", { this: done1, by: "code", version: "1" }), act("judge_section", { ...core("d-done"), ...check, ...by(true, { rule: done1, blind: false }), ...section(SECTION.spica), verdict: "done", since_on: TODAY })); t.ask("holds", "sql_rule_failing", { rule: done1 }, 0);
    const excused = t.yes("not held, but excused", act("record_outcome", { decision: D("d-done"), verdict: "not_held", evidence: [], excused: true, ...WHO })); t.ask("nothing stops", "sql_rule_failing", { rule: done1 }, 0);
    t.yes("not excused after all", act("record_outcome", { decision: D("d-done"), verdict: "not_held", evidence: [], excused: false, supersedes: ref("outcome", excused), correction: "changed_mind", ...WHO })); t.ask("it fails", "sql_rule_failing", { rule: done1 }, 2); t.no("not for blind_cases", "rule_holds", stop("blind_cases")); t.yes("and stops", act("stop_rule", { this: done1, fault: "wrong_done" }));
    t.yes("he starts it", act("start_rule", { this: done1 })); failing(0); t.is("no fault is left on it", t.prop("proposing_rule", d, "fault"), "none");
    // Homework checks are choices too (counted, never stopping via blind cases).
    const h = ref("proposing_rule", "all_done_a"), seen = (agrees: boolean): Params => ({ rule: h, proposed: "{}", agrees, blind: true });
    t.yes("three homeworks", act("register_rule", { this: h, by: "code", version: "1" }), homeworkOf("a", "mira"), checkOf(HOMEWORK.altair, "q-1", 100, seen(true)), checkOf(HOMEWORK.vega, "q-2", 50, seen(false))); t.ask("one of two", "sql_rule_failing", { rule: h }, 0);
    t.yes("the third", checkOf("h-a", "q-3", 50, seen(false))); t.ask("two of three still holds", "sql_rule_failing", { rule: h }, 0);
    t.is("counted on version 1", pick(t.rows("sql_rules", {}).filter((x) => x["key"] === "all_done_a"), "cases", "blind_differ"), [[3, 2]]);
    // The rule is changed; a page that was drawn before still holds what the old one proposed.
    const of = (version: string, agrees = false): Params => ({ ...seen(agrees), proposal_version: version });
    t.yes("a new version, and more homeworks", act("renew_rule", { this: h, version: "2" }), ...["b", "c", "d", "e"].map((n, i) => homeworkOf(n, "mira", { given_on: `2027-01-0${i + 6}` })));
    t.yes("two that the old one proposed", checkOf("h-b", "q-4", 50, of("all_done_a@1")), checkOf("h-c", "q-5", 50, of("1"))); t.is("are not hits of the new one", pick(t.rows("sql_rules", {}).filter((x) => x["key"] === "all_done_a"), "cases", "blind_differ"), [[0, 0]]);
    t.yes("two of its own", checkOf("h-d", "q-6", 50, of("all_done_a@2")), checkOf("h-e", "q-7", 50, of("2"))); t.is("count", pick(t.rows("sql_rules", {}).filter((x) => x["key"] === "all_done_a"), "cases", "blind_differ"), [[2, 2]]); t.ask("still holds", "sql_rule_failing", { rule: h }, 0);
  },
  "R42 an exam's `unsolved` is corrected alone, and an excused homework comes back to the board": (t) => {
    t.yes("an exam of one", act("record_sitting", { this: sittingOf("own:u"), ...onPaper, kind: "exam", paper: exam, items_total: 3, items_wrong: 1 }), answer("own:u", 2, "vega", { unsolved: true }));
    const turnTo = (key: string, unsolved: boolean, more: Params = {}): StoreAction => act("mark_unsolved", { this: answerOf("own:u", 2), mark: markOf(key), unsolved, correction: "typo", ...WHO, ...more }), stands = (): unknown => pick(t.rows("sql_exam_marks", { paper: EXAM }), "number", "result", "unsolved");
    t.no("without a reason", "invalid_parameter", clean(turnTo("m-u.1", false, { correction: undefined })));
    t.yes("he solved it after all", turnTo("m-u.1", false)); t.is("the answer itself stays", stands(), [[2, "wrong", 0]]); t.is("and stays open work", t.prop("attempt_item", answerKey("own:u", 2), "state"), "open");
    t.no("from another device, without the word that stands", "judged_already", turnTo("m-u.2", true)); t.yes("with it", turnTo("m-u.2", true, { corrects: markOf("m-u.1") })); t.is("back", stands(), [[2, "wrong", 1]]);
    t.is("both words can be read", ["m-u.1", "m-u.2"].map((k) => ["was", "result", "unsolved", "correction"].map((n) => t.prop("answer_mark", k, n))), [["wrong", "wrong", false, "typo"], ["wrong", "wrong", true, "typo"]]);
    t.yes("and a mark after it", mark("own:u", 2, "m-u.3", "right", { corrects: markOf("m-u.2"), correction: "new_fact" }));
    // "Not here", then "Here".
    const h = HOMEWORK.altair, q = (key: string): unknown => ref("homework_check", key), waits = (): unknown => pick(t.board("homework", "altair"), "key", "state"), back = (key: string, corrects: string): StoreAction => act("give_homework_back", { this: ref("homework", h), check: q(key), corrects: q(corrects), correction: "new_fact", ...WHO });
    t.is("it waits", waits(), [[h, "given"]]); t.yes("he is not here", act("check_homework", { ...excuse("altair", "q-1").parameters, tapped_at: t.now })); t.is("it waits no longer, and stands there as excused for the day, so that it can be taken back", waits(), [[h, "excused"]]);
    t.yes("he came after all", back("q-2", "q-1")); t.is("it stands there again", waits(), [[h, "given"]]); t.is("no reason is left on it", t.prop("homework", h, "absent_reason"), "");
    t.is("nothing came back yet", [t.rows("sql_homework_past", { student: P.altair.key }).length, t.rows("sql_day_told", { student: P.altair.key, day: SEED_TIME.slice(0, 10) }).length, t.rows("sql_talk_facts", { student: P.altair.key, since: "2026-09-01" }).filter((r) => r["what"] === "homework").length], [0, 0, 0]);
    t.no("nobody gives it back twice", "not_checked_yet", back("q-3", "q-2")); t.no("a check that does not know of it", "judged_already", checkOf(h, "q-4", 75));
    t.yes("then it is checked, and that is no correction", checkOf(h, "q-4", 75, { corrects: q("q-2") })); t.is("it came back", pick(t.rows("sql_homework_past", { student: P.altair.key }), "key", "done_percent"), [[h, 75]]);
    t.is("all three can be read", ["q-1", "q-2", "q-4"].map((k) => [t.prop("homework_check", k, "state"), t.prop("homework_check", k, "absent_reason")]), [["excused", "ill"], ["given", null], ["checked", null]]);
  },
  "R48 an answer that he checked on paper is marked, and its test with the last one": (t) => {
    const s = "own:paper", ws = sittingOf(s), word = (tag: string, n: number, verdict: string, more: Params = {}): StoreAction => act("judge_item", { ...core(`d-${tag}`), ...check, attempt_item: answerOf(s, n), verdict, solved_again: false, ...more }), total = (n: number): StoreAction => act("mark_sitting", { this: ws, items_wrong: n });
    t.yes("one wrong, two to mark", act("record_sitting", { this: ws, ...onPaper, grading: "ungraded" }), answer(s, 1, "vega"), answer(s, 2, "vega", unmarked), answer(s, 3, "vega", unmarked));
    t.yes("he checked the first on paper", word("p2", 2, "checked_on_paper")); t.is("it is marked", [t.prop("attempt_item", answerKey(s, 2), "grading"), t.prop("attempt_item", answerKey(s, 2), "result")], ["graded", "unread"]);
    t.no("never done without a mark", "answer_unmarked", word("p2d", 2, "done", { solved_again: true, supersedes: D("d-p2"), correction: "changed_mind" }));
    t.no("nor done_no_working", "answer_unmarked", word("p2dn", 2, "done_no_working", { solved_again: true, supersedes: D("d-p2"), correction: "changed_mind" }));
    t.no("one is still open", "answers_unmarked", total(1)); t.yes("the other too, and its test", word("p3", 3, "checked_on_paper"), total(1)); t.is("the test is graded", t.prop("sitting", s, "grading"), "graded"); t.ask("nothing waits", "sql_ungraded_sittings", { list: [ws] }, 0);
    t.yes("a slip", word("p3b", 3, "open", { supersedes: D("d-p3"), correction: "typo" })); t.is("it waits again", t.prop("attempt_item", answerKey(s, 3), "grading"), "ungraded"); t.ask("and its test", "sql_ungraded_sittings", { list: [ws] }, 1);
    t.yes("a mark on one that was only checked is no correction", mark(s, 2, "m-p.2", "wrong")); t.ask("counted", "sql_wrong_in_sitting", { sitting: ws }, 2);
  },
  "R57 a test that was first read without its items counts by its answers once they are read": (t) => {
    const its = sittingOf(LATE), counted = act("read_sitting", { this: its, ...fromLms, items_wrong: 3, wrong_unlisted: 3, grading: "ungraded", lms_paper_no: "940000000011" }), whole = (n: number, grading: string): StoreAction => act("complete_sitting", { this: its, items_wrong: n, grading });
    t.yes("only counted", counted); t.is("it waits", [t.prop("sitting", LATE, "grading"), t.prop("sitting", LATE, "items_wrong")], ["ungraded", 3]);
    t.is("found by the number of its paper", pick(t.rows("sql_sittings_by_number", { student: P.vega.key, lms_paper_no: "940000000011" }), "key", "taken_on"), [[LATE, TODAY]]); t.is("not for another pupil", t.rows("sql_sittings_by_number", { student: P.mira.key, lms_paper_no: "940000000011" }), []);
    t.no("the number of before", "counts_wrong", lateAnswer(1), lateAnswer(2), whole(3, "graded")); t.no("a written answer waits", "answers_unmarked", lateAnswer(1), lateAnswer(2), lateAnswer(3, unmarked), whole(2, "graded"));
    t.yes("two wrong, one to mark", lateAnswer(1), lateAnswer(2), lateAnswer(3, unmarked), whole(2, "ungraded")); t.ask("two", "sql_wrong_in_sitting", { sitting: its }, 2);
    t.yes("he marks it", mark(LATE, 3, "m-l.3", "wrong"), act("mark_sitting", { this: its, items_wrong: 3 })); t.is("graded by him", t.prop("sitting", LATE, "grading"), "graded"); t.no("no reading changes that", "marked_already", whole(3, "graded"));
    t.yes("a paper of ours with this number", act("register_paper", { ...good["register_paper"]!.parameters, lms_paper_no: "940000000031" }), act("record_sitting", { this: sittingOf("own:n"), ...onPaper, paper })); t.is("is found by it too", pick(t.rows("sql_sittings_by_number", { student: P.vega.key, lms_paper_no: "940000000031" }), "key"), ["own:n"]);
  },
  "R48 after checked_on_paper is taken back, its test waits everywhere and waived marks nothing": (t) => {
    const s = "own:takeback", ws = sittingOf(s), sec = ref("book_unit", "ZZ01|11|1"), p = paperOf("r48"), its = { section: sec }, total = (n: number): StoreAction => act("mark_sitting", { this: ws, items_wrong: n });
    const word = (tag: string, verdict: string, supersedes?: string): StoreAction => act("judge_item", { ...core(`d-${tag}`), ...check, attempt_item: answerOf(s, 2), verdict, solved_again: false, ...(supersedes ? { supersedes: D(`d-${supersedes}`), correction: "changed_mind" } : {}) });
    const state = (): unknown[] => [
      t.store.fn("sql_ungraded_sittings", { list: [ws] }), t.store.fn("sql_ungraded_in_section", { student: st("vega"), section: sec }), t.store.fn("sql_graded_of_paper", { paper: p }),
      pick(t.rows("sql_first_tries", { student: P.vega.key, since: TODAY }), "items", "wrong"), pick(t.rows("sql_first_tries_by_unit", { students: students("vega"), since: TODAY }), "unit", "items", "wrong"),
      pick(t.rows("sql_tries_after_done", { student: P.vega.key }), "section", "items", "wrong"), pick(t.rows("sql_sittings_by_number", { student: P.vega.key, lms_paper_no: "940000000098" }), "key", "grading"),
    ];
    t.yes("one wrong, one unread", act("register_paper", { ...good["register_paper"]!.parameters, this: p, section: sec, lms_paper_no: "940000000098" }), act("record_sitting", { this: ws, ...onPaper, paper: p, grading: "ungraded", ...its }), answer(s, 1, "vega", its), answer(s, 2, "vega", { ...unmarked, ...its }), word("t0", "checked_on_paper"), total(1));
    t.is("graded before takeback", state(), [0, 0, 1, [[10, 1]], [["ZZ01|11", 10, 1]], [["ZZ01|11|1", 18, 6]], [[s, "graded"]]]);
    t.yes("taken back to open", word("t1", "open", "t0"));
    t.is("open waits everywhere", [t.prop("sitting", s, "grading"), ...state()], ["graded", 1, 1, 0, [[0, 0]], [], [["ZZ01|11|1", 8, 5]], [[s, "ungraded"]]]);
    t.yes("changed to assumed", word("t2", "assumed", "t1"));
    t.is("assumed waits everywhere", [t.prop("sitting", s, "grading"), ...state()], ["graded", 1, 1, 0, [[0, 0]], [], [["ZZ01|11|1", 8, 5]], [[s, "ungraded"]]]);
    t.yes("changed to waived", word("t3", "waived", "t2"));
    t.is("waived marks nothing and waits everywhere", [t.prop("sitting", s, "grading"), ...state()], ["graded", 1, 1, 0, [[0, 0]], [], [["ZZ01|11|1", 8, 5]], [[s, "ungraded"]]]);
  },
  "R54 R59 a record saved again stops the report on the old one, and what he left out can be found": (t) => {
    openAll(t, "daily_record", "study_report"); const rec = recordKey(P.vega.key, TODAY), saved = (): unknown => pick(t.rows("sql_records_saved", { records: [rec, "nobody|2027-01-11"] }), "record", "key");
    const on = (tag: string): unknown[] => [{ type: "effect", key: `e-${tag}`, revision: t.revision("effect", `e-${tag}`) }], report = (tag: string, record: string): StoreAction => say(tag, "study_report", "vega", { uses: on(record) });
    t.yes("a record", say("r1", "daily_record", "vega"), ...done("r1")); t.is("the save that stands", saved(), [[rec, "e-r1"]]); t.yes("a report on it", report("s1", "r1"), step("s1", "take_turn")); t.ask("nothing changed", "sql_changed_uses", { effect: eff("s1") }, 0);
    t.yes("another save is only pressed", say("r2", "daily_record", "vega")); t.ask("still nothing", "sql_changed_uses", { effect: eff("s1") }, 0); t.yes("it goes out", ...done("r2")); t.is("the newer stands", saved(), [[rec, "e-r2"]]);
    t.ask("one changed", "sql_changed_uses", { effect: eff("s1") }, 1); t.no("the report stays here", "decision_changed", step("s1", "begin_effect", { digest, base: "", plan_dir: "/invented/plan" })); t.yes("and ends", step("s1", "refuse_effect", { reason: "decision_changed" }));
    t.no("nor is one pressed on the old save", "text_not_proven", report("s2", "r1")); t.yes("on the new one it is", report("s3", "r2"));
    t.yes("older confirmed save with decision that is later superseded",
      nextOf("told1", "vega"), nextOf("told2", "vega"),
      say("rt1", "daily_record", "vega", { day: NEXT_LESSON, uses: [{ type: "lesson_decision", key: "d-told1", revision: "" }] }), ...done("rt1"));
    t.yes("decision superseded and record saved anew without it",
      nextOf("told1b", "vega", { supersedes: D("d-told1"), correction: "changed_mind" }),
      say("rt2", "daily_record", "vega", { day: NEXT_LESSON, uses: [{ type: "lesson_decision", key: "d-told2", revision: "" }] }), ...done("rt2"));
    t.is("sql_decisions_told reads only newest confirmed save", pick(t.rows("sql_decisions_told", { records: [recordKey(P.vega.key, NEXT_LESSON)] }), "key", "live"), [["d-told2", 1]]);
    const left = (): unknown => pick(t.rows("sql_left_out", { students: students("vega") }), "what", "object", "student"), leave = (what: string, object: string, in_force: boolean, more: Params = {}): StoreAction => clean(act("leave_out", { this: ref("left_out", `${what}|${object}`), what, object, student: st("vega"), on_day: TODAY, in_force, ...WHO, ...more }));
    t.yes("he leaves two out", leave("message", rec, true), leave("week", `${TEACHER}|${TODAY}`, true, { student: undefined })); t.is("both are found", left(), [["message", rec, P.vega.key], ["week", `${TEACHER}|${TODAY}`, ""]]);
    t.yes("one is taken back", leave("message", rec, false)); t.is("the other is left", pick(t.rows("sql_left_out", { students: students("vega") }).filter((r) => r["in_force"] === 1), "what", "object", "student"), [["week", `${TEACHER}|${TODAY}`, ""]]);
    t.is("and the one he took back says its revision, for he may leave it out again", pick(t.rows("sql_left_out", { students: students("vega") }).filter((r) => r["in_force"] === 0), "key", "revision"), [[`message|${rec}`, t.revision("left_out", `message|${rec}`)]]);
    t.is("an exam of a grade is found without a pupil", pick(t.rows("sql_exams_open", {}), "key", "state", "marked"), [[EXAM, "draft", 0]]); t.yes("one pupil has marks", act("record_sitting", { this: sittingOf("own:x"), ...onPaper, kind: "exam", paper: exam })); t.is("and it says so", pick(t.rows("sql_exams_open", {}), "marked"), [1]);
    t.yes("waived", act("waive_paper", { this: exam })); t.is("gone", t.rows("sql_exams_open", {}), []);
  },
  "R8 a paper is marked by his word where no result of it is here, and its items count as met": (t) => {
    const old = (tag: string, why: string): StoreAction => act("call_marked", { this: paperOf(tag), why, ...WHO }), met = (n: number[], is: number): void => t.ask(`${is} met`, "sql_seen_items", { student: st("mira"), list: items(...n) }, is);
    t.yes("a clinic on paper", clinicOf("a", "mira", [11, 14]), act("move_paper", { this: paperOf("a"), state: "printed" })); t.is("it waits", pick(t.board("paper", "mira"), "key"), ["c-a"]);
    t.no("no test rests on it", "not_marked_yet", act("move_paper", { this: paperOf("a"), state: "marked" }));
    t.yes("an older record says that it was finished", old("a", "old_record")); t.is("it waits no longer", t.board("paper", "mira"), []); met([11, 14], 2);
    t.is("the reason and who said it stand on it", [t.prop("paper", "c-a", "state"), t.prop("paper", "c-a", "marked_why"), t.prop("paper", "c-a", "marked_device")], ["marked", "old_record", "pc"]);
    t.is("nothing is solved by it", [t.rows("sql_sittings_of_paper", { paper: "c-a", student: P.mira.key }), t.board("item", "mira").filter((r) => ["ZZ item 11", "ZZ item 14"].includes(String(r["label"])))], [[], []]);
    t.yes("one that he let be", clinicOf("b", "mira", [17]), act("waive_paper", { this: paperOf("b") })); met([17], 0); t.no("stays so", "not_backwards", old("b", "not_entered"));
    t.no("an exam without its items was never on paper", "not_chosen_yet", act("call_marked", { this: exam, why: "not_entered", ...WHO }));
    t.yes("he enters the marks later all the same", act("record_sitting", { this: sittingOf("own:a"), ...onPaper, student: st("mira"), kind: "clinic", items_total: 2, items_wrong: 0, paper: paperOf("a") })); t.no("and it is marked once", "marked_already", old("a", "test_on_lms"));
  },
  "R23 the calendar says the revision of each of its days, for all and for these pupils only": (t) => {
    const set = (key: string, more: Params): StoreAction => act("set_calendar_day", { this: ref("calendar_day", key), ...more }), days = (): Record<string, unknown>[] => t.rows("sql_calendar_days", { students: students("vega"), from_on: "2027-02-01", until_on: "2027-02-28" });
    t.yes("three days, one of another pupil, one of the next month", set("2027-02-08|all", { day: "2027-02-08", kind: "closed", label: "Closed" }), set(`2027-02-08|${P.vega.key}`, { day: "2027-02-08", kind: "as_usual", label: "Usual", student: st("vega") }), set(`2027-02-09|${P.mira.key}`, { day: "2027-02-09", kind: "closed", label: "Away", student: st("mira") }), set("2027-03-01|all", { day: "2027-03-01", kind: "closed", label: "Closed" }));
    t.is("his and those of all", pick(days(), "key", "kind", "student"), [["2027-02-08|all", "closed", ""], [`2027-02-08|${P.vega.key}`, "as_usual", P.vega.key]]);
    t.is("with their revisions", days().map((r) => r["revision"] === t.revision("calendar_day", String(r["key"]))), [true, true]);
  },
  "R34 R48 what stands behind a text is found by itself": (t) => {
    const day = { from_at: `${TODAY}T00:00:00Z`, until_at: `${NEXT_LESSON}T00:00:00Z` };
    t.yes("tapped on the lesson day, kept later", nextOf("late", "altair", { tapped_at: `${TODAY}T08:00:00Z` }), nextOf("before", "altair", { tapped_at: SEED_TIME }), act("judge_section", { ...core("d-guess"), ...check, ...section(SECTION.altair), verdict: "assumed", since_on: TODAY, tapped_at: `${TODAY}T08:05:00Z` }));
    t.is("by the tap", pick(t.rows("sql_decisions_of_day", { student: P.altair.key, ...day }), "key", "proven"), [["d-guess", 0], ["d-late", 1]]);
    const behind = (decisions: string[], records: string[]): unknown[] => pick(t.rows("sql_sittings_behind", { student: P.altair.key, from_on: TODAY, until_on: "2027-01-12", ...day, decisions, records }), "key", "ungraded");
    t.is("nothing yet", behind([], []), []);
    t.yes("tests of the day, one without a day, one of last year", act("read_sitting", { this: sittingOf("lms:910000000060"), ...fromLms, student: st("altair"), grading: "ungraded" }), act("read_answer", { ...answer("lms:910000000060", 4, "altair", unmarked).parameters }),
      act("read_sitting", { this: sittingOf("lms:910000000061"), ...fromLms, student: st("altair"), date_state: "unknown", taken_on: undefined, read_at: `${TODAY}T09:00:00Z` } as Params), act("read_sitting", { this: sittingOf("lms:910000000062"), ...fromLms, student: st("altair"), date_state: "unknown", taken_on: undefined, read_at: SEED_TIME } as Params));
    t.is("of the day, and first read then", behind([], []), [["lms:910000000061", 0], ["lms:910000000060", 1]]);
    t.yes("he judges an answer of last week", act("judge_item", { ...core("d-old"), ...check, attempt_item: answerOf(SITTINGS.altair, 6), verdict: "done", solved_again: true })); t.is("its test too", behind(["d-old"], []), [["lms:910000000061", 0], [SITTINGS.altair, 0], ["lms:910000000060", 1]]);
    t.no("a text that names the unmarked one", "score_not_marked", nameFor("study_report", "altair"), say("s", "study_report", "altair", { sittings: [sittingOf("lms:910000000060")] })); t.no("a text that names the guess", "text_not_proven", nameFor("study_report", "altair"), say("s", "study_report", "altair", { decisions: [D("d-guess")] }));
  },
  "R54 a week rests on its records, and what changes behind them stops it": (t) => {
    openAll(t, "daily_record", "cism");
    const names = Object.keys(P) as Pupil[], days = ["2026-12-14", "2026-12-16", "2026-12-21", "2026-12-23", "2026-12-28", "2027-01-04", "2027-01-06"], n = 40, each = 300;
    const all = Array.from({ length: each }, (_, i) => nextOf(`w${i}`, names[i % 6]!)); for (let i = 0; i < each; i += 40) t.yes(`decisions ${i}`, ...all.slice(i, i + 40));
    const tests = Array.from({ length: n }, (_, i) => i).filter((i) => i % 4 === 0), testOf = (i: number): string => `lms:9200000000${String(i).padStart(2, "0")}`;
    t.yes("tests", ...tests.map((i) => act("read_sitting", { this: sittingOf(testOf(i)), ...fromLms, student: st(names[i % 6]!) })));
    const uses = (i: number): unknown[] => [...Array.from({ length: each }, (_, k) => k).filter((k) => k % n === i).map((k) => ({ type: "lesson_decision", key: `d-w${k}`, revision: "" })), ...(tests.includes(i) ? [{ type: "sitting", key: testOf(i), revision: t.revision("sitting", testOf(i)) }] : [])];
    const records = Array.from({ length: n }, (_, i) => [say(`r${i}`, "daily_record", names[i % 6]!, { day: days[Math.floor(i / 6)], uses: uses(i) }), ...done(`r${i}`)]);
    for (let i = 0; i < n; i += 10) t.yes(`records ${i}`, ...records.slice(i, i + 10).flat());
    const rests = Array.from({ length: n }, (_, i) => ({ type: "effect", key: `e-r${i}`, revision: t.revision("effect", `e-r${i}`) }));
    const content = JSON.stringify({ fields: Array.from({ length: 20 }, () => "w".repeat(1800)) }), subject = `teacher:${TEACHER}`;
    const week = (tag: string, more: Params = {}): StoreAction => clean(say(tag, "cism", "vega", { subject, student: undefined, content, uses: rests, ...more }));
    t.yes("20 fields of 1,800 bytes on 40 records with 300 decisions", week("week")); t.ask("nothing changed", "sql_changed_uses", { effect: eff("week") }, 0);
    t.yes("its turn", step("week", "take_turn")); t.yes("one of the 300 is corrected", nextOf("fix", names[299 % 6]!, { supersedes: D("d-w299"), correction: "new_fact" }));
    t.ask("one changed", "sql_changed_uses", { effect: eff("week") }, 1); t.no("it does not go out", "decision_changed", step("week", "begin_effect", { digest, base: "", plan_dir: "/invented/plan" })); t.yes("it ends", step("week", "refuse_effect", { reason: "decision_changed" }));
    t.ask("before the press the same", "sql_unproven_behind", { uses: rests }, 1); t.no("so it is not approved", "text_not_proven", week("week2")); t.yes("without that record", week("week3", { uses: rests.filter((r) => r.key !== `e-r${299 % n}`) }));
    t.yes("a test behind another is marked anew", act("mark_sitting", { this: sittingOf(testOf(4)), items_wrong: 0 })); t.ask("counted as well", "sql_changed_uses", { effect: eff("week3") }, 1);
    t.yes("he lets it be", step("week3", "cancel_effect")); t.yes("40,000 bytes", week("most", { content: "x".repeat(40000), uses: [] })); t.no("and not one more", "invalid_parameter", week("more", { content: "x".repeat(40001), uses: [], day: NEXT_LESSON }));
  },
  "R67 a text as long as the page takes it, in Korean, and not one letter more": (t) => {
    const long = (bytes: number, more = 0): string => "가".repeat(Math.floor(bytes / 3) + more), why = (key: string, concept: string): StoreAction => act("record_stuck_point", { ...good["record_stuck_point"]!.parameters, this: ref("stuck_point", key), concept });
    t.yes("600 letters", why("k-long", long(BYTES.say))); t.is("whole", String(t.prop("stuck_point", "k-long", "concept")).length, 600); t.no("601", "invalid_parameter", why("k-longer", long(BYTES.say, 1)));
    const record = good["write_record"]!.parameters!, field = long(BYTES.field);
    t.yes("a record with three full fields", act("write_record", { ...record, progress: field, homework: field, lesson_memo: field, absent_reason: long(BYTES.say) })); t.no("one letter more", "invalid_parameter", act("write_record", { ...record, progress: long(BYTES.field, 1) }));
  },
  "R25 the fields of a record that are his, and the notices its memo tells, stand until a later word says others": (t) => {
    const record = good["write_record"]!.parameters!, key = recordKey(P.vega.key, TODAY), own = (): unknown => t.prop("lesson_record", key, "own_fields");
    t.yes("two of the six", act("write_record", { ...record, own_fields: ["progress", "daily_test"], told_notices: "{}" })); t.is("as written", own(), ["progress", "daily_test"]);
    t.yes("a word that says nothing of them", act("write_record", { ...record, progress: "Step 2" })); t.is("they stand", [own(), t.prop("lesson_record", key, "told_notices")], [["progress", "daily_test"], "{}"]);
    t.yes("none", act("write_record", { ...record, own_fields: [] })); t.is("none is his", own(), []);
    t.no("no other field", "invalid_parameter", act("write_record", { ...record, own_fields: ["absent_reason"] }));
  },
  "R55 R56 his word on what came of a decision, with who said it and when": (t) => {
    const due = (): boolean => pick(t.rows("sql_decisions_due", { today: "2027-03-01" }), "key").includes(OLD_DONE), tap = who(`${TODAY}T09:00:00Z`, "phone");
    t.is("it is due", due(), true);
    const first = t.yes("not held", act("record_outcome", { decision: D(OLD_DONE), verdict: "not_held", evidence: [], excused: false, ...tap })); t.is("no more", due(), false);
    t.is("who, where and when he tapped", ["device", "tapped_at"].map((n) => t.prop("outcome", first, n)), ["phone", `${TODAY}T09:00:00Z`]); t.is("not when it was kept", t.prop("outcome", first, "judged_at"), t.now);
    const week = (): unknown[] => pick(t.rows("sql_week", { from_on: "2026-01-01", until_on: "2027-12-31" }).filter((r) => r["key"] === OLD_DONE), "verdict", "outcome"); t.is("the weekly list names it", week(), [["not_held", first]]);
    t.no("a second word", "judged_already", act("record_outcome", { decision: D(OLD_DONE), verdict: "held", evidence: [], excused: false, ...tap }));
    const second = t.yes("with the first named", act("record_outcome", { decision: D(OLD_DONE), verdict: "held", evidence: [], excused: false, supersedes: ref("outcome", first), correction: "typo", ...tap })); t.is("the newer stands", week(), [["held", second]]);
    t.yes("a stuck point from the phone", act("record_stuck_point", { ...good["record_stuck_point"]!.parameters, ...tap })); t.is("the same", ["device", "tapped_at"].map((n) => t.prop("stuck_point", "k-try", n)), ["phone", `${TODAY}T09:00:00Z`]);
    t.no("a stuck point of nobody", "invalid_parameter", clean(act("record_stuck_point", { ...good["record_stuck_point"]!.parameters, this: ref("stuck_point", "k-2"), teacher: undefined })));
  },
  "R59 what was left half done is forgotten on no day": (t) => {
    openAll(t, "study_report", "alimtalk", "daily_record");
    const y = "2027-01-06", half = (): unknown[] => pick(t.rows("sql_unfinished", { students: students("vega", "deneb"), since: "2027-01-01" }), "what", "object"), book = studentBookKey(P.deneb.key, "ZZ02"), rec = recordKey(P.vega.key, y);
    const leave = (what: string, object: string, in_force: boolean, p: Pupil): StoreAction => act("leave_out", { this: ref("left_out", `${what}|${object}`), what, object, student: st(p), on_day: TODAY, in_force, ...WHO });
    t.is("a finished book", half(), [["hand_in", book]]);
    t.yes("a record on the LMS", recordOf("vega", y), settled("vega", y)); t.is("no report", half(), [["report", rec], ["hand_in", book]]);
    t.yes("its report", say("s", "study_report", "vega", { day: y }), ...done("s")); t.is("no message", half(), [["message", rec], ["hand_in", book]]);
    t.yes("he leaves it out", leave("message", rec, false, "vega"), leave("message", rec, true, "vega")); t.is("not named", half(), [["hand_in", book]]);
    t.yes("he takes that back", leave("message", rec, false, "vega")); t.is("named again", half(), [["message", rec], ["hand_in", book]]);
    t.yes("sent", say("m", "alimtalk", "vega", { day: y }), ...done("m")); t.is("not named", half(), [["hand_in", book]]);
    t.yes("handed in", act("accept_gaps", { this: ref("book_report", book), gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: ref("book_report", book), submitted_on: TODAY })); t.is("nothing is left", half(), []);
    t.is("nor what lay before his first day", t.rows("sql_unfinished", { students: students("vega"), since: "2027-01-10" }).length, 0);
  },
  "R35 R62 what follows from a confirmed record is one batch, and a notice ends when it was told": (t) => {
    openAll(t, "daily_record");
    const notice = (k: string, more: Params = {}): StoreAction => act("open_reminder", { reminder: ref("reminder", k), student: st("vega"), text: "Bring the second book", due: TODAY, kind: "parent_notice", ...more }), due = (): unknown[] => pick(t.rows("sql_reminders_due", { students: students("vega"), day: TODAY }), "key", "student");
    t.yes("two notices, one of the class, one without a day", notice("n-a"), notice("n-b"), clean(notice("n-c", { student: undefined })), clean(notice("n-d", { due: undefined, kind: "follow_up" }))); t.is("what is due", due(), [["n-a", P.vega.key], ["n-b", P.vega.key], ["n-c", ""]]);
    t.yes("a record that tells the first", recordOf("vega", TODAY), say("d", "daily_record", "vega", { uses: [{ type: "reminder", key: "n-a", revision: t.revision("reminder", "n-a") }] }), ...out("d")); t.ask("nothing changed", "sql_changed_uses", { effect: eff("d") }, 0);
    t.no("one of them cannot be, so none is", "this_missing", step("d", "confirm_effect", { readback: "{}" }), settled("mira", TODAY)); t.is("still on its way", t.prop("effect", "e-d", "state"), "sending");
    t.yes("read back, settled, told", step("d", "confirm_effect", { readback: "{}" }), settled("vega", TODAY), act("tell_notice", { this: ref("reminder", "n-a"), effect: eff("d"), updated_at: SEED_TIME })); t.is("the other stays", due(), [["n-b", P.vega.key], ["n-c", ""]]);
    t.ask("a notice that was closed meanwhile counts", "sql_unproven_behind", { uses: [] }, 0); t.yes("a next record on the second", say("e", "daily_record", "vega", { day: NEXT_LESSON, uses: [{ type: "reminder", key: "n-b", revision: t.revision("reminder", "n-b") }] }), step("e", "take_turn"), act("close_reminder", { reminder: ref("reminder", "n-b") })); t.ask("one changed", "sql_changed_uses", { effect: eff("e") }, 1);
    t.is("what a talk finds", t.rows("sql_talk_facts", { student: P.vega.key, since: TODAY }).filter((r) => ["left", "promise", "lesson"].includes(String(r["what"]))).map((r) => [r["what"], r["key"], r["day"]]), [["left", "n-d", ""], ["lesson", recordKey(P.vega.key, TODAY), TODAY]]);
  },
  "K24 class notice bounds, mending, and readback isolation": (t) => {
    openAll(t, "daily_record");
    const dueOn = (day: string): unknown[] => pick(t.rows("sql_reminders_due", { students: students("vega"), day }), "key", "text");
    t.yes("class notices: one with until_on, one default 14 days",
      act("open_reminder", { reminder: ref("reminder", "n-cls-1"), text: "Holiday closed", due: TODAY, kind: "parent_notice" }),
      act("edit_reminder", { this: ref("reminder", "n-cls-1"), until_on: "2027-01-16", updated_at: SEED_TIME }),
      act("open_reminder", { reminder: ref("reminder", "n-cls-2"), text: "Exam soon", due: TODAY, kind: "parent_notice" }));
    t.is("before due", dueOn("2027-01-10"), []);
    t.is("on due", dueOn(TODAY), [["n-cls-1", "Holiday closed"], ["n-cls-2", "Exam soon"]]);
    t.is("on until_on", dueOn("2027-01-16"), [["n-cls-1", "Holiday closed"], ["n-cls-2", "Exam soon"]]);
    t.is("after until_on, within 14d", dueOn("2027-01-17"), [["n-cls-2", "Exam soon"]]);
    t.is("on 14th day", dueOn("2027-01-25"), [["n-cls-2", "Exam soon"]]);
    t.is("after 14th day", dueOn("2027-01-26"), []);
    t.is("class reminders list", pick(t.rows("sql_class_reminders", {}), "key", "until_on"), [["n-cls-1", "2027-01-16"], ["n-cls-2", ""]]);
    t.yes("mend text", act("edit_reminder", { this: ref("reminder", "n-cls-1"), text: "Holiday updated", updated_at: SEED_TIME }));
    t.is("mended text", dueOn(TODAY), [["n-cls-1", "Holiday updated"], ["n-cls-2", "Exam soon"]]);
    t.no("until_before_due refused", "until_before_due", act("edit_reminder", { this: ref("reminder", "n-cls-1"), due: "2027-01-20", until_on: "2027-01-15", updated_at: SEED_TIME }));
    t.yes("vega saves a record naming class notice", recordOf("vega", TODAY), say("cls", "daily_record", "vega", { uses: [{ type: "reminder", key: "n-cls-1", revision: t.revision("reminder", "n-cls-1") }] }), ...out("cls"), step("cls", "confirm_effect", { readback: "{}" }), settled("vega", TODAY));
    t.no("tell_notice never closes class notice", "notice_not_told", act("tell_notice", { this: ref("reminder", "n-cls-1"), effect: eff("cls"), updated_at: SEED_TIME }));
    t.is("sql_records_past finds vega saved record", pick(t.rows("sql_records_past", { student: P.vega.key, before_day: NEXT_LESSON }), "lesson_on"), [TODAY]);
  },
  "R57 R63 R66 what a press or a reading names comes before it in the same batch": (t) => {
    const s = "lms:910000000070", its = ref("item", "9000000050001"), type = ref("item_type", "900000003050");
    const answers = [act("read_answer", { ...answer(s, 1, "vega", { section: ref("book_unit", "ZZ01|11|1") }).parameters, points: "4.5" }), act("read_answer", { ...answer(s, 2, "vega", unmarked).parameters })], read = act("read_sitting", { this: sittingOf(s), ...fromLms, items_wrong: 1, grading: "ungraded", section: ref("book_unit", "ZZ01|11|1"), lms_paper_no: "940000000011" });
    t.yes("a test with an answer nobody can name", read, ...answers); t.no("a second reading", "exists_already", read); t.is("the section he called done stays", t.prop("section_state", SECTION.vega, "state"), "done");
    t.is("its answers are open work", pick(t.board("item", "vega").filter((r) => String(r["key"]).startsWith(s)), "n", "state", "text"), [[1, "open", ""], [2, "ungraded", ""]]);
    t.is("a clinic can be made from it", pick(t.rows("sql_clinic_sources", { student: P.vega.key }).filter((r) => r["sitting"] === s), "number", "item", "section"), [[1, "", "ZZ01|11|1"]]);
    t.no("an item the store lacks", "items_unknown", clinicOf("x", "vega", [], { items: [its] })); t.yes("put before the choice", act("record_item_type", { this: type, label: "New" }), act("record_item", { this: its, label: "New", item_type: type, written: false }), clinicOf("x", "vega", [], { items: [its] }));
    const state = ref("section_state", `${P.rigel.key}|ZZ01|21|2`); t.yes("a section that was never opened", act("open_section", { this: state, student: st("rigel"), section: ref("book_unit", "ZZ01|21|2"), since_on: TODAY }), act("judge_section", { ...core("d-sec"), ...check, section_state: state, verdict: "checked_on_paper", since_on: TODAY }));
    t.no("no verdict passes through open_section", "invalid_parameter", act("open_section", { this: ref("section_state", "s-no-dec"), student: st("rigel"), section: ref("book_unit", "ZZ01|21|2"), since_on: TODAY, decision: D(OLD_DONE) }));
    t.yes("a daily test", act("register_paper", { ...good["register_paper"]!.parameters }), act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" })); t.is("it is on the LMS", pick(t.board("paper", "vega"), "key", "state", "kind"), [["c-try", "on_lms", "daily_test"], ["c-x", "chosen", "similar_items"]]);
    t.is("a unit whose other fields stay", ["title", "daily_basic"].map((n) => t.prop("book_unit", "ZZ01|11", n)), ["Prime factors", "940000000011"]);
    t.no("the LMS never answers for a test on paper", "not_from_lms", act("record_sitting", { this: sittingOf("own:t"), ...onPaper }), act("read_answer", { ...answer("own:t", 1, "vega").parameters }));
    t.no("no marks of nobody", "who_missing", clean(act("record_sitting", { this: sittingOf("own:u"), ...onPaper, teacher: undefined })));
  },
  "R45 work from before his time is marked so, until his first word on it": (t) => {
    const early = (): unknown[] => pick(t.board("section", "spica"), "early", "state"), judge = (tag: string, verdict: string, more: Params = {}): StoreAction => act("judge_section", { ...core(`d-${tag}`), ...check, ...section(SECTION.spica), verdict, since_on: "2027-01-10", ...more });
    t.is("open since before the first lesson", early(), [[1, "open"]]); t.yes("a slip", judge("1", "assumed")); t.is("his word", early(), [[0, "assumed"]]);
    t.yes("taken back", judge("2", "open", { supersedes: D("d-1"), correction: "typo" })); t.is("as before", early(), [[1, "open"]]); t.yes("a word that he means", judge("3", "open", { supersedes: D("d-2"), correction: "changed_mind" })); t.is("no more", early(), [[0, "open"]]);
    const S = ref("section_state", "s-old");
    t.yes("one that an old record calls open", act("open_section", { this: S, student: st("spica"), section: ref("book_unit", "ZZ01|12|1"), since_on: "2027-01-05" }), act("judge_section", { ...core(`${COPIED_DECISION}open`), ...check, copied_day: "2027-01-06", section_state: S, verdict: "open", since_on: "2027-01-05" }));
    t.is("that is no word of his", pick(t.board("section", "spica").filter((r) => r["key"] === "s-old"), "early", "copied"), [[1, 1]]);
  },
  "R68 a word out of an old record is no press of his, wherever it is read": (t) => {
    // Written on the evening of the installation (the clock of the story, and `tapped_at` too), about a lesson of the week before.
    const OLD = "2027-01-06", A = P.altair.key, S = SECTION.altair, ITEM = answerKey(SITTINGS.altair, 6), H = "h-old", late = { today: "2027-12-31" }, evening = `${TODAY}T10:00:00Z`;
    const old = (tag: string, more: Params = {}): Params => ({ ...core(`${COPIED_DECISION}${tag}`), ...check, device: "terminal", tapped_at: evening, copied_day: OLD, ...more }), k = (tag: string): string => `${COPIED_DECISION}${tag}`;
    const word = (its: Params, sitting: string, n: number, verdict = "checked_on_paper"): StoreAction => act("judge_item", { ...its, attempt_item: answerOf(sitting, n), verdict, solved_again: false });
    const week = (from_on: string, until_on: string): unknown[] => pick(t.rows("sql_week", { from_on, until_on }).filter((r) => r["student"] === A && r["kind"] !== "set_homework"), "key", "copied", "decided_at"), told = (day: string): unknown[] => pick(t.rows("sql_day_told", { student: A, day }).filter((r) => r["what"] !== "daily_test"), "what", "key", "copied");
    t.no("the key without the day", "copied_unclear", word({ ...old("x"), copied_day: undefined }, SITTINGS.altair, 6)); t.no("the day without the key", "copied_unclear", word({ ...old("x"), this: D("d-x") }, SITTINGS.altair, 6));
    t.no("no text is approved by an old record", "copied_unclear", nameFor("study_report", "altair"), say("o", "study_report", "altair", { this: D(k("o")) }));
    t.is("open before", pick(t.board("item", "altair"), "key", "copied"), [[ITEM, 0]]);
    t.yes("an item, its section and a homework out of old records", word(old("i"), SITTINGS.altair, 6), act("judge_section", { ...old("s"), ...section(S), verdict: "done", since_on: "2027-01-05" }),
      act("set_homework", { ...good["set_homework"]!.parameters, ...old("h"), homework: ref("homework", H), given_on: OLD, due_on: TODAY }));
    t.is("what is finished stays off the board", t.board("item", "altair"), []); t.is("and where a word of it is shown, it says so", [...pick(t.board("section", "altair"), "key", "copied"), ...pick(t.board("homework", "altair").filter((r) => r["key"] === H), "key", "copied")], [[S, 1], [H, 1]]);
    t.is("he is never asked whether it held", pick(t.rows("sql_decisions_due", late), "key").filter((x) => String(x).startsWith(COPIED_DECISION)), []);
    t.is("nothing was decided on that evening", [week(TODAY, "2027-01-17"), told(TODAY)], [[], []]);
    t.is("it stands at the day of the old record", [week(OLD, OLD), told(OLD)], [[[k("i"), 1, OLD], [k("s"), 1, OLD]], [["homework", HOMEWORK.altair, 0], ["homework", H, 1], ["item", ITEM, 1], ["verdict", S, 1]]]);
    const between = (from: string, until: string): unknown[] => pick(t.rows("sql_decisions_of_day", { student: A, from_at: `${from}T00:00:00Z`, until_at: `${until}T23:59:59Z` }), "key").filter((x) => String(x).startsWith(COPIED_DECISION));
    t.is("no text finds it among what he decided", between("2026-01-01", "2027-12-31"), []); t.ask("and it proves nothing", "sql_unproven_decisions", { list: [D(k("i")), D(k("s"))] }, 2);
    t.no("so a text that names it is refused", "text_not_proven", nameFor("study_report", "altair"), say("p", "study_report", "altair", { decisions: [D(k("i"))] }));
    t.is("no section that he called done", t.rows("sql_tries_after_done", { student: A }), []); t.is("a clinic sees whose word closed the item", pick(t.rows("sql_clinic_sources", { student: A }), "answer", "state", "copied"), [[ITEM, "checked_on_paper", 1]]);
    t.is("and so do the answers of the test", pick(t.rows("sql_answers_of_sitting", { sitting: SITTINGS.altair }), "number", "state", "copied"), [[6, "checked_on_paper", 1]]);
    t.yes("he checks that homework", checkOf(H, "q-old", 100)); t.is("its amount was no choice of his", pick(t.rows("sql_homework_past", { student: A }), "key", "copied"), [[H, 1]]);
    t.yes("his own word on the item", word({ ...core("d-own"), ...check, tapped_at: evening, supersedes: D(k("i")), correction: "new_fact" }, SITTINGS.altair, 6)); t.is("is a press", [week(TODAY, "2027-01-17").length, told(TODAY)], [1, [["item", ITEM, 0]]]);
    t.ask("and proven", "sql_unproven_decisions", { list: [D("d-own")] }, 0);
  },
  "R68 a homework of his where only a copied one stands is asked like any other, and old records are taken whatever stands": (t) => {
    const DAY_OF = "2027-01-12", copy = (tag: string): StoreAction => homeworkOf(tag, "vega", { this: D(`${COPIED_DECISION}${tag}`), copied_day: "2027-01-06", given_on: DAY_OF });
    const own = (tag: string, more: Params = {}): StoreAction => homeworkOf(tag, "vega", { given_on: DAY_OF, ...more }), instead = (tag: string): Params => ({ supersedes: D(`${COPIED_DECISION}${tag}`), correction: "new_fact" });
    t.yes("two old records of one day", copy("c1"), copy("c2"));
    t.no("he is asked first", "homework_given_already", own("mine"));
    t.yes("he names one of them", own("mine", instead("c1")));
    t.no("his own is one a day", "homework_given_already", own("more"));
    t.no("also beside the other old one", "homework_given_already", own("more", instead("c2")));
    t.yes("an old record is taken beside his too", copy("c3"));
  },
  "R68 an old record is no case of a rule": (t) => {
    const r = "homework_amount", its = ref("proposing_rule", r), by: Params = { proposal_by: "code", proposal: "{}", proposal_version: "1", rule: its, agrees: false, blind: true };
    const fails = (what: string, cases: number): void => { t.ask(what, "sql_rule_failing", { rule: its }, 0); t.is(`${what}, cases`, pick(t.rows("sql_rules", {}).filter((x) => x["key"] === r), "cases"), [cases]); };
    t.yes("a rule", act("register_rule", { this: its, by: "code", version: "1" }));
    t.yes("two old ones that name it", ...["1", "2"].map((n) => nextOf(`copy-${n}`, "vega", { ...by, copied_day: "2027-01-06" }))); fails("no case", 0);
    t.yes("two presses", ...["1", "2"].map((n) => nextOf(`own-${n}`, "vega", by))); fails("two cases", 2);
  },
  "R48 R68 a written answer that an old record calls finished waits for his mark, and its test has no score": (t) => {
    const s = "own:old", ws = sittingOf(s), sec = "ZZ01|21|2", total = (n: number): StoreAction => act("mark_sitting", { this: ws, items_wrong: n }), its = { section: ref("book_unit", sec) }, state = ref("section_state", sectionStateKey(P.vega.key, sec));
    const word = (n: number, verdict = "checked_on_paper"): StoreAction => act("judge_item", { ...core(`${COPIED_DECISION}${n}`), ...check, copied_day: "2027-01-06", attempt_item: answerOf(s, n), verdict, solved_again: false });
    const waits = (): unknown[] => pick(t.board("item", "vega").filter((r) => r["key"] !== answerKey(SITTINGS.vega_after, 2)), "n", "state", "copied"), score = (): unknown[] => pick(t.rows("sql_talk_facts", { student: P.vega.key, since: TODAY }).filter((r) => r["key"] === s), "text");
    t.yes("one wrong, two that nobody marked", act("record_sitting", { this: ws, ...onPaper, grading: "ungraded", ...its }), answer(s, 1, "vega", its), answer(s, 2, "vega", { ...unmarked, ...its }), answer(s, 3, "vega", { ...unmarked, ...its }), act("open_section", { this: state, student: st("vega"), section: its.section, since_on: TODAY }));
    t.yes("an old record says that all are finished", word(1), word(2), word(3, "waived")); t.is("the wrong one is, the others are not marked by it", [1, 2, 3].map((n) => t.prop("attempt_item", answerKey(s, n), "grading")), ["graded", "ungraded", "ungraded"]);
    t.is("they wait on the board", waits(), [[2, "ungraded", 1], [3, "ungraded", 1]]); t.ask("nothing is left open", "sql_open_in_section", { student: st("vega"), section: its.section }, 0); t.ask("but two are not marked", "sql_ungraded_in_section", { student: st("vega"), section: its.section }, 2);
    t.no("the test is not graded", "answers_unmarked", total(1)); t.ask("it waits", "sql_ungraded_sittings", { list: [ws] }, 1); t.is("no score is told", score(), ["Test: ungraded"]); t.no("not in a text", "score_not_marked", nameFor("study_report", "vega"), say("s", "study_report", "vega", { sittings: [ws] }));
    t.no("nor is the section done", "answers_unmarked", act("judge_section", { ...core("d-done"), ...check, section_state: state, verdict: "done", since_on: TODAY }));
    t.no("and nothing unmarked comes into a graded test", "marked_already", answer(SITTINGS.altair, 9, "altair", unmarked));
    t.yes("he marks both", mark(s, 2, "m-o.2", "right"), mark(s, 3, "m-o.3", "wrong"), total(2)); t.is("now it is graded", [t.prop("sitting", s, "grading"), score()], ["graded", ["Test: 8/10"]]); t.is("the wrong one is open work, and by his mark", waits(), [[3, "open", 0]]);
    t.is("what the old record said of its own day stays its word", pick(t.rows("sql_day_told", { student: P.vega.key, day: "2027-01-06" }).filter((r) => r["what"] === "item"), "n", "copied"), [["1", 1], ["2", 1], ["3", 1]]);
  },
  "the days ahead, with what is said of one pupil before what is said for all": (t) => {
    const ahead = (today: string, p: Pupil = "altair"): unknown => t.rows("sql_days_ahead", { student: P[p].key, today });
    const calendar = (key: string, day: string, kind: string, more: Params = {}): StoreAction => act("set_calendar_day", { this: ref("calendar_day", key), day, kind, label: kind, ...more });
    t.is("four weeks", ahead(TODAY), weekdaysAfter(TODAY, [1, 3], ["2027-01-13"])); t.is("over the end of a year", ahead("2027-12-20"), weekdaysAfter("2027-12-20", [1, 3], [])); t.is("over a leap day", ahead("2028-02-15"), weekdaysAfter("2028-02-15", [1, 3], [])); t.is("over a year without one", ahead("2100-02-15"), weekdaysAfter("2100-02-15", [1, 3], []));
    t.no("closed", "due_on_closed_day", homeworkOf("c", "altair", { due_on: "2027-01-13" }));
    t.yes("as usual for one", calendar("2027-01-13|altair", "2027-01-13", "as_usual", { student: st("altair") })); t.is("a lesson for this one", ahead(TODAY), weekdaysAfter(TODAY, [1, 3], [])); t.is("not for another", ahead(TODAY, "mira"), weekdaysAfter(TODAY, [1, 3], ["2027-01-13"])); t.yes("homework until then", homeworkOf("c", "altair", { due_on: "2027-01-13" }));
    t.yes("closed for one, extra for one", calendar("2027-01-18|altair", "2027-01-18", "closed", { student: st("altair") }), calendar("2027-01-22|altair", "2027-01-22", "extra_lesson", { student: st("altair") }));
    t.is("both", (ahead(TODAY) as Row[]).slice(0, 5).map((r) => [r["day"], r["what"]]), [["2027-01-13", "lesson"], ["2027-01-18", "closed"], ["2027-01-20", "lesson"], ["2027-01-22", "lesson"], ["2027-01-25", "lesson"]]);
    t.yes("open for all again", calendar("2027-01-13|all", "2027-01-13", "as_usual")); t.is("for the other too", ahead(TODAY, "mira"), weekdaysAfter(TODAY, [1, 3], []));
  },
  "who comes next: the first day from today on, by the class and the calendar; a day closed for all is no lesson for its weekday": (t) => {
    const calendar = (key: string, day: string, kind: string, more: Params = {}): StoreAction => act("set_calendar_day", { this: ref("calendar_day", key), day, kind, label: kind, ...more });
    const next = (today: string): Record<string, unknown> => Object.fromEntries(t.rows("sql_next_lessons", { today }).map((r) => [String(r["name"]).split(" ")[0], r["day"]])), sits = (day: string, weekday: string): unknown[] => pick(t.rows("sql_lesson_part", { today: day, weekday }), "student");
    const all = (day: string): Record<string, string> => ({ ...Object.fromEntries(t.rows("sql_lesson_part", { today: TODAY, weekday: "mon" }).filter((r) => r["state"] === "here").map((r) => [String(r["name"]).split(" ")[0]!, day])), /* begins a week later */ Spica: "2027-01-18" });
    t.is("today is one of them", next(TODAY), all(TODAY)); t.is("on the Sunday before it is the Monday", next("2027-01-10"), all(TODAY));
    t.is("the closed Wednesday is left out", next("2027-01-12"), all("2027-01-18")); t.is("and nobody sits there on it", sits("2027-01-13", "wed"), []);
    t.is("with the part, the class and the name", pick(t.rows("sql_next_lessons", { today: "2027-01-10" }).filter((r) => r["student"] === P.vega.key), "name", "part", "class_label", "day"), [["Vega 베가", 1, "Part 1", TODAY]]);
    t.yes("one comes all the same, another on a Friday", calendar("2027-01-13|altair", "2027-01-13", "as_usual", { student: st("altair") }), calendar("2027-01-15|mira", "2027-01-15", "extra_lesson", { student: st("mira") }), calendar("2027-01-18|vega", "2027-01-18", "closed", { student: st("vega") }));
    t.is("each has a day of his own", next("2027-01-12"), { ...all("2027-01-18"), Altair: "2027-01-13", Mira: "2027-01-15", Vega: "2027-01-20" }); t.is("and that one sits there", sits("2027-01-13", "wed"), [P.altair.key]);
  },
  "the reasons he gave for days of the class come back as keys, the newest first": (t) => {
    const calendar = (day: string, kind: string, label: string, more: Params = {}): StoreAction => act("set_calendar_day", { this: ref("calendar_day", `${day}|${more["student"] ? "vega" : "all"}`), day, kind, label, ...more });
    const had = t.rows("sql_day_reasons", {}).length;
    t.yes("four days", calendar("2027-02-01", "closed", "방학"), calendar("2027-02-02", "closed", "방학"), calendar("2027-02-09", "exam", "2월 월말평가"), calendar("2027-02-10", "closed", "for one alone", { student: st("vega") }));
    t.is("each reason once, none of one pupil", pick(t.rows("sql_day_reasons", {}), "kind", "label").slice(0, 2), [["exam", "2월 월말평가"], ["closed", "방학"]]); t.is("two more", t.rows("sql_day_reasons", {}).length, had + 2);
    t.is("and the days of a class", pick(t.rows("sql_next_lessons", { today: TODAY }).filter((r) => r["student"] === P.vega.key), "weekdays", "until_on"), [["mon wed", ""]]);
  },
  "a record that is not on the LMS stays in sight, whoever comes today": (t) => {
    const open = (since: string): unknown[] => pick(t.rows("sql_records_open", { since, today: TODAY }), "student", "name", "day"), before = open("2026-01-01").length;
    const write = (day: string): StoreAction => act("write_record", { this: ref("lesson_record", `${P.vega.key}|${day}`), student: st("vega"), lesson_on: day, progress: "Step 1", version: 1, written_at: `${TODAY}T08:00:00Z` });
    t.yes("two written", write("2027-01-04"), write("2027-01-08"));
    t.is("both", open("2026-01-01").length, before + 2); t.is("since a day", open("2027-01-08").filter((r) => (r as unknown[])[0] === P.vega.key), [[P.vega.key, "Vega 베가", "2027-01-08"]]);
    t.yes("one is there now", act("settle_record", { this: ref("lesson_record", `${P.vega.key}|2027-01-08`), state: "on_lms" })); t.is("it is gone", open("2027-01-08").filter((r) => (r as unknown[])[0] === P.vega.key), []);
  },
  "k2 a day of the lesson is the day in Seoul, wherever a time of the store is compared with one": (t) => {
    // Half past midnight of the lesson day in Seoul is still the day before by the clock of the store.
    const early = "2027-01-10T15:30:00Z", A = P.altair.key, his = { tapped_at: early };
    t.from(early);
    t.yes("he is not here", act("check_homework", { ...excuse("altair", "q-k2").parameters, ...his }), act("judge_item", { ...core("d-k2"), ...check, ...his, attempt_item: answerOf(SITTINGS.altair, 6), verdict: "done", solved_again: true }),
      act("read_sitting", { this: sittingOf("lms:910000000081"), ...fromLms, student: st("altair"), date_state: "unknown", taken_on: undefined, read_at: early } as Params),
      act("keep_field_note", { this: ref("field_note", "n-k2"), student: st("altair"), kind: "talk", way: "typed", text: "Early", noted_at: early, unit: ref("book_unit", "ZZ01|21"), teacher: WHO["teacher"], device: "phone" }),
      act("keep_photo", { this: ref("photo", other), student: st("altair"), kind: "contents_page", edition: ref("book_edition", "ZZ01"), digest: other, file: "bb/b", taken_at: early, teacher: WHO["teacher"], device: "phone" }));
    t.is("excused today, so he can still take it back", pick(t.board("homework", "altair"), "key", "state"), [[HOMEWORK.altair, "excused"]]);
    const told = (day: string): unknown[] => pick(t.rows("sql_day_told", { student: A, day }), "what", "state");
    t.is("the check, the item and the test belong to that day", told(TODAY), [["check", "excused"], ["daily_test", "no_day"], ["item", "done"]]); t.is("and not to the one before", told("2027-01-10"), []);
    t.is("a note and a contents page, with where they belong", [...pick(t.board("note", "altair"), "about", "day"), ...pick(t.rows("sql_unread", {}).filter((r) => r["key"] === other), "student", "edition_key")], [["ZZ01|21", TODAY], ["", "ZZ01"]]);
    t.is("a contents page stays off the pupil board", t.board("photo", "altair"), []);
    t.yes("his marked sheet", act("keep_photo", { this: ref("photo", digest), student: st("altair"), kind: "marked_sheet", digest, file: "aa/a", taken_at: early, teacher: WHO["teacher"], device: "phone" }));
    t.is("shown on the pupil board for that day", pick(t.board("photo", "altair"), "day"), [TODAY]);
    t.is("the week", pick(t.rows("sql_week", { from_on: TODAY, until_on: TODAY }), "key"), ["d-k2"]); t.is("nothing of it the day before", t.rows("sql_week", { from_on: "2027-01-09", until_on: "2027-01-10" }).filter((r) => r["key"] === "d-k2"), []);
    t.is("a talk since that day finds the test", pick(t.rows("sql_talk_facts", { student: A, since: TODAY }).filter((r) => r["what"] === "result"), "key"), ["lms:910000000081"]);
    t.is("and the tests of the day", pick(t.rows("sql_tests_of_day", { student: A, day: TODAY }), "key", "day_known"), [["lms:910000000081", 0]]);
    t.is("an excused one says why and what it covered", t.rows("sql_homework_past", { student: A }).map((r) => [r["done_percent"], r["absent_reason"], (JSON.parse(String(r["units"])) as Row[]).map((u) => u["native_key"])]), [[-1, "ill", ["ZZ01|12|2"]]]);
  },
  "k2 the board says the days of a class and the open steps, and leaves a line of a talk without a day to the next talk": (t) => {
    const V = P.vega.key, open = (): unknown[] => pick(t.board("book", "vega"), "n"), step = (k: string, stepKind: string, done: boolean, on: string, at: string): StoreAction => act("keep_step", { this: ref("lesson_step", k), student: st("vega"), unit: ref("book_unit", "ZZ01|12"), step: stepKind, done, on_day: on, ...who(at) });
    t.is("the days of the class", pick(t.board("class", "vega"), "text"), ["mon wed"]);
    t.is("both are open at the unit of today", open(), [2]);
    t.yes("preview seen", step("s-k2-1", "preview", true, "2027-01-04", "2027-01-04T09:00:00Z")); t.is("one", open(), [1]);
    t.yes("not done, at an earlier lesson", step("s-k2-2", "blank_test", false, "2027-01-04", "2027-01-04T09:01:00Z")); t.is("open again", open(), [1]);
    t.yes("not done today", step("s-k2-3", "blank_test", false, TODAY, `${TODAY}T09:00:00Z`)); t.is("rests until the next lesson", open(), [0]);
    const remind = (k: string, more: Params): StoreAction => act("open_reminder", { reminder: ref("reminder", k), student: st("vega"), text: "Ask", ...more });
    t.yes("left over from a talk, and two with a day or for the parent", remind("n-k2-1", { kind: "follow_up", lesson_date: TODAY }), remind("n-k2-2", { kind: "follow_up", due: TODAY }), remind("n-k2-3", { kind: "parent_notice" }), remind("n-k2-4", { kind: "follow_up" }));
    t.is("the board", pick(t.board("reminder", "vega"), "key"), ["n-k2-3", "n-k2-4", "n-k2-2"]);
    t.is("the next talk has the one without a day", pick(t.rows("sql_talk_facts", { student: V, since: TODAY }).filter((r) => r["what"] === "left"), "key"), ["n-k2-1", "n-k2-4"]);
  },
  "R19 how each line of a homework is to be done is kept with it": (t) => {
    const parts = [{ line: 0, on: "book_unit", key: "ZZ01|21|1", how: "solve" }, { line: 0, on: "book_unit", key: "ZZ01|21|1", how: "correct" }, { line: 1, on: "sitting", key: SITTINGS.altair, how: "correct" }, { line: 2, on: "book_unit", key: "ZZ01|21", how: "preview_video" }];
    t.yes("four things on three lines", homeworkOf("how", "altair", { parts })); t.is("they stand as he gave them", (t.prop("homework", "h-how", "parts") as unknown as Row[]).map((x) => [x["line"], x["on"], x["key"], x["how"]]), parts.map((x) => [x.line, x.on, x.key, x.how]));
    t.yes("it came back without its last line", checkOf("h-how", "q-how", 67, { not_done: ["Linear equations 예습영상 업로드"] })); t.is("and the next one is told both", t.rows("sql_homework_past", { student: P.altair.key }).filter((r) => r["key"] === "h-how").map((r) => [JSON.parse(String(r["not_done"])), (JSON.parse(String(r["parts"])) as Row[]).length]), [[["Linear equations 예습영상 업로드"], 4]]);
    t.yes("a homework of sections alone says nothing of it", homeworkOf("plain", "vega")); t.is("nothing", t.prop("homework", "h-plain", "parts"), null);
    t.no("a way nobody knows", "invalid_parameter", homeworkOf("odd", "mira", { parts: [{ line: 0, on: "book_unit", key: "ZZ01|21|1", how: "copy" }] }));
    t.no("about a thing nobody knows", "invalid_parameter", homeworkOf("odd", "mira", { parts: [{ line: 0, on: "photo", key: "x", how: "solve" }] }));
  },
  "R19 an exam of the grade waits for a pupil until the marks are there": (t) => {
    const V = P.vega.key, waits = (): unknown[] => pick(t.rows("sql_exams_of_pupil", { student: V }), "key", "state", "item_count");
    t.is("not while he still chooses its items", waits(), []);
    t.yes("printed", act("move_paper", { this: exam, state: "printed" })); t.is("now it waits; nobody has settled its items", waits(), [[EXAM, "printed", 0]]);
    t.is("not for a pupil it does not name", t.rows("sql_exams_of_pupil", { student: P.deneb.key }), []);
    t.yes("one is left out", act("leave_out", { this: ref("left_out", `exam_marks|${EXAM}|${P.rigel.key}`), what: "exam_marks", object: `${EXAM}|${P.rigel.key}`, student: st("rigel"), on_day: TODAY, in_force: true, ...WHO })); t.is("and it waits for that one no longer", t.rows("sql_exams_of_pupil", { student: P.rigel.key }), []);
    t.yes("marks", act("record_sitting", { this: sittingOf("own:how"), ...onPaper, kind: "exam", paper: exam })); t.is("gone", waits(), []);
  },
  "k2 a second homework of a day is a correction of the first": (t) => {
    t.yes("one", homeworkOf("a", "vega"));
    t.no("a second", "homework_given_already", homeworkOf("b", "vega"));
    t.no("one that corrects another day", "homework_given_already", homeworkOf("b", "vega", { supersedes: D(HW_VEGA), correction: "typo" }));
    t.yes("one that corrects it", homeworkOf("b", "vega", { supersedes: D("d-a"), correction: "changed_mind" }));
    t.no("still one a day", "homework_given_already", homeworkOf("c", "vega"));
    t.yes("another day, and another pupil", homeworkOf("c", "vega", { given_on: "2027-01-12" }), homeworkOf("d", "altair"));
  },
  "k2 a day closed for all is no lesson, also as usual on a day without a class": (t) => {
    const friday = "2027-01-15", set = (key: string, more: Params): StoreAction => act("set_calendar_day", { this: ref("calendar_day", key), day: friday, label: "x", ...more });
    t.yes("closed for all, as usual for one", set(`${friday}|all`, { kind: "closed" }), set(`${friday}|altair`, { kind: "as_usual", student: st("altair") }));
    t.is("it stays closed", t.rows("sql_days_ahead", { student: P.altair.key, today: TODAY }).filter((r) => r["day"] === friday), [{ day: friday, what: "closed" }]);
    t.ask("the same to the other question", "sql_closed_on", { student: st("altair"), day: friday }, 1); t.no("so nothing is due then", "due_on_closed_day", homeworkOf("fri", "altair", { due_on: friday }));
    t.yes("as usual on a day of the class", set("2027-01-18|all", { day: "2027-01-18", kind: "closed" }), set("2027-01-18|altair", { day: "2027-01-18", kind: "as_usual", student: st("altair") }));
    t.ask("opens it", "sql_closed_on", { student: st("altair"), day: "2027-01-18" }, 0);
  },
  "k2 what a lesson day tells: the unit of a section, the number of a paper, how many were wrong, and only what a pupil was given": (t) => {
    openAll(t, "print");
    const told = (p: Pupil): Row[] => t.rows("sql_day_told", { student: P[p].key, day: TODAY });
    t.yes("a section, and the attendance", act("judge_section", { ...core("d-k2"), ...check, ...section(SECTION.spica), verdict: "done", since_on: TODAY }), recordOf("spica", TODAY, { attendance: "Y" }));
    t.is("its unit, and whose word", pick(told("spica"), "what", "title", "unit_title", "old"), [["attendance", "", "", ""], ["verdict", "Step 1", "Prime factors", "0"]]);
    t.yes("two daily tests", ...([["m1", "graded"], ["m2", "ungraded"]] as const).map(([k, grading]) => act("record_sitting", { this: sittingOf(`own:${k}`), ...onPaper, student: st("mira"), section: ref("book_unit", "ZZ01|11"), lms_paper_no: "940000000011", items_total: 4, items_wrong: 1, grading })));
    t.is("number and wrong ones, none while it waits", pick(told("mira"), "key", "paper_no", "wrong"), [["own:m1", "940000000011", "1"], ["own:m2", "940000000011", ""]]);
    const clinics = (): unknown[] => pick(told("vega").filter((r) => r["what"] === "clinic"), "key");
    t.yes("a clinic that is only chosen", clinicOf("g", "vega", [11, 14])); t.is("nobody has it", clinics(), []);
    t.yes("pressed for print", press("g", "print", "vega", { thing: "c-g", papers: [paperOf("g")] })); t.is("still nobody", clinics(), []);
    t.yes("out", ...done("g")); t.is("given", clinics(), ["c-g"]);
    t.yes("one chosen days before it is printed", clinicOf("y", "vega", [17], { made_on: "2027-01-08" }), press("y", "print", "vega", { thing: "c-y", papers: [paperOf("y")] }), ...done("y"));
    t.is("given on the day of the print", clinics(), ["c-g", "c-y"]); t.is("not on the day it was chosen", t.rows("sql_day_told", { student: P.vega.key, day: "2027-01-08" }).filter((r) => r["what"] === "clinic"), []);
    t.is("the items as text", pick(told("vega").filter((r) => r["key"] === "c-y" || r["what"] === "verdict" || r["what"] === "attendance"), "n"), ["1"]);
  },
  "k2 the reads of the next homework, the pad and the exam": (t) => {
    const V = P.vega.key, states = (): unknown[] => pick(t.rows("sql_section_states", { student: V, edition: "ZZ01" }), "section", "state", "items");
    t.is("each section in book order; the items by the newest test of it, unknown without one", states(), [["ZZ01|11|1", "done", "8"], ["ZZ01|11|2", "", "12"], ["ZZ01|12|1", "", "6"], ["ZZ01|12|2", "", "10"], ["ZZ01|21|1", "", "10"], ["ZZ01|21|2", "", ""]]);
    t.yes("a later test of one section, and a clinic of another", act("read_sitting", { this: sittingOf("lms:910000000082"), ...fromLms, kind: "section", section: ref("book_unit", "ZZ01|12|1"), read_at: `${TODAY}T09:00:00Z`, items_total: 9 }),
      act("record_sitting", { this: sittingOf("own:k2c"), ...onPaper, kind: "clinic", section: ref("book_unit", "ZZ01|21|2"), items_total: 3 }));
    t.is("the test counts, the clinic does not", states().slice(2, 3).concat(states().slice(5)), [["ZZ01|12|1", "", "9"], ["ZZ01|21|2", "", ""]]);
    openAll(t, "print", "drive");
    const pads = (): unknown[] => pick(t.rows("sql_papers_open", { students: students("vega") }), "key", "state", "first_no", "item_count", "sheet", "on_drive");
    t.yes("two clinics, one of them uploaded", clinicOf("h", "vega", [11, 14]), clinicOf("i", "vega", [17], { section: ref("book_unit", "ZZ01|11|1") }));
    t.is("chosen", pads(), [["c-h", "chosen", "", "2", "", 0], ["c-i", "chosen", "", "1", "", 0]]);
    t.is("its items and the day it was made", t.rows("sql_papers_open", { students: students("vega") }).map((r) => [(JSON.parse(String(r["items"])) as Row[]).map((x) => x["native_key"]), r["made_on"]]), [[[itemKey(11), itemKey(14)], TODAY], [[itemKey(17)], TODAY]]);
    t.yes("uploaded", press("u", "drive", "vega", { thing: "c-h", papers: [paperOf("h")] }), ...done("u"), act("move_paper", { this: paperOf("h"), first_no: 1 }));
    t.is("its sheet", pads().slice(0, 1), [["c-h", "chosen", "1", "2", "e-u", 1]]);
    t.yes("one sat the exam, one did not", act("record_sitting", { this: sittingOf("own:k2e"), ...onPaper, kind: "exam", paper: exam, items_total: 3, items_wrong: 1 }), answer("own:k2e", 2, "vega", { item: ref("item", itemKey(22)) }),
      act("leave_out", { this: ref("left_out", `exam_marks|${EXAM}|${P.rigel.key}`), what: "exam_marks", object: `${EXAM}|${P.rigel.key}`, student: st("rigel"), on_day: TODAY, in_force: true, ...WHO }));
    t.is("the pupils it names", pick(t.rows("sql_exam_pupils", { paper: EXAM }), "name", "sittings", "left_out"), [[P.mira.name, 0, 0], [P.rigel.name, 0, 1], [P.vega.name, 1, 0]]);
    t.is("the type in words", pick(t.rows("sql_exam_marks", { paper: EXAM }), "number", "type_label"), [[2, ITEM_TYPES[0].label]]);
    t.is("an answer with its item", pick(t.rows("sql_answers_of_sitting", { sitting: "own:k2e" }), "number", "item", "points"), [[2, itemKey(22), ""]]);
    t.yes("a test on paper with a number", act("record_sitting", { this: sittingOf("own:k2n"), ...onPaper, paper: paperOf("h"), lms_paper_no: "940000000077" }));
    t.is("where it was read and on which paper", pick(t.rows("sql_sittings_by_number", { student: V, lms_paper_no: "940000000077" }), "key", "source", "paper"), [["own:k2n", "paper", "c-h"]]);
  },
  "k2 the card: every book and pupil, the days of a class, the daily tests and the stuck points": (t) => {
    t.is("finished books too", pick(t.rows("sql_pupil_books", { student: P.deneb.key }), "edition", "title", "state", "sections", "done"), [["ZZ01", "Orrery 1-1", "in_use", 6, 0], ["ZZ02", "Lantern 1-1", "finished", 1, 0]]);
    t.is("a finished section counts", pick(t.rows("sql_pupil_books", { student: P.vega.key }), "edition", "sections", "done"), [["ZZ01", 6, 1]]);
    t.is("a course of the LMS", pick(t.rows("sql_editions_by_course", { courses: ["900000001002", "900000001999"] }), "edition", "title"), [["ZZ02", "Lantern 1-1"]]);
    t.is("all pupils", pick(t.rows("sql_students", {}), "name", "student_id"), Object.values(P).map((p) => [p.name, p.lms]).sort());
    t.is("the class of one", pick(t.rows("sql_enrollments", { student: P.vega.key }), "teacher", "part", "weekdays", "from_on", "until_on"), [[TEACHER, 1, "mon wed", P.vega.from, ""]]);
    const tests = (): unknown[] => pick(t.rows("sql_daily_tests", { student: P.vega.key, edition: "ZZ01" }), "what", "level", "number", "state");
    t.yes("a number at the unit, a paper, a result", act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" }), act("register_paper", { ...good["register_paper"]!.parameters }),
      act("record_sitting", { this: sittingOf("own:k2d"), ...onPaper, section: ref("book_unit", "ZZ01|11"), lms_paper_no: "940000000012" }));
    t.is("each", tests(), [["number", "advanced", "940000000012", ""], ["sitting", "advanced", "940000000012", "graded"], ["number", "basic", "940000000011", ""], ["paper", "basic", "940000000011", "on_lms"]]);
    t.yes("he wrote it", act("close_stuck_point", good["close_stuck_point"]!.parameters));
    t.is("closed ones stay", pick(t.rows("sql_stuck_points", { student: P.altair.key }), "key", "open", "ended_how", "ended_on"), [[STUCK, 0, "wrote_it", TODAY]]);
    openAll(t, "daily_record");
    t.yes("a record on a decision", nextOf("k2", "vega"), say("k2r", "daily_record", "vega", { uses: [{ type: "lesson_decision", key: "d-k2", revision: "" }] }), ...done("k2r"));
    t.is("behind it, by kind and choice", pick(t.rows("sql_decisions_told", { records: [recordKey(P.vega.key, TODAY)] }), "key", "kind", "choice"), [["d-k2", "choose_next", "one of them"]]);
  },
  "the reads that the jobs bring": (t) => {
    const keep = (k: string, isDone: boolean, at: string, stepKind = "preview"): StoreAction => act("keep_step", { this: ref("lesson_step", k), student: st("vega"), unit: ref("book_unit", "ZZ01|11"), step: stepKind, done: isDone, on_day: TODAY, ...who(at) });
    t.yes("steps, the later word kept first and under the smaller key", keep("s-1", false, `${TODAY}T10:00:00Z`), keep("s-2", true, `${TODAY}T09:00:00Z`), keep("s-3", true, `${TODAY}T09:30:00Z`, "blank_test"));
    t.is("the newest by the tap", pick(t.rows("sql_steps", { student: P.vega.key, edition: "ZZ01" }), "step", "done"), [["blank_test", 1], ["preview", 0]]); t.is("on that day", pick(t.rows("sql_day_told", { student: P.vega.key, day: TODAY }), "what", "text", "state"), [["step", "preview", "not_done"], ["step", "blank_test", "done"]]);
    t.is("first tries by unit", t.rows("sql_first_tries_by_unit", { students: students("vega", "deneb"), since: "2026-10-01" }).map((r) => [r["student"], r["unit"], r["items"], r["wrong"]]), [[P.vega.key, "ZZ01|11", 48, 13], [P.deneb.key, "ZZ01|12", 10, 0]]);
    t.is("tries since a done", t.rows("sql_tries_after_done", { student: P.vega.key }).map((r) => [r["section"], r["items"], r["wrong"]]), [["ZZ01|11|1", 8, 5]]);
    t.yes("a clinic of that section, marked", clinicOf("z", "vega", [11, 14, 17, 20], { section: ref("book_unit", "ZZ01|11|1") }), act("record_sitting", { this: sittingOf("own:z"), ...onPaper, kind: "clinic", paper: paperOf("z"), items_total: 4, items_wrong: 1 }), answer("own:z", 2, "vega"), act("move_paper", { this: paperOf("z"), state: "marked" }));
    t.is("counts as well", t.rows("sql_tries_after_done", { student: P.vega.key }).map((r) => [r["section"], r["items"], r["wrong"]]), [["ZZ01|11|1", 12, 6]]);
    t.yes("an exam of two pupils", act("record_sitting", { this: sittingOf("own:e1"), ...onPaper, kind: "exam", paper: exam, items_total: 3, items_wrong: 1 }), answer("own:e1", 2, "vega", { item: ref("item", itemKey(22)), unsolved: true }), act("record_sitting", { this: sittingOf("own:e2"), ...onPaper, kind: "exam", student: st("mira"), paper: exam, items_total: 3, items_wrong: 0 }));
    t.is("its marks", pick(t.rows("sql_exam_marks", { paper: EXAM }), "student", "number", "item", "unsolved"), [[P.vega.key, 2, itemKey(22), 1], [P.mira.key, 0, "", 0]]);
    openAll(t, "study_report"); t.yes("a report", say("l", "study_report", "vega", { recipient: "folder-1" }), ...done("l")); t.is("the last one of any", pick(t.rows("sql_last_effect", { kind: "study_report", subject: "" }), "key", "recipient"), [["e-l", "folder-1"]]); t.is("of another", t.rows("sql_last_effect", { kind: "study_report", subject: P.mira.key }), []);
    t.yes("attendance", recordOf("mira", TODAY, { attendance: "absent", absent_reason: "ill" })); t.is("with its reason", pick(t.rows("sql_day_told", { student: P.mira.key, day: TODAY }), "what", "text", "state"), [["attendance", "ill", "absent"]]);
    // A text needs what he calls a thing, never its key; and which daily test it was only where somebody knows it.
    t.yes("a daily test read from the LMS", act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }), ...[["b1", "940000000011"], ["b2", "940000000099"]].map(([k, no]) => act("record_sitting", { this: sittingOf(`own:${k}`), ...onPaper, kind: "daily_test", student: st("mira"), section: ref("book_unit", "ZZ01|11"), lms_paper_no: no, items_total: 4, items_wrong: 0 })));
    t.is("told by title, book and level", pick(t.rows("sql_day_told", { student: P.mira.key, day: TODAY }).filter((r) => r["what"] === "daily_test"), "key", "unit", "title", "book", "level"), [["own:b1", "ZZ01|11", "Prime factors", "Orrery 1-1", "basic"], ["own:b2", "ZZ01|11", "Prime factors", "Orrery 1-1", ""]]);
    t.is("a clinic of a section", pick(t.rows("sql_day_told", { student: P.vega.key, day: TODAY }).filter((r) => r["key"] === "own:z"), "title", "book", "level"), [["Step 1", "Orrery 1-1", ""]]);
  },
  "R42 the first word on an object corrects nothing, so no verdict is closed for good": (t) => {
    const s = "own:two", ws = sittingOf(s), word = (tag: string, n: number, more: Params = {}): StoreAction => act("judge_item", { ...core(`d-${tag}`), ...check, attempt_item: answerOf(s, n), verdict: "done", solved_again: true, ...more });
    t.yes("two wrong answers", act("record_sitting", { this: ws, ...onPaper, items_wrong: 2 }), answer(s, 1, "vega"), answer(s, 2, "vega"));
    t.yes("the first is done", word("one", 1));
    t.no("the first word on the second names none", "judged_already", word("two", 2, { supersedes: D("d-one"), correction: "typo" }));
    t.yes("it is said without", word("two-b", 2));
    t.yes("and the first can still be changed", word("one-b", 1, { verdict: "open", solved_again: false, supersedes: D("d-one"), correction: "changed_mind" }));
    t.yes("a mark on the first", mark(s, 1, "m-two.1", "right", { correction: "typo" }));
    t.no("a first mark on the second names none", "judged_already", mark(s, 2, "m-two.2", "right", { corrects: markOf("m-two.1"), correction: "typo" }));
  },
  // 23:30 UTC of the 10th is 08:30 in Seoul on the lesson day.
  "R42 what was said in the morning in Seoul counts for that day": (t) => {
    const morning = "2027-01-10T23:30:00Z", eve = "2027-01-10", ids = (rows: Row[], what: string): unknown[] => pick(rows.filter((r) => r["what"] === what), "key"), told = (p: Pupil, day: string): Row[] => t.rows("sql_day_told", { student: P[p].key, day });
    t.from(morning);
    t.yes("he is not here", act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-am"), state: "excused", absent_reason: "ill", blind: false, ...who(morning) }));
    t.is("the excused one stands on the board of its day", pick(t.board("homework", "vega"), "key", "state"), [[HOMEWORK.vega, "excused"]]);
    t.is("the check is told of that day, not of the one before", [ids(told("vega", TODAY), "check"), ids(told("vega", eve), "check")], [["q-am"], []]);
    t.yes("a word on an answer", act("judge_item", { ...good["judge_item"]!.parameters, ...core("d-am"), tapped_at: morning }));
    const item = answerKey(SITTINGS.altair, 6);
    t.is("the answer is told of that day", [ids(told("altair", TODAY), "item"), ids(told("altair", eve), "item")], [[item], []]);
    t.is("the week of that day holds the choice", [pick(t.rows("sql_week", { from_on: TODAY, until_on: TODAY }), "key"), pick(t.rows("sql_week", { from_on: eve, until_on: eve }), "key").includes("d-am")], [["d-am"], false]);
    t.yes("a note and a photo", act("keep_field_note", { ...good["keep_field_note"]!.parameters, noted_at: morning }), act("keep_photo", { ...good["keep_photo"]!.parameters, taken_at: morning }));
    t.is("both of that day", [pick(t.board("note", "vega").filter((r) => r["key"] === "n-try"), "day"), pick(t.board("photo", "vega"), "day")], [[TODAY], [TODAY]]);
  },
  // A test without a day stands at the day in Seoul of its first reading, also over the end of a month and a year.
  "R42 a test without a day is told of the day in Seoul on which it was read": (t) => {
    const tries: [string, string, string][] = [["2027-01-10T14:59:59Z", "2027-01-10", "2027-01-11"], ["2027-01-10T15:00:00Z", "2027-01-11", "2027-01-10"], ["2027-01-31T15:00:00Z", "2027-02-01", "2027-01-31"], ["2027-02-28T15:00:00Z", "2027-03-01", "2027-02-28"], ["2028-02-28T15:00:00Z", "2028-02-29", "2028-02-28"], ["2027-04-30T20:00:00Z", "2027-05-01", "2027-04-30"], ["2027-09-09T15:00:00Z", "2027-09-10", "2027-09-09"], ["2027-12-31T15:00:00Z", "2028-01-01", "2027-12-31"]];
    for (const [i, [read_at, day, not]] of tries.entries()) {
      const key = `lms:91000000007${i}`, of = (d: string): boolean => t.rows("sql_day_told", { student: P.mira.key, day: d }).some((r) => r["key"] === key);
      t.yes("read", act("read_sitting", { this: sittingOf(key), ...fromLms, student: st("mira"), date_state: "unknown", taken_on: undefined, read_at }));
      t.is(`read at ${read_at}`, [of(day), of(not)], [true, false]);
      t.is(`in the facts of a talk since ${day}`, t.rows("sql_talk_facts", { student: P.mira.key, since: day }).some((r) => r["key"] === key), true);
    }
    t.is("not in those since the day after the first reading", t.rows("sql_talk_facts", { student: P.mira.key, since: "2027-01-11" }).some((r) => r["key"] === "lms:910000000070"), false);
  },
  "R56 who closed a stuck point, when and on which device": (t) => {
    const at = `${TODAY}T09:00:00Z`;
    t.no("nobody", "invalid_parameter", act("close_stuck_point", { this: ref("stuck_point", STUCK), end: "wrote_it", ended_on: TODAY }));
    t.yes("closed on the phone", act("close_stuck_point", { this: ref("stuck_point", STUCK), end: "wrote_it", ended_on: TODAY, ...who(at, "phone") }));
    t.is("is said on it", ["device", "tapped_at"].map((n) => t.prop("stuck_point", STUCK, n)), ["phone", at]);
  },
  "R48 the day tells no score of a test while one of its answers is not marked": (t) => {
    const s = "lms:910000000097", ws = sittingOf(s);
    t.yes("a test of the LMS with a written answer", act("read_sitting", { this: ws, ...fromLms, grading: "ungraded", lms_points: "90" }), act("read_answer", { this: answerOf(s, 1), student: st("vega"), sitting: ws, number: 1, label: "1", try_state: "first", help: "unknown", opened_on: TODAY, ...unmarked }));
    t.is("no score", pick(t.rows("sql_day_told", { student: P.vega.key, day: TODAY }).filter((r) => r["key"] === s), "state", "text"), [["ungraded", ""]]);
  },
  "R30 R31 what a clinic reads: each wrong answer with its test, its names and its book, and every day an item was met": (t) => {
    const its = (): Row[] => t.rows("sql_clinic_sources", { student: P.mira.key }).filter((r) => r["sitting"] === SITTINGS.mira_old);
    t.is("the test, and the names in words", pick(its(), "number", "source", "items_total", "items_wrong", "grading", "result"), [[4, "lms", 12, 2, "graded", "wrong"], [9, "lms", 12, 2, "graded", "blank"]]);
    t.is("item, type and section", pick(its(), "item_label", "type_label", "difficulty", "form", "section_title"), [["ZZ item 4", "Number of divisors", "4", "", "Step 2"], ["ZZ item 10", "Number of divisors", "2", "", "Step 2"]]);
    t.is("no number of the book was read yet", pick(its(), "course", "book"), [["900000001001", ""], ["900000001001", ""]]);
    t.yes("a reading keeps it", act("note_book_no", { this: ref("student_book", studentBookKey(P.mira.key, "ZZ01")), book_no: "900000002001" }));
    t.is("the two numbers of the book", pick(its(), "course", "book"), [["900000001001", "900000002001"], ["900000001001", "900000002001"]]);
    const met = (...n: number[]): unknown => pick(t.rows("sql_items_met", { students: students("mira", "vega"), items: items(...n).map((x) => (x as { native_key: string }).native_key) }), "item", "student", "day", "where");
    t.is("in a test", met(5, 29), [[itemKey(5), P.mira.key, "2026-12-21", "sitting"]]);
    t.yes("on a paper", clinicOf("m", "vega", [29], { made_on: TODAY }));
    t.is("on a paper of ours, with who", met(29), [[itemKey(29), P.vega.key, TODAY, "paper"]]);
    t.yes("waived", act("waive_paper", { this: paperOf("m") })); t.is("a waived paper shows nothing", met(29), []);
    t.yes("a pupil sits the exam of the grade", slotOf(3, { meant_to_catch: "x", expected_percent: 50 }), act("choose_exam_items", { ...core("d-exam"), ...check, paper: exam, items: items(21, 22, 23) }), act("record_sitting", { this: sittingOf("own:ex"), ...onPaper, kind: "exam", paper: exam, items_total: 3, items_wrong: 0 }));
    t.is("its items are met, the right ones too", met(21, 23), [[itemKey(21), P.vega.key, TODAY, "sitting"], [itemKey(23), P.vega.key, TODAY, "sitting"]]);
  },
  "R53 R54 R55 what an exam reads: its numbers with their items in words, a grade by name, the last exam, its numbers on the LMS": (t) => {
    const keys = [itemKey(7), itemKey(22)];
    t.is("candidates in words", t.rows("sql_items_by_keys", { list: keys }).map((r) => [r["key"], r["label"], r["unit"], r["item_type_label"], r["difficulty"], r["form"], r["outer_key"]]),
      [[itemKey(7), "ZZ item 7", "ZZ01|11", "Number of divisors", "3", "des", ""], [itemKey(22), "ZZ item 22", "ZZ01|11", "Number of divisors", "2", "", ""]]);
    t.yes("one of which nobody said how hard it is", act("record_item", { this: ref("item", "9000000050002"), label: "Bare", written: false, form: "sbj" }));
    t.is("no number is no 0", pick(t.rows("sql_items_by_keys", { list: ["9000000050002"] }), "difficulty", "form", "unit", "item_type"), [["", "sbj", "", ""]]);
    const slots = (): unknown[] => pick(t.rows("sql_exam_slots", { paper: EXAM }), "number", "expected_percent", "purpose_by", "unit", "item_type_label");
    t.is("nobody said a share for the third", slots()[2], [3, "", "", "ZZ01|12", "Word problem with a common divisor"]);
    t.yes("by rule", slotOf(3, { meant_to_catch: "Sign", expected_percent: 0, purpose_by: "code" }));
    t.is("0 is a number he may say", slots()[2], [3, "0", "code", "ZZ01|12", "Word problem with a common divisor"]);
    t.ask("and it fills the number", "sql_exam_gaps", { paper: exam, list: items(23) }, 0);
    const grade = (g: string): unknown[] => pick(t.rows("sql_pupils_by_grade", { grade: g, day: "2027-02-01" }), "student", "name", "lms", "edition");
    t.is("each pupil of the grade once, by name", grade("M1").length, 6);
    t.is("with number and book", grade("M1")[0], [P.altair.key, P.altair.name, P.altair.lms, "ZZ01"]);
    t.is("no other grade", grade("M2"), []);
    const last = (grade_: string, student: string): unknown[] => pick(t.rows("sql_last_exam", { grade: grade_, student }), "key", "made_on");
    t.is("a draft is not the last exam", last("M1", ""), []);
    t.yes("chosen", act("choose_exam_items", { ...core("d-exam"), ...check, paper: exam, items: items(21, 22, 23) }));
    t.is("of the grade", last("M1", ""), [[EXAM, "2027-01-08"]]); t.is("not of a pupil", last("", P.vega.key), []);
    t.yes("a pool", act("move_paper", { this: exam, lms_pool_no: "950000000009" }));
    t.is("an open exam says its numbers", pick(t.rows("sql_exams_open", {}), "key", "lms_paper_no", "lms_pool_no"), [[EXAM, "", "950000000009"]]);
  },
  "R39 R40 R42 what a print reads: the printers used, the last effect of one thing, the sheets that are short": (t) => {
    openAll(t, "print", "drive");
    const short = (): unknown[] => pick(t.rows("sql_prints_short", { subject: "" }), "key", "thing", "sheets_total", "sheets_out");
    t.is("no printer used yet but the one of the opening", pick(t.rows("sql_printers_used", {}), "printer"), []);
    t.yes("two clinics", clinicOf("a", "mira", [11]), clinicOf("b", "mira", [12]));
    t.yes("three of five", press("p", "print", "mira", { thing: "c-a", papers: [paperOf("a")] }), ...out("p"), step("p", "doubt_effect", { reason: "timeout" }), step("p", "ask_him", { why: "how_many_sheets" }), step("p", "count_sheets", { sheets_out: 3, result: "refused", printer_stopped: false }),
      act("record_print", { this: ref("print", "e-p"), effect: eff("p"), papers: [paperOf("a")], title: "Clinic", printer: "bench", sheets_total: 5, sheets_out: 3, printed_at: t.now }));
    t.is("the printer it went to", pick(t.rows("sql_printers_used", {}), "printer"), ["bench"]);
    t.is("short, with what came out", short(), [["e-p", "c-a", 5, 3]]);
    t.is("of this pupil, not of another", [t.rows("sql_prints_short", { subject: P.mira.key }).length, t.rows("sql_prints_short", { subject: P.vega.key }).length], [1, 0]);
    t.yes("the rest goes out", press("r", "print", "mira", { thing: "c-a", papers: [paperOf("a")], sheets_total: 2 }), ...out("r"), step("r", "doubt_effect", { reason: "timeout" }), step("r", "ask_him", { why: "how_many_sheets" }), step("r", "count_sheets", { sheets_out: 2, result: "confirmed", printer_stopped: false }));
    t.is("nothing is short", short(), []);
    t.yes("two uploads of one pupil", press("u", "drive", "mira", { thing: "c-a", papers: [paperOf("a")] }), ...done("u"), press("v", "drive", "mira", { thing: "c-b", papers: [paperOf("b")] }), ...done("v"));
    const lastOf = (thing?: string): unknown[] => pick(t.rows("sql_last_effect", { kind: "drive", subject: P.mira.key, ...(thing === undefined ? {} : { thing }) }), "key");
    t.is("the newest of any thing, and of one", [lastOf(), lastOf("c-a"), lastOf("c-z")], [["e-v"], ["e-u"], []]);
  },
  "K2b R30 a wrong answer stands once, and the number of its book comes from the book of the pupil before the binding": (t) => {
    const its = (): unknown[] => pick(t.rows("sql_clinic_sources", { student: P.mira.key }).filter((r) => r["sitting"] === SITTINGS.mira_old), "number", "book");
    const bind = (no: string, status: string): StoreAction => act("bind_textbook", { binding: ref("textbook_binding", `${P.mira.key}|${no}`), student: st("mira"), book_no: no, course_key: "900000001001", status });
    t.yes("a retired binding and one in use", bind("900000002008", "retired"), bind("900000002005", "active"));
    t.is("the one in use", its(), [[4, "900000002005"], [9, "900000002005"]]);
    t.yes("a second row of the same edition", act("give_book", { this: ref("student_book", "k2b-second"), student: st("mira"), edition: ref("book_edition", "ZZ01"), role: "extra", from_on: TODAY }));
    t.is("each wrong answer once", its(), [[4, "900000002005"], [9, "900000002005"]]);
    t.yes("a reading keeps the number", act("note_book_no", { this: ref("student_book", studentBookKey(P.mira.key, "ZZ01")), book_no: "900000002001" }));
    t.is("the book of the pupil goes first", its(), [[4, "900000002001"], [9, "900000002001"]]);
  },
  "K2b R30 met is one thing: an exam that the pupil sat shows its items": (t) => {
    const seen = (p: Pupil): void => t.ask(`what ${p} has met`, "sql_seen_items", { student: st(p), list: items(21, 22, 23) }, p === "vega" ? 3 : 0);
    t.yes("a pupil sits the exam of the grade", slotOf(3, { meant_to_catch: "x", expected_percent: 50 }), act("choose_exam_items", { ...core("d-exam"), ...check, paper: exam, items: items(21, 22, 23) }), act("record_sitting", { this: sittingOf("own:ex"), ...onPaper, kind: "exam", paper: exam, items_total: 3, items_wrong: 0 }));
    seen("vega"); seen("altair");
  },
  "K2b R55 a slot without a difficulty says nothing, never 0": (t) => {
    t.yes("an item of which nobody said how hard it is", act("record_item", { this: ref("item", "9000000050002"), label: "Bare", written: false }));
    t.yes("in a slot", slotOf(3, { candidates: [ref("item", "9000000050002")], item: ref("item", "9000000050002") }));
    t.is("its difficulty", pick(t.rows("sql_exam_slots", { paper: EXAM }).filter((r) => r["number"] === 3), "difficulty"), [""]);
  },
  "K2b R54 the pupils of a grade are those enrolled on the day of the exam": (t) => {
    const names = (day: string): unknown[] => pick(t.rows("sql_pupils_by_grade", { grade: "M1", day }), "student");
    const before = names("2027-02-01").length, his = String(t.board("class", "altair")[0]!["key"]);
    t.yes("one leaves", act("end_enrollment", { this: ref("enrollment", his), until_on: "2027-01-15" }));
    t.is("still there on the last day", names("2027-01-15").includes(P.altair.key), true);
    t.is("gone the day after", [names("2027-01-16").includes(P.altair.key), names("2027-02-01").length], [false, before - 1]);
  },
  "K2b R42 a short print says which papers are still missing": (t) => {
    openAll(t, "print", "drive");
    const missing = (): unknown[] => pick(t.rows("sql_prints_short", { subject: "" }), "key", "paper");
    const short = (tag: string, papers: string[]): void => {
      t.yes(`${tag} comes out short`, press(tag, "print", "mira", { thing: `c-${papers[0]}`, papers: papers.map(paperOf) }), ...out(tag), step(tag, "doubt_effect", { reason: "timeout" }), step(tag, "ask_him", { why: "how_many_sheets" }), step(tag, "count_sheets", { sheets_out: 1, result: "refused", printer_stopped: false }));
    };
    t.yes("five clinics", ...["a", "b", "d", "f", "g"].map((tag, i) => clinicOf(tag, "mira", [11 + i])));
    short("p", ["a", "b"]);
    t.yes("the first alone, in full", press("q", "print", "mira", { thing: "c-a", papers: [paperOf("a")] }), ...out("q"), step("q", "doubt_effect", { reason: "timeout" }), step("q", "ask_him", { why: "how_many_sheets" }), step("q", "count_sheets", { sheets_out: 5, result: "confirmed", printer_stopped: false }));
    t.is("the second is still missing", missing(), [["e-p", "c-b"]]);
    t.yes("waived", act("waive_paper", { this: paperOf("b") }));
    t.is("nothing is missing", missing(), []);
    short("r", ["d"]);
    t.yes("put on Drive", press("s", "drive", "mira", { thing: "c-d", papers: [paperOf("d")] }), ...done("s"));
    t.is("Drive has it", missing(), []);
    short("t", ["f"]); short("v", ["g"]);
    t.yes("marked", act("call_marked", { this: paperOf("f"), why: "old_record", ...WHO }));
    t.is("the marked one is gone", missing(), [["e-v", "c-g"]]);
  },
  "K2 a due decision says what it was about, without a second look-up": (t) => {
    const due = (): Row => t.rows("sql_decisions_due", { today: "2027-03-01" }).find((r) => r["key"] === OLD_DONE)!, S = SECTION.vega;
    t.is("the pupil, the section and its state in words", pick([due()], "student_name", "unit_key", "unit_title", "section_state_key", "standing_decision", "proposal", "rule", "agrees"), [["Vega 베가", "ZZ01|11|1", "Step 1", S, OLD_DONE, "", "", ""]]);
    t.is("to open it again it needs the revision", due()["section_state_revision"], t.revision("section_state", S));
    t.yes("homework that waits", homeworkOf("k", "altair", check)); t.is("it is due while given", pick(t.rows("sql_decisions_due", { today: "2027-03-01" }).filter((r) => r["key"] === "d-k"), "homework_state", "done_percent", "grade"), [["given", "", ""]]);
    t.yes("homework that came back", checkOf("h-k", "q-k", 70, { grade: "B", not_done: ["7", "8"] })); t.is("checked homework is no longer due", t.rows("sql_decisions_due", { today: "2027-03-01" }).filter((r) => r["key"] === "d-k"), []);
    const made = (): unknown[] => pick(t.rows("sql_decisions_due", { today: "2027-03-01" }).filter((r) => r["key"] === "d-c"), "paper_key", "paper_state", "items_total", "items_wrong", "ungraded", "done_percent");
    t.yes("a clinic", clinicOf("c", "vega", [11, 14, 17, 20])); t.is("no result yet is no 0", made(), [["c-c", "chosen", "", "", 0, ""]]);
    t.yes("marked", act("record_sitting", { this: sittingOf("own:c"), ...onPaper, kind: "clinic", paper: paperOf("c"), items_total: 4, items_wrong: 1 }), answer("own:c", 2, "vega"), act("move_paper", { this: paperOf("c"), state: "marked" })); t.is("its marks", made(), [["c-c", "marked", "4", "1", 0, ""]]);
    t.ask("how many are due", "sql_due_count", { teacher: TEACHER, today: "2027-03-01" }, t.rows("sql_decisions_due", { today: "2027-03-01" }).length); t.ask("none before their day", "sql_due_count", { teacher: TEACHER, today: "2026-12-01" }, 0);
    t.is("tries since a done, beside all of the pupil since a day", pick(t.rows("sql_tries_of_due", { students: students("vega", "mira"), since: "2026-11-01" }).filter((r) => r["section"] === "ZZ01|11|1"), "student", "items", "wrong", "own_items", "own_wrong"), [[P.vega.key, 8, 5, 52, 14]]);
  },
  "K2 what came of an exam, number by number": (t) => {
    t.yes("two more numbers, one without its share", slotOf(8), clean(slotOf(9, { expected_percent: undefined, meant_to_catch: undefined })));
    const out = (): unknown[] => pick(t.rows("sql_exam_outcomes", { papers: [EXAM] }).filter((r) => Number(r["number"]) >= 8), "number", "expected_percent", "sat", "wrong", "unsolved", "ungraded");
    t.is("nobody sat it: nothing is known", out(), [[8, "60", 0, "", "", ""], [9, "", 0, "", "", ""]]);
    t.yes("two sat it", act("record_sitting", { this: sittingOf("own:e1"), ...onPaper, kind: "exam", paper: exam, items_total: 2, items_wrong: 1 }), answer("own:e1", 9, "vega", { unsolved: true }), act("record_sitting", { this: sittingOf("own:e2"), ...onPaper, kind: "exam", student: st("mira"), paper: exam, items_total: 2, items_wrong: 0 }));
    t.is("counted by number", out(), [[8, "60", 2, "0", "0", "0"], [9, "", 2, "1", "1", "0"]]);
  },
  "K2 the weekly list counts days in Seoul and says what came of each": (t) => {
    const keys = (from_on: string, until_on: string): unknown[] => pick(t.rows("sql_week", { from_on, until_on }).filter((r) => String(r["key"]).startsWith("d-night")), "key");
    // 14:59 UTC on the 11th is still the 11th in Seoul; a minute later it is the 12th there.
    t.clock(14 * 60 + 59); t.yes("a press before midnight in Seoul", nextOf("night-before", "altair")); t.yes("and one a minute later", nextOf("night-after", "vega"));
    t.is("each on its day in Seoul", [keys(TODAY, TODAY), keys("2027-01-12", "2027-01-12"), keys(TODAY, "2027-01-12")], [["d-night-before"], ["d-night-after"], ["d-night-before", "d-night-after"]]);
    t.yes("its outcome", act("record_outcome", { decision: D(OLD_DONE), verdict: "unknown", cause: "pupil_absent", evidence: [], text: "Absent", excused: false, ...WHO }));
    t.is("with why, in words and what was expected", pick(t.rows("sql_week", { from_on: "2027-01-10", until_on: "2027-01-10" }).filter((r) => r["key"] === OLD_DONE), "key", "cause", "excused", "outcome_text", "expected", "check_on"), [[OLD_DONE, "pupil_absent", 0, "Absent", "first tries right later", "2027-02-01"]]);
  },
  "K2 the week's records, and the weeks that nobody finished": (t) => {
    const week = (): unknown[] => pick(t.rows("sql_week_records", { teacher: TEACHER, from_on: TODAY, until_on: "2027-01-17" }).filter((r) => r["student"] === P.vega.key || r["student"] === P.rigel.key), "name", "lesson_on", "state", "progress", "lesson_memo");
    t.yes("one record", recordOf("vega", TODAY, { lesson_memo: "Quick today" }));
    t.is("each with its layers; a pupil without a record is named too", week(), [["Rigel 리겔", "", "", "", ""], ["Vega 베가", TODAY, "draft", "Step 1", "Quick today"]]);
    t.is("of another teacher nothing", t.rows("sql_week_records", { teacher: "t-2", from_on: TODAY, until_on: "2027-01-17" }), []);
    const weeks = [["2026-12-28", "2027-01-03"], ["2027-01-04", "2027-01-10"], ["2027-01-11", "2027-01-17"]].map(([week, until_on]) => ({ week, until_on }));
    const open = (today: string): unknown[] => pick(t.rows("sql_weeks_open", weeksAsked(TEACHER, weeks, today)), "what", "object", "student", "day");
    const w = (day: string): unknown[] => ["week", `${TEACHER}|${day}`, "", day];
    t.yes("Wednesday is open", openWednesday());
    t.is("a week with a lesson to come is not yet open", open(TODAY), [w("2026-12-28"), w("2027-01-04")]);
    t.is("after the last lesson it is", open("2027-01-13"), [w("2026-12-28"), w("2027-01-04"), w("2027-01-11")]);
    const report = ref("cism_week", `${TEACHER}|2027-01-04`);
    t.yes("one is on the LMS, one he leaves out", act("write_cism_week", { this: report, teacher: ref("teacher", TEACHER), week: "2027-01-04", fields: [], written_at: SEED_TIME }), act("settle_cism_week", { this: report, state: "on_lms" }),
      act("leave_out", { this: ref("left_out", `week|${TEACHER}|2026-12-28`), what: "week", object: `${TEACHER}|2026-12-28`, on_day: TODAY, in_force: true, ...WHO }));
    t.is("neither is named", open("2027-01-13"), [w("2027-01-11")]);
  },
  "K2 a talk finds the day of what was left, and reads a test without a day by the day in Seoul": (t) => {
    t.yes("a point left over", act("open_reminder", { reminder: ref("reminder", "n-left"), student: st("vega"), text: "Next book", kind: "follow_up", lesson_date: "2027-01-05" }));
    t.is("with the day of that talk", pick(t.rows("sql_talk_facts", { student: P.vega.key, since: TODAY }).filter((r) => r["what"] === "left"), "key", "day"), [["n-left", "2027-01-05"]]);
    const form = (): unknown[] => pick(t.rows("sql_talk_facts", { student: P.vega.key, since: TODAY }).filter((r) => r["what"] === "form" || r["what"] === "purpose"), "what", "key", "day", "text"), of = (day: string) => ref("counseling", recordKey(P.vega.key, day));
    t.yes("a form that led to no talk", act("prepare_counseling", { counseling: of("2027-01-07"), student: st("vega"), date: "2027-01-07", purpose: "Winter", form: "Points to cover\n- Pace" }));
    t.is("is found on any later day, however long ago", form(), [["form", recordKey(P.vega.key, "2027-01-07"), "2027-01-07", "Points to cover\n- Pace"], ["purpose", recordKey(P.vega.key, "2027-01-07"), "2027-01-07", "Winter"]]);
    t.yes("the talk was held two days later", act("prepare_counseling", { counseling: of("2027-01-09"), student: st("vega"), date: "2027-01-09" }), act("record_counseling", { counseling: of("2027-01-09"), result: "Said" }));
    t.is("then it waits for none any more", form(), []);
    const read = (since: string): unknown[] => pick(t.rows("sql_talk_facts", { student: P.vega.key, since }).filter((r) => r["key"] === "own:night"), "key");
    // Read at 15:00 UTC of the 10th: that is the 11th in Seoul.
    t.yes("a test without a day", clean(act("record_sitting", { this: sittingOf("own:night"), ...onPaper, date_state: "unknown", taken_on: undefined, read_at: "2027-01-10T15:00:00Z" })));
    t.is("it was read on the 11th", [read(TODAY), read("2027-01-12")], [["own:night"], []]);
  },
  "K2 a thought on the way says where it belongs": (t) => {
    t.yes("a talk at a unit and a contents page", act("keep_field_note", { this: ref("field_note", "n-way"), student: st("vega"), kind: "talk", way: "typed", text: "Tired", noted_at: SEED_TIME, unit: ref("book_unit", "ZZ01|11"), teacher: ref("teacher", TEACHER), device: "phone" }),
      act("keep_photo", { this: ref("photo", other), kind: "contents_page", edition: ref("book_edition", "ZZ02"), digest: other, file: "bb/b", taken_at: SEED_TIME, teacher: ref("teacher", TEACHER), device: "phone" }));
    t.is("unit and edition", pick(t.rows("sql_unread", {}).filter((r) => r["key"] === "n-way" || r["key"] === other), "what", "unit_key", "edition_key"), [["photo", "", "ZZ02"], ["field_note", "ZZ01|11", ""]]);
    t.yes("the same photo again, now as his sheet", act("keep_photo_again", { this: ref("photo", other), student: st("vega"), kind: "marked_sheet", taken_at: SEED_TIME, teacher: ref("teacher", TEACHER), device: "phone" }));
    t.is("one photo, his newer word", pick(t.rows("sql_unread", {}).filter((r) => r["what"] === "photo"), "key", "student", "kind"), [[other, P.vega.key, "marked_sheet"]]);
  },
  "K2 what was done in a finished book, and a report that was handed in": (t) => {
    const work = (p: Pupil, edition: string): Row[] => t.rows("sql_book_work", { student: P[p].key, edition });
    t.yes("the unit's basic test is known", act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" }));
    t.yes("a basic test, and a certification without a unit", act("record_sitting", { this: sittingOf("own:d"), ...onPaper, section: ref("book_unit", "ZZ01|11"), lms_paper_no: "940000000011" }), act("record_sitting", { this: sittingOf("own:cert"), ...onPaper, kind: "certification" }));
    t.is("by unit, kind and level; marked work is not dropped", pick(work("vega", "ZZ01").filter((r) => ["own:d", "own:cert", SITTINGS.vega_after].includes(String(r["key"]))), "key", "unit", "kind", "level", "state"),
      [["own:cert", "", "certification", "", "graded"], ["own:d", "ZZ01|11", "daily_test", "basic", "graded"], [SITTINGS.vega_after, "ZZ01|11|1", "section", "", "graded"]]);
    t.is("the section he called done", pick(work("vega", "ZZ01").filter((r) => r["what"] === "section" && r["unit"] === "ZZ01|11|1"), "state"), ["done"]);
    const r = ref("book_report", studentBookKey(P.deneb.key, "ZZ02"));
    t.no("not handed in with undecided gaps", "sections_without_result", act("hand_in_report", { this: r, submitted_on: TODAY }));
    t.yes("handed in", act("accept_gaps", { this: r, gaps_accepted: [ref("book_unit", "ZZ02|10|1")] }), act("hand_in_report", { this: r, submitted_on: TODAY }));
    t.no("not held back after it", "handed_in_already", act("hold_back_report", { this: r })); t.no("no gaps after it", "handed_in_already", act("accept_gaps", { this: r, gaps_accepted: [] })); t.no("not handed in twice", "handed_in_already", act("hand_in_report", { this: r, submitted_on: TODAY }));
    t.no("and the same holes are not read into it", "handed_in_already", act("redraft_book_report", { this: r, made_at: SEED_TIME }));
    t.yes("he had not handed it in after all", act("take_back_report", { this: r, state: "printed" }));
    t.yes("so it can be handed in later", act("hand_in_report", { this: r, submitted_on: TODAY }));
  },
  "K3b R12 the pupils of a teacher are all he ever had, and the due decisions counted are his": (t) => {
    t.ask("none yet", "sql_pupils_of", { teacher: "t-2" }, []);
    t.yes("one comes to the other teacher and leaves him", joins("vega", "2027-01-04", ["fri"])); t.yes("gone", leaves("vega", "2027-01-04", "2027-01-08"));
    t.ask("he stays among the pupils of that teacher", "sql_pupils_of", { teacher: "t-2" }, [{ student: P.vega.key }]);
    const due = (teacher: string): unknown => t.store.fn("sql_due_count", { teacher, today: "2027-03-01" });
    t.is("his decisions, and nobody else's", [due(TEACHER) === t.rows("sql_decisions_due", { today: "2027-03-01" }).length, due("t-2")], [true, 0]);
  },
  "K3b R59 the present week opens on the day of the last lesson that is really left in it": (t) => {
    const open = (today: string): unknown => t.rows("sql_weeks_open", weeksAsked("t-2", [{ week: TODAY, until_on: "2027-01-17" }], today)).length;
    t.yes("Wednesday is open", openWednesday());
    t.yes("a pupil from Wednesday, on Fridays", joins("vega", "2027-01-13", ["fri"]));
    t.is("not on the Monday before he came, nor on Thursday", [open(TODAY), open("2027-01-14"), open("2027-01-15")], [0, 0, 1]);
    t.yes("Friday is closed for all", act("set_calendar_day", { this: ref("calendar_day", "2027-01-15|all"), day: "2027-01-15", kind: "closed", label: "Closed" }));
    t.is("then nothing of this week is left", open("2027-01-15"), 0);
    t.yes("but he comes", act("set_calendar_day", { this: ref("calendar_day", `2027-01-15|${P.vega.key}`), day: "2027-01-15", kind: "as_usual", label: "Usual", student: st("vega") }));
    t.is("so it waits for him again", [open("2027-01-14"), open("2027-01-15")], [0, 1]);
    t.yes("one on Mondays, and one on Wednesdays who ends on Tuesday", joins("mira", "2027-01-04", ["mon"]), joins("rigel", "2027-01-04", ["wed"]));
    t.yes("the ends", leaves("rigel", "2027-01-04", "2027-01-12"), leaves("vega", "2027-01-13", "2027-01-13"));
    t.is("the lesson that is not held hides nothing", open(TODAY), 1);
    t.yes("an extra lesson on Thursday", act("set_calendar_day", { this: ref("calendar_day", `2027-01-14|${P.mira.key}`), day: "2027-01-14", kind: "extra_lesson", label: "Extra", student: st("mira") }));
    t.is("it waits for that one", [open(TODAY), open("2027-01-14")], [0, 1]);
  },
  "K3b R69 R71 the work of a book keeps a book test without a unit and a clinic over several units, and says which volume it is": (t) => {
    const source = sittingOf("own:src");
    t.yes("a test of a unit", act("record_sitting", { this: source, ...onPaper, section: ref("book_unit", "ZZ01|12") }));
    t.yes("book tests nobody placed", act("record_sitting", { this: sittingOf("own:total"), ...onPaper, kind: "book_unit_test" }), act("record_sitting", { this: sittingOf("own:server"), ...onPaper, kind: "lms_unit_test" }));
    t.yes("a clinic over several units", clinicOf("wide", "vega", [11, 14], { sources: [sittingOf(SITTINGS.vega_after), source] }));
    const work = (edition: string): unknown[] => pick(t.rows("sql_book_work", { student: P.vega.key, edition }).filter((r) => ["own:total", "own:server", "c-wide"].includes(String(r["key"]))), "key", "unit");
    t.is("all three in the book of its sources", work("ZZ01"), [["c-wide", ""], ["own:server", ""], ["own:total", ""]]);
    t.is("the clinic not in another book", work("ZZ02"), [["own:server", ""], ["own:total", ""]]);
    t.yes("a second volume", act("record_book", { this: ref("book", "b-two"), title: "Orrery 1-1 (2)", term: 1, volume: 2 }), act("record_edition", { this: ref("book_edition", "ZZ09"), book: ref("book", "b-two"), label: "Second" }));
    const volume = (edition: string): unknown[] => pick(t.rows("sql_edition_book", { edition }), "key", "term", "volume");
      t.is("term and volume, 0 where nobody knows", [volume("ZZ09"), volume("ZZ01")], [[["b-two", 1, 2]], [["b-orrery", 0, 0]]]);
  },
  "K3b R50 a due homework says what its check says now, and where the unit stands in the book": (t) => {
    const due = (): unknown[] => pick(t.rows("sql_decisions_due", { today: "2027-03-01" }).filter((r) => r["key"] === "d-k"), "homework_state", "done_percent", "grade");
    t.yes("homework that came back", homeworkOf("k", "altair", check), checkOf("h-k", "q-k1", 70, { grade: "B" })); t.is("checked is not due", due(), []);
    t.yes("he was excused after all", act("check_homework", { this: ref("homework", "h-k"), check: ref("homework_check", "q-k2"), state: "excused", absent_reason: "Ill", blind: false, corrects: ref("homework_check", "q-k1"), correction: "new_fact", ...WHO }));
    t.is("excused is not due", due(), []);
    t.yes("given back", act("give_homework_back", { this: ref("homework", "h-k"), check: ref("homework_check", "q-k3"), corrects: ref("homework_check", "q-k2"), correction: "new_fact", ...WHO })); t.is("given back is due again", due(), [["given", "", ""]]);
    t.is("the place of the unit", pick(t.rows("sql_decisions_due", { today: "2027-03-01" }).filter((r) => r["key"] === OLD_DONE), "unit_position"), [3]);
  },
  "K3b R60 a test without a day says when it was read, and the week names number and weekdays": (t) => {
    t.yes("read at 15:00 UTC of the 31st", clean(act("record_sitting", { this: sittingOf("own:night"), ...onPaper, date_state: "unknown", taken_on: undefined, read_at: "2026-12-31T15:00:00Z" })));
    t.is("the day in Seoul, as the day of reading", pick(t.rows("sql_talk_facts", { student: P.vega.key, since: "2027-01-01" }).filter((r) => r["key"] === "own:night"), "day", "read_on"), [["", "2027-01-01"]]);
    t.is("a test with a day has none", pick(t.rows("sql_talk_facts", { student: P.vega.key, since: "2027-01-01" }).filter((r) => r["key"] === SITTINGS.vega_after), "day", "read_on"), [["2027-01-06", ""]]);
    const week = t.rows("sql_week_records", { teacher: TEACHER, from_on: TODAY, until_on: "2027-01-17" }).filter((r) => r["student"] === P.vega.key);
    t.is("number and days of the class", pick(week, "lms", "weekdays"), [[P.vega.lms, "[\"mon\",\"wed\"]"]]);
  },
  "K3b R73 a photo says only what its kind has": (t) => {
    const take = (action: string, kind: string, more: Params): StoreAction => clean(act(action, { this: ref("photo", other), kind, taken_at: SEED_TIME, teacher: ref("teacher", TEACHER), device: "phone", ...(action === "keep_photo" ? { digest: other, file: "bb/b" } : {}), ...more }));
    const unread = (): unknown[] => pick(t.rows("sql_unread", {}).filter((r) => r["key"] === other), "kind", "student", "edition_key"), board = (): number => t.board("photo", "vega").length;
    t.yes("a contents page", take("keep_photo", "contents_page", { edition: ref("book_edition", "ZZ02") }));
    t.yes("in truth his sheet", take("keep_photo_again", "marked_sheet", { student: st("vega") })); t.is("no book on a sheet", [unread(), board()], [[["marked_sheet", P.vega.key, ""]], 1]);
    t.yes("in truth something else", take("keep_photo_again", "other", {})); t.is("no pupil and no book", [unread(), board()], [[["other", "", ""]], 0]);
  },
  "sql_homework_past keeps ten checked homeworks even when an excused one is newer": (t) => {
    const p: Pupil = "rigel";
    const two = (x: number): string => (x < 10 ? `0${x}` : String(x));
    for (let i = 1; i <= 10; i++) {
      t.yes(`checked ${i}`, act("set_homework", { ...core(`d-hp-${i}`), ...check, homework: ref("homework", `h-hp-${i}`), student: st(p), given_on: `2026-12-${two(i)}`, due_on: `2026-12-${two(i + 1)}`, text: `Set ${i}`, units: [ref("book_unit", "ZZ01|11|1")], item_count: 5, free_days: 2 }), checkOf(`h-hp-${i}`, `q-hp-${i}`, 80));
    }
    t.yes("a newer excused one", act("set_homework", { ...core("d-hp-ex"), ...check, homework: ref("homework", "h-hp-ex"), student: st(p), given_on: "2026-12-15", due_on: "2026-12-16", text: "Excused", units: [ref("book_unit", "ZZ01|11|1")], item_count: 5, free_days: 2 }), act("check_homework", { this: ref("homework", "h-hp-ex"), check: ref("homework_check", "q-hp-ex"), state: "excused", absent_reason: "ill", blind: false, ...WHO }));
    const past = t.rows("sql_homework_past", { student: P[p].key });
    t.is("ten checked plus the excused one", [past.filter((r) => r["done_percent"] !== -1).length, past.filter((r) => r["done_percent"] === -1).length, past.some((r) => r["key"] === "h-hp-1")], [10, 1, true]);
  },
  "R42 a homework checked today stays on the board today and is gone tomorrow, unless copied": (t) => {
    const boardHw = (p: Pupil, today: string): Row[] => t.rows("sql_board", { students: [P[p].key], today, recent: "2027-01-04" }).filter((r) => r["part"] === "homework");
    t.from(`${TODAY}T09:00:00Z`);
    t.yes("checked today", checkOf(HOMEWORK.vega, "q-chk-today", 100, { grade: "4", tapped_at: t.now }));
    t.is("there today", pick(boardHw("vega", TODAY), "key", "state"), [[HOMEWORK.vega, "checked"]]);
    t.is("with its revision", boardHw("vega", TODAY)[0]?.["revision"], t.revision("homework", HOMEWORK.vega));
    t.is("gone tomorrow", boardHw("vega", "2027-01-12"), []);
    // A check that the copy brought must not stand on the board, whatever evening it is written on; his own check of such a homework does.
    t.yes("copied homework", act("set_homework", { ...good["set_homework"]!.parameters, ...core(`${COPIED_DECISION}hw`), homework: ref("homework", "h-copy-chk"), student: st("altair"), given_on: "2027-01-06", due_on: TODAY, copied_day: "2027-01-06", device: "terminal" }));
    t.yes("checked copied homework", checkOf("h-copy-chk", "q-chk-copy", 100, { grade: "4", device: "terminal", tapped_at: t.now }));
    t.is("copied one is not on today's board", boardHw("altair", TODAY).some((r) => r["key"] === "h-copy-chk"), false);
    t.yes("another of the old records", act("set_homework", { ...good["set_homework"]!.parameters, ...core(`${COPIED_DECISION}hw2`), homework: ref("homework", "h-copy-his"), student: st("altair"), given_on: "2027-01-07", due_on: TODAY, copied_day: "2027-01-07", device: "terminal" }));
    t.yes("he checks it here", checkOf("h-copy-his", "q-chk-his", 100, { grade: "3", tapped_at: t.now }));
    t.is("so another device can correct the grade today", pick(boardHw("altair", TODAY).filter((r) => r["key"] === "h-copy-his"), "state", "copied"), [["checked", 1]]);
    t.is("and it too is gone tomorrow", boardHw("altair", "2027-01-12").some((r) => r["key"] === "h-copy-his"), false);
  },
  "K4 clinics unfinished, wrong_items empty, marks of today, and decision object": (t) => {
    const M = P.mira.key, src = sittingOf(SITTINGS.mira_mid), src2 = sittingOf(SITTINGS.mira_old);
    t.yes("first clinic", choose({ paper: ref("paper", "c-k4-1"), sources: [src, src2], items: items(11) }, "d-k4-1"));
    t.is("one row per source", pick(t.rows("sql_clinics_unfinished", { student: M }), "paper", "source", "made", "out"), [
      ["c-k4-1", SITTINGS.mira_old, "no", 0], ["c-k4-1", SITTINGS.mira_mid, "no", 0],
    ]);
    t.no("second of same kind and source", "clinic_chosen_already", choose({ paper: ref("paper", "c-k4-2"), sources: [src], items: items(12) }, "d-k4-2"));
    t.yes("wrong_items with no items or types is accepted when source has wrong answers", choose({ paper: ref("paper", "c-k4-w"), kind: "wrong_items", sources: [src], items: [], types: [] }, "d-k4-w"));
    t.yes("clean sitting", act("record_sitting", { this: sittingOf("own:k4-s-clean"), ...onPaper, student: st("mira"), items_total: 5, items_wrong: 0 }));
    t.no("wrong_items with clean source is empty", "clinic_empty", choose({ paper: ref("paper", "c-k4-w0"), kind: "wrong_items", sources: [sittingOf("own:k4-s-clean")], items: [], types: [] }, "d-k4-w0"));
    t.no("similar_items with no items or types is empty", "clinic_empty", choose({ paper: ref("paper", "c-k4-s0"), kind: "similar_items", sources: [src], items: [], types: [] }, "d-k4-s0"));
    t.yes("replace while chosen", choose({ paper: ref("paper", "c-k4-r"), sources: [src], items: items(12), replaces: ref("paper", "c-k4-1") }, "d-k4-r"), act("waive_paper", { this: ref("paper", "c-k4-1") }));
    t.is("replaced is waived", t.prop("paper", "c-k4-1", "state"), "waived");
    t.yes("print replacement", act("move_paper", { this: ref("paper", "c-k4-r"), state: "printed" }));
    t.no("cannot replace once out", "paper_in_use", choose({ paper: ref("paper", "c-k4-r2"), sources: [src], items: items(13), replaces: ref("paper", "c-k4-r") }, "d-k4-r2"));
    t.is("decision names its paper", pick(t.rows("sql_decisions_of_day", { student: M, from_at: "2027-01-01T00:00:00Z", until_at: "2027-02-01T00:00:00Z" }).filter((r) => r["key"] === "d-k4-r"), "object", "label"), [["paper:c-k4-r", "Clinic"]]);
    t.from(`${TODAY}T09:00:00Z`);
    t.yes("mark a paper today with 0 wrong", act("record_sitting", { this: sittingOf("own:k4-mk"), ...onPaper, student: st("mira"), kind: "clinic", paper: ref("paper", "c-k4-w"), items_total: 4, items_wrong: 0, tapped_at: `${TODAY}T09:00:00Z` }));
    t.is("marked today appears", pick(t.rows("sql_papers_marked_on", { students: [M], day: TODAY }), "paper", "sitting", "kind", "item_count", "wrong", "blank", "unsolved"), [["c-k4-w", "own:k4-mk", "wrong_items", 4, 0, 0, 0]]);
    t.is("not on another day", t.rows("sql_papers_marked_on", { students: [M], day: "2027-01-12" }), []);
  },
  "K6 a checked homework and a lesson step can be taken back": (t) => {
    const h = HOMEWORK.altair, q = (k: string): unknown => ref("homework_check", k);
    t.yes("checked", checkOf(h, "q-k6-1", 75, { grade: "3", tapped_at: t.now }));
    t.is("stands as checked", pick(t.board("homework", "altair"), "key", "state"), [[h, "checked"]]);
    t.yes("taken back as typo", act("give_homework_back", { this: ref("homework", h), check: q("q-k6-2"), corrects: q("q-k6-1"), correction: "typo", ...WHO }));
    t.is("waits again", pick(t.board("homework", "altair"), "key", "state"), [[h, "given"]]);
    t.is("old check stays readable", t.prop("homework_check", "q-k6-1", "done_percent"), 75);
    t.yes("next check needs no reason", checkOf(h, "q-k6-3", 100, { corrects: q("q-k6-2") }));
    const open = (): unknown[] => pick(t.board("book", "vega"), "n");
    const step = (k: string, done: boolean, on: string, at: string, more: Params = {}): StoreAction => act("keep_step", { this: ref("lesson_step", k), student: st("vega"), unit: ref("book_unit", "ZZ01|12"), step: "preview", done, on_day: on, ...more, ...who(at) });
    t.is("two open at start", open(), [2]);
    t.yes("preview done", step("s-k6-1", true, TODAY, `${TODAY}T09:00:00Z`));
    t.is("one left", open(), [1]);
    t.yes("taken back", step("s-k6-2", false, TODAY, `${TODAY}T09:01:00Z`, { takes_back: ref("lesson_step", "s-k6-1") }));
    t.is("back to nothing said", [open(), t.rows("sql_steps", { student: P.vega.key, edition: "ZZ01" })], [[2], []]);
    t.yes("earlier not-done then done", step("s-k6-3", false, "2027-01-04", "2027-01-04T09:00:00Z"), step("s-k6-4", true, TODAY, `${TODAY}T09:02:00Z`));
    t.yes("take back newer", step("s-k6-5", false, TODAY, `${TODAY}T09:03:00Z`, { takes_back: ref("lesson_step", "s-k6-4") }));
    t.is("restores earlier step", pick(t.rows("sql_steps", { student: P.vega.key, edition: "ZZ01" }), "unit", "step", "on_day", "done"), [["ZZ01|12", "preview", "2027-01-04", 0]]);
    t.no("taken back already", "taken_back_already", step("s-k6-6", false, TODAY, `${TODAY}T09:04:00Z`, { takes_back: ref("lesson_step", "s-k6-4") }));
    t.no("cannot take back a take-back", "is_a_take_back", step("s-k6-7", false, TODAY, `${TODAY}T09:04:00Z`, { takes_back: ref("lesson_step", "s-k6-5") }));
  },
  "K10 a book begun by mistake and a leaving can be taken back; role changes keep their day": (t) => {
    const sbKey = studentBookKey(P.spica.key, "ZZ02"), sbRef = ref("student_book", sbKey);
    t.yes("begin book", act("give_book", { this: sbRef, student: st("spica"), edition: ref("book_edition", "ZZ02"), role: "main", from_on: TODAY, ...WHO }));
    t.no("cannot unbegin book with work", "book_has_work", act("unbegin_book", { this: ref("student_book", studentBookKey(P.vega.key, "ZZ01")), ...WHO }));
    t.yes("unbegin unused book", act("unbegin_book", { this: sbRef, ...WHO }));
    t.is("stays readable", t.prop("student_book", sbKey, "state"), "taken_back");
    t.is("hidden from board", t.board("book", "spica").some((r) => r["key"] === sbKey), false);
    t.is("hidden from sql_pupil_books", t.rows("sql_pupil_books", { student: P.spica.key }).some((r) => r["key"] === sbKey), false);
    t.yes("begin again same day with another role", act("give_book", { this: sbRef, student: st("spica"), edition: ref("book_edition", "ZZ02"), role: "review", from_on: TODAY, ...WHO }));
    t.is("new role active", [t.prop("student_book", sbKey, "state"), t.prop("student_book", sbKey, "role")], ["in_use", "review"]);
    t.yes("set_book_role on finished book", act("set_book_role", { this: ref("student_book", studentBookKey(P.deneb.key, "ZZ02")), role: "reference", role_on: "2027-01-12", ...WHO }));
    t.is("role kept with its day", [t.prop("student_book", studentBookKey(P.deneb.key, "ZZ02"), "role"), t.prop("student_book", studentBookKey(P.deneb.key, "ZZ02"), "role_on")], ["reference", "2027-01-12"]);
    const enKey = `${P.vega.key}|${TEACHER}|${P.vega.from}`, enRef = ref("enrollment", enKey);
    t.no("cannot stay while not ended", "not_ended", act("stay_in_class", { this: enRef, stayed_by: WHO["teacher"], stayed_device: "pc", stayed_at: SEED_TIME }));
    t.yes("leaves by mistake", act("end_enrollment", { this: enRef, until_on: "2027-01-04" }));
    t.is("off the board", t.board("class", "vega"), []);
    t.yes("stays in class", act("stay_in_class", { this: enRef, stayed_by: WHO["teacher"], stayed_device: "pc", stayed_at: SEED_TIME }));
    t.is("back with first start date", pick(t.board("class", "vega"), "key", "day", "n"), [[enKey, P.vega.from, P.vega.part]]);
    t.is("until_on cleared in sql_enrollments", pick(t.rows("sql_enrollments", { student: P.vega.key }), "key", "until_on"), [[enKey, ""]]);
  },
  "K23 wrong answers by type, newest met item result, and item type names": (t) => {
    const t1 = "900000003001", t2 = "900000003002", t3 = "900000003003";
    // Type names in one read, unknown type omitted.
    t.is("item types from store", pick(t.rows("sql_item_types", { list: [t1, t3, "999999999999"] }), "key", "label", "unit"),
      [[t1, "Number of divisors", "ZZ01|11"], [t3, "Equation from a sentence", "ZZ01|21"]]);
    // Unknown-day copied sitting does not count in sql_type_wrong; known-day copied-closed sitting does.
    const sUnk = "lms:910000023001", sKnown = "lms:910000023002", sOld = "lms:910000023003", sNew = "lms:910000023004";
    t.yes("unknown-day and known-day sittings",
      act("read_sitting", { this: sittingOf(sUnk), ...fromLms, student: st("vega"), date_state: "unknown", taken_on: undefined, read_at: `${TODAY}T09:00:00Z`, items_total: 4, items_wrong: 1 }),
      act("record_answer", { this: answerOf(sUnk, 1), student: st("vega"), sitting: sittingOf(sUnk), item: ref("item", itemKey(6)), section: ref("book_unit", "ZZ01|21|1"), number: 1, label: "1", result: "wrong", try_state: "unknown", help: "unknown", grading: "graded", opened_on: TODAY }),
      act("read_sitting", { this: sittingOf(sKnown), ...fromLms, student: st("mira"), taken_on: "2027-01-08", read_at: "2027-01-08T09:00:00Z", items_total: 4, items_wrong: 1 }),
      act("record_answer", { this: answerOf(sKnown, 1), student: st("mira"), sitting: sittingOf(sKnown), item: ref("item", itemKey(9)), section: ref("book_unit", "ZZ01|21|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-08" }),
      act("judge_item", { ...core("d-copy-k23-1"), ...check, copied_day: "2027-01-09", device: "terminal", tapped_at: "2027-01-09T09:00:00Z", attempt_item: answerOf(sKnown, 1), verdict: "done", solved_again: true }),
      // Correct Mira's two Type 1 answers to right: Mira stays tried, no longer wrong.
      act("mark_answer", { this: answerOf(SITTINGS.mira_old, 4), mark: ref("answer_mark", "m-k23.4"), result: "right", correction: "typo", ...WHO }),
      act("mark_answer", { this: answerOf(SITTINGS.mira_old, 9), mark: ref("answer_mark", "m-k23.9"), result: "right", correction: "typo", ...WHO }),
      // Vega sits an exam with items 21 (Type 3) and 22 (Type 1): item 21 wrong, item 22 right -> item 21 counts once, item 22 counts as tried right.
      slotOf(3, { meant_to_catch: "x", expected_percent: 50 }),
      act("choose_exam_items", { ...core("d-k23-ex"), ...check, paper: exam, items: items(21, 22, 23) }),
      act("record_sitting", { this: sittingOf("own:k23-ex"), ...onPaper, student: st("vega"), kind: "exam", paper: exam, taken_on: "2027-01-09", read_at: "2027-01-09T10:00:00Z", items_total: 3, items_wrong: 1 }),
      act("record_answer", { this: answerOf("own:k23-ex", 1), student: st("vega"), sitting: sittingOf("own:k23-ex"), item: ref("item", itemKey(21)), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-09" }),
    );
    t.is("wrong by type since 2026-11-12", pick(t.rows("sql_type_wrong", { students: students("vega", "rigel", "mira"), types: [t1, t2, t3], since: "2026-11-12" }), "item_type", "wrong_pupils", "tried_pupils", "wrong_answers", "last_wrong_on"), [
      [t1, 1, 3, 1, "2027-01-06"],
      [t2, 2, 3, 3, "2027-01-06"],
      [t3, 2, 2, 2, "2027-01-09"],
    ]);
    // sql_items_met: newest result wins over older result; implicit right on graded exam; unmarked paper has empty result.
    t.yes("older then newer met item",
      act("read_sitting", { this: sittingOf(sOld), ...fromLms, student: st("rigel"), taken_on: "2026-12-15", read_at: "2026-12-15T09:00:00Z", items_total: 3, items_wrong: 1 }),
      act("record_answer", { this: answerOf(sOld, 1), student: st("rigel"), sitting: sittingOf(sOld), item: ref("item", itemKey(25)), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2026-12-15" }),
      act("read_sitting", { this: sittingOf(sNew), ...fromLms, student: st("rigel"), taken_on: "2027-01-05", read_at: "2027-01-05T09:00:00Z", items_total: 3, items_wrong: 1 }),
      act("record_answer", { this: answerOf(sNew, 1), student: st("rigel"), sitting: sittingOf(sNew), item: ref("item", itemKey(25)), number: 1, label: "1", result: "blank", try_state: "later", help: "helped", grading: "graded", opened_on: "2027-01-05" }),
      clinicOf("k23", "rigel", [29], { made_on: TODAY }),
    );
    t.is("met carries newest result and day", pick(t.rows("sql_items_met", { students: students("vega", "rigel"), items: [itemKey(21), itemKey(22), itemKey(25), itemKey(29)] }), "item", "student", "where", "result", "help", "result_day"), [
      [itemKey(21), P.vega.key, "sitting", "wrong", "alone", "2027-01-09"],
      [itemKey(22), P.vega.key, "sitting", "right", "", "2027-01-09"],
      [itemKey(25), P.rigel.key, "sitting", "blank", "helped", "2027-01-05"],
      [itemKey(25), P.rigel.key, "sitting", "blank", "helped", "2027-01-05"],
      [itemKey(29), P.rigel.key, "paper", "", "", ""],
    ]);
  },
  "K28 sql_rule_cases returns kept decisions in order, excluding typo and excused, marking copied": (t) => {
    const r = "homework_amount", its = ref("proposing_rule", r);
    const seenRow = [{ what: "rule.basis", value: "{}", key: `${r}@1`, revision: "1/1", read_at: SEED_TIME }];
    const hw = (id: string, pupil: "vega" | "mira", units: string[], more: Params = {}, decisionKey = `d-${id}`): StoreAction =>
      act("set_homework", { ...core(decisionKey), ...check, proposal_by: "code", proposal: "{}", proposal_version: `${r}@1`, rule: its, agrees: false, blind: false, seen: seenRow, homework: ref("homework", id), student: st(pupil), given_on: TODAY, due_on: NEXT_LESSON, text: `Work ${id}`, units: units.map((u) => ref("book_unit", u)), item_count: 6, free_days: 4, ...more });
    t.yes("register and give five homeworks",
      act("register_rule", { this: its, by: "code", version: "1" }),
      hw("k28-a", "vega", ["ZZ01|11|1"], { given_on: "2027-01-01" }),
      hw("k28-b", "mira", ["ZZ01|11|2"], { given_on: "2027-01-02" }),
      hw("k28-c", "vega", ["ZZ01|12|1"], { given_on: "2027-01-03" }),
      hw("k28-d", "mira", ["ZZ01|12|2"], { given_on: "2027-01-04" }),
      hw("k28-e", "vega", ["ZZ01|11|1"], { given_on: "2027-01-05", copied_day: "2027-01-05" }, `${COPIED_DECISION}k28-e`),
    );
    t.yes("check, excuse, and supersede typo",
      checkOf("k28-a", "q-k28-a", 100),
      act("check_homework", { this: ref("homework", "k28-b"), check: ref("homework_check", "q-k28-b"), state: "excused", absent_reason: "ill", blind: false, ...WHO }),
      act("set_homework", { ...core("d-k28-c-fix"), ...check, supersedes: D("d-k28-c"), correction: "typo", homework: ref("homework", "k28-c-fix"), student: st("vega"), given_on: "2027-01-03", due_on: NEXT_LESSON, text: "Fix", units: [ref("book_unit", "ZZ01|12|1")], item_count: 6, free_days: 4 }),
    );
    const got = t.rows("sql_rule_cases", { rule: r, since: "2026-01-01" });
    t.is("only a (checked), d (open), and e (copied) stay, in full order",
      got.map((x) => [x["decision"], x["pupil"], x["done_percent"], x["copied"]]),
      [
        [`${COPIED_DECISION}k28-e`, P.vega.key, "", 1],
        ["d-k28-a", P.vega.key, "100", 0],
        ["d-k28-d", P.mira.key, "", 0],
      ]);
    t.is("the units of the homework are JSON of their own column and seen is kept",
      got.map((x) => [x["choice"], (JSON.parse(String(x["units"])) as { native_key: string }[]).map((u) => u.native_key), (JSON.parse(String(x["seen"])) as { what: string }[]).map((s) => s.what)]),
      [
        ["", ["ZZ01|11|1"], ["rule.basis"]],
        ["", ["ZZ01|11|1"], ["rule.basis"]],
        ["", ["ZZ01|12|2"], ["rule.basis"]],
      ]);
  },
};
export function tellStory(store: StoryStore, name: string): Told[] {
  const t = new Teller(store, `s${Object.keys(STORIES).indexOf(name)}`);
  STORIES[name]!(t);
  return t.told;
}
