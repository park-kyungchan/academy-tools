/**
 * Everything he can press, as the page sends it: `POST /api/press`. One message, one tap id, one answer.
 * A press names what it saw; the service never guesses it.
 */
import { z } from "zod";
import { BYTES, bytesIn, weekField, within } from "../bounds.ts";
import { MAX_EXAM_ITEMS } from "../ops/table.ts";
import * as V from "../vocabulary.ts";
import { tapId } from "../keys.ts";

export const day = z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/, "YYYY-MM-DD");
export const utc = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/, "UTC to the second");
const key = z.string().min(1).max(200).meta({ key: true });
const keys = z.array(key).max(200);
/** A key with a name in it, which the store counts in bytes. */
const named = (bytes: number) => within(bytes).meta({ key: true, bytes });
const subject = named(BYTES.subject);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const line = within(BYTES.say);
const title = within(BYTES.title);
/** What stands on a paper is also its name on the LMS, which takes 120 letters. */
const paperTitle = z.string().min(1).max(120).meta({ bytes: BYTES.paper });
/** A number of the LMS. */
const lmsNumber = z.string().regex(/^[0-9]{1,32}$/);
const points = z.string().regex(/^[0-9]+([.][0-9]+)?$/);
const correction = z.enum(V.CORRECTIONS);
/** The fields of a press that a rule proposed, by their names in that press; the service compares them, a list as a set (R47). */
const proposed = z.record(z.string(), z.unknown());
/** How many pages of the view were in sight (R49); the service refuses fewer than the view of this digest has. */
const pagesShown = z.number().int().min(1);

/** What every press carries. */
const tap = z.object({
  tap: tapId,
  /** The time on the device; a tap kept offline arrives much later. */
  at: utc,
  device: z.enum(["pc", "phone", "terminal"]),
  /**
   * Revision of each object the page showed and this press changes, by `<type>:<key>`, and "" for one that was not there. Old, or "" for
   * one that is there now: a question comes back. What a press writes over must be named (`writesOver` in saw.ts).
   */
  saw: z.record(z.string(), z.string()),
});

/** What a decision adds: the part of `lesson_decision` that only the page knows. */
export const decided = z.object({
  /** What was proposed; "nobody" when no proposal stood there or it was hidden and none was made. */
  proposal_by: z.enum(V.PROPOSERS), proposal: line.optional(), proposal_version: within(80, 0).optional(),
  /** A copy of what stood before him, not a pointer: the moment must be rebuilt later (criterion 2). */
  seen: z.array(z.object({ what: z.string().max(100), value: z.string().max(600), key: z.string().max(200), revision: z.string().max(200), read_at: utc })).max(60),
  options: z.array(within(BYTES.short, 0)).min(1).max(30),
  reason_code: z.enum(V.REASON_CODES).optional(), reason: line.optional(),
  blind: z.boolean(), on_paper_first: z.boolean(),
  /** Key of the decision this one corrects, and why. */
  supersedes: key.optional(), correction: z.enum(V.CORRECTIONS).optional(),
  expected: line.optional(), check_on: day.optional(),
  /** The `proposing_rule` behind the proposal, by its key, and what it proposed. */
  rule: key.optional(), proposed: proposed.optional(),
});
export type Decided = z.infer<typeof decided>;

const decision = tap.extend({ decided });

const judgeSection = decision.extend({ do: z.literal("judge_section"), section_state: key, verdict: z.enum(V.VERDICTS), on: day,
  /** Open items he settles with the same press, for `waived` and `checked_on_paper`; each gets a verdict of its own. */
  with_items: keys });
