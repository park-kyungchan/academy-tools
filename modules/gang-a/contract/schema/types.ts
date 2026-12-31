/** Object types, links and value types that version 7 adds. Version 6 stays as it is; see build.ts. */
import { BYTES } from "../bounds.ts";
import * as V from "../vocabulary.ts";
import { list, must, p, ref, struct, val, type Json, type Obj, type Prop } from "./dsl.ts";

const I = "integer", B = "boolean", S = "string", D = "date";
const T = val("utc_time");

/** Who pressed, on which device, and when by the clock of that device (R56). */
const WHO: Record<string, Prop> = {
  teacher: must(ref("teacher"), "Who pressed."), device: must(S, "pc, phone or terminal.", { max: 20 }), tapped_at: must(T, "The time on the device."),
};
/** The same where another source may stand behind the object; the actions ask for it by name (`who_missing`). */
const WHO_IF_HIS: Record<string, Prop> = Object.fromEntries(Object.entries(WHO).map(([n, d]) => [n, { ...d, required: false }]));

export const valueTypes: Obj = {
  // This very name is what the engine indexes as a time (engine specs/ont/store-pg.md R11).
  utc_time: { base: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$" },
  digest: { base: "string", pattern: "^[0-9a-f]{64}$" },
  ...Object.fromEntries(Object.entries({
    verdict: V.VERDICTS, decision_kind: V.DECISION_KINDS, reason_code: V.REASON_CODES, correction: V.CORRECTIONS,
    proposer: V.PROPOSERS, outcome_verdict: V.OUTCOMES, unknown_cause: V.UNKNOWN_CAUSES, paper_kind: V.PAPER_KINDS,
    paper_state: V.PAPER_STATES, marked_why: V.MARKED_WHYS, clinic_occasion: V.CLINIC_OCCASIONS, test_kind: V.TEST_KINDS,
    stray_source: V.STRAY_SOURCES, result_source: V.RESULT_SOURCES, date_state: V.DATE_STATES, answer_result: V.RESULTS, try_state: V.TRIES,
    help_state: V.HELP, grading_state: V.GRADINGS, unit_level: V.UNIT_LEVELS, book_state: V.BOOK_STATES,
    homework_state: V.HOMEWORK_STATES, homework_how: V.HOMEWORK_HOWS, homework_on: V.HOMEWORK_ON, stuck_level: V.STUCK_LEVELS, stuck_end: V.STUCK_ENDS, note_kind: V.NOTE_KINDS,
    note_way: V.NOTE_WAYS, photo_kind: V.PHOTO_KINDS, record_state: V.RECORD_STATES,
    standard_state: V.STANDARD_STATES, calendar_kind: V.CALENDAR_KINDS, weekday: V.WEEKDAYS, report_state: V.REPORT_STATES,
    effect_kind: V.EFFECT_KINDS, effect_state: V.EFFECT_STATES,
    gate_state: V.GATE_STATES, rule_state: V.RULE_STATES, rule_fault: [...V.RULE_FAULTS, "none"], job_kind: V.JOB_KINDS, step_kind: V.STEP_KINDS,
    record_field: V.RECORD_OWN, test_level: V.TEST_LEVELS, left_kind: V.LEFT_KINDS, item_form: V.ITEM_FORMS,
  }).map(([name, values]) => [name, { base: "string", enum: [...values] } as Json])),
};

export interface TypeDef { description: string; key: "caller" | "action"; title: string; props: Record<string, Prop> }

/**
 * Two kinds of key. `caller`: the key means something (a server key, pupil and day) or the page must know it
 * before the answer (a decision). `action`: nobody needs the key beforehand, so the engine gives it.
 */
export const types: Record<string, TypeDef> = {
  teacher: { key: "caller", title: "name", description: "Someone who teaches. Key: a neutral word such as t-1.", props: {
    name: must(S, "The name as the screen shows it.", { max: 100, pii: true }),
    lms_teacher_no: p(val("key_digits"), "The LMS number of the teacher; a setting, never in code.", { pii: true }),
    active: must(B, "Teaches at present."),
  } },
  enrollment: { key: "caller", title: "class_label", description: "A pupil in the class of a teacher for a time. Key: <pupil>|<teacher>|<from_on>.", props: {
    student: must(ref("student"), "The pupil."), teacher: must(ref("teacher"), "The teacher."),
    class_label: must(S, "The class as he calls it.", { max: BYTES.short }),
    part: must(I, "Lesson part of the evening: 1 or 2."),
    weekdays: must(list(val("weekday")), "The days of the class."),
    from_on: must(D, "First lesson day; in the future for a pupil who is still to come."),
    until_on: p(D, "Last lesson day, once it is known."),
    stayed: p(B, "True when a leaving was taken back; until_on no longer holds."),
    stayed_by: p(ref("teacher"), "Who took back the leaving."),
    stayed_device: p(S, "pc, phone or terminal.", { max: 20 }),
    stayed_at: p(T, "The time on that device."),
    lms_membership_no: p(val("key_digits"), "The LMS membership this class rests on.", { pii: true }),
  } },
  book: { key: "caller", title: "title", description: "A book as he means it, over all its editions. Neutral key.", props: {
    title: must(S, "The name he uses."), series: p(S, "Series.", { max: 60 }), grade: p(S, "School grade.", { max: BYTES.grade }),
    term: p(I, "Term."), volume: p(I, "Volume."), curriculum: p(S, "Curriculum year.", { max: 20 }),
  } },
  book_edition: { key: "caller", title: "label", description: "One edition of a book. Key: its book_code, which cover, answer file and LMS share.", props: {
    book: must(ref("book"), "The book."), label: must(S, "The label with its edition."),
    course_key: p(S, "The LMS course key: an alias, new with each edition.", { max: 40 }),
    revision: p(S, "Edition as printed, such as v2.", { max: 20 }),
  } },
  book_unit: { key: "caller", title: "title", description: "A unit or section of an edition. Key: <book_code>|<unit key of the LMS>[|<step>], never the printed number, which repeats; own:<id> while the LMS does not know it.", props: {
    edition: must(ref("book_edition"), "The edition."), parent: p(ref("book_unit"), "The unit above."),
    level: must(val("unit_level"), "Large, middle, small, or a section."),
    title: must(S, "The title."), printed_no: p(S, "The number as printed.", { max: 20 }),
    position: must(I, "Order in the whole book; what comes next follows it."),
    page: p(I, "First page, when known."), paper_no: p(S, "The LMS paper of a section; the same over editions.", { max: 40 }),
    daily_basic: p(S, "The LMS number of its basic daily test, for all pupils.", { max: 40 }), daily_advanced: p(S, "The LMS number of its advanced daily test, for all pupils.", { max: 40 }),
  } },
  student_book: { key: "caller", title: "role", description: "A pupil works in an edition. Key: <pupil>|<book_code>.", props: {
    student: must(ref("student"), "The pupil."), edition: must(ref("book_edition"), "The edition."),
    role: must(S, "What the book is for.", { max: BYTES.short }), state: must(val("book_state"), "In use, finished, reference, or taken back."),
    from_on: must(D, "Since when."), until_on: p(D, "Until when."),
    role_on: p(D, "The day the role was last changed."),
    at_unit: p(ref("book_unit"), "The unit of today; the board opens there."),
    at_decision: p(ref("lesson_decision"), "The decision that put it there."),
    book_no: p(S, "The number of the book on the LMS, as a reading had it or as the LMS lists it for this pupil; a report and a clinic of wrong items ask for it.", { max: 40 }),
    ...WHO_IF_HIS,
  } },
  item_type: { key: "caller", title: "label", description: "A type of item. Key: the number of the LMS.", props: {
    label: must(S, "The type in words."), unit: p(ref("book_unit"), "Where it is taught."),
  } },
  item: { key: "caller", title: "label", description: "A problem. Key: the number of the LMS, or own:<id>.", props: {
    label: must(S, "What he calls it."), unit: p(ref("book_unit"), "Its unit."), item_type: p(ref("item_type"), "Its type."),
    difficulty: p(I, "1 to 4, as the LMS says."), written: must(B, "Needs marking by hand."), outer_key: p(S, "The lecture of the LMS behind it, which a pool of an exam asks for.", { max: 40 }),
    form: p(val("item_form"), "obj, sbj or des, as the LMS says; absent where nobody said.", { max: 3 }),
  } },
  paper: { key: "caller", title: "title", description: "A sheet made for a pupil or a class: a clinic, a daily test, an exam. Neutral key.", props: {
    title: must(S, "What stands on the paper; it holds no name of a pupil."), kind: must(val("paper_kind"), "Which paper."),
    occasion: p(val("clinic_occasion"), "Why a clinic was given."), state: must(val("paper_state"), "How far it is."),
    student: p(ref("student"), "The pupil; absent for an exam."), sources: p(list(ref("sitting")), "The tests whose wrong items it answers."),
    items: must(list(ref("item")), "The items in printed order; empty while the LMS still picks them by type."),
    types: must(list(ref("item_type")), "The types the LMS picks from; empty when he chose the items."),
    per_type: p(I, "Items for each type, when the LMS picks."), dropped: must(list(ref("item")), "Items he took out."),
    decision: p(ref("lesson_decision"), "The choice behind it."), lms_paper_no: p(S, "The number of a paper on the LMS, and of nothing else.", { max: 40 }),
    clinic_attempt: p(S, "The attempt of edu-ops behind a clinic, which is what prints it.", { max: 40 }), lms_pool_no: p(S, "The number of a pool on the LMS; it prints and assigns nothing.", { max: 40 }),
    first_no: p(I, "Its first number on the sheet it was printed on with others."), pupils: must(list(ref("student")), "Who sits an exam; else empty."),
    section: p(ref("book_unit"), "The unit of a daily test; of a clinic the section, else the unit, that all its sources share."), level: p(val("test_level"), "Which daily test."),
    ...WHO_IF_HIS,
    // Beside those who registered it: his word may come weeks later, from another device.
    marked_why: p(val("marked_why"), "Why it is marked although no result of it is entered; only his word sets it."), marked_by: p(ref("teacher"), "Who said so."),
    marked_device: p(S, "pc, phone or terminal.", { max: 20 }), marked_at: p(T, "The time on that device."),
    grade: p(S, "School grade of an exam.", { max: BYTES.grade }), made_on: must(D, "The day."), drive_file: p(S, "Where the finished file is.", { max: 200 }),
    before_waive: p(val("paper_state"), "The state before waive_paper, so a take-back of leave_out restores it."),
  } },
  exam_slot: { key: "caller", title: "meant_to_catch", description: "One number of an exam with its candidates and its purpose. Key: <paper>|<number>.", props: {
    paper: must(ref("paper"), "The exam."), number: must(I, "The number on the paper."),
    candidates: must(list(ref("item")), "What he chose between."), item: p(ref("item"), "What he chose."),
    meant_to_catch: p(S, "The mistake it is there for, written before the exam."),
    expected_percent: p(I, "How many of 100 he expects to be right."), points: p("decimal", "Points; he sets them when marking."),
    purpose_by: p(val("proposer"), "Who wrote what it is meant to catch and the share; `code`: by rule."),
  } },
  print: { key: "caller", title: "title", description: "Sheets that came out of a printer. Key: that of its effect.", props: {
    effect: must(ref("effect"), "The press behind it."), papers: must(list(ref("paper")), "The papers on it, in printed order; empty for a file that is no paper."), title: must(S, "What was printed."),
    printer: must(S, "The printer by its name in the settings.", { max: 100 }), sheets_total: must(I, "Sheets sent."),
    sheets_out: must(I, "Sheets proven or counted to be out."), printed_at: must(T, "When."),
  } },
  sitting: { key: "caller", title: "label", description: "One pupil working one test, paper or section once. Key: lms:<attempt number> or own:<id>.", props: {
    student: must(ref("student"), "The pupil."), label: must(S, "The test in words."), kind: must(val("test_kind"), "Which test."),
    source: must(val("result_source"), "Where the result was read."), paper: p(ref("paper"), "The paper, when it is ours."),
    section: p(ref("book_unit"), "The section or unit it tests."), date_state: must(val("date_state"), "Known only when the source gave the day itself."),
    taken_on: p(D, "The day, only when known."), read_at: must(T, "When it was read; the counts are as of then."),
    try_state: must(val("try_state"), "First try or later."), items_total: must(I, "How many items."), items_wrong: must(I, "How many were wrong or blank."),
    grading: must(val("grading_state"), "Ungraded while a written answer waits for him."),
    lms_points: p("decimal", "Points as the LMS counts them; written answers count as right there."),
    final_points: p("decimal", "Points after his marking, with their fraction."),
    share_counts: p(B, "Of a DailyTest on paper: he gave his points back, and the share right counts again; `final_points` then says only what he once typed."),
    points_why: p(val("correction"), "Of a DailyTest on paper: why he last changed its points; a changed mark says its own."),
    wrong_unlisted: p(I, "Wrong answers that the source only counted and did not name."), lms_paper_no: p(S, "The number of the paper it was worked on, as the LMS says.", { max: 40 }),
    ...WHO_IF_HIS,
  } },
  attempt_item: { key: "caller", title: "label", description: "One answer that is wrong, ungraded or used by a decision; right answers stay a count of the sitting. Key: <sitting>|<number>.", props: {
    student: must(ref("student"), "The pupil."), sitting: must(ref("sitting"), "The test."), item: p(ref("item"), "The problem; absent when nobody could read which."),
    section: p(ref("book_unit"), "The section it blocks."), number: must(I, "Its number on the paper."), label: must(S, "The number as he says it.", { max: 40 }),
    result: must(val("answer_result"), "The answer."), try_state: must(val("try_state"), "First try or later."), help: must(val("help_state"), "Alone or helped."),
    grading: must(val("grading_state"), "Ungraded until he marked it."), state: must(val("verdict"), "Open until he solved this very item again."),
    opened_on: must(D, "Since when it is open; its age is the height on the board."), decision: p(ref("lesson_decision"), "The last verdict on it."),
    mark: p(ref("answer_mark"), "His newest mark on it."), unsolved: p(B, "Of an exam: still unsolved after the pupils explained it to each other."), points: p("decimal", "Points of this item, where the LMS gives them."),
  } },
  answer_mark: { key: "caller", title: "result", description: "One mark of his on one answer. Never changed; a later one names it and says why. Key: m-<tap id>.<number>.", props: {
    student: must(ref("student"), "The pupil."), attempt_item: must(ref("attempt_item"), "The answer."), result: must(val("answer_result"), "What he marked."),
    was: p(val("answer_result"), "What stood there before."), corrects: p(ref("answer_mark"), "The mark it corrects."), correction: p(val("correction"), "Typo, new fact or changed mind."),
    unsolved: p(B, "Of an exam: this mark changed only whether it stayed unsolved, to this."), ...WHO, marked_at: must(T, "The time of the store."),
  } },
  section_state: { key: "caller", title: "state", description: "How one section stands for one pupil: one object, so two devices cannot leave two verdicts. Key: <pupil>|<section>.", props: {
    student: must(ref("student"), "The pupil."), section: must(ref("book_unit"), "The section."), state: must(val("verdict"), "How it stands."),
    since_on: must(D, "Since when."), decision: p(ref("lesson_decision"), "The last verdict on it."),
  } },
  lesson_decision: { key: "caller", title: "choice", description: "What every choice of his shares. Never changed; a new one corrects it. The content is in an object of its own. Key: d-<tap id>; d-copy-<...> when the copy made it out of an old record, and then it is no press (R68).", props: {
    kind: must(val("decision_kind"), "The action that made it."), teacher: must(ref("teacher"), "Who chose."), student: p(ref("student"), "About whom."),
    proposal: p(S, "What was proposed.", { max: BYTES.say }), proposal_by: must(val("proposer"), "Who proposed."), proposal_version: p(S, "Version of the rule or prompt.", { max: 80 }),
    seen: must(list(struct({ what: S, value: S, key: S, revision: S, read_at: T })), "A copy of what stood before him."),
    options: must(list(S), "What he could choose."), choice: must(S, "What he chose.", { max: 600 }),
    reason_code: p(val("reason_code"), "Why, in one press."), reason: p(S, "Why, in his words.", { max: BYTES.say }),
    expected: p(S, "What should follow.", { max: BYTES.say }), check_on: p(D, "When that is looked at."),
    blind: must(B, "The proposal was hidden."), on_paper_first: must(B, "He had chosen on paper before."),
    supersedes: p(ref("lesson_decision"), "The choice it corrects."), correction: p(val("correction"), "Typo, new fact or changed mind."),
    rule: p(ref("proposing_rule"), "The rule or prompt that proposed."), agrees: p(B, "He chose what it proposed; compared by the service, field by field."),
    copied_day: p(D, "Only of a decision that the copy made: the lesson day of the old record it stands in. It counts for that day and for no other."),
    device: must(S, "pc, phone or terminal.", { max: 20 }), tapped_at: must(T, "The time on the device."), decided_at: must(T, "The time of the store."),
  } },
  section_verdict: { key: "action", title: "verdict", description: "Content of judge_section. Never changed.", props: {
    decision: must(ref("lesson_decision"), "The choice."), student: must(ref("student"), "The pupil."),
    section: must(ref("book_unit"), "The section."), verdict: must(val("verdict"), "The verdict."),
  } },
  item_verdict: { key: "action", title: "verdict", description: "Content of judge_item. Never changed.", props: {
    decision: must(ref("lesson_decision"), "The choice."), student: must(ref("student"), "The pupil."), attempt_item: must(ref("attempt_item"), "The answer."),
    verdict: must(val("verdict"), "The verdict."), solved_again: must(B, "He saw this very item solved again."),
  } },
  next_step: { key: "action", title: "for_on", description: "Content of choose_next. Never changed.", props: {
    decision: must(ref("lesson_decision"), "The choice."), student: must(ref("student"), "The pupil."), unit: must(ref("book_unit"), "What comes next."),
    for_on: must(D, "The lesson it is for."),
  } },
  outcome: { key: "action", title: "verdict", description: "What came of a decision. Never changed; a new one corrects it.", props: {
    decision: must(ref("lesson_decision"), "The choice."), verdict: must(val("outcome_verdict"), "Held, not held, or unknown."),
    cause: p(val("unknown_cause"), "Why it is unknown."), evidence: must(list(ref("attempt_item")), "The answers it rests on; may be empty."),
    text: p(S, "In words.", { max: BYTES.say }), excused: must(B, "Marked beforehand as a day that does not count."), judged_at: must(T, "When."),
    supersedes: p(ref("outcome"), "The one it corrects."), correction: p(val("correction"), "Why it corrects."), ...WHO,
  } },
  homework: { key: "caller", title: "text", description: "Homework of one pupil from one lesson to the next, and its check. Neutral key.", props: {
    student: must(ref("student"), "The pupil."), decision: must(ref("lesson_decision"), "The choice."), given_on: must(D, "Given."), due_on: must(D, "Due."),
    text: must(S, "The homework as it stands in the record.", { max: BYTES.homework }), units: must(list(ref("book_unit")), "The sections it covers."),
    parts: p(list(struct({ line: I, on: val("homework_on"), key: S, how: val("homework_how") })), "How each line is to be done; `line` counts the lines of the text without the day, from 0. Absent: all of it is to be solved."),
    item_count: p(I, "Items, counted by code; absent when some part is unknown."),
    item_count_known: p(I, "When item_count is absent, the sum of the parts whose count is known."),
    free_days: must(I, "Days until then without closures, counted by code."),
    state: must(val("homework_state"), "Given, checked, or excused."), done_percent: p(I, "How much was done."),
    not_done: p(list(S), "The parts that were not done."), grade: p(S, "The grade he pressed.", { max: BYTES.code }),
    absent_reason: p(S, "Why he was absent.", { max: BYTES.say, pii: true }), checked_at: p(T, "When it was checked."),
    check: p(ref("homework_check"), "The check that stands."),
  } },
  homework_check: { key: "caller", title: "state", description: "One check of one homework. Never changed; a later one names it and says why. Key: q-<tap id>.", props: {
    homework: must(ref("homework"), "The homework."), student: must(ref("student"), "The pupil."), state: must(val("homework_state"), "Checked or excused; given when a check or an excuse was taken back."),
    done_percent: p(I, "How much was done."), not_done: p(list(S), "The parts that were not done."), grade: p(S, "The grade he pressed.", { max: BYTES.code }), absent_reason: p(S, "Why the pupil was absent.", { max: BYTES.say, pii: true }),
    rule: p(ref("proposing_rule"), "The rule that proposed."), proposed: p(S, "What it proposed, as canonical JSON of the fields of the press.", { max: BYTES.proposed }), proposal_version: p(S, "Version of the rule that proposed, alone or as <name>@<version>.", { max: 80 }), blind: must(B, "The proposal was hidden."), agrees: p(B, "He chose what it proposed."),
    corrects: p(ref("homework_check"), "The check it corrects."), correction: p(val("correction"), "Typo, new fact or changed mind."), ...WHO, checked_at: must(T, "The time of the store."),
  } },
  proposing_rule: { key: "caller", title: "version", description: "A rule or prompt that proposes to him. It stops when it fails, and only he starts it again. Key: its name.", props: {
    by: must(val("proposer"), "Code or a model."), version: must(S, "The version that proposes now.", { max: 80 }), state: must(val("rule_state"), "In use, or stopped because it failed."),
    counts_from: must(T, "Its cases count from here."), fault: p(val("rule_fault"), "Why it stopped."), changed_at: must(T, "Last change of version or state."),
  } },
  lesson_record: { key: "caller", title: "lesson_on", description: "The record of one pupil for one day: the text he is writing. Key: <pupil>|<day>. What he approved is a text_version.", props: {
    student: must(ref("student"), "The pupil."), lesson_on: must(D, "The day."), state: must(val("record_state"), "Draft, approved, or read back from the LMS."),
    progress: p(S, "Progress.", { max: BYTES.field, pii: true }), homework: p(S, "Homework.", { max: BYTES.field, pii: true }), lesson_memo: p(S, "Memo.", { max: BYTES.field, pii: true }),
    attendance: p(S, "Code of the LMS.", { max: BYTES.code }), daily_test: p(S, "Code of the LMS.", { max: BYTES.code }), previous_homework: p(S, "Code of the LMS; left out on a first day.", { max: BYTES.code }),
    absent_reason: p(S, "Why the pupil was absent; it goes nowhere.", { max: BYTES.say, pii: true }),
    own_fields: p(list(val("record_field")), "The fields that he typed, chose or emptied: no draft fills them again. Without it, each field with text is his."),
    told_notices: p(S, "By notice key, the lines of the memo that he said tell it, as JSON; it goes nowhere.", { max: BYTES.week, pii: true }),
    version: must(I, "Counts the approvals."), written_at: must(T, "Last change."),
  } },
  text_version: { key: "caller", title: "kind", description: "A text exactly as he approved it. Never changed. Key: x-<tap id>.", props: {
    decision: must(ref("lesson_decision"), "His press."), kind: must(val("effect_kind"), "What it is for."), student: p(ref("student"), "About whom."),
    day: must(D, "For which day."), recipient: must(S, "To whom.", { pii: true }), content: must(S, "The content as canonical JSON.", { max: 40000, pii: true }), digest: must(val("digest"), "Digest over kind, pupil, day, recipient and content."),
  } },
  effect: { key: "caller", title: "kind", description: "Something that happens outside this store because he pressed. One press, one effect. Key: e-<tap id>.", props: {
    kind: must(val("effect_kind"), "Which."), job: must(val("job_kind"), "The job that carries it out, from the view behind the digest."), subject: must(S, "Pupil key, or teacher:<key> or class:<name>.", { max: BYTES.subject }), student: p(ref("student"), "The pupil, when there is one."),
    thing: must(S, "Key of the paper or file; empty for a text.", { max: BYTES.thing }), day: must(D, "For which day."), recipient: must(S, "To whom or to which printer.", { pii: true }),
    digest: must(val("digest"), "What he approved."), base: must(S, "Digest of the row on the LMS as he saw it; empty when there is none.", { max: 64 }),
    content: must(S, "The content as canonical JSON.", { max: 40000, pii: true }), uses: must(list(struct({ type: S, key: S, revision: S })), "What the content was made from, with the revision he saw."),
    teacher: must(ref("teacher"), "Who pressed."), decision: p(ref("lesson_decision"), "The approval of a text."), paper: p(ref("paper"), "The paper that is made or assigned."), papers: must(list(ref("paper")), "The papers that a print or a file holds, in printed order; else empty."),
    device: WHO["device"]!, tapped_at: WHO["tapped_at"]!,
    state: must(val("effect_state"), "Where it is."), requested_at: must(T, "When he pressed."), yes_at: must(T, "When he last said yes."),
    turn_at: must(S, "When its turn came; empty before.", { max: 20 }), not_there_at: must(S, "First reading that found nothing; empty before.", { max: 20 }),
    held: must(B, "The store was restored; look first."), ask_him: must(B, "No reading can settle it; the screen asks him."), ask_why: p(S, "Which question: how_many_sheets, printer_may_still_print, or the reason of another look.", { max: 100 }), sheets_total: must(I, "Sheets of a print, else 0."), sheets_out: p(I, "Sheets known to be out."),
    reason: p(S, "Reason code of edu-ops or of the machine.", { max: 100 }), readback: p(S, "What the call or the look gave back, as canonical JSON (effect/trace.ts).", { max: 600 }),
    replaced_by: p(S, "Key of the press that took its place.", { max: 100 }), sending_at: p(T, "Written before the call."), settled_at: p(T, "When it ended."),
    plan_dir: p(S, "Where the files of the plan lie, for a look after a crash. Files gone: look without them, never call.", { max: 200 }),
    there: p(S, "What stood on the other side when it was refused, to be read beside his own.", { max: 8000, pii: true }),
  } },
  stray_effect: { key: "caller", title: "what", description: "Something that went out and that this store does not know, found after a restore in the journal of the runner or a ledger of edu-ops. Nothing of its kind goes out before he has seen it. Key: <source>:<id there>.", props: {
    kind: must(val("effect_kind"), "Which kind it is, and which kind waits for him."), source: must(val("stray_source"), "Where it was found."),
    subject: must(S, "Pupil key, teacher:<key>, class:<name>, or empty when the ledger does not say.", { max: BYTES.subject }), day: p(D, "For which day, when known."),
    what: must(S, "What the ledger says of it.", { max: 600, pii: true }), found_at: must(T, "When it was found."), seen: must(B, "He has looked."),
  } },
  effect_gate: { key: "caller", title: "state", description: "How far a kind of effect is opened. A kind without one is locked. Key: the kind.", props: {
    kind: must(val("effect_kind"), "The kind."), state: must(val("gate_state"), "For one subject, or for all."), subject: must(S, "The one he named: pupil key, teacher:<key> or class:<name>.", { max: BYTES.subject }),
    named_at: must(T, "Effects requested after it count, and one of the same subject that was still open then."), teacher: must(ref("teacher"), "Who opened it."), opened_at: p(T, "When he opened it for all."),
  } },
  store_restore: { key: "caller", title: "since", description: "One restore, with the presses that this store lost, also when there are none: a later restore is seen by its absence. Until he has looked, no text is approved and no effect requested. Key: r-<found_at>.", props: {
    since: must(S, "From when on something may be missing; empty when unknown.", { max: 20 }), found_at: must(T, "When it was found."), lost: must(I, "How many presses are missing."),
    presses: must(list(struct({ at: S, do: S, object: S, student: S })), "The newest 60 of them: time, press, object and pupil."), seen: must(B, "He has looked."),
  } },
  stuck_point: { key: "caller", title: "concept", description: "An idea a pupil could not write down. Stays until he can, or until the teacher closes it (his). Neutral key.", props: {
    student: must(ref("student"), "The pupil."), concept: must(S, "In the teacher's words.", { max: BYTES.say }), level: must(val("stuck_level"), "Nothing, partly, or only spoken."),
    unit: p(ref("book_unit"), "Where."), found_on: must(D, "When."), ask_on: must(D, "When to ask again."), open: must(B, "Still stuck."),
    end: p(val("stuck_end"), "How it ended."), end_reason: p(S, "Why he closed it.", { max: BYTES.say }), ended_on: p(D, "When."),
    ask_unit: p(ref("book_unit"), "The unit at whose beginning it is asked once more."), asked_on: p(D, "The day in Seoul he last asked it again."), ...WHO,
  } },
  standard: { key: "caller", title: "title", description: "A rule he works by. Neutral key.", props: {
    title: must(S, "In short."), decides: must(val("decision_kind"), "Which decision it helps."), state: must(val("standard_state"), "In use, stopped by code, or retired by him."),
    why: p(S, "Why it was stopped or retired.", { max: BYTES.say }),
  } },
  standard_version: { key: "caller", title: "text", description: "One wording of a standard. Never changed. Key: <standard>|<number>.", props: {
    standard: must(ref("standard"), "The standard."), number: must(I, "Counts up."), text: must(S, "The wording.", { max: BYTES.standard }),
    decision: must(ref("lesson_decision"), "His press."),
  } },
  standard_exception: { key: "caller", title: "text", description: "What is different for one pupil until his book ends. Neutral key.", props: {
    student: must(ref("student"), "The pupil."), standard: p(ref("standard"), "The standard it bends."), about: must(S, "Which default, such as daily_test_advanced.", { max: 80 }),
    text: must(S, "In his words.", { max: BYTES.say }), until_book: p(ref("student_book"), "Ask again when this book ends."), ended: must(B, "No longer holds."),
  } },
  calendar_day: { key: "caller", title: "label", description: "A closed, moved, extra or exam day, for all or for one pupil. Key: <day>|all or <day>|<pupil>.", props: {
    day: must(D, "The day."), kind: must(val("calendar_kind"), "What it is."), label: must(S, "In words."), student: p(ref("student"), "The pupil, when it is for one."),
  } },
  field_note: { key: "caller", title: "text", description: "A talk with a pupil, or a thought, as he summed it up on the way. No sound is kept. Neutral key.", props: {
    student: p(ref("student"), "The pupil; a thought may have none."), kind: must(val("note_kind"), "Talk or thought."), way: must(val("note_way"), "Spoken or typed."),
    text: must(S, "His summary.", { max: BYTES.field, pii: true }), noted_at: must(T, "When."), seen: must(B, "Shown at a lesson and read."),
    unit: p(ref("book_unit"), "Where the pupil stood in the book that day."), teacher: WHO["teacher"]!, device: WHO["device"]!,
  } },
  photo: { key: "caller", title: "kind", description: "A photo of a sheet or a contents page. The file lies outside the store. Key: its digest.", props: {
    student: p(ref("student"), "The pupil, when it is his sheet."), kind: must(val("photo_kind"), "What it shows."), edition: p(ref("book_edition"), "The book of a contents page."),
    digest: must(val("digest"), "Digest of the file."), file: must(S, "Path below the photo directory of the service.", { max: 200 }), taken_at: must(T, "When."), seen: must(B, "Shown at a lesson and read."),
    teacher: WHO["teacher"]!, device: WHO["device"]!,
  } },
  cism_week: { key: "caller", title: "week", description: "His weekly report to the vice-principal while he writes it. Key: <teacher>|<monday>.", props: {
    teacher: must(ref("teacher"), "Whose report."), week: must(D, "The Monday of the week."), state: must(val("record_state"), "Draft, approved, or read back from the LMS."),
    fields: must(list(struct({ field: S, before: S, proposal: S, text: S, evidence: list(S) })), "Each field: what stood there, what is proposed, his text, and what it rests on."), written_at: must(T, "Last change."),
  } },
  book_report: { key: "caller", title: "state", description: "The report on a finished book, for the vice-principal. Key: <pupil>|<book_code>.", props: {
    student: must(ref("student"), "The pupil."), student_book: must(ref("student_book"), "The book."), state: must(val("report_state"), "How far it is."),
    missing: must(list(ref("book_unit")), "Sections without a result; he then holds it back or goes on."), made_at: must(T, "When the data was read."),
    drive_file: p(S, "Where the file is.", { max: 200 }), submitted_on: p(D, "The day he handed it in."),
    gaps_accepted: p(list(ref("book_unit")), "The gaps with which he goes on; asked again only when they change."),
  } },
  lesson_step: { key: "caller", title: "step", description: "Preview or blank test of one unit, done or not. Never changed; the newest counts. Key: s-<tap id>.", props: {
    student: must(ref("student"), "The pupil."), unit: must(ref("book_unit"), "The unit."), step: must(val("step_kind"), "Preview video or blank test."), done: must(B, "Done, or not done."),
    on_day: must(D, "The lesson day."), takes_back: p(ref("lesson_step"), "The step entry it takes back; a row with this counts for nothing, and the row it names counts no more."), ...WHO,
  } },
  left_out: { key: "caller", title: "what", description: "Something that will not be done, by his word, so that it hangs out no longer. A later word of the same key takes its place. Key: <what>|<object>.", props: {
    what: must(val("left_kind"), "What is left out."), object: must(S, "Of which object: its key, <pupil>|<day> for homework, <paper>|<pupil> for the marks of an exam.", { max: 200 }),
    student: p(ref("student"), "The pupil; a week has none."), on_day: must(D, "The day he said it."), in_force: must(B, "False once he took it back."), takes_back: p(S, "Key of the leave_out entry this press takes back.", { max: 200 }), ...WHO,
  } },
};

/** Optional properties on types of version 6: counselling LMS tick, and the last day of a class notice. */
export const addedProps: Record<string, Record<string, Prop>> = {
  counseling: { entered_on: p(D, "The day he entered it on the LMS by hand; no command can.") },
  reminder: { until_on: p(D, "The last day a notice for the whole class holds; without it, 14 days after due.") },
};

/** `[link, from, property, to, reverse]`; a list property makes the link many to many. */
export const links: readonly (readonly [string, string, string, string, string])[] = Object.entries(types).flatMap(([from, t]) =>
  Object.entries(t.props).flatMap(([prop, d]) => {
    const one = refOf(d.type);
    const many = typeof d.type === "object" && d.type !== null && !Array.isArray(d.type) && "array" in d.type ? refOf(d.type["array"]!) : null;
    const to = one ?? many;
    return to ? [[`${from}_${prop}`, from, prop, to, `${prop}_of_${from}`] as const] : [];
  }));

export function refOf(t: Json): string | null {
  return typeof t === "object" && t !== null && !Array.isArray(t) && typeof t["ref"] === "string" ? t["ref"] : null;
}
