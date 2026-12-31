/** The actions of version 7. Each refuses by name; `try/rules.ts` shows every refusal on a scratch store. */
import { BYTES } from "../bounds.ts";
import { LEDGER_OF_SENDS } from "../effect/rules.ts";
import { TRANSITIONS, type Actor, type EffectEventName } from "../effect/states.ts";
import { CLINIC_KINDS, OTHER_EFFECTS, RULE_FAULTS, TEXT_EFFECTS, type DecisionKind } from "../vocabulary.ts";
import {
  absent, ask, both, eq, exists, fresh, isIn, listed, must, ne, need, never, oneOf, optional, p, present, ref, val,
  type Criterion, type Json, type Obj, type Prop,
} from "./dsl.ts";
import { types } from "./types.ts";

export interface Action { description: string; parameters: Record<string, Prop>; submission_criteria: Criterion[]; rules: Json[] }

/** Properties of a type as parameters. The mark `restricted` belongs on the stored value only (engine R36). */
function params(type: string, names?: readonly string[]): Record<string, Prop> {
  const props = types[type]!.props;
  return Object.fromEntries((names ?? Object.keys(props)).map((n) => {
    const { restricted: _, ...rest } = props[n]!;
    return [n, rest];
  }));
}
const sets = (names: readonly string[]): Obj => Object.fromEntries(names.map((n) => [n, `$${n}`]));
const create = (type: string, set: Obj): Json => ({ create_object: type, set });
const modify = (type: string, set: Obj): Json => ({ modify_object: type, set });
const self = (type: string): Prop => must(ref(type), "The object, by its key.");

/** Every reference and every list of references among the parameters is looked up. */
function lookups(parameters: Record<string, Prop>, not: readonly string[] = []): Criterion[] {
  return Object.entries(parameters).flatMap(([name, d]) => {
    if (name === "this" || not.includes(name) || typeof d.type !== "object" || d.type === null || Array.isArray(d.type)) return [];
    if ("ref" in d.type) return [d.required ? exists(name) : optional(name)];
    const inner = d.type["array"];
    if (inner && typeof inner === "object" && !Array.isArray(inner) && typeof inner["ref"] === "string") return [listed(name, inner["ref"], d.required)];
    return [];
  });
}

/**
 * Keeps one object of a type. `upsert` only where a later reading of the same thing replaces the earlier one. `without`: properties
 * this action may not say; `required`: those that only another source may leave out.
 */
function keep(type: string, description: string, o: { fixed?: Obj; criteria?: Criterion[]; upsert?: boolean; without?: readonly string[]; required?: readonly string[] } = {}): Action {
  const names = Object.keys(types[type]!.props).filter((n) => !(n in (o.fixed ?? {})) && !o.without?.includes(n));
  const own = params(type, names);
  for (const n of o.required ?? []) own[n] = { ...own[n]!, required: true };
  const caller = types[type]!.key === "caller";
  return {
    description, parameters: { ...(caller ? { this: self(type) } : {}), ...own },
    submission_criteria: [...(caller && !o.upsert ? [fresh()] : []), ...lookups(own), ...(o.criteria ?? [])],
    rules: [{ [o.upsert ? "create_or_modify_object" : "create_object"]: type, set: { ...sets(names), ...o.fixed } }],
  };
}
/** Changes named properties of one object. */
function change(type: string, description: string, names: readonly string[], fixed: Obj, criteria: Criterion[] = [], required: readonly string[] = []): Action {
  const own = params(type, names);
  for (const n of Object.keys(own)) own[n] = { ...own[n]!, required: required.includes(n) };
  return {
    description, parameters: { this: self(type), ...own },
    submission_criteria: [exists("this"), ...lookups(own), ...criteria], rules: [modify(type, { ...sets(names), ...fixed })],
  };
}

// ---- What every decision shares -------------------------------------------------------------------------

const CORE = [
  "teacher", "proposal", "proposal_by", "proposal_version", "seen", "options", "choice", "reason_code", "reason",
  "blind", "on_paper_first", "supersedes", "correction", "rule", "agrees", "device", "tapped_at",
] as const;
const WHO = ["teacher", "device", "tapped_at"] as const;
const CHECK = ["expected", "check_on"] as const;
/** Said by the copy alone, and only of a choice about a lesson: an old record approves no text and writes no standard (R68). */
const COPIED = "copied_day";
/** Of a paper, what only `call_marked` says. */
const CALLED = ["marked_why", "marked_by", "marked_device", "marked_at"] as const;

interface Decision {
  description: string;
  /** Where the pupil comes from: a parameter, or the object he judged; null when it is about no pupil. */
  student: string | null;
  own: Record<string, Prop>;
  criteria: Criterion[];
  rules: Json[];
  /** Each choice names what should follow and when that is looked at; a text and a standard have their own check. */
  check: boolean;
  /** Parameters that name an object this action creates. */
  creates?: readonly string[];
}
function decision(kind: DecisionKind, d: Decision): Action {
  const core = params("lesson_decision", d.check ? [...CORE, ...CHECK, COPIED] : CORE);
  if (d.check) for (const n of CHECK) core[n] = { ...core[n]!, required: true };
  const parameters = { this: self("lesson_decision"), ...core, ...d.own };
  const samePupil: Criterion[] = d.student === null ? [] : [
    never("other_pupil", "A correction is about the same pupil.", both(present("$supersedes"), present("$supersedes.student"), ne("$supersedes.student", d.student))),
  ];
  const itsKey = ask("sql_is_copied", { decision: "$this" });
  return {
    description: d.description, parameters,
    submission_criteria: [
      d.check ? oneOf("copied_unclear", "A choice out of an old record has the key of one and names the day of that record; a press has neither.", both(absent(`$${COPIED}`), eq(itsKey, 0)), both(present(`$${COPIED}`), eq(itsKey, 1)))
        : need("copied_unclear", "This is never copied out of an old record.", eq(itsKey, 0)),
      fresh(), ...(d.creates ?? []).map((c) => fresh(c)), ...lookups(parameters, d.creates),
      oneOf("proposal_missing", "Say what was proposed, by which rule and version, and whether he agrees; or that nobody proposed.", eq("$proposal_by", "nobody"), both(present("$proposal"), present("$proposal_version"), present("$rule"), present("$agrees"))),
      oneOf("correction_missing", "A correction says whether it is a typo, a new fact or a changed mind.", absent("$supersedes"), present("$correction")),
      oneOf("correction_of_nothing", "Name the decision that is corrected.", absent("$correction"), present("$supersedes")),
      never("other_kind", "A correction is of the same kind.", both(present("$supersedes"), ne("$supersedes.kind", kind))),
      never("corrected_already", "Correct the newest decision, not an older one.", both(present("$supersedes"), ne(ask("sql_corrections", { decision: "$supersedes" }), 0))),
      ...samePupil, ...d.criteria,
    ],
    rules: [
      create("lesson_decision", { kind, ...sets(Object.keys(core)), ...(d.student ? { student: d.student } : {}), decided_at: "$now" }),
      ...d.rules,
    ],
  };
}
/** The three numbers of the LMS and of edu-ops: with one of them a paper is made there (R50). */
const unmade = (paper: string): Json => both(...["clinic_attempt", "lms_paper_no", "lms_pool_no"].map((n) => absent(`${paper}.${n}`)));

/** Refuses a text parameter that is empty or whitespace only. */
const notBlank = (param: string, code = "text_empty", msg = "Write something."): Criterion =>
  need(code, msg, eq(ask("sql_is_blank", { text: `$${param}` }), 0));

/** The two devices that both judge: the second must have seen the verdict of the first (criterion of its own, beside `expected`). */
const chained = (target: string, prop = "decision", names = "supersedes"): Criterion => oneOf("judged_already", "This was judged since; name that verdict to change it.",
  // The first word on an object names none: else one of another object would be corrected and that one could never be changed again.
  both(absent(`$${target}.${prop}`), absent(`$${names}`)), both(present(`$${names}`), present(`$${target}.${prop}`), eq(`$${target}.${prop}`, `$${names}`)));