const judgeItem = decision.extend({ do: z.literal("judge_item"), attempt_item: key, verdict: z.enum(V.VERDICTS), solved_again: z.boolean() });
/** Of a clinic: more than one paper takes (`CLINIC_ITEMS`) comes in, so that the refusal can say what is too much. */
export const CLINIC_ITEMS = 200;
const manyKeys = z.array(key).max(2000);
const chooseClinic = decision.extend({ do: z.literal("choose_clinic"), student: key, kind: z.enum(V.CLINIC_KINDS), occasion: z.enum(V.CLINIC_OCCASIONS), title: paperTitle,
  sources: keys, /** Of a search without a test; else the place that the sources share. */ section: key.optional(), items: manyKeys, types: keys, per_type: z.number().int().min(1).max(20).optional(), dropped: manyKeys, on: day,
  /** An earlier chosen clinic paper of this pupil and kind that this one replaces and waives. */ replaces: key.optional() });
const setHomework = decision.extend({ do: z.literal("set_homework"), student: key, given_on: day, due_on: day, text: within(BYTES.homework), units: keys,
  /** How each line is to be done (R19). A line in his own words has none. */
  parts: z.array(z.object({ line: z.number().int().min(0).max(200), on: z.enum(V.HOMEWORK_ON), key, how: z.enum(V.HOMEWORK_HOWS) })).max(100).optional(), item_count: z.number().int().min(0).optional(), item_count_known: z.number().int().min(0).optional(), free_days: z.number().int().min(0) });
const chooseNext = decision.extend({ do: z.literal("choose_next"), student_book: key, unit: key, for_on: day });
const chooseExam = decision.extend({ do: z.literal("choose_exam_items"), paper: key, items: keys.min(1).max(MAX_EXAM_ITEMS) });
const settles = z.object({
  rule: key,
  settings: z.object({ days_per_unit: z.number().positive(), most_units: z.number().int().min(1).max(4) }),
  offer: z.object({
    met_now: z.number().int().min(0),
    met_new: z.number().int().min(0),
    of: z.number().int().min(0),
    pupils: z.number().int().min(0),
    cases: z.array(key).max(200),
    back: z.literal(true).optional(),
  }),
});
const adoptStandard = decision.extend({ do: z.literal("adopt_standard"), standard: key,
  /** For the first wording of a new standard: its title, and which decision it helps. */
  opens: z.object({ title, decides: z.enum(V.DECISION_KINDS) }).optional(),
  number: z.number().int().min(1), text: within(BYTES.standard),
  /** Q13: adopt an offered setting (or go back with `offer.back: true`) and renew the rule in one batch. */
  settles: settles.optional() });
const retireStandard = decision.extend({ do: z.literal("retire_standard"), standard: key, why: line });

/**
 * [Save] of a text, and [Send]. The page sends back the digest it was shown with the text; the service makes
 * the digest anew from what it is about to queue and refuses when they differ (`text_not_shown`).
 */
const approveText = decision.extend({ do: z.literal("approve_text"), kind: z.enum(V.TEXT_EFFECTS), subject, student: key.optional(), day, recipient: key, digest,
  content: z.record(z.string(), z.unknown()), base: z.union([digest, z.literal("")]), decisions: keys,
  /** Every test behind the text (R48); the page may add one, never leave one out. */
  sittings: keys, pages_shown: pagesShown,
  /** The open effect whose place it takes, by name. */
  replaces: key.optional() });
/** [Print], and the other things that are no text. */
const request = tap.extend({ do: z.literal("request_effect"), kind: z.enum(V.OTHER_EFFECTS), subject, student: key.optional(), thing: named(BYTES.thing),
  /** `paper` is the one that is made or assigned; `papers` is what a print or a file holds, in printed order (R60), else empty. */
  paper: key.optional(), papers: keys, day, recipient: key, digest,
  content: z.record(z.string(), z.unknown()), base: z.union([digest, z.literal("")]), sheets_total: z.number().int().min(0), pages_shown: pagesShown, replaces: key.optional() });
