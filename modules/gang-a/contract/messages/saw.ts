/** Which objects a press writes over, and what it must say it saw of them (R23). Pure: the page fills `saw` by it, the service asks the same. */
import { leftKey, paperKey, recordKey, studentBookKey } from "../keys.ts";
import { ruleName } from "../rules.ts";
import type { Press } from "./press.ts";

/** The paper that a choice made: both have their keys from the tap. */
export const paperOf = (decision: string | undefined): string | undefined => (decision?.startsWith("d-") ? paperKey(decision.slice(2)) : undefined);

/**
 * By `<type>:<key>`, every object that stands there already and that this press changes: a page that slept, or that forgot it, would replace
 * a newer word without a trace. `saw` names each, with "" for one that was not there; one that is there and is not named is a question. The
 * test `saw.test.ts` holds this list against the rules of the actions, so a new press cannot be forgotten; what only follows from a press,
 * such as a test that is graded with its last mark, stands there with its reason. What only adds an object, or names the one it corrects, is
 * not here.
 */
export function writesOver(p: Press, teacher: string): string[] {
  const all = (type: string, keys: readonly string[]): string[] => keys.map((k) => `${type}:${k}`), maybe = (type: string, key: string | undefined): string[] => (key === undefined ? [] : [`${type}:${key}`]);
  switch (p.do) {
    // ---- Decisions ----
    case "judge_section": return [`section_state:${p.section_state}`, ...all("attempt_item", p.with_items)];
    case "judge_item": return [`attempt_item:${p.attempt_item}`];
    case "choose_clinic": return [...new Set([...maybe("paper", p.replaces), ...maybe("paper", paperOf(p.decided.supersedes))])];
    case "choose_next": return [`student_book:${p.student_book}`];
    case "choose_exam_items": return [`paper:${p.paper}`];
    case "adopt_standard": return [`standard:${p.standard}`, ...(p.settles ? [`proposing_rule:${ruleName(p.settles.rule)}`] : [])];
    case "retire_standard": return [`standard:${p.standard}`];
    // ---- The lesson ----
    case "check_homework": case "uncheck_homework": return [`homework:${p.homework}`];
    case "write_record": return [`lesson_record:${recordKey(p.student, p.day)}`];
    case "not_here": return [`lesson_record:${recordKey(p.student, p.day)}`, ...maybe("homework", p.homework)];
    case "mark_answers": return [`sitting:${p.sitting}`, ...all("attempt_item", p.answers.map((a) => a.attempt_item))];
    case "ask_stuck": case "close_stuck": return [`stuck_point:${p.stuck_point}`];
    case "take_out": case "call_marked": return [`paper:${p.paper}`];
    case "leave_out": return [`left_out:${leftKey(p.what, p.object)}`, ...(p.what === "paper" ? [`paper:${p.object}`] : [])];
    case "remind": return maybe("reminder", p.reminder);
    case "reminded": return [`reminder:${p.reminder}`];
    case "mark_read": return [`${p.what}:${p.key}`];
    case "keep_photo": return [`photo:${p.digest}`];
    case "keep_counselling": return [`counseling:${recordKey(p.student, p.day)}`, ...all("reminder", p.closes)];
    case "write_cism": return [`cism_week:${teacher}|${p.week}`];
    case "keep_there": return [`${p.what}:${p.object}`];
    // ---- Books, exams ----
    case "begin_book": return maybe("student_book", p.edition === undefined ? undefined : studentBookKey(p.student, p.edition));
    case "unbegin_book": case "set_book_role": case "end_book": return [`student_book:${p.student_book}`];
    case "check_book_report": return [`book_report:${p.student_book}`];
    case "move_book_report": return [`book_report:${p.book_report}`];
    // The exam is a draft again with each number: said here, or choosing its items afterwards would ask him about his own numbers.
    case "set_exam_slot": return [`exam_slot:${p.paper}|${p.number}`, `paper:${p.paper}`];
    // ---- Pupil, class, days ----
    case "take_in": return maybe("student", p.student);
    case "join_class": return [`student:${p.student}`, ...maybe("enrollment", p.ends)];
    case "end_class": case "stay_in_class": return [`enrollment:${p.enrollment}`];
    case "set_exception": return maybe("standard_exception", p.replaces);
    case "end_exception": return [`standard_exception:${p.exception}`];
    case "set_day": return [`calendar_day:${p.day}|${p.student ?? "all"}`];
    // ---- What goes out, and what was restored ----
    case "name_first": case "open_kind": return [`effect_gate:${p.kind}`];
    case "see_stray": return [`stray_effect:${p.stray}`];
    case "see_restore": return [`store_restore:${p.restore}`];
    case "start_rule": return [`proposing_rule:${ruleName(p.rule)}`];
    default: return [];
  }
}

/**
 * A later press of the same device, once an earlier one is kept (`revisions` of its answer): it was made after his own word, so it saw that.
 * Only for presses of one outbox, which all name what stood there before the first of them; else his own words would ask him. What the phone
 * said the PC did not see. The result is for making the batch: the press itself, with its tap id, stays as it was sent.
 */
export function afterOwn(later: Press, earlier: Press, revisions: Readonly<Record<string, string>>): Press {
  if (later.device !== earlier.device) return later;
  const own = Object.entries(revisions).filter(([id]) => later.saw[id] !== undefined && later.saw[id] === (earlier.saw[id] ?? ""));
  return own.length === 0 ? later : { ...later, saw: { ...later.saw, ...Object.fromEntries(own) } };
}

/** A press as the page sent it, and the revisions that its answer `kept` gave. */
export interface KeptPress { press: Press; revisions: Readonly<Record<string, string>> }
/**
 * The same over all that came by the outboxes of this teacher and was kept, in the order it was kept, in this call or an earlier one: the
 * page sends eight at a time, and the ninth memo on a record is his own word too. The service carries this chain, never the page: a press
 * that was sent and comes again changed would be `request_id_reused`.
 */
export function afterKept(later: Press, kept: readonly KeptPress[]): Press {
  const done: KeptPress[] = [], rests = (p: Press): Press => done.reduce((x, k) => afterOwn(x, k.press, k.revisions), p);
  for (const k of kept) done.push({ press: rests(k.press), revisions: k.revisions });
  return rests(later);
}