const decisions: Record<DecisionKind, Action> = {
  judge_section: decision("judge_section", {
    description: "Is this section done? Every wrong item must be finished first; assumed blocks until it is checked.",
    student: "$section_state.student", check: true,
    own: { section_state: must(ref("section_state"), "The section of the pupil."), verdict: must(val("verdict"), "The verdict."), since_on: must("date", "The day it holds from.") },
    criteria: [
      chained("section_state"),
      oneOf("items_open", "An item of this section is still open or only assumed.", isIn("$verdict", ["open", "assumed"]), eq(ask("sql_open_in_section", { student: "$section_state.student", section: "$section_state.section" }), 0)),
      oneOf("answers_unmarked", "Mark the written answers, or say that he checked them on paper.", isIn("$verdict", ["open", "assumed", "waived", "checked_on_paper"]), eq(ask("sql_ungraded_in_section", { student: "$section_state.student", section: "$section_state.section" }), 0)),
    ],
    rules: [
      create("section_verdict", { decision: "$this", student: "$section_state.student", section: "$section_state.section", verdict: "$verdict" }),
      { modify_object: "section_state", set: { state: "$verdict", since_on: "$since_on", decision: "$this" } },
    ],
  }),
  judge_item: decision("judge_item", {
    description: "Is this wrong item finished? A similar item solved is not enough: the very item must be solved again (his).",
    student: "$attempt_item.student", check: true,
    own: { attempt_item: must(ref("attempt_item"), "The answer."), verdict: must(val("verdict"), "The verdict."), solved_again: must("boolean", "He saw this very item solved again.") },
    criteria: [
      chained("attempt_item"),
      oneOf("not_solved_again", "Done means that the pupil solved this very item again.", isIn("$verdict", ["open", "assumed", "waived", "checked_on_paper"]), eq("$solved_again", true)),
      oneOf("answer_unmarked", "Mark this written answer, or say that he checked it on paper.", isIn("$verdict", ["open", "assumed", "waived", "checked_on_paper"]), eq(ask("sql_grading_after_word", { answer: "$attempt_item", verdict: "$verdict", decision: "$this" }), "graded")),
    ],
    rules: [
      create("item_verdict", { decision: "$this", student: "$attempt_item.student", attempt_item: "$attempt_item", verdict: "$verdict", solved_again: "$solved_again" }),
      // Checked on paper is marked (R48): nobody has to mark it a second time, and its test can be graded. Not so by an old record (R68).
      modify("attempt_item", { state: "$verdict", decision: "$this", grading: ask("sql_grading_after_word", { answer: "$attempt_item", verdict: "$verdict", decision: "$this" }) }),
    ],
  }),
  choose_clinic: decision("choose_clinic", {
    description: "Which items for a clinic. Items he met before are refused for a similar clinic only (his, I6).",
    student: "$student", check: true, creates: ["paper"],
    own: { ...params("paper", ["title", "kind", "sources", "items", "types", "per_type", "dropped", "section", "made_on"]), paper: must(ref("paper"), "The new paper."), student: must(ref("student"), "The pupil."), occasion: must(val("clinic_occasion"), "Why he gives it."), replaces: p(ref("paper"), "An earlier chosen clinic paper of this pupil and kind that this one replaces and waives.") },
    criteria: [
      notBlank("title"),
      need("not_a_clinic", "A clinic is of the wrong items, of similar items, or for a retest.", isIn("$kind", ["wrong_items", "similar_items", "retest"])),
      oneOf("clinic_empty", "Name items, or types for the LMS to pick from.",
        { ge: [ask("sql_list_length", { items: "$items", types: "$types" }), 1] },
        both(eq("$kind", "wrong_items"), present("$sources"), { ge: [ask("sql_wrong_in_sittings", { list: "$sources" }), 1] })),
      oneOf("met_before", "The pupil has met one of these items; a similar clinic takes new ones.", ne("$kind", "similar_items"),
        both(absent("$replaces"), eq(ask("sql_seen_items", { student: "$student", list: "$items" }), 0)),
        // The paper that this one replaces goes in the same batch: its own items are not met by it.
        both(present("$replaces"), eq(ask("sql_seen_items_but", { student: "$student", list: "$items", but: "$replaces" }), 0))),
      oneOf("paper_in_use", "Only a chosen clinic paper of this pupil and kind that is not made, not being made and not out can be replaced.",
        absent("$replaces"),
        both(present("$replaces"), eq("$replaces.student", "$student"), eq("$replaces.kind", "$kind"), eq("$replaces.state", "chosen"),
          unmade("$replaces"), eq(ask("sql_paper_made", { paper: "$replaces" }), 0), eq(ask("sql_paper_being_made", { paper: "$replaces" }), 0), eq(ask("sql_paper_out", { paper: "$replaces" }), 0))),
      oneOf("clinic_chosen_already", "A clinic of this test is chosen and not finished; go on with it or change it.",
        absent("$sources"), present(`$${COPIED}`),
        both(present("$sources"), absent("$replaces"), eq(ask("sql_clinics_same_source", { student: "$student", kind: "$kind", sources: "$sources" }), 0)),
        both(present("$sources"), present("$replaces"), eq(ask("sql_clinics_same_source_but", { student: "$student", kind: "$kind", sources: "$sources", but: "$replaces" }), 0))),
      oneOf("not_his_book", "This unit does not belong to a book of this pupil that is in use or finished within 30 days.",
        absent("$section"),
        both(present("$section"), absent("$sources"), eq(ask("sql_unit_not_his_book", { student: "$student", unit: "$section", day: "$made_on" }), 0)),
        both(present("$section"), present("$sources"), eq(ask("sql_clinic_section_not_his_book", { student: "$student", section: "$section", sources: "$sources", day: "$made_on" }), 0))),
    ],
    rules: [create("paper", { ...sets(["title", "kind", "occasion", "student", "sources", "items", "types", "per_type", "dropped", "section", "made_on"]), pupils: [], state: "chosen", decision: "$this" })],
  }),
  set_homework: decision("set_homework", {
    description: "How much homework until the next lesson.",
    student: "$student", check: true, creates: ["homework"],
    own: { ...params("homework", ["student", "given_on", "due_on", "text", "units", "parts", "item_count", "item_count_known", "free_days"]), homework: must(ref("homework"), "The new homework.") },
    criteria: [
      notBlank("text"),
      need("due_before_given", "The day it is due comes after the day it is given.", { lt: ["$given_on", "$due_on"] }),
      need("due_on_closed_day", "The academy is closed that day.", eq(ask("sql_closed_on", { student: "$student", day: "$due_on" }), 0)),
      // A second one of the same day is a correction of the first (R20 of jobs.md).
      oneOf("homework_given_already", "He has homework for that day.", eq(ask("sql_homework_on", { student: "$student", day: "$given_on" }), 0),
        // One out of an old record is taken whatever stands on that day: two old records of one day exist (R68).
        present(`$${COPIED}`),
        both(present("$supersedes"), eq(ask("sql_homework_on_but", { student: "$student", day: "$given_on", but: "$supersedes" }), 0))),
      need("not_his_book", "Every unit must belong to a book of this pupil that is in use or finished within 30 days.",
        eq(ask("sql_units_not_his_book", { student: "$student", units: "$units", day: "$given_on" }), 0)),
    ],
    rules: [create("homework", { ...sets(["student", "given_on", "due_on", "text", "units", "parts", "item_count", "item_count_known", "free_days"]), decision: "$this", state: "given" })],
  }),
  choose_next: decision("choose_next", {
    description: "What comes next in the book.",
    student: "$student_book.student", check: true,
    own: { student_book: must(ref("student_book"), "The book of the pupil."), unit: must(ref("book_unit"), "The unit or section."), for_on: must("date", "The lesson it is for.") },
    criteria: [
      need("unit_of_other_book", "This unit is not in the edition the pupil uses.", eq("$unit.edition", "$student_book.edition")),
      need("book_not_in_use", "This book is finished or only a reference.", eq("$student_book.state", "in_use")),
      need("not_his_book", "This unit does not belong to a book of this pupil that is in use or finished within 30 days.",
        eq(ask("sql_unit_not_his_book", { student: "$student_book.student", unit: "$unit", day: "$for_on" }), 0)),
    ],
    rules: [create("next_step", { decision: "$this", student: "$student_book.student", unit: "$unit", for_on: "$for_on" }), modify("student_book", { at_unit: "$unit", at_decision: "$this" })],
  }),
  choose_exam_items: decision("choose_exam_items", {
    description: "Which items for an exam; each says beforehand what it should catch and how many should get it right.",
    student: null, check: true,
    own: { paper: must(ref("paper"), "The exam in draft."), items: params("paper", ["items"])["items"]! },
    criteria: [
      need("not_an_exam_draft", "Name an exam that is still a draft.", eq("$paper.kind", "exam"), eq("$paper.state", "draft")),
      need("exam_empty", "Name the items.", { ge: [ask("sql_list_length", { items: "$items", types: [] }), 1] }),
      need("purpose_missing", "Each item needs what it should catch and the share he expects.", eq(ask("sql_exam_gaps", { paper: "$paper", list: "$items" }), 0)),
      // The file is made of the items, the pool of the slots (R64).
      need("exam_items_differ", "Items and numbers of the exam are not the same, in the same order.", eq(ask("sql_slots_differ", { paper: "$paper", list: "$items" }), 0)),
    ],
    rules: [modify("paper", { items: "$items", state: "chosen", decision: "$this" })],
  }),
  approve_text: decision("approve_text", {
    description: "What is said: he approves exactly this text for this pupil, day and recipient, and it goes into the queue.",
    student: "$student", check: false, creates: ["text", "effect"],
    own: {
      ...params("effect", ["kind", "job", "subject", "student", "day", "recipient", "digest", "base", "content", "uses"]),
      text: must(ref("text_version"), "The new version."), effect: must(ref("effect"), "The new effect."),
      decisions: must({ array: ref("lesson_decision") }, "The decisions the text speaks of."), sittings: must({ array: ref("sitting") }, "The tests whose results it tells."),
    },
    criteria: [
      need("not_a_text", "This kind is no text; it goes by request_effect.", isIn("$kind", [...TEXT_EFFECTS])),
      need("text_not_proven", "The text rests on something assumed, corrected or not marked.", eq(ask("sql_unproven_decisions", { list: "$decisions" }), 0), eq(ask("sql_unproven_behind", { uses: "$uses" }), 0)),
      need("score_not_marked", "Written answers of a test in this text are not marked.", eq(ask("sql_ungraded_sittings", { list: "$sittings" }), 0)),
      slotFree({ thing: "", papers: [] }), ...gateLets(atPress()), looked(),
    ],
    rules: [
      create("text_version", { decision: "$this", ...sets(["kind", "student", "day", "recipient", "content", "digest"]) }),
      create("effect", { ...sets(["kind", "job", "subject", "student", "day", "recipient", "digest", "base", "content", "uses", ...WHO]), thing: "", papers: [], decision: "$this", ...queued(0) }),
    ],
  }),
  adopt_standard: decision("adopt_standard", {
    description: "He writes down a rule he works by; it holds at once.",
    student: null, check: false, creates: ["version"],
    own: { ...params("standard_version", ["standard", "number", "text"]), version: must(ref("standard_version"), "The new wording.") },
    criteria: [notBlank("text")],
    rules: [create("standard_version", { ...sets(["standard", "number", "text"]), decision: "$this" }), modify("standard", { state: "in_use" })],
  }),
  retire_standard: decision("retire_standard", {
    description: "He takes a standard out of use.", student: null, check: false,
    own: { standard: must(ref("standard"), "The standard."), why: must("string", "Why.", { max: BYTES.say }) },
    criteria: [need("retired_already", "This standard is retired.", isIn("$standard.state", ["in_use", "stopped"])), notBlank("why", "reason_missing", "Say why it is retired.")],
    rules: [modify("standard", { state: "retired", why: "$why" })],
  }),
};