/** After a restore: he has looked at a call that the store does not know; its kind may go out again. */
const stray = tap.extend({ do: z.literal("see_stray"), stray: key });
const cancel = tap.extend({ do: z.literal("cancel"), effect: key });
const stillYes = tap.extend({ do: z.literal("still_yes"), effect: key });
/** For a clinic, paper or pool that he saw there he types the number it shows (R35); only a clinic may show none. */
const hisWord = tap.extend({ do: z.literal("his_word"), effect: key, happened: z.boolean(), number: lmsNumber.optional(), no_number: z.literal(true).optional() });
/** `printer_stopped`: he switched the printer off or cleared its queue (R51). */
const sheets = tap.extend({ do: z.literal("count_sheets"), effect: key, sheets: z.number().int().min(0), printer_stopped: z.boolean() });
/** One kind of effect for one subject, and later for all (R17). */
const nameFirst = tap.extend({ do: z.literal("name_first"), kind: z.enum(V.EFFECT_KINDS), subject });
const openKind = tap.extend({ do: z.literal("open_kind"), kind: z.enum(V.EFFECT_KINDS) });
/** He has looked at the presses that a restore lost (R53). */
const seeRestore = tap.extend({ do: z.literal("see_restore"), restore: key });
/** Only he starts a stopped rule again (R47). */
const startRule = tap.extend({ do: z.literal("start_rule"), rule: key });

/** `saw` holds the homework. A check that corrects an earlier one says why; the service names the one that stood (R42). */
const checkHomework = tap.extend({ do: z.literal("check_homework"), homework: key, all_done: z.boolean(), not_done: z.array(within(BYTES.say, 0)).max(30), done_percent: z.number().int().min(0).max(100), grade: within(BYTES.code, 0).optional(), absent_reason: line.optional(),
  correction: correction.optional(), rule: key.optional(), proposed: proposed.refine((x) => bytesIn(JSON.stringify(x)) <= BYTES.proposed, { message: `at most ${BYTES.proposed} bytes` }).optional(), blind: z.boolean() });
/** Takes a check or an excuse back to `given` (R42). Carries no reason: it always writes `correction: "typo"`. `saw` holds the homework. */
const uncheckHomework = tap.extend({ do: z.literal("uncheck_homework"), homework: key });
const writeRecord = tap.extend({ do: z.literal("write_record"), student: key, day, text: z.object({ progress: within(BYTES.field, 0), homework: within(BYTES.field, 0), lesson_memo: within(BYTES.field, 0), attendance: within(BYTES.code, 0), daily_test: within(BYTES.code, 0), previous_homework: within(BYTES.code, 0) }).partial(),
  /** Of these fields, those that he typed, chose or emptied; `given_back`: those that follow the draft again. Both join what stands. */
  own_fields: z.array(z.enum(V.RECORD_OWN)).max(V.RECORD_OWN.length).optional(), given_back: z.array(z.enum(V.RECORD_OWN)).max(V.RECORD_OWN.length).optional(),
  /** All the notices that the memo tells now, each by its key with the lines that say it. */
  notices: z.record(key, z.array(within(BYTES.reminder, 0)).max(50)).refine((n) => bytesIn(JSON.stringify(n)) <= BYTES.week, { message: `at most ${BYTES.week} bytes` }).optional() });
/**
 * The marks of what was printed: only the wrong numbers (his, A4), always the whole list, over the whole sheet. `papers` are those of
 * the sheet; the service splits the numbers by `first_no` (R60). `item` is left out when nobody could read it, `student` names the
 * pupil of an exam, `unsolved` a number that stayed unsolved after the pupils explained it to each other.
 * `final_points`: of exactly one DailyTest, the points that he typed instead of the share right (R23); empty gives them back to the
 * share. Left out, nothing is said about points: where he typed some and the marks change now, the store asks (`points_missing`).
 */
const markPaper = tap.extend({ do: z.literal("mark_paper"), papers: keys.min(1), student: key.optional(), on: day, items_total: z.number().int().min(1),
  wrong: z.array(z.object({ number: z.number().int().min(1), item: key.optional(), blank: z.boolean(), unsolved: z.boolean().optional() })).max(200), final_points: z.union([points, z.literal("")]).optional(), correction: correction.optional() });