/** A report that was handed in stays as it is. */
function notHandedIn(): Criterion { return need("handed_in_already", "This report was handed in.", ne("$this.state", "submitted")); }

// ---- Effects ---------------------------------------------------------------------------------------------

function slotFree(o: { thing: string; papers: string | string[] }): Criterion {
  return need("slot_taken", "One open effect for each kind, pupil and thing, for a text each day, and one open print for each paper; name the open one to replace it.",
    eq(ask("sql_open_effects", { kind: "$kind", subject: "$subject", thing: o.thing, day: "$day", papers: o.papers }), 0));
}
/** R17. Asked at the press and again before the call. */
function atPress(): Json { return ask("sql_gate", { kind: "$kind", subject: "$subject", but: "" }); }
function gateLets(gate: Json): Criterion[] {
  return [
    need("kind_locked", "This kind is not opened.", ne(gate, 1)),
    need("kind_first_only", "Open for one subject, once; open it for all after that one was read back.", ne(gate, 2)),
  ];
}
function looked(): Criterion {
  return need("restore_unseen", "The store was restored; he looks first at what it lost.", eq(ask("sql_restores_open", {}), 0));
}
function queued(sheets: string | number): Obj {
  return { state: "queued", requested_at: "$now", yes_at: "$now", turn_at: "", not_there_at: "", held: false, ask_him: false, sheets_total: sheets };
}

/** The store's side of the events it serves. It holds what the engine can check; time is checked by `step` before it. */
interface EffectAction { events: readonly EffectEventName[]; action: Action }
/** Allowed while an effect is held after a restore: the look itself, and the question to him when no look can tell. */
const LOOKS_FIRST: readonly EffectEventName[] = ["restore", "confirm", "checked_absent", "refuse", "cannot_tell", "his_word", "sheets_counted"];

function onEffect(event: EffectEventName | readonly EffectEventName[], description: string, o: { from?: readonly string[]; own?: Record<string, Prop>; criteria?: Criterion[]; set: Obj }): EffectAction {
  const events = typeof event === "string" ? [event] : event;
  const from = [...new Set(TRANSITIONS.filter((x) => events.includes(x.event)).flatMap((x) => x.from))];
  return { events, action: {
    description, parameters: { effect: must(ref("effect"), "The effect."), ...o.own },
    submission_criteria: [
      exists("effect"), need("not_allowed_here", `Not from this state (${events.join(", ")}).`, isIn("$effect.state", [...(o.from ?? from)])),
      ...(events.every((e) => LOOKS_FIRST.includes(e)) ? [] : [need("held_after_restore", "The store was restored; look first whether it already happened.", eq("$effect.held", false))]),
      ...(o.criteria ?? []),
    ],
    rules: [modify("effect", o.set)],
  } };
}
const code = { reason: must("string", "The reason code.", { max: 100 }) };
/** The kinds of which only the ledger of sends says "not there" (R14). */
const HAS_LEDGER: Json = isIn("$effect.kind", [...LEDGER_OF_SENDS]);
const noted = { readback: p("string", "What the reading showed.", { max: 600 }) };
/** Nothing is asked any more. The engine clears no text, so an empty one says it. */
const ASKED: Obj = { ask_him: false, ask_why: "" };