/** His marks on all written answers of a test, in one press; the store refuses while one is left (`answers_unmarked`). */
const markAnswers = tap.extend({ do: z.literal("mark_answers"), sitting: key, answers: z.array(z.object({ attempt_item: key, result: z.enum(["right", "wrong", "blank"]) })).min(1).max(60), final_points: points.optional(), correction: correction.optional() });
const stuck = tap.extend({ do: z.literal("note_stuck"), student: key, concept: line, level: z.enum(V.STUCK_LEVELS), unit: key.optional(), on: day, ask_on: day,
  /** The unit at whose beginning it is asked once more. */
  ask_unit: key.optional() });
/** Asked again, still stuck. */
const askStuck = tap.extend({ do: z.literal("ask_stuck"), stuck_point: key, level: z.enum(V.STUCK_LEVELS), ask_on: day, ask_unit: key.optional() });
const unstuck = tap.extend({ do: z.literal("close_stuck"), stuck_point: key, end: z.enum(V.STUCK_ENDS), reason: line.optional(), on: day });
const note = tap.extend({ do: z.literal("keep_note"), student: key.optional(), kind: z.enum(V.NOTE_KINDS), way: z.enum(V.NOTE_WAYS), text: within(BYTES.field),
  /** Where the pupil stood in the book that day. */
  unit: key.optional() });
/** The file goes first by `PUT /api/photo/<digest>`; this press ties it to pupil and time. */
const photo = tap.extend({ do: z.literal("keep_photo"), student: key.optional(), kind: z.enum(V.PHOTO_KINDS), edition: key.optional(), digest });
const read = tap.extend({ do: z.literal("mark_read"), what: z.enum(["field_note", "photo"]), key });
const counselling = tap.extend({ do: z.literal("keep_counselling"), student: key, day, step: z.enum(["prepare", "result", "close", "entered"]), text: within(BYTES.talk, 0), purpose: within(BYTES.purpose).optional(),
  /** Points not said: each becomes a reminder without a day, which every form shows until the next result. `closes`: what this result took in or kept, and the promise that it corrects. */
  left: z.array(within(BYTES.reminder)).max(30), promise: z.object({ text: within(BYTES.reminder), due: day }).optional(), closes: keys,
  /** The counselling of an earlier day whose form led to no talk then: this call is the one it was made for. */
  form_of: key.optional() });
const cismWeek = tap.extend({ do: z.literal("write_cism"), week: day, fields: z.array(z.object({ field: key, before: weekField(0), proposal: weekField(0), text: weekField(0), evidence: keys })).max(80) });
const bookReport = tap.extend({ do: z.literal("move_book_report"), book_report: key, state: z.enum(["held_back", "submitted", "go_on", /** He had not handed it in after all. */ "not_handed_in"]), on: day,
  /** With `go_on`: the units without a result that he saw and goes on with. */
  gaps: keys.optional() }).refine((p) => (p.state === "go_on") === (p.gaps !== undefined), { path: ["gaps"], message: "go_on names the gaps he saw, and nothing else does" });

/** What came of a decision (R55). A later word names the outcome that stood, and why it corrects it. */
const recordOutcome = tap.extend({ do: z.literal("record_outcome"), decision: key, verdict: z.enum(V.OUTCOMES), cause: z.enum(V.UNKNOWN_CAUSES).optional(), evidence: keys, text: line.optional(), excused: z.boolean(),
  supersedes: key.optional(), correction: correction.optional() });

// ---- Steps, papers and what is left ----
const keepStep = tap.extend({ do: z.literal("keep_step"), student: key, unit: key, step: z.enum(V.STEP_KINDS), done: z.boolean(), on: day, takes_back: key.optional() });
/** A DailyTest that lies on the LMS already, by its number. `replaces_no`: confirms replacing a different standing number on the unit. */
const takeTest = tap.extend({ do: z.literal("take_test"), student: key, unit: key, level: z.enum(V.TEST_LEVELS), number: lmsNumber, title: paperTitle, on: day, replaces_no: z.boolean().optional() });
/** `items`: all of the paper as they were read, in their order; `dropped`: those of them that go. The service keeps the difference as the items of the paper. */
const takeOut = tap.extend({ do: z.literal("take_out"), paper: key, items: keys, dropped: keys });
/** It will not be done (R59). `object` is the key that `sql_unfinished` gives; a week has no pupil. `in_force` false takes the word back; a paper needs `takes_back`. */
const leaveOut = tap.extend({ do: z.literal("leave_out"), what: z.enum(V.LEFT_KINDS), object: key, student: key.optional(), on: day, in_force: z.boolean(), takes_back: key.optional() });
/** This paper is done, and no result of it is or will be entered here: it waits no longer, and its items count as met. */
const callMarked = tap.extend({ do: z.literal("call_marked"), paper: key, why: z.enum(V.MARKED_WHYS) });
const remind = tap.extend({ do: z.literal("remind"), student: key.optional(), reminder: key.optional(), text: within(BYTES.reminder), kind: z.enum(V.REMINDER_KINDS), due: day, until_on: day.optional() });
const reminded = tap.extend({ do: z.literal("reminded"), reminder: key });

// ---- Books, exams ----
const endBook = tap.extend({ do: z.literal("end_book"), student_book: key, on: day });
const checkBookReport = tap.extend({ do: z.literal("check_book_report"), student_book: key, missing: keys });
/** For a grade with its pupils, or for one pupil; both or none is refused by the store (`exam_for_whom`). */
const beginExam = tap.extend({ do: z.literal("begin_exam"), paper: key, title: paperTitle, grade: within(BYTES.grade).optional(), student: key.optional(), on: day, pupils: keys });
const setExamSlot = tap.extend({ do: z.literal("set_exam_slot"), paper: key, number: z.number().int().min(1).max(MAX_EXAM_ITEMS), candidates: keys, item: key.optional(), meant_to_catch: title.optional(), expected_percent: z.number().int().min(0).max(100).optional(), points: points.optional(), /** `code`: written by rule. Left out with a purpose: his. */ purpose_by: z.enum(V.PROPOSERS).optional() });
/** A book of the LMS by its edition, or one that nobody knows yet by its name and page (his, B6 of round 6). */
const beginBook = tap.extend({ do: z.literal("begin_book"), student: key, edition: key.optional(), own: z.object({ title, page: z.number().int().min(1) }).optional(), role: within(BYTES.short), on: day,
  /** The number of the book as the LMS lists it for this pupil, when it has one. */
  book_no: lmsNumber.optional() })
  .refine((p) => (p.edition === undefined) !== (p.own === undefined), { path: ["edition"], message: "either an edition or a book of his own" });
/** Takes back a book begun by mistake while nothing hangs on it. The row stays readable. */
const unbeginBook = tap.extend({ do: z.literal("unbegin_book"), student_book: key });
/** Changes the role of a book at any time, kept with its day. */
const setBookRole = tap.extend({ do: z.literal("set_book_role"), student_book: key, role: within(BYTES.short) });

// ---- Pupil, class, days ----
/** "Not here", and "Here" when the pupil came after all. With `homework` the check goes with it. */
const notHere = tap.extend({ do: z.literal("not_here"), student: key, day, here: z.boolean(), reason: z.enum(V.ABSENT_REASONS).optional(), homework: key.optional() });
/** The text that stands on the LMS is kept in our store as the saved one. `digest`: `baseDigest` of the text he was shown. */
const keepThere = tap.extend({ do: z.literal("keep_there"), what: z.enum(V.THERE_KINDS), object: key, digest });
const CLASS_FIELDS = ["name", "class_label", "part", "weekdays", "from_on"] as const;
/**
 * `lms`: the number of the pupil there; without it the LMS does not have this pupil yet. `student`: the one who is here already and only
 * gets that number, and then nothing else is needed; `another`: his "No" to "The same pupil?". The store refuses a part that is not 1 or 2 by name.
 */