export const effectActions: Record<string, EffectAction> = {
  take_turn: onEffect("turn", "This one is next; the 60 seconds of a message start.", {
    criteria: [need("turn_taken", "Its turn has come already.", eq("$effect.turn_at", ""))], set: { turn_at: "$now" } }),
  still_yes: onEffect("still_yes", "He answers the question: still this text.", { set: { yes_at: "$now", turn_at: "" } }),
  replace_effect: onEffect("replace", "A new press of his takes the place of this one; in one batch with that press.", {
    own: { by: must("string", "Key of the new effect.", { max: 100 }) }, set: { state: "replaced", replaced_by: "$by", settled_at: "$now" } }),
  cancel_effect: onEffect("cancel", "He takes it back before it is sent.", { set: { state: "cancelled", settled_at: "$now" } }),
  wait_for_row: onEffect("no_row", "The LMS has no row of this pupil for this day; the record waits.", {
    criteria: [need("kind_does_not_wait", "Only a record waits for its row.", eq("$effect.kind", "daily_record"))], set: { state: "waiting", turn_at: "" } }),
  row_is_there: onEffect("row_empty", "The row of that very day has appeared and is empty.", { set: { state: "queued", yes_at: "$now", turn_at: "" } }),
  refuse_effect: onEffect(["refuse", "checked_absent"], "Proven: nothing happened; after a restore the same is said of every effect that is not found.", {
    own: { ...code, there: params("effect", ["there"])["there"]! }, set: { state: "refused", held: false, ...ASKED, reason: "$reason", there: "$there", settled_at: "$now" } }),
  begin_effect: onEffect("begin", "Written before the call goes out, with the fresh plan of the runner.", {
    own: { digest: must(val("digest"), "Digest of the fresh plan."), base: must("string", "Digest of the row as it is now; may be empty.", { max: 64 }), plan_dir: must("string", "Where the files of the plan lie.", { max: 200 }) },
    criteria: [
      need("its_turn_first", "Take its turn first.", ne("$effect.turn_at", "")),
      need("plan_differs", "The text or the row is not what he saw.", eq("$effect.digest", "$digest"), eq("$effect.base", "$base")),
      need("decision_changed", "A decision behind it changed since he pressed.", eq(ask("sql_changed_uses", { effect: "$effect" }), 0)),
      need("stray_unseen", "After a restore something of this kind was found that the store does not know; he looks at it first.", eq(ask("sql_strays_open", { kind: "$effect.kind" }), 0)),
      ...gateLets(ask("sql_gate_again", { effect: "$effect" })),
    ],
    set: { state: "sending", sending_at: "$now", plan_dir: "$plan_dir" } }),
  call_back: onEffect("not_begun", "Somebody else held the account or the printer: proven that the call never began.", { own: code, set: { state: "queued", reason: "$reason", plan_dir: "" } }),
  found_there: onEffect("there_already", "Planning found that an earlier press had done it: no call goes out.", {
    own: { readback: must("string", "What was found.", { max: 600 }) }, criteria: [need("sheets_need_his_count", "No reading counts paper.", ne("$effect.kind", "print"))], set: { state: "confirmed", reason: "there_already", readback: "$readback", settled_at: "$now" } }),
  confirm_effect: onEffect("confirm", "Read back and equal.", {
    own: { readback: must("string", "What the call or the look gave back.", { max: 600 }), sheets_out: p("integer", "Sheets known to be out.") },
    criteria: [
      oneOf("nothing_was_sent", "Before a call only a restored dump can hide that it had happened.", isIn("$effect.state", ["sending", "uncertain"]), eq("$effect.held", true)),
      oneOf("sheets_need_his_count", "Only the answer of the call itself says that all sheets are out; no look does.", ne("$effect.kind", "print"), eq("$effect.state", "sending")),
    ],
    set: { state: "confirmed", held: false, ...ASKED, readback: "$readback", sheets_out: "$sheets_out", settled_at: "$now" } }),
  doubt_effect: onEffect("unclear", "The call may have taken effect; from now on only reading.", { own: code, set: { state: "uncertain", ...ASKED, reason: "$reason", not_there_at: "" } }),
  note_not_there: onEffect("not_there", "A first reading found nothing.", {
    own: noted, criteria: [need("sheets_need_his_count", "No reading counts paper.", ne("$effect.kind", "print")),
      never("ledger_decides", "Only the ledger of sends says that this is not there; no reading without it does.", HAS_LEDGER), need("looked_once", "The first look is noted already.", eq("$effect.not_there_at", ""))],
    set: { not_there_at: "$now", readback: "$readback" } }),
  give_back: onEffect("not_there", "A ledger of sends says that it never went out, or a second reading, a minute later, found nothing: he has the button again.", {
    own: { ledger: must("boolean", "A ledger of sends says so; then one look is enough."), ...code, ...noted },
    criteria: [need("sheets_need_his_count", "No reading counts paper.", ne("$effect.kind", "print")),
      oneOf("ledger_decides", "A kind with a ledger of sends needs its word, and no other kind has one.", both(eq("$ledger", true), HAS_LEDGER), both(eq("$ledger", false), { none: [HAS_LEDGER] })), oneOf("look_once_first", "Without a ledger two looks are needed.", eq("$ledger", true), ne("$effect.not_there_at", ""))],
    set: { state: "refused", ...ASKED, reason: "$reason", readback: "$readback", settled_at: "$now" } }),
  ask_him: onEffect("cannot_tell", "No reading can settle it; the screen asks him. Applied again it changes the question.", { own: { why: must("string", "Which question, or why no look can tell.", { max: 100 }), ...noted }, criteria: [oneOf("only_after_restore", "Before a call only a restore makes this a question.", eq("$effect.state", "uncertain"), eq("$effect.held", true))], set: { ask_him: true, ask_why: "$why", readback: "$readback" } }),
  take_his_word: onEffect("his_word", "He looked himself whether it had happened.", {
    own: { result: must(val("effect_state"), "confirmed or refused.") },
    criteria: [
      need("keep_reading", "The runner has not said that it cannot tell.", eq("$effect.ask_him", true)), need("sheets_need_his_count", "Count the sheets instead.", ne("$effect.kind", "print")),
      need("not_a_word", "It happened, or it did not.", isIn("$result", ["confirmed", "refused"])),
    ],
    set: { state: "$result", held: false, ...ASKED, reason: "his_word", settled_at: "$now" } }),
  count_sheets: onEffect("sheets_counted", "He counted the sheets of an unclear print.", {
    own: { sheets_out: must("integer", "Sheets that came out."), printer_stopped: must("boolean", "He switched the printer off or cleared its queue."), result: must(val("effect_state"), "confirmed when all are out, else refused.") },
    criteria: [
      need("kind_has_no_sheets", "Only a print has sheets.", eq("$effect.kind", "print")),
      need("keep_reading", "The runner has not asked for the sheets.", eq("$effect.ask_him", true)),
      // Only this question says that the printer has ended; whatever else was asked, sheets may still come.
      oneOf("printer_may_still_print", "First switch the printer off or clear its queue, then count.", eq("$printer_stopped", true), both(present("$effect.ask_why"), eq("$effect.ask_why", "how_many_sheets"))),
      oneOf("sheets_wrong", "All sheets out is confirmed; fewer is refused, and the rest needs a new press.",
        both(eq("$result", "confirmed"), eq("$effect.sheets_total", "$sheets_out")), both(eq("$result", "refused"), { ge: ["$sheets_out", 0] }, { gt: ["$effect.sheets_total", "$sheets_out"] })),
    ],
    set: { state: "$result", held: false, ...ASKED, sheets_out: "$sheets_out", reason: ask("sql_reason_of_count", { result: "$result" }), settled_at: "$now" } }),
  hold_effect: onEffect("restore", "The store came back from a dump: nothing goes out before the look.", { from: ["queued", "waiting"], set: { held: true, ...ASKED, turn_at: "" } }),
  doubt_restored: onEffect("restore", "It was on its way when the dump was made, or the journal says that it went out after: it may have happened.", { set: { state: "uncertain", held: false, ...ASKED, reason: "restored", not_there_at: "" } }),
};

const requestEffect: Action = (() => {
  const names = ["kind", "job", "subject", "student", "thing", "day", "recipient", "digest", "base", "content", "uses", ...WHO, "paper", "papers", "sheets_total"];
  const own = params("effect", names);
  return {
    description: "He presses for something that is no text: a clinic on the LMS, a print, an exam, a file on Drive.",
    parameters: { this: self("effect"), ...own },
    submission_criteria: [
      fresh(), ...lookups(own), need("text_needs_approval", "A text goes by approve_text.", isIn("$kind", [...OTHER_EFFECTS])),
      need("thing_missing", "Name the paper or file.", ne("$thing", "")),
      oneOf("paper_made_already", "This paper is on the LMS already, or it may be; a second press would make a second one.", isIn("$kind", ["print", "exam_assign", "drive"]), absent("$paper"),
        both(present("$paper"), unmade("$paper"), eq(ask("sql_paper_made", { paper: "$paper" }), 0), eq(ask("sql_paper_being_made", { paper: "$paper" }), 0))),
      oneOf("clinic_made_already", "A clinic of this test is on the LMS, or may be.",
        ne("$kind", "clinic"), absent("$paper"),
        both(present("$paper"), eq(ask("sql_clinic_made_for_source", { paper: "$paper" }), 0))),
      oneOf("is_a_pool", "A pool is never assigned; its number is no paper.", ne("$kind", "exam_assign"), absent("$paper"), absent("$paper.lms_pool_no"), present("$paper.lms_paper_no")),
      need("paper_has_no_number", "Nothing on the LMS and no items to make it of.",
        { any: [ne("$kind", "exam_assign"), both(present("$paper"), present("$paper.lms_paper_no"))] }, eq(ask("sql_papers_without_content", { papers: "$papers" }), 0)),
      need("not_chosen_yet", "The items of this exam are not settled.",
        { any: [absent("$paper"), both(present("$paper"), ne("$paper.kind", "exam")), both(present("$paper"), ne("$paper.state", "draft"))] }, eq(ask("sql_exams_in_draft", { papers: "$papers" }), 0)),
      slotFree({ thing: "$thing", papers: "$papers" }), ...gateLets(atPress()), looked(),
    ],
    rules: [create("effect", { ...sets(names), ...queued("$sheets_total") })],
  };
})();

// ---- All else --------------------------------------------------------------------------------------------

const knownDay: Criterion = oneOf("day_unclear", "A day is given exactly when the source gave it.",
  both(eq("$date_state", "known"), present("$taken_on")), both(ne("$date_state", "known"), absent("$taken_on")));

const countsFit: Criterion = need("counts_wrong", "Not more wrong than there are.", { ge: ["$items_wrong", 0] }, { le: ["$items_wrong", "$items_total"] },
  { any: [absent("$wrong_unlisted"), both(present("$wrong_unlisted"), { ge: ["$wrong_unlisted", 0] }, { le: ["$wrong_unlisted", "$items_wrong"] })] });
const ofThisPupil: Criterion = need("sitting_of_other_pupil", "The test is of this pupil.", eq("$sitting.student", "$student"));
/** A test is graded once and tells its score from then on; an answer that nobody marked must be there before (R48). */
const noneUnmarked: Criterion = oneOf("marked_already", "This test is graded; an answer that nobody marked does not come into it.", eq("$grading", "graded"), ne("$sitting.grading", "graded"));
/** An exam that may still change: no number of the LMS, no pupil's marks, and nobody making it there (R64). */
const notMadeYet: Criterion = need("paper_made_already", "This exam is on the LMS or marked; choose a new one.",
  absent("$paper.lms_paper_no"), absent("$paper.lms_pool_no"), eq(ask("sql_paper_being_made", { paper: "$paper" }), 0), eq(ask("sql_marks_of_paper", { paper: "$paper" }), 0));

/** Only what happened: that he approved it is his to say (`approve_record`, `approve_cism_week`). */
const SETTLED: Criterion = oneOf("not_settled", "On the LMS; or a draft again, when it was approved and did not go out.", eq("$state", "on_lms"), both(eq("$state", "draft"), eq("$this.state", "approved")));

const others: Record<string, Action> = {
  record_teacher: keep("teacher", "Keep a teacher.", { upsert: true }),
  enroll_student: keep("enrollment", "A pupil comes into a class, now or on a later day.", {
    without: ["stayed", "stayed_by", "stayed_device", "stayed_at"], criteria: [need("part_unknown", "Lesson part 1 or 2.", isIn("$part", [1, 2]))] }),
  end_enrollment: change("enrollment", "A pupil leaves the class; everything about the pupil is kept.", ["until_on"], { stayed: false }, [
    need("not_backwards", "Cannot end before it began.", { ge: ["$until_on", "$this.from_on"] }),
  ], ["until_on"]),
  stay_in_class: change("enrollment", "A leaving that was a mistake is taken back; the first start date, part and days stay as they were.", ["stayed_by", "stayed_device", "stayed_at"], { stayed: true }, [
    need("not_ended", "This pupil has not left the class.", present("$this.until_on"), { any: [absent("$this.stayed"), eq("$this.stayed", false)] }),
    need("in_class_already", "This pupil has joined anew since.", eq(ask("sql_other_enrollment", { enrollment: "$this" }), 0)),
  ], ["stayed_by", "stayed_device", "stayed_at"]),
  record_book: keep("book", "Keep a book."),
  record_edition: keep("book_edition", "Keep an edition of a book."),
  record_unit: keep("book_unit", "Keep a unit or section of an edition.", { without: ["daily_basic", "daily_advanced"] }),
  note_daily_papers: {
    description: "The LMS numbers of the daily tests of a unit, found or typed once for all pupils.",
    parameters: {
      this: self("book_unit"),
      ...params("book_unit", ["daily_basic", "daily_advanced"]),
      replaces_no: p("boolean", "True when a new number intentionally replaces the standing one."),
    },
    submission_criteria: [
      exists("this"),
      oneOf("paper_no_differs", "A paper number already stands for this unit and level; pass replaces_no: true to replace it.",
        both(present("$replaces_no"), eq("$replaces_no", true)),
        both(
          { any: [absent("$daily_basic"), absent("$this.daily_basic"), both(present("$daily_basic"), present("$this.daily_basic"), { any: [eq("$this.daily_basic", ""), eq("$this.daily_basic", "$daily_basic")] })] },
          { any: [absent("$daily_advanced"), absent("$this.daily_advanced"), both(present("$daily_advanced"), present("$this.daily_advanced"), { any: [eq("$this.daily_advanced", ""), eq("$this.daily_advanced", "$daily_advanced")] })] },
        )),
      need("paper_no_twice", "This paper number already stands for another level or unit.",
        { none: [both(present("$daily_basic"), present("$daily_advanced"), ne("$daily_basic", ""), eq("$daily_basic", "$daily_advanced"))] },
        { any: [absent("$daily_basic"), both(present("$daily_basic"), eq("$daily_basic", "")), both(present("$daily_basic"), eq(ask("sql_paper_no_twice", { number: "$daily_basic", unit: "$this", level: "basic" }), 0))] },
        { any: [absent("$daily_advanced"), both(present("$daily_advanced"), eq("$daily_advanced", "")), both(present("$daily_advanced"), eq(ask("sql_paper_no_twice", { number: "$daily_advanced", unit: "$this", level: "advanced" }), 0))] }),
    ],
    rules: [modify("book_unit", sets(["daily_basic", "daily_advanced"]))],
  },
  give_book: keep("student_book", "A pupil begins an edition, or begins again one that was taken back.", {
    upsert: true, fixed: { state: "in_use" }, without: ["until_on"],
    criteria: [never("student_book_exists_already", "This pupil has this book already.", both({ exists: "$this" }, ne("$this.state", "taken_back")))],
  }),
  unbegin_book: change("student_book", "A book begun by mistake is taken back while nothing hangs on it. The row stays readable.", [...WHO], { state: "taken_back" }, [
    need("book_not_in_use", "This book is not in use.", eq("$this.state", "in_use")),
    need("book_has_work", "Something hangs on this book of this pupil.", eq(ask("sql_book_has_work", { student_book: "$this" }), 0)),
  ], [...WHO]),
  set_book_role: change("student_book", "He changes the role of a book at any time, kept with its day.", ["role", "role_on", ...WHO], {}, [], ["role", "role_on", ...WHO]),
  end_book: change("student_book", "He says that the book is finished, or keeps it as reference.", ["state", "until_on"], {}, [need("still_in_use", "Finished or reference.", isIn("$state", ["finished", "reference"]))], ["state", "until_on"]),
  note_book_no: change("student_book", "The runner keeps the number that the LMS has of a book it read.", ["book_no"], {}, [], ["book_no"]),
  record_item_type: keep("item_type", "Keep an item type.", { upsert: true }),
  record_item: keep("item", "Keep an item.", { upsert: true }),
  record_sitting: keep("sitting", "Keep one test of a pupil with its counts.", { without: ["share_counts", "points_why"], criteria: [
    knownDay, countsFit,
    oneOf("who_missing", "Who marked it, on which device and when? Only a result of the LMS leaves it out.", eq("$source", "lms"), both(...WHO.map((n) => present(`$${n}`)))),
    oneOf("paper_waived", "This paper was left out and cannot be marked.", absent("$paper"), both(present("$paper"), ne("$paper.state", "waived"))),
    oneOf("marked_already", "A paper has one test for each pupil; correct that one.", absent("$paper"), both(present("$paper"), eq(ask("sql_marks_of_pupil", { paper: "$paper", student: "$student" }), 0))),
  ] }),
  read_sitting: keep("sitting", "The runner keeps one test as the LMS has it. No verdict passes through here.", { fixed: { source: "lms" }, without: ["final_points", "share_counts", "points_why", ...WHO], criteria: [
    knownDay, countsFit,
    oneOf("marked_already", "A paper has one test for each pupil; correct that one.", absent("$paper"), both(present("$paper"), eq(ask("sql_marks_of_pupil", { paper: "$paper", student: "$student" }), 0))),
  ] }),
  mark_sitting: change("sitting", "He marked the last written answer.", ["final_points", "items_wrong", "share_counts", "points_why"], { grading: "graded" }, [
    need("answers_unmarked", "A written answer of this test is not marked.", eq(ask("sql_unmarked_in_sitting", { sitting: "$this" }), 0)),
    need("counts_wrong", "Not the number of wrong answers that are kept and counted.", eq(ask("sql_wrong_in_sitting", { sitting: "$this" }), "$items_wrong")),
    oneOf("points_missing", "This test has final points; say them again.", absent("$this.final_points"), present("$final_points"), both(present("$share_counts"), eq("$share_counts", true))),
    oneOf("points_of_daily_test_only", "Only of a DailyTest on paper the share right can count.", absent("$share_counts"), both(present("$share_counts"), eq("$this.source", "paper"), eq("$this.kind", "daily_test"))),
  ], ["items_wrong"]),
  complete_sitting: change("sitting", "The runner read the items of a test that it had kept without them: from now on the test counts by its answers.", ["items_wrong", "grading"], { wrong_unlisted: 0 }, [
    need("not_from_lms", "Only a test of the LMS is read again.", eq("$this.source", "lms")),
    need("marked_already", "This test is graded; what he marked stays.", eq("$this.grading", "ungraded")),
    need("counts_wrong", "Not the number of wrong answers that are kept.", eq(ask("sql_wrong_answers", { sitting: "$this" }), "$items_wrong")),
    oneOf("answers_unmarked", "A written answer of this test is not marked.", eq("$grading", "ungraded"), eq(ask("sql_unmarked_in_sitting", { sitting: "$this" }), 0)),
  ], ["items_wrong", "grading"]),
  record_answer: keep("attempt_item", "Keep an answer that is wrong or not marked.", { fixed: { state: "open" }, without: ["mark", "points"], criteria: [ofThisPupil, noneUnmarked] }),
  read_answer: keep("attempt_item", "The runner keeps an answer as the LMS has it. No verdict passes through here.", { fixed: { state: "open" }, without: ["mark", "decision"], criteria: [
    ofThisPupil, noneUnmarked, need("not_from_lms", "Only a test of the LMS gets answers from there.", eq("$sitting.source", "lms")),
  ] }),
  mark_answer: (() => {
    const own = { ...params("attempt_item", ["result"]), mark: must(ref("answer_mark"), "The new mark."), ...params("answer_mark", ["corrects", "correction", ...WHO]) };
    return {
      description: "He marked an answer. Each mark stays; a later one names it and says why.", parameters: { this: self("attempt_item"), ...own },
      submission_criteria: [
        exists("this"), fresh("mark"), ...lookups(own, ["mark"]), chained("this", "mark", "corrects"),
        // An answer that is marked already, by the LMS or on paper, has no mark of his to name; the reason is asked for all the same. One
        // that he only checked on paper says neither right nor wrong yet, so his mark corrects nothing.
        oneOf("correction_missing", "A correction says whether it is a typo, a new fact or a changed mind.", both(absent("$corrects"), { any: [eq("$this.grading", "ungraded"), eq("$this.result", "unread")] }), present("$correction")),
      ],
      rules: [
        create("answer_mark", { ...sets(["result", "corrects", "correction", ...WHO]), student: "$this.student", attempt_item: "$this", was: "$this.result", marked_at: "$now" }),
        modify("attempt_item", { result: "$result", grading: "graded", mark: "$mark", state: ask("sql_state_after_mark", { answer: "$this", result: "$result" }) }),
      ],
    };
  })(),
  mark_new_answer: (() => {
    const names = Object.keys(types["attempt_item"]!.props).filter((n) => !["state", "mark", "decision", "points", "grading"].includes(n));
    const own = { ...params("attempt_item", names), mark: must(ref("answer_mark"), "The new mark."), ...params("answer_mark", ["was", "correction", ...WHO]) };
    return {
      description: "A number that he adds to the wrong ones of a marked paper: the answer and his mark on it.", parameters: { this: self("attempt_item"), ...own },
      submission_criteria: [fresh(), fresh("mark"), ...lookups(own, ["mark"]), ofThisPupil],
      rules: [
        create("attempt_item", { ...sets(names), grading: "graded", state: "open", mark: "$mark" }),
        create("answer_mark", { ...sets(["student", "result", "was", "correction", ...WHO]), attempt_item: "$this", marked_at: "$now" }),
      ],
    };
  })(),
  mark_unsolved: (() => {
    const own: Record<string, Prop> = { mark: must(ref("answer_mark"), "The new mark."), unsolved: { ...params("answer_mark", ["unsolved"])["unsolved"]!, required: true }, ...params("answer_mark", ["corrects", "correction", ...WHO]) };
    own["correction"] = { ...own["correction"]!, required: true };
    return {
      description: "He corrects whether an answer of an exam stayed unsolved after the talk, and nothing else of it. The answer itself stands as it was.", parameters: { this: self("attempt_item"), ...own },
      submission_criteria: [exists("this"), fresh("mark"), ...lookups(own, ["mark"]), chained("this", "mark", "corrects")],
      rules: [
        create("answer_mark", { ...sets(["unsolved", "corrects", "correction", ...WHO]), student: "$this.student", attempt_item: "$this", result: "$this.result", was: "$this.result", marked_at: "$now" }),
        modify("attempt_item", { unsolved: "$unsolved", mark: "$mark" }),
      ],
    };
  })(),
  open_section: keep("section_state", "A section comes on the board. No verdict passes through here.", { fixed: { state: "open" }, without: ["decision"] }),
  waive_paper: change("paper", "He says that this paper will not be done.", [], { state: "waived", before_waive: "$this.state" }, [need("marked_already", "It is marked already.", ne("$this.state", "marked"))]),
  unwaive_paper: change("paper", "A left-out paper is taken back: it returns to the state it had before waive_paper.", [], { state: "$this.before_waive" }, [
    need("not_backwards", "Only a waived paper that remembers its earlier state and was not replaced can be taken back.",
      eq("$this.state", "waived"), present("$this.before_waive"),
      { any: [absent("$this.decision"), both(present("$this.decision"), eq(ask("sql_corrections", { decision: "$this.decision" }), 0))] }),
    need("clinic_chosen_already", "A clinic of this test is chosen and not finished; go on with it or change it.",
      eq(ask("sql_unwaive_clinic_conflict", { paper: "$this" }), 0)),
    need("test_open_already", "This DailyTest is out or has a score already.",
      eq(ask("sql_unwaive_daily_conflict", { paper: "$this" }), 0)),
  ]),
  reopen_exam: change("paper", "An exam whose last absence was taken back waits for marks again.", [], { state: "printed" }, [
    need("not_an_exam", "Only an exam reopens when an absence is taken back.", eq("$this.kind", "exam")),
    need("not_marked_yet", "Only a marked exam reopens.", eq("$this.state", "marked")),
    need("exam_done", "Every pupil of this exam has marks or an active absence.", { ge: [ask("sql_exam_unaccounted", { paper: "$this" }), 1] }),
  ]),
  /**
   * What `move_paper` cannot say without a graded test (R8): his word, or that of an old record which the copy carries over. No test and no
   * answer is made, so the items count as met and not as solved, and marks that he enters later still find their paper.
   */
  call_marked: {
    description: "He says that a paper is marked although no result of it is here, and why; it waits no longer. Its items count as met, not as solved.",
    parameters: { this: self("paper"), why: must(val("marked_why"), "Why no result is here."), ...params("effect", WHO) },
    submission_criteria: [exists("this"), exists("teacher"),
      need("not_backwards", "A paper that he let be stays so; it is chosen anew.", ne("$this.state", "waived")), need("marked_already", "It is marked already.", ne("$this.state", "marked")),
      need("not_chosen_yet", "An exam whose items are not chosen was never on paper.", ne("$this.state", "draft")),
    ],
    rules: [modify("paper", { state: "marked", marked_why: "$why", marked_by: "$teacher", marked_device: "$device", marked_at: "$tapped_at" })],
  },
  move_paper: change("paper", "A paper goes on by what happened to it: on the LMS, printed, or marked; or it gets a number and stays where it is.", ["state", "lms_paper_no", "clinic_attempt", "lms_pool_no", "first_no", "drive_file"], {}, [
    oneOf("not_backwards", "A choice is made by its decision, and only he lets a paper be: a waived one stays so.", absent("$state"), both(present("$state"), isIn("$state", ["on_lms", "printed", "marked"]), ne("$this.state", "waived"))),
    oneOf("not_marked_yet", "No graded test rests on this paper.", absent("$state"), both(present("$state"), ne("$state", "marked")), { ge: [ask("sql_graded_of_paper", { paper: "$this" }), 1] }),
    oneOf("not_chosen_yet", "An exam whose items are not chosen was never on paper.", absent("$state"), both(present("$state"), ne("$state", "marked")), ne("$this.state", "draft")),
    need("number_of_other_kind", "An attempt belongs to a clinic, a pool to an exam.",
      { any: [absent("$clinic_attempt"), isIn("$this.kind", [...CLINIC_KINDS])] }, { any: [absent("$lms_pool_no"), eq("$this.kind", "exam")] }),
  ]),
  register_paper: keep("paper", "A daily test that the LMS has, for one pupil.", {
    fixed: { kind: "daily_test", state: "on_lms", items: [], types: [], dropped: [], pupils: [] }, required: ["student", "section", "level", "lms_paper_no", ...WHO],
    without: ["occasion", "sources", "per_type", "decision", "clinic_attempt", "lms_pool_no", "first_no", "grade", "drive_file", ...CALLED],
    criteria: [
      notBlank("title"),
      need("not_his_book", "This unit does not belong to a book of this pupil that is in use or finished within 30 days.",
        eq(ask("sql_unit_not_his_book", { student: "$student", unit: "$section", day: "$made_on" }), 0)),
      need("paper_no_twice", "This paper number already stands for another level or unit.",
        eq(ask("sql_paper_no_twice", { number: "$lms_paper_no", unit: "$section", level: "$level" }), 0)),
    ],
  }),
  fill_paper: change("paper", "The items of a paper as they were read, without those he took out.", ["items", "dropped"], {}, [
    // The items of an exam are those of its numbers (R64), never what a reading says.
    need("not_made_yet", "Nothing was made of this paper yet, or it is an exam: its items come by his choice.", ne("$this.kind", "exam"),
      { any: [present("$this.clinic_attempt"), present("$this.lms_paper_no"), { ge: [ask("sql_list_length", { items: "$this.items", types: [] }), 1] }] }),
    // A daily test prints whole by its LMS number (R90), so filling its empty items after print shifts no number (R79).
    oneOf("printed_already", "It is printed or on Drive: every later number would mean another item.",
      eq(ask("sql_paper_out", { paper: "$this" }), 0),
      both(eq("$this.kind", "daily_test"), eq(ask("sql_list_length", { items: "$this.items", types: [] }), 0), eq(ask("sql_list_length", { items: "$dropped", types: [] }), 0))),
  ], ["items", "dropped"]),
  fill_answer_item: change("attempt_item", "Attach the item read from the paper to an answer that was marked by number before the paper's items arrived (R79).", ["item"], {}, [
    need("exists_already", "This answer already names an item.", absent("$this.item")),
  ], ["item"]),
  draft_exam: keep("paper", "Begin an exam of a grade, or a paper for one pupil.", { fixed: { kind: "exam", state: "draft" }, without: ["clinic_attempt", "lms_pool_no", "first_no", "section", "level", ...CALLED], required: WHO, criteria: [
    notBlank("title"),
    oneOf("exam_for_whom", "For a grade or for one pupil, not both.", both(present("$grade"), absent("$student")), both(present("$student"), absent("$grade"))),
  ] }),
  set_exam_slot: ((a: Action): Action => ({ ...a, rules: [...a.rules, modify("paper", { state: "draft" })] }))(
    keep("exam_slot", "One number of an exam: its candidates, his choice, its purpose. The exam is a draft again until he chooses anew.", { upsert: true, criteria: [
      need("not_an_exam_draft", "Name an exam that is neither marked nor waived.", eq("$paper.kind", "exam"), isIn("$paper.state", ["draft", "chosen", "printed"])), notMadeYet,
    ] })),
  record_print: keep("print", "Sheets came out."),
  check_homework: (() => {
    const said = ["state", "done_percent", "not_done", "grade", "absent_reason"] as const, how = ["rule", "proposed", "proposal_version", "blind", "agrees", "corrects", "correction", ...WHO] as const;
    const own = { check: must(ref("homework_check"), "The new check."), ...params("homework_check", [...said, ...how]) };
    return {
      description: "The check: all done in one press, else what was not done. Each check stays; a later one names it and says why.", parameters: { this: self("homework"), ...own },
      submission_criteria: [
        exists("this"), fresh("check"), ...lookups(own, ["check"]), chained("this", "check", "corrects"),
        // A homework that was given back is open: the next check is his first word on it, although it names what it follows.
        oneOf("correction_missing", "A correction says whether it is a typo, a new fact or a changed mind.", absent("$corrects"), present("$correction"), both(present("$corrects"), eq("$corrects.state", "given"))),
        need("homework_replaced", "This homework was replaced by another.", eq(ask("sql_corrections", { decision: "$this.decision" }), 0)),
        need("not_a_check", "Checked or excused.", isIn("$state", ["checked", "excused"])),
        oneOf("share_missing", "Say how much was done.", eq("$state", "excused"), present("$done_percent")), oneOf("excuse_missing", "Say why.", eq("$state", "checked"), present("$absent_reason")),
        oneOf("proposal_missing", "Name the rule, what it proposed and whether he agrees; or none of them.",
          both(absent("$rule"), absent("$proposed"), absent("$proposal_version"), absent("$agrees"), eq("$blind", false)), both(present("$rule"), present("$proposed"), present("$agrees"))),
      ],
      rules: [
        create("homework_check", { ...sets([...said, ...how]), homework: "$this", student: "$this.student", checked_at: "$now" }),
        modify("homework", { ...sets(said), checked_at: "$now", check: "$check" }),
      ],
    };
  })(),
  give_homework_back: (() => {
    const own: Record<string, Prop> = { check: must(ref("homework_check"), "The new entry."), ...params("homework_check", ["corrects", "correction", ...WHO]) };
    // `corrects` cannot be required too, or the engine would not know which of the two is made; an excuse always has its check, so
    // `judged_already` says no without it.
    own["correction"] = { ...own["correction"]!, required: true };
    return {
      description: "The homework is given again and waits for its check: a check or an excuse is taken back. The earlier entry stays readable; this names it and says why.", parameters: { this: self("homework"), ...own },
      submission_criteria: [
        exists("this"), fresh("check"), ...lookups(own, ["check"]), need("not_checked_yet", "This homework waits for its check.", isIn("$this.state", ["checked", "excused"])), chained("this", "check", "corrects"),
        need("homework_replaced", "This homework was replaced by another.", eq(ask("sql_corrections", { decision: "$this.decision" }), 0)),
      ],
      rules: [
        create("homework_check", { ...sets(["corrects", "correction", ...WHO]), homework: "$this", student: "$this.student", state: "given", blind: false, checked_at: "$now" }),
        modify("homework", { state: "given", done_percent: -1, not_done: [], grade: "", absent_reason: "", check: "$check" }),
      ],
    };
  })(),
  write_record: keep("lesson_record", "Keep the text he is writing.", { upsert: true, fixed: { state: "draft" } }),
  approve_record: change("lesson_record", "He approves the record as it stands; in one batch with approve_text.", [], { state: "approved", written_at: "$now" }),
  settle_record: change("lesson_record", "The record was read back from the LMS; or its save came to nothing, and it is a draft again.", ["state"], { written_at: "$now" }, [SETTLED], ["state"]),
  note_stray: keep("stray_effect", "After a restore: the runner found a call that this store does not know.", { fixed: { seen: false } }),
  see_stray: change("stray_effect", "He has looked at it; its kind may go out again.", [], { seen: true }),
  name_first: {
    description: "He opens a kind of effect for one subject, once; or narrows one that is open.", parameters: { this: self("effect_gate"), ...params("effect_gate", ["kind", "subject", "teacher"]) },
    submission_criteria: [exists("teacher"), need("first_effect_open", "One of this kind is still on its way.", eq(ask("sql_effects_going", { kind: "$kind" }), 0))],
    rules: [{ create_or_modify_object: "effect_gate", set: { ...sets(["kind", "subject", "teacher"]), state: "first", named_at: "$now" } }],
  },
  open_kind: change("effect_gate", "He opens a kind for all, after the first one was read back.", [], { state: "open", opened_at: "$now" }, [
    need("first_not_confirmed", "The first one must be read back before.", { ge: [ask("sql_first_confirmed", { gate: "$this" }), 1] }),
  ]),
  note_restore: keep("store_restore", "The runner found that the store came back from a dump: the presses it lost, or none. Written at every restore, because a store that lacks it is older.", { fixed: { seen: false } }),
  see_restore: change("store_restore", "He has looked at what the restore lost.", [], { seen: true }),
  register_rule: keep("proposing_rule", "A rule or prompt that proposes, in use from now on.", { fixed: { state: "in_use", counts_from: "$now", changed_at: "$now" }, without: ["fault"] }),
  renew_rule: change("proposing_rule", "A new version of a rule: its cases count anew; one that was stopped stays stopped.", ["version"], { counts_from: "$now", changed_at: "$now" }, [
    need("same_version", "This version is the one that stands.", ne("$this.version", "$version")),
  ], ["version"]),
  stop_rule: change("proposing_rule", "A rule that failed proposes no more.", ["fault"], { state: "stopped", changed_at: "$now" }, [
    need("rule_not_in_use", "It is stopped already.", eq("$this.state", "in_use")),
    oneOf("rule_holds", "It has not failed in this way.", ...RULE_FAULTS.map((f, i) => both(eq("$fault", f), eq(ask("sql_rule_failing", { rule: "$this" }), i + 1)))),
  ], ["fault"]),
  start_rule: change("proposing_rule", "He starts a stopped rule again; its cases count anew.", [], { state: "in_use", fault: "none", counts_from: "$now", changed_at: "$now" }, [
    need("rule_in_use", "It is in use.", eq("$this.state", "stopped")),
  ]),
  keep_step: keep("lesson_step", "Preview or blank test of a unit, done or not.", { criteria: [
    never("other_pupil", "A take-back is about the same pupil.", both(present("$takes_back"), ne("$takes_back.student", "$student"))),
    never("other_unit", "That step is of another unit.", both(present("$takes_back"), ne("$takes_back.unit", "$unit"))),
    never("other_step", "That step is of another kind.", both(present("$takes_back"), ne("$takes_back.step", "$step"))),
    never("taken_back_already", "This step was taken back already.", both(present("$takes_back"), { linked: { from: "$takes_back", link: "takes_back_of_lesson_step" } })),
    never("is_a_take_back", "A step that takes another back cannot be taken back.", both(present("$takes_back"), present("$takes_back.takes_back"))),
    oneOf("not_his_book", "This unit does not belong to a book of this pupil that is in use or finished within 30 days.",
      present("$takes_back"),
      eq(ask("sql_unit_not_his_book", { student: "$student", unit: "$unit", day: "$on_day" }), 0)),
  ] }),
  leave_out: keep("left_out", "Something that will not be done, by his word; or he takes that back.", { upsert: true }),
  record_outcome: keep("outcome", "What came of a decision.", { fixed: { judged_at: "$now" }, criteria: [
    oneOf("cause_missing", "Unknown needs its cause.", ne("$verdict", "unknown"), present("$cause")),
    oneOf("judged_already", "This decision has an outcome; correct that one.", present("$supersedes"), { none: [{ linked: { from: "$decision", link: "decision_of_outcome" } }] }),
    oneOf("correction_missing", "Say why it corrects.", absent("$supersedes"), present("$correction")),
    never("corrected_already", "Correct the newest one.", both(present("$supersedes"), { linked: { from: "$supersedes", link: "supersedes_of_outcome" } })),
    never("other_decision", "A correction is about the same decision.", both(present("$supersedes"), ne("$supersedes.decision", "$decision"))),
    oneOf("text_empty", "Write something or leave it out.", absent("$text"), both(present("$text"), eq(ask("sql_is_blank", { text: "$text" }), 0))),
  ] }),
  record_stuck_point: keep("stuck_point", "An idea the pupil could not write down.", { fixed: { open: true }, without: ["asked_on"], criteria: [
    notBlank("concept"),
    need("not_his_book", "The unit and ask_unit must belong to a book of this pupil that is in use or finished within 30 days.",
      { any: [absent("$unit"), both(present("$unit"), eq(ask("sql_unit_not_his_book", { student: "$student", unit: "$unit", day: "$found_on" }), 0))] },
      { any: [absent("$ask_unit"), both(present("$ask_unit"), eq(ask("sql_unit_not_his_book", { student: "$student", unit: "$ask_unit", day: "$found_on" }), 0))] }),
  ] }),
  ask_stuck_again: change("stuck_point", "Asked again, still stuck.", ["level", "ask_on", "ask_unit", ...WHO], { asked_on: ask("sql_seoul_day", { at: "$tapped_at" }) }, [
    need("not_open", "It is closed.", eq("$this.open", true)),
    oneOf("not_his_book", "This unit does not belong to a book of this pupil that is in use or finished within 30 days.",
      absent("$ask_unit"),
      both(present("$ask_unit"), eq(ask("sql_unit_not_his_book", { student: "$this.student", unit: "$ask_unit", day: "$ask_on" }), 0))),
  ], ["level", "ask_on", ...WHO]),
  close_stuck_point: change("stuck_point", "The pupil wrote it, or he closes it with a reason.", ["end", "end_reason", "ended_on", ...WHO], { open: false }, [
    need("not_open", "It is closed.", eq("$this.open", true)), oneOf("reason_missing", "Closing it himself needs a reason.", eq("$end", "wrote_it"), both(present("$end_reason"), eq(ask("sql_is_blank", { text: "$end_reason" }), 0))),
  ], ["end", "ended_on", ...WHO]),
  open_standard: keep("standard", "A new standard, before its first wording.", { fixed: { state: "stopped" }, criteria: [notBlank("title")] }),
  set_exception: keep("standard_exception", "What is different for one pupil.", { fixed: { ended: false }, criteria: [notBlank("text")] }),
  end_exception: change("standard_exception", "It no longer holds.", [], { ended: true }),
  set_calendar_day: keep("calendar_day", "A closed, moved, extra or exam day.", { upsert: true, criteria: [notBlank("label")] }),
  keep_field_note: keep("field_note", "A talk or a thought, summed up on the way.", { fixed: { seen: false }, criteria: [oneOf("talk_needs_pupil", "A talk is with a pupil.", eq("$kind", "thought"), present("$student")), notBlank("text")] }),
  see_field_note: change("field_note", "Read at the lesson.", [], { seen: true }),
  keep_photo: keep("photo", "A photo taken on the way.", { fixed: { seen: false }, criteria: [
    oneOf("sheet_needs_pupil", "Whose sheet is it?", ne("$kind", "marked_sheet"), present("$student")), oneOf("contents_need_book", "Which book is it?", ne("$kind", "contents_page"), present("$edition")),
  ] }),
  keep_photo_again: change("photo", "The same bytes taken again: his newer word on whose and what it is, and it waits to be read.", ["student", "kind", "edition", "taken_at", "teacher", "device"], { seen: false }, [
    oneOf("sheet_needs_pupil", "Whose sheet is it?", ne("$kind", "marked_sheet"), present("$student")), oneOf("contents_need_book", "Which book is it?", ne("$kind", "contents_page"), present("$edition")),
  ], ["kind", "taken_at", "teacher", "device"]),
  see_photo: change("photo", "Read at the lesson.", [], { seen: true }),
  write_cism_week: keep("cism_week", "Keep the weekly report he is writing.", { upsert: true, fixed: { state: "draft" } }),
  approve_cism_week: change("cism_week", "He approves the report as it stands; in one batch with approve_text.", [], { state: "approved", written_at: "$now" }),
  settle_cism_week: change("cism_week", "The report was read back from the LMS; or its save came to nothing, and it is a draft again.", ["state"], { written_at: "$now" }, [SETTLED], ["state"]),
  draft_book_report: keep("book_report", "The data of a report on a finished book, read anew.", { upsert: true, fixed: { state: "draft", gaps_accepted: [] }, criteria: [
    never("handed_in_already", "This report was handed in.", both({ exists: "$this" }, eq("$this.state", "submitted"))),
    need("book_not_in_use", "This book was taken back.", ne("$student_book.state", "taken_back")),
  ] }),
  redraft_book_report: change("book_report", "The same holes read anew: the report stays as far as it is.", ["made_at"], {}, [notHandedIn()], ["made_at"]),
  accept_gaps: change("book_report", "He goes on with these gaps; asked again only when they change.", ["gaps_accepted"], {}, [notHandedIn()], ["gaps_accepted"]),
  hold_back_report: change("book_report", "He holds it back.", [], { state: "held_back", gaps_accepted: [] }, [notHandedIn()]),
  hand_in_report: change("book_report", "He handed it in.", ["submitted_on"], { state: "submitted" }, [
    notHandedIn(),
    need("sections_without_result", "Go on with the gaps first.", eq(ask("sql_unaccepted_gaps", { report: "$this" }), 0)),
  ], ["submitted_on"]),
  take_back_report: change("book_report", "He had not handed it in after all: it lies again where it lay.", ["state"], {}, [
    need("not_handed_in", "This report was not handed in.", eq("$this.state", "submitted")),
    need("not_backwards", "It goes back to Drive or to the printed sheet.", isIn("$state", ["on_drive", "printed"])),
  ], ["state"]),
  move_book_report: change("book_report", "The file is on Drive, or printed.", ["state", "drive_file"], {}, [
    need("not_backwards", "A draft is made by reading anew; holding it back and handing it in are his.", isIn("$state", ["on_drive", "printed"])),
    notHandedIn(),
  ], ["state"]),
  tell_notice: {
    description: "A notice for the parent was told: a saved record that names it was read back.",
    parameters: { this: self("reminder"), effect: must(ref("effect"), "The save that told it."), updated_at: must("string", "When.", { max: 40 }) },
    submission_criteria: [exists("this"), exists("effect"), need("notice_not_told", "Only a saved record of this pupil that names the open notice has told it.", eq(ask("sql_notice_told", { effect: "$effect", reminder: "$this" }), 1))],
    rules: [modify("reminder", { status: "closed", updated_at: "$updated_at" })],
  },
  edit_reminder: {
    description: "Mend the text or the holding days of an open reminder.",
    parameters: {
      this: self("reminder"),
      text: p("string", "What to remember.", { max: 600 }),
      due: p(val("iso_date"), "The first day it holds.", { max: 10 }),
      until_on: p("date", "The last day it holds; without it, 14 days after due."),
      updated_at: must("string", "When.", { max: 40 }),
    },
    submission_criteria: [
      exists("this"),
      need("reminder_not_open", "The reminder is missing or not open.", eq("$this.status", "open")),
      oneOf("until_before_due", "The last day cannot come before the first day.",
        both(present("$until_on"), present("$due"), { ge: ["$until_on", "$due"] }),
        both(present("$until_on"), absent("$due"), absent("$this.due")),
        both(present("$until_on"), absent("$due"), present("$this.due"), { ge: ["$until_on", "$this.due"] }),
        both(absent("$until_on"), present("$due"), absent("$this.until_on")),
        both(absent("$until_on"), present("$due"), present("$this.until_on"), { le: ["$due", "$this.until_on"] }),
        both(absent("$until_on"), absent("$due"))),
    ],
    rules: [modify("reminder", { text: "$text", due: "$due", until_on: "$until_on", updated_at: "$updated_at" })],
  },
  tick_counseling_entered: {
    description: "He entered the counselling on the LMS by hand.",
    parameters: { this: self("counseling"), entered_on: must("date", "The day.") },
    submission_criteria: [exists("this"), need("not_held", "The talk has not been held.", isIn("$this.status", ["held", "closed"]))],
    rules: [modify("counseling", { entered_on: "$entered_on" })],
  },
};

export const actions: Record<string, Action> = {
  ...decisions, ...others, request_effect: requestEffect,
  ...Object.fromEntries(Object.entries(effectActions).map(([n, e]) => [n, e.action])),
};

/** Whether an actor of the machine may apply the store's action of an event. */
export const effectActionsOf = (actor: Actor): string[] => Object.entries(effectActions)
  .filter(([, e]) => TRANSITIONS.some((t) => e.events.includes(t.event) && t.by.includes(actor))).map(([n]) => n);

/** What the runner keeps beside the effect: the traces of what it did, and facts of the LMS (R8, R57). It cannot decide, approve or request, and
 * what is his to say of a paper, a text, a report or a reminder has actions of its own, which are not here. */
export const RUNNER_ACTIONS: readonly string[] = [
  ...effectActionsOf("runner"), ...effectActionsOf("restore"), "record_print", "move_paper", "settle_record", "settle_cism_week", "move_book_report", "note_stray",
  "note_restore", "read_sitting", "read_answer", "complete_sitting", "open_section", "record_item", "record_item_type", "record_book", "record_edition", "record_unit", "tell_notice", "note_book_no",
];