const takeIn = tap.extend({ do: z.literal("take_in"), student: key.optional(), another: z.literal(true).optional(), name: within(BYTES.name).optional(), lms: lmsNumber.optional(), class_label: within(BYTES.short).optional(), part: z.number().int().optional(), weekdays: z.array(z.enum(V.WEEKDAYS)).min(1).max(7).optional(), from_on: day.optional() })
  .refine((p) => p.student === undefined || (p.lms !== undefined && p.another === undefined), { path: ["student"], message: "the pupil who is here already gets a number, and is no other one" })
  .refine((p) => p.student !== undefined || CLASS_FIELDS.every((n) => p[n] !== undefined), { path: ["name"], message: "a new pupil has a name, a class, a part, days and a first day" });
/**
 * On the card of a pupil who is here already: comes back, or changes class, part or weekdays from a day on. `ends` names the time in the
 * class that runs now and gives way the day before; without it he is in no class of this teacher.
 */
const joinClass = tap.extend({ do: z.literal("join_class"), student: key, ends: key.optional(), class_label: within(BYTES.short), part: z.number().int(), weekdays: z.array(z.enum(V.WEEKDAYS)).min(1).max(7), from_on: day });
const endClass = tap.extend({ do: z.literal("end_class"), enrollment: key, until_on: day });
/** Takes back a leaving that was a mistake; first start date, part and days stay as they were. */
const stayInClass = tap.extend({ do: z.literal("stay_in_class"), enrollment: key });
const setException = tap.extend({ do: z.literal("set_exception"), student: key, about: z.enum(V.EXCEPTION_KINDS), text: line, until_book: key.optional(),
  /** The one it takes the place of, such as that of the book that ends: both in one batch. */
  replaces: key.optional() });
const endException = tap.extend({ do: z.literal("end_exception"), exception: key });
/** One day of the calendar, for all or for one pupil. */
const setDay = tap.extend({ do: z.literal("set_day"), day, kind: z.enum(V.CALENDAR_KINDS), label: title, student: key.optional() });

export const press = z.discriminatedUnion("do", [
  judgeSection, judgeItem, chooseClinic, setHomework, chooseNext, chooseExam, adoptStandard, retireStandard, approveText,
  request, stray, cancel, stillYes, hisWord, sheets, checkHomework, uncheckHomework, writeRecord, markPaper, markAnswers, stuck, unstuck, note, photo, read, counselling, cismWeek, bookReport,
  nameFirst, openKind, seeRestore, startRule, recordOutcome, keepStep, takeTest, askStuck, takeOut, leaveOut, callMarked, remind, reminded, endBook, checkBookReport, beginExam, setExamSlot,
  beginBook, unbeginBook, setBookRole, notHere, keepThere, takeIn, joinClass, endClass, stayInClass, setException, endException, setDay,
]);
export type Press = z.infer<typeof press>;
export type PressName = Press["do"];
export const PRESS_NAMES = press.options.map((o) => o.shape.do.value) as PressName[];

/**
 * What the page may keep while the service or the line is away, and send later. Nothing that leaves the
 * house, and nothing that speaks of an effect whose state the page cannot know (DESIGN, "Something is down").
 */
export const OFFLINE: ReadonlySet<PressName> = new Set<PressName>([
  "judge_section", "judge_item", "choose_clinic", "set_homework", "choose_next", "choose_exam_items", "check_homework", "uncheck_homework", "write_record",
  "mark_paper", "mark_answers", "note_stuck", "close_stuck", "keep_note", "keep_photo", "mark_read", "keep_counselling", "write_cism",
  "record_outcome", "keep_step", "move_book_report", "ask_stuck", "take_out", "leave_out", "call_marked", "remind", "reminded", "end_book", "begin_exam", "set_exam_slot",
  "begin_book", "unbegin_book", "set_book_role", "not_here", "take_in", "join_class", "end_class", "stay_in_class", "set_exception", "end_exception", "set_day",
]);
/** Shown on the phone as "ready for the PC" (his, D4). */
export function onlyOnPc(p: Press): boolean {
  return (p.do === "request_effect" && p.kind === "print") || (p.do === "approve_text" && (p.kind === "alimtalk" || p.kind === "study_report"));
}
