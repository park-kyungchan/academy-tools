/**
 * One whole lesson day of the invented class: every press of his, everything the runner does, and what must
 * stand in the store after it. Data only, for service, screen and rehearsal alike; `play.ts` runs it.
 */
import type { EffectEvent, Trace } from "../effect/states.ts";
import type { StoreAction } from "../effect/store.ts";
import { answerKey, decisionKey, effectKey, enrollmentKey, exceptionKey, homeworkKey, ownKey, paperKey, pupilKeyOf, recordKey, reminderKey, sectionStateKey, stepKey, storeRef as ref, studentBookKey } from "../keys.ts";
import type { PressAnswer } from "../messages/api.ts";
import type { ThereNow } from "../messages/context.ts";
import type { Decided, Press } from "../messages/press.ts";
import { ruleId, RULES } from "../rules/propose.ts";
import { dashed } from "../rules/record.ts";
import { REPORT_NO, REPORT_WARNINGS, reportForm, reportShows } from "./report.ts";
import { EXAM, HOMEWORK, itemKey, NEXT_LESSON, OLD_DONE, PUPILS, SITTINGS, STUCK, TEACHER, TODAY, type PupilName } from "./class.ts";

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A press before it is played: `play.ts` adds the revisions of `sees` and, for an approval, the digest and the pages that were in sight. */
export type PlannedPress = Without<Press, "saw" | "digest" | "at" | "pages_shown"> & { digest?: string; pages_shown?: number };
interface Common {
  /** Minutes after 18:00 in Seoul, which is 09:00 UTC. */
  min: number;
  why: string;
  /** Properties that must stand in the store afterwards, by `<type>:<key>`. */
  then?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}
export type DayStep = Common & (
  | { by: "teacher"; press: PlannedPress; sees: readonly string[];
      /** Send the revisions of `sees` as they were at the beginning of the day, or directly after the press of that tap: a page that slept. */
      old?: true | string;
      /** What the service finds when it derives the draft anew, where that is more than the press itself; null: there is none. */
      draft?: { stops?: readonly string[]; decisions?: readonly string[]; sittings?: readonly string[]; pages?: number; digest?: string } | null;
      /** What stands on the LMS, for `keep_there`. */
      there?: ThereNow; gives: { is: PressAnswer["is"]; code?: string; again?: boolean } }
  | { by: "runner" | "restore"; effect: string;
      /** For `begin` the fresh plan equals what he saw, unless `plan` says what differs. */
      event: Without<Extract<EffectEvent, { name: "begin" }>, "plan"> | Exclude<EffectEvent, { name: "begin" }>; plan?: { digest?: string; base?: string };
      /** The refusal of the machine, when it must refuse. */
      refused?: string;
      /** The refusal of the store, where the machine cannot know the reason. */
      kept?: string }
  /** What the runner keeps beside the effect. */
  | { by: "runner"; keeps: StoreAction }
);

const DAY_START = Date.parse(`${TODAY}T09:00:00Z`);
export const timeAt = (min: number): string => new Date(DAY_START + Math.round(min * 60) * 1000).toISOString().replace(".000Z", "Z");

const P = PUPILS;
const said = (d: Partial<Decided> = {}): Decided => ({ proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22", ...d });
/** What a rule proposed, and he saw it. */
const proposed = (name: keyof typeof RULES, fields: Record<string, unknown>): Partial<Decided> => ({ proposal_by: "code", proposal: "as proposed", proposal_version: ruleId(name), rule: ruleId(name), proposed: fields });
const state = (p: PupilName, section: string): string => sectionStateKey(P[p].key, section);
const S = (k: string): string => `section_state:${k}`;
const answer = (k: keyof typeof SITTINGS, n: number): string => answerKey(SITTINGS[k], n);
const pc = "pc" as const, phone = "phone" as const;

const record = (p: PupilName, tap: string, progress: string): PlannedPress =>
  ({ do: "write_record", tap, device: pc, student: P[p].key, day: TODAY, text: { progress, homework: "- until 2027-01-18: step 2", lesson_memo: "", attendance: "Y" } });
const approve = (p: PupilName, tap: string, progress: string, more: Partial<Extract<Press, { do: "approve_text" }>> = {}): PlannedPress =>
  ({ do: "approve_text", tap, device: pc, decided: said({ options: ["save"] }), kind: "daily_record", subject: P[p].key, student: P[p].key, day: TODAY, recipient: "lms:record", base: "",
    content: { progress: dashed(progress), homework: "- until 2027-01-18: step 2", lessonMemo: "", attendance: "Y" }, decisions: [], sittings: [], ...more });
const recordOf = (p: PupilName): string => recordKey(P[p].key, TODAY);
const E = (tap: string): string => `effect:${effectKey(tap)}`;
const runner = (min: number, tap: string, event: Extract<DayStep, { event: unknown }>["event"], state: string, more: { plan?: { digest?: string; base?: string }; refused?: string; why?: string; by?: "runner" | "restore"; then?: Common["then"] } = {}): DayStep => {
  const { why, by, then, ...rest } = more;
  return { min, by: by ?? "runner", effect: effectKey(tap), event, why: why ?? `the runner: ${event.name}`, then: { ...then, [E(tap)]: { state, ...then?.[E(tap)] } }, ...rest };
};
const begins = (tap: string): { name: "begin"; dir: string } => ({ name: "begin", dir: `/tmp/invented/plans/${tap}` });
/** Turn, begin and readback, as it goes on a good day; `trace` is what the call gave back. */
const goesOut = (min: number, tap: string, trace: Trace = { fields: ["progress", "homework", "attendance"] }, then: Common["then"] = {}): DayStep[] =>
  [runner(min, tap, { name: "turn" }, "queued"), runner(min + 0.05, tap, begins(tap), "sending", { then: { [E(tap)]: { state: "sending", plan_dir: begins(tap).dir } } }), runner(min + 0.4, tap, { name: "confirm", trace }, "confirmed", { then })];
/** Read back and equal: in the same step the record rests on the LMS. */
const onLms = (p: PupilName): NonNullable<Common["then"]> => ({ [`lesson_record:${recordOf(p)}`]: { state: "on_lms" } });

const kept = { is: "kept" } as const;
const refused = (code: string): { is: "refused"; code: string } => ({ is: "refused", code });
const asks = (code: string): { is: "question"; code: string } => ({ is: "question", code });
const press = (min: number, why: string, press: PlannedPress, gives: Extract<DayStep, { by: "teacher" }>["gives"], then?: Common["then"], sees: readonly string[] = [], old?: true | string): DayStep =>
  ({ min, by: "teacher", why, press, gives, sees, ...(then ? { then } : {}), ...(old ? { old } : {}) });
/** The same press while the draft behind it says more than the page did. */
const drafted = (draft: Extract<DayStep, { by: "teacher" }>["draft"], step: DayStep): DayStep => ({ ...step, draft }) as DayStep;

const LOST = "r-invented-1", STRAY = "journal:e-invented-lost", REPORT_NO_2 = "930000000002";
const VEGA_REPORT = reportForm(P.vega.lms, { progress: "Prime factors, step 2" }, "A"), ALTAIR_REPORT = reportForm(P.altair.lms, { progress: "Linear equations, step 1" }, "B");
const LYRA = pupilKeyOf("tap-take-in-1");
const similar = [11, 14, 17].map(itemKey);
const rigelSection = state("rigel", "ZZ01|12|1"), miraOld = state("mira", "ZZ01|11|2"), miraNew = state("mira", "ZZ01|12|1");
const RIGEL_DONE = said(proposed("done_all_solved", { verdict: "done" }));
const printed = (tap: string, sheets: number, more: Partial<Extract<Press, { do: "request_effect" }>> = {}): PlannedPress =>
  ({ do: "request_effect", tap, device: pc, kind: "print", subject: P.mira.key, student: P.mira.key, thing: paperKey("tap-clinic-mira"), papers: [paperKey("tap-clinic-mira")], day: TODAY, recipient: "printer:bench", base: "", sheets_total: sheets, content: { files: [{ name: "clinic.pdf", sha256: "7".repeat(64), pages: sheets * 2 }], sheets, sides: "two-sided-long-edge", color: "monochrome", copies: 1 }, ...more });

export const DAY: readonly DayStep[] = [
  // ---- The service starts: the rules that propose are known before the first press ------------------------
  ...(Object.keys(RULES) as (keyof typeof RULES)[]).map((name): DayStep => ({ min: 0.1, by: "runner", why: "a rule of this version may be named by a press", keeps: { action_type: "register_rule", parameters: { this: ref("proposing_rule", name), ...RULES[name] } }, then: { [`proposing_rule:${name}`]: { state: "in_use" } } })),
  press(0.5, "a day of the next month is closed", { do: "set_day", tap: "tap-day-1", device: pc, day: "2027-02-08", kind: "closed", label: "Closed" }, kept, { "calendar_day:2027-02-08|all": { kind: "closed" } }),
  // ---- Homework -------------------------------------------------------------------------------------------
  press(1, "all done, one press", { do: "check_homework", tap: "tap-hw-altair", device: pc, homework: HOMEWORK.altair, all_done: true, not_done: [], done_percent: 100, grade: "4", rule: ruleId("all_done_a"), proposed: { all_done: true, grade: "4" }, blind: false }, kept, { [`homework:${HOMEWORK.altair}`]: { state: "checked", done_percent: 100 }, "homework_check:q-tap-hw-altair": { agrees: true, blind: false } }),
  press(2, "two items were not done", { do: "check_homework", tap: "tap-hw-vega", device: pc, homework: HOMEWORK.vega, all_done: false, not_done: ["7", "8"], done_percent: 75, grade: "3", blind: false }, kept, { [`homework:${HOMEWORK.vega}`]: { state: "checked", done_percent: 75 } }),
  press(2.1, "a second check must name the first", { do: "check_homework", tap: "tap-hw-vega-2", device: pc, homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, blind: false }, asks("judged_since")),
  press(2.2, "the two items were there after all: a correction with its reason", { do: "check_homework", tap: "tap-hw-vega-3", device: pc, homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, correction: "new_fact" }, kept, { [`homework:${HOMEWORK.vega}`]: { done_percent: 100 }, "homework_check:q-tap-hw-vega": { done_percent: 75 }, "homework_check:q-tap-hw-vega-3": { correction: "new_fact" } }, [`homework:${HOMEWORK.vega}`]),
  press(2.3, "a check saved for the wrong pupil goes back to given as a typo", { do: "uncheck_homework", tap: "tap-hw-vega-undo", device: pc, homework: HOMEWORK.vega }, kept, { [`homework:${HOMEWORK.vega}`]: { state: "given" }, "homework_check:q-tap-hw-vega-undo": { state: "given", correction: "typo" } }, [`homework:${HOMEWORK.vega}`]),
  press(2.4, "then checked again with no reason needed", { do: "check_homework", tap: "tap-hw-vega-4", device: pc, homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, kept, { [`homework:${HOMEWORK.vega}`]: { state: "checked", done_percent: 100 } }, [`homework:${HOMEWORK.vega}`]),
  press(3, "the preview was seen", { do: "keep_step", tap: "tap-step-1", device: pc, student: P.altair.key, unit: "ZZ01|21", step: "preview", done: true, on: TODAY }, kept, { [`lesson_step:${stepKey("tap-step-1")}`]: { done: true } }),
  press(3.05, "pressed on the wrong unit: taken back", { do: "keep_step", tap: "tap-step-undo", device: pc, student: P.altair.key, unit: "ZZ01|21", step: "preview", done: false, on: TODAY, takes_back: stepKey("tap-step-1") }, kept, { [`lesson_step:${stepKey("tap-step-undo")}`]: { takes_back: ref("lesson_step", stepKey("tap-step-1")) } }),
  press(3.1, "and recorded again", { do: "keep_step", tap: "tap-step-2", device: pc, student: P.altair.key, unit: "ZZ01|21", step: "preview", done: true, on: TODAY }, kept, { [`lesson_step:${stepKey("tap-step-2")}`]: { done: true } }),
  press(3.2, "a word for the next lesson", { do: "remind", tap: "tap-remind-1", device: pc, student: P.vega.key, text: "Look at the last test together", kind: "follow_up", due: NEXT_LESSON }, kept, { [`reminder:${reminderKey("tap-remind-1")}`]: { status: "open" } }),
  press(3.4, "a class of its own: a new pupil by name, before the LMS has the pupil", { do: "take_in", tap: "tap-take-in-1", device: pc, name: "Lyra 라이라", class_label: "Part 2", part: 2, weekdays: ["mon", "wed"], from_on: TODAY }, kept, { [`student:${LYRA}`]: { status: "active" }, [`enrollment:${enrollmentKey(LYRA, TEACHER, TODAY)}`]: { part: 2 } }),
  press(3.5, "the same name once more: is it the same pupil?", { do: "take_in", tap: "tap-take-in-2", device: pc, name: "Lyra 라이라", class_label: "Part 2", part: 2, weekdays: ["mon"], from_on: TODAY }, refused("student_known_already")),
  press(3.6, "yes: the number goes to the one who is here", { do: "take_in", tap: "tap-take-in-3", device: pc, student: LYRA, name: "Lyra 라이라", lms: "900000000007", class_label: "Part 2", part: 2, weekdays: ["mon", "wed"], from_on: TODAY }, kept, { [`student:${LYRA}`]: { student_id: "900000000007", name: "Lyra 라이라" } }),

  // ---- Judgements -----------------------------------------------------------------------------------------
  press(4, "a section with open work is not done", { do: "judge_section", tap: "tap-rigel-1", device: pc, decided: said(), section_state: rigelSection, verdict: "done", on: TODAY, with_items: [] }, refused("items_open"), { [S(rigelSection)]: { state: "open" } }, [S(rigelSection)]),
  press(5, "a similar item solved is not enough", { do: "judge_item", tap: "tap-rigel-2", device: pc, decided: said(), attempt_item: answer("rigel", 3), verdict: "done", solved_again: false }, refused("not_solved_again")),
  press(6, "this very item solved again", { do: "judge_item", tap: "tap-rigel-3", device: pc, decided: said(), attempt_item: answer("rigel", 3), verdict: "done", solved_again: true }, kept, { [`attempt_item:${answer("rigel", 3)}`]: { state: "done" } }, [`attempt_item:${answer("rigel", 3)}`]),
  press(6.5, "he begins the record", record("rigel", "tap-rec-rigel-0", "Common divisors, step 1"), kept, { [`lesson_record:${recordOf("rigel")}`]: { state: "draft" } }),
  press(6.6, "records may go out for one pupil", { do: "name_first", tap: "tap-first-record", device: pc, kind: "daily_record", subject: P.rigel.key }, kept, { "effect_gate:daily_record": { state: "first", subject: P.rigel.key } }),
  press(7, "no score while a written answer waits", approve("rigel", "tap-rigel-4", "Common divisors, step 1", { sittings: [SITTINGS.rigel] }), refused("score_not_marked")),
  press(8, "he marks the written answer", { do: "mark_answers", tap: "tap-rigel-5", device: pc, sitting: SITTINGS.rigel, answers: [{ attempt_item: answer("rigel", 7), result: "right" }], final_points: "8.5" }, kept, { [`sitting:${SITTINGS.rigel}`]: { grading: "graded", items_wrong: 1, final_points: "8.5" } }),
  press(9, "now the section is done, as the rule proposed", { do: "judge_section", tap: "tap-rigel-6", device: pc, decided: RIGEL_DONE, section_state: rigelSection, verdict: "done", on: TODAY, with_items: [] }, { is: "kept", again: false }, { [S(rigelSection)]: { state: "done" } }, [S(rigelSection)]),
  press(9.01, "the same tap again changes nothing", { do: "judge_section", tap: "tap-rigel-6", device: pc, decided: RIGEL_DONE, section_state: rigelSection, verdict: "done", on: TODAY, with_items: [] }, { is: "kept", again: true }, { [S(rigelSection)]: { state: "done" } }, [S(rigelSection)], true),
  press(10, "the phone was offline and saw the section open: one question", { do: "judge_section", tap: "tap-rigel-7", device: phone, decided: said(), section_state: rigelSection, verdict: "waived", on: TODAY, with_items: [] }, asks("changed_since"), { [S(rigelSection)]: { state: "done" } }, [S(rigelSection)], true),
  press(10.5, "a second verdict must name the first, also with a fresh page", { do: "judge_section", tap: "tap-rigel-8", device: phone, decided: said(), section_state: rigelSection, verdict: "waived", on: TODAY, with_items: [] }, asks("judged_since"), { [S(rigelSection)]: { state: "done" } }, [S(rigelSection)]),

  // ---- The first record: a good day --------------------------------------------------------------------------------
  press(11, "he writes", record("rigel", "tap-rec-rigel", "Common divisors, step 1"), kept, { [`lesson_record:${recordOf("rigel")}`]: { state: "draft", version: 1 } }),
  press(11.1, "[Save]: one press for exactly this text", approve("rigel", "tap-save-rigel", "Common divisors, step 1", { decisions: [decisionKey("tap-rigel-6")], sittings: [SITTINGS.rigel] }), kept, { [E("tap-save-rigel")]: { state: "queued" }, [`lesson_record:${recordOf("rigel")}`]: { state: "approved" } }, [S(rigelSection), `lesson_record:${recordOf("rigel")}`]),
  ...goesOut(11.2, "tap-save-rigel", undefined, onLms("rigel")),
  press(11.7, "read back: records may go out for all", { do: "open_kind", tap: "tap-open-record", device: pc, kind: "daily_record" }, kept, { "effect_gate:daily_record": { state: "open" } }),

  // ---- Judgements, on ------------------------------------------------------------------------------------
  // Typed on the phone while the runner settled the record: no word of it has changed, so nobody asks him (R23).
  press(11.8, "a memo typed offline after [Save]", { do: "write_record", tap: "tap-memo-rigel", device: phone, student: P.rigel.key, day: TODAY, text: { lesson_memo: "Likes puzzles" } }, kept, { [`lesson_record:${recordOf("rigel")}`]: { state: "draft", version: 2, lesson_memo: "Likes puzzles" } }, [`lesson_record:${recordOf("rigel")}`], "tap-save-rigel"),

  press(12, "checked on paper settles the open items with one press", { do: "judge_section", tap: "tap-mira-1", device: pc, decided: said({ reason_code: "checked_on_paper" }), section_state: miraOld, verdict: "checked_on_paper", on: TODAY, with_items: [answer("mira_old", 4), answer("mira_old", 9)] }, kept, { [S(miraOld)]: { state: "checked_on_paper" }, [`attempt_item:${answer("mira_old", 9)}`]: { state: "checked_on_paper" } }, [S(miraOld)]),
  press(13, "assumed keeps the section on the board", { do: "judge_section", tap: "tap-mira-2", device: pc, decided: said(), section_state: miraNew, verdict: "assumed", on: TODAY, with_items: [] }, kept, { [S(miraNew)]: { state: "assumed" } }, [S(miraNew)]),
  press(13.5, "he begins the record", record("mira", "tap-rec-mira-0", "Common divisors finished"), kept),
  press(14, "a guess is not told to a parent", approve("mira", "tap-mira-3", "Common divisors finished", { decisions: [decisionKey("tap-mira-2")] }), refused("text_not_proven")),
  drafted({ stops: ["text_not_proven"] }, press(14.1, "nor when the press keeps quiet about it: the service derives the draft itself", approve("mira", "tap-mira-3b", "Common divisors finished"), refused("text_not_proven"))),
  drafted({ decisions: [decisionKey("tap-mira-1")] }, press(14.2, "a text that tells a decision must name it", approve("mira", "tap-mira-3c", "Common divisors finished"), refused("decisions_not_named"))),
  drafted(null, press(14.3, "a view that the service no longer knows is drawn again first", approve("mira", "tap-mira-3d", "Common divisors finished"), refused("draft_missing"))),

  // ---- Clinic, next, homework -------------------------------------------------------------------------------
  press(15, "a similar clinic takes no item he met", { do: "choose_clinic", tap: "tap-clinic-0", device: pc, decided: said({ options: ["3 items"] }), student: P.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: [itemKey(5), ...similar], types: [], dropped: [], on: TODAY }, refused("met_before")),
  press(16, "three new items", { do: "choose_clinic", tap: "tap-clinic-mira", device: pc, decided: said({ options: ["3 items"] }), student: P.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: similar, types: [], dropped: [itemKey(5)], on: TODAY }, kept, { [`paper:${paperKey("tap-clinic-mira")}`]: { state: "chosen" } }),
  press(17, "a wrong-item clinic holds the very item", { do: "choose_clinic", tap: "tap-clinic-rigel", device: pc, decided: said({ options: ["1 item"] }), student: P.rigel.key, kind: "wrong_items", occasion: "book_or_lesson", title: "Clinic B", sources: [SITTINGS.rigel], items: [itemKey(2)], types: [], dropped: [], on: TODAY }, kept, { [`paper:${paperKey("tap-clinic-rigel")}`]: { kind: "wrong_items" } }),
  press(18, "a unit of another book", { do: "choose_next", tap: "tap-next-0", device: pc, decided: said(), student_book: studentBookKey(P.vega.key, "ZZ01"), unit: "ZZ02|10", for_on: NEXT_LESSON }, refused("unit_of_other_book")),
  press(18.5, "what comes next", { do: "choose_next", tap: "tap-next-vega", device: pc, decided: said({ check_on: NEXT_LESSON }), student_book: studentBookKey(P.vega.key, "ZZ01"), unit: "ZZ01|21", for_on: NEXT_LESSON }, kept, { [`student_book:${studentBookKey(P.vega.key, "ZZ01")}`]: { at_unit: ref("book_unit", "ZZ01|21") } }, [`student_book:${studentBookKey(P.vega.key, "ZZ01")}`]),
  press(19, "due on a closed day", { do: "set_homework", tap: "tap-hw-0", device: pc, decided: said(), student: P.vega.key, given_on: TODAY, due_on: "2027-01-13", text: "Step 1", units: ["ZZ01|21|1"], item_count: 6, free_days: 1 }, refused("due_on_closed_day")),
  press(19.5, "due at the next lesson", { do: "set_homework", tap: "tap-hw-next", device: pc, decided: said({ check_on: NEXT_LESSON, expected: "all done" }), student: P.vega.key, given_on: TODAY, due_on: NEXT_LESSON, text: "Step 1", units: ["ZZ01|21|1"], item_count: 6, free_days: 5 }, kept, { [`homework:${homeworkKey("tap-hw-next")}`]: { state: "given" } }),
  press(19.8, "asked again, still stuck", { do: "ask_stuck", tap: "tap-stuck-0", device: pc, stuck_point: STUCK, level: "partly", ask_on: NEXT_LESSON, ask_unit: "ZZ01|21|2" }, kept, { [`stuck_point:${STUCK}`]: { level: "partly", open: true } }),
  press(20, "the pupil wrote it at last", { do: "close_stuck", tap: "tap-stuck-1", device: pc, stuck_point: STUCK, end: "wrote_it", on: TODAY }, kept, { [`stuck_point:${STUCK}`]: { open: false } }),
  press(20.5, "a new stuck point", { do: "note_stuck", tap: "tap-stuck-2", device: pc, student: P.deneb.key, concept: "What a divisor in common is for", level: "partly", unit: "ZZ01|12", on: TODAY, ask_on: NEXT_LESSON }, kept, { "stuck_point:k-tap-stuck-2": { open: true } }),
  press(21, "a DailyTest that lies on the LMS", { do: "take_test", tap: "tap-test-1", device: pc, student: P.altair.key, unit: "ZZ01|21", level: "basic", number: "920000000101", title: "DailyTest, linear equations", on: TODAY }, kept, { [`paper:${paperKey("tap-test-1")}`]: { state: "on_lms", level: "basic" }, "book_unit:ZZ01|21": { daily_basic: "920000000101" } }),
  press(21.1, "the same one is out already", { do: "take_test", tap: "tap-test-2", device: pc, student: P.altair.key, unit: "ZZ01|21", level: "basic", number: "920000000101", title: "DailyTest, linear equations", on: TODAY }, refused("test_open_already")),
  press(21.2, "the hardest level is left out for one pupil", { do: "set_exception", tap: "tap-exception-1", device: pc, student: P.deneb.key, about: "clinic_hardest", text: "Until the book ends", until_book: studentBookKey(P.deneb.key, "ZZ01") }, kept, { [`standard_exception:${exceptionKey("tap-exception-1")}`]: { ended: false } }),
  press(21.4, "a book that nobody knows, by name and page", { do: "begin_book", tap: "tap-book-1", device: pc, student: P.altair.key, own: { title: "Loose sheets", page: 12 }, role: "extra", on: TODAY }, kept, { [`student_book:${studentBookKey(P.altair.key, ownKey("tap-book-1"))}`]: { state: "in_use" } }),
  press(21.41, "a book begun by mistake", { do: "begin_book", tap: "tap-book-2", device: pc, student: P.spica.key, edition: "ZZ02", role: "main", on: TODAY }, kept, { [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]: { state: "in_use", role: "main" } }),
  press(21.42, "taken back while nothing hangs on it", { do: "unbegin_book", tap: "tap-book-undo", device: pc, student_book: studentBookKey(P.spica.key, "ZZ02") }, kept, { [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]: { state: "taken_back" } }, [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]),
  press(21.43, "begun again the same day with another role", { do: "begin_book", tap: "tap-book-3", device: pc, student: P.spica.key, edition: "ZZ02", role: "review", on: TODAY }, kept, { [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]: { state: "in_use", role: "review" } }, [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]),
  press(21.44, "and its role changed with its day", { do: "set_book_role", tap: "tap-book-role", device: pc, student_book: studentBookKey(P.spica.key, "ZZ02"), role: "reference" }, kept, { [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]: { role: "reference", role_on: TODAY } }, [`student_book:${studentBookKey(P.spica.key, "ZZ02")}`]),

  press(21.6, "an old clinic of the paper file", { do: "choose_clinic", tap: "tap-clinic-old", device: pc, decided: said({ options: ["2 items"] }), student: P.deneb.key, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic of December", sources: [SITTINGS.deneb], items: [12, 15].map(itemKey), types: [], dropped: [], on: TODAY }, kept),
  press(21.7, "he marked it on paper long ago and will not enter it", { do: "call_marked", tap: "tap-called-1", device: pc, paper: paperKey("tap-clinic-old"), why: "not_entered" }, kept, { [`paper:${paperKey("tap-clinic-old")}`]: { state: "marked", marked_why: "not_entered", marked_by: ref("teacher", TEACHER) } }),
  press(21.8, "marked is marked", { do: "call_marked", tap: "tap-called-2", device: phone, paper: paperKey("tap-clinic-old"), why: "test_on_lms" }, refused("marked_already")),

  // ---- Records: a new text takes the place of the old, the row differs, the button comes back ------------------
  press(25, "he writes", record("vega", "tap-rec-vega", "Prime factors"), kept),
  press(25.5, "[Save]", approve("vega", "tap-save-vega-1", "Prime factors"), kept, { [E("tap-save-vega-1")]: { state: "queued" } }),
  press(25.8, "he writes on", record("vega", "tap-rec-vega-2", "Prime factors, step 2"), kept, { [`lesson_record:${recordOf("vega")}`]: { state: "draft", version: 2 } }),
  press(25.9, "a text that is not the one in the store", approve("vega", "tap-save-vega-0", "Prime factors, step 3"), asks("text_not_shown")),
  press(26, "a second text beside the first: he is asked", approve("vega", "tap-save-vega-2", "Prime factors, step 2"), asks("slot_taken"), { [E("tap-save-vega-1")]: { state: "queued" } }),
  press(26.2, "by name it takes the place", approve("vega", "tap-save-vega-3", "Prime factors, step 2", { replaces: effectKey("tap-save-vega-1") }), kept, { [E("tap-save-vega-1")]: { state: "replaced", replaced_by: effectKey("tap-save-vega-3") }, [E("tap-save-vega-3")]: { state: "queued" } }),
  runner(26.5, "tap-save-vega-3", { name: "turn" }, "queued"),
  runner(26.6, "tap-save-vega-3", begins("tap-save-vega-3"), "queued", { plan: { base: "1".repeat(64) }, refused: "plan_differs", why: "someone wrote into the row: no call goes out" }),
  runner(26.7, "tap-save-vega-3", { name: "refuse", code: "dailyrecord_drift" }, "refused", { why: "both texts are shown to him" }),
  press(27, "he read both texts and saves on the new row", approve("vega", "tap-save-vega-4", "Prime factors, step 2", { base: "1".repeat(64) }), kept),
  ...goesOut(27.2, "tap-save-vega-4", undefined, onLms("vega")),

  // ---- Records: a decision behind the text changes in the queue ----------------------------------------------
  press(29, "he writes", record("mira", "tap-rec-mira", "Prime factors, step 2 checked"), kept),
  press(29.5, "[Save], resting on a verdict", approve("mira", "tap-save-mira-1", "Prime factors, step 2 checked", { decisions: [decisionKey("tap-mira-1")] }), kept, undefined, [S(miraOld)]),
  press(29.7, "he changes his mind about that verdict", { do: "judge_section", tap: "tap-mira-4", device: phone, decided: said({ supersedes: decisionKey("tap-mira-1"), correction: "changed_mind" }), section_state: miraOld, verdict: "open", on: TODAY, with_items: [] }, kept, { [S(miraOld)]: { state: "open" } }, [S(miraOld)]),
  runner(29.8, "tap-save-mira-1", { name: "turn" }, "queued"),
  runner(29.9, "tap-save-mira-1", begins("tap-save-mira-1"), "queued", { refused: "plan_differs", why: "the old text does not go out" }),
  runner(30, "tap-save-mira-1", { name: "refuse", code: "decision_changed" }, "refused"),
  press(30.4, "he writes on", record("mira", "tap-rec-mira-2", "Prime factors, step 2, not finished"), kept),
  press(30.5, "a new text", approve("mira", "tap-save-mira-2", "Prime factors, step 2, not finished"), kept),
  // The process dies in the middle: nobody knows whether it was saved.
  runner(30.6, "tap-save-mira-2", { name: "turn" }, "queued"), runner(30.7, "tap-save-mira-2", begins("tap-save-mira-2"), "sending"),
  runner(32, "tap-save-mira-2", { name: "unclear", code: "killed_or_timed_out" }, "uncertain"),
  press(32.2, "no second save while the first may have happened", approve("mira", "tap-save-mira-3", "Prime factors, step 2, not finished", { replaces: effectKey("tap-save-mira-2") }), refused("not_allowed_here"), { [E("tap-save-mira-2")]: { state: "uncertain" } }),
  runner(32.5, "tap-save-mira-2", { name: "not_there", ledger: false }, "uncertain"),
  runner(33, "tap-save-mira-2", { name: "not_there", ledger: false }, "uncertain", { refused: "too_soon", why: "the second look comes a minute after the first" }),
  runner(33.6, "tap-save-mira-2", { name: "not_there", ledger: false }, "refused", { why: "twice not there: he has the button again" }),
  press(34, "he presses again", approve("mira", "tap-save-mira-4", "Prime factors, step 2, not finished"), kept), ...goesOut(34.1, "tap-save-mira-4", undefined, onLms("mira")),

  // ---- Records: somebody else takes the lock between the plan and the call ---------------------------------------
  press(34.8, "he writes", record("deneb", "tap-rec-deneb", "Common divisors, step 2"), kept),
  press(34.9, "[Save]", approve("deneb", "tap-save-deneb", "Common divisors, step 2"), kept), runner(35, "tap-save-deneb", { name: "turn" }, "queued"),
  runner(35.1, "tap-save-deneb", begins("tap-save-deneb"), "sending"),
  runner(35.2, "tap-save-deneb", { name: "not_begun", code: "owner_account_busy" }, "queued", { why: "proven that the call never began: back in the queue, his press is not lost" }),
  runner(35.5, "tap-save-deneb", begins("tap-save-deneb"), "sending"), runner(35.8, "tap-save-deneb", { name: "confirm", trace: { fields: ["progress"] } }, "confirmed", { then: onLms("deneb") }),

  // ---- Records: the lock is held for eleven minutes --------------------------------------------------------
  press(36, "he writes", record("altair", "tap-rec-altair", "Linear equations, step 1"), kept),
  press(36.5, "[Save]", approve("altair", "tap-save-altair", "Linear equations, step 1"), kept),
  runner(47, "tap-save-altair", { name: "turn" }, "queued", { refused: "he_must_say_again", why: "his yes is older than ten minutes" }),
  press(48, "still this text", { do: "still_yes", tap: "tap-yes-altair", device: pc, effect: effectKey("tap-save-altair") }, kept), ...goesOut(48.1, "tap-save-altair", undefined, onLms("altair")),

  // ---- Clinic and print ------------------------------------------------------------------------------------
  press(49, "clinics for one pupil first", { do: "name_first", tap: "tap-first-clinic", device: pc, kind: "clinic", subject: P.mira.key }, kept),
  press(49.1, "and prints", { do: "name_first", tap: "tap-first-print", device: pc, kind: "print", subject: P.mira.key }, kept),
  press(50, "make the clinic on the LMS", { do: "request_effect", tap: "tap-make-mira", device: phone, kind: "clinic", subject: P.mira.key, student: P.mira.key, thing: paperKey("tap-clinic-mira"), paper: paperKey("tap-clinic-mira"), papers: [], day: TODAY, recipient: "lms:clinic", base: "", sheets_total: 0, content: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } }, kept),
  ...goesOut(50.2, "tap-make-mira", { attempt: "attempt-invented-01" }, { [`paper:${paperKey("tap-clinic-mira")}`]: { state: "on_lms", clinic_attempt: "attempt-invented-01" } }),
  press(51, "clinics for all", { do: "open_kind", tap: "tap-open-clinic", device: pc, kind: "clinic" }, kept),
  press(51.5, "one item goes out before the print", { do: "take_out", tap: "tap-out-1", device: pc, paper: paperKey("tap-clinic-mira"), items: similar, dropped: [similar[2]!] }, kept, { [`paper:${paperKey("tap-clinic-mira")}`]: { items: similar.slice(0, 2).map((k) => ref("item", k)) } }),
  press(52, "print five sheets", printed("tap-print-1", 5), kept, { [E("tap-print-1")]: { sheets_total: 5 } }),
  runner(52.1, "tap-print-1", { name: "turn" }, "queued"), runner(52.2, "tap-print-1", begins("tap-print-1"), "sending"),
  runner(54, "tap-print-1", { name: "unclear", code: "printer_unreachable" }, "uncertain"),
  runner(55, "tap-print-1", { name: "not_there", ledger: false }, "uncertain", { refused: "sheets_need_his_count", why: "no reading counts paper" }),
  press(55.5, "nobody counts while the printer may go on", { do: "count_sheets", tap: "tap-count-0", device: pc, effect: effectKey("tap-print-1"), sheets: 3, printer_stopped: false }, refused("keep_reading")),
  press(56, "another printer must wait until he has counted", printed("tap-print-2", 5, { recipient: "printer:window" }), asks("slot_taken")),
  runner(56.2, "tap-print-1", { name: "cannot_tell", why: "how_many_sheets" }, "uncertain", { why: "the printer has ended: now he is asked", then: { [E("tap-print-1")]: { ask_him: true, ask_why: "how_many_sheets" } } }),
  press(56.5, "he counted three", { do: "count_sheets", tap: "tap-count-1", device: pc, effect: effectKey("tap-print-1"), sheets: 3, printer_stopped: false }, kept, { [E("tap-print-1")]: { state: "refused", sheets_out: 3 }, [`print:${effectKey("tap-print-1")}`]: { sheets_out: 3 }, [`paper:${paperKey("tap-clinic-mira")}`]: { state: "on_lms" } }),
  // Two sheets of the old file do not exist: the service cut pages 7 to 10 into a new one (job/kinds/print.ts, `restOf`).
  press(57, "the rest, on the other printer", printed("tap-print-3", 2, { recipient: "printer:window", content: { files: [{ name: "clinic-rest.pdf", sha256: "6".repeat(64), pages: 4 }], sheets: 2, sides: "two-sided-long-edge", color: "monochrome", copies: 1 } }), kept),
  ...goesOut(57.1, "tap-print-3", { batch: "b".repeat(64) }, { [`print:${effectKey("tap-print-3")}`]: { sheets_out: 2 }, [`paper:${paperKey("tap-clinic-mira")}`]: { state: "printed" } }),
  press(85, "only the wrong number is pressed", { do: "mark_paper", tap: "tap-mark-1", device: phone, papers: [paperKey("tap-clinic-mira")], on: TODAY, items_total: 2, wrong: [{ number: 2, item: similar[1]!, blank: false }] }, kept, { "sitting:own:tap-mark-1": { items_wrong: 1, items_total: 2 }, "attempt_item:own:tap-mark-1|2": { state: "open" }, [`paper:${paperKey("tap-clinic-mira")}`]: { state: "marked" } }),

  press(85.5, "prints for all", { do: "open_kind", tap: "tap-open-print", device: pc, kind: "print" }, kept),
  press(86, "he marked it wrongly: number 1 was the wrong one", { do: "mark_paper", tap: "tap-mark-2", device: pc, papers: [paperKey("tap-clinic-mira")], on: TODAY, items_total: 2, wrong: [{ number: 1, blank: false }], correction: "typo" }, kept, { "sitting:own:tap-mark-1": { items_wrong: 1 }, "attempt_item:own:tap-mark-1|2": { result: "right" }, "attempt_item:own:tap-mark-1|1": { result: "wrong" } }, ["sitting:own:tap-mark-1"]),

  // ---- What the parent gets ----------------------------------------------------------------------------------
  press(89, "reports for one pupil first", { do: "name_first", tap: "tap-first-report", device: pc, kind: "study_report", subject: P.vega.key }, kept),
  press(89.1, "and messages", { do: "name_first", tap: "tap-first-message", device: pc, kind: "alimtalk", subject: P.vega.key }, kept),
  press(90, "[Send] the report", approve("vega", "tap-report-vega", "", { kind: "study_report", recipient: "lms:report", content: { total: "A", form: VEGA_REPORT, warnings: REPORT_WARNINGS }, base: "2".repeat(64) }), kept), ...goesOut(90.1, "tap-report-vega", { report: REPORT_NO }),
  press(91, "[Send] the message", approve("vega", "tap-msg-vega-1", "", { kind: "alimtalk", recipient: "lms:parent-of-report", content: { report: REPORT_NO, mode: "immediate", shows: reportShows(VEGA_REPORT) }, base: "3".repeat(64) }), kept),
  runner(91.1, "tap-msg-vega-1", { name: "turn" }, "queued", { why: "his 60 seconds begin" }),
  runner(91.6, "tap-msg-vega-1", begins("tap-msg-vega-1"), "queued", { refused: "still_cancellable" }),
  press(91.8, "he takes it back", { do: "cancel", tap: "tap-cancel-1", device: pc, effect: effectKey("tap-msg-vega-1") }, kept, { [E("tap-msg-vega-1")]: { state: "cancelled" } }),
  press(93, "[Send] again", approve("vega", "tap-msg-vega-2", "", { kind: "alimtalk", recipient: "lms:parent-of-report", content: { report: REPORT_NO, mode: "immediate", shows: reportShows(VEGA_REPORT) }, base: "3".repeat(64) }), kept),
  runner(93.1, "tap-msg-vega-2", { name: "turn" }, "queued"), runner(94.2, "tap-msg-vega-2", begins("tap-msg-vega-2"), "sending", { why: "a minute has passed" }), runner(94.4, "tap-msg-vega-2", { name: "confirm", trace: { report: REPORT_NO, messages: ["940000000001"] } }, "confirmed"),
  press(94.5, "what is out cannot be taken back", { do: "cancel", tap: "tap-cancel-2", device: pc, effect: effectKey("tap-msg-vega-2") }, refused("not_allowed_here"), { [E("tap-msg-vega-2")]: { state: "confirmed" } }),

  press(95, "reports for all", { do: "open_kind", tap: "tap-open-report", device: pc, kind: "study_report" }, kept),
  press(95.1, "messages for all", { do: "open_kind", tap: "tap-open-message", device: pc, kind: "alimtalk" }, kept),

  // ---- A pupil who is not yet in the class ---------------------------------------------------------------------
  press(96, "he writes for the new pupil all the same", record("spica", "tap-rec-spica", "First lesson"), kept, { [`lesson_record:${recordOf("spica")}`]: { state: "draft" } }),
  press(96.5, "[Save]", approve("spica", "tap-save-spica-1", "First lesson"), kept), runner(96.6, "tap-save-spica-1", { name: "turn" }, "queued"),
  runner(96.7, "tap-save-spica-1", { name: "no_row" }, "waiting", { why: "the LMS has no row of this pupil for today" }),
  press(96.9, "he corrects it", record("spica", "tap-rec-spica-2", "First lesson: prime factors"), kept),
  press(97, "a correction replaces the waiting text", approve("spica", "tap-save-spica-2", "First lesson: prime factors", { replaces: effectKey("tap-save-spica-1") }), kept, { [E("tap-save-spica-1")]: { state: "replaced" } }),
  runner(97.1, "tap-save-spica-2", { name: "turn" }, "queued"), runner(97.2, "tap-save-spica-2", { name: "no_row" }, "waiting"),

  // ---- Exam, counselling, weekly report, book report, on the way ---------------------------------------------------
  press(100, "each number needs its purpose", { do: "choose_exam_items", tap: "tap-exam-0", device: pc, decided: said(), paper: EXAM, items: [21, 22, 23].map(itemKey) }, refused("purpose_missing")),
  press(100.5, "the third number gets its purpose", { do: "set_exam_slot", tap: "tap-slot-3", device: pc, paper: EXAM, number: 3, candidates: [23, 26].map(itemKey), item: itemKey(23), meant_to_catch: "Takes one for a prime number", expected_percent: 50 }, kept),
  press(100.8, "an exam holds exactly its numbers", { do: "choose_exam_items", tap: "tap-exam-3", device: pc, decided: said(), paper: EXAM, items: [21, 22].map(itemKey) }, refused("exam_items_differ")),
  press(101, "three numbers with their purpose", { do: "choose_exam_items", tap: "tap-exam-1", device: pc, decided: said(), paper: EXAM, items: [21, 22, 23].map(itemKey) }, kept, { [`paper:${EXAM}`]: { state: "chosen" } }, [`paper:${EXAM}`]),
  press(102, "a paper for one pupil", { do: "begin_exam", tap: "tap-exam-2", device: pc, paper: "c-invented-own", title: "Review for one", student: P.vega.key, on: TODAY, pupils: [] }, kept, { "paper:c-invented-own": { state: "draft", kind: "exam", pupils: [ref("student", P.vega.key)] } }),
  press(102.1, "its first number", { do: "set_exam_slot", tap: "tap-slot-1", device: pc, paper: "c-invented-own", number: 1, candidates: [25, 26].map(itemKey), item: itemKey(25), meant_to_catch: "Forgets the sign", expected_percent: 60 }, kept, { "exam_slot:c-invented-own|1": { item: ref("item", itemKey(25)) } }),
  press(103, "the week may go out", { do: "name_first", tap: "tap-first-week", device: pc, kind: "cism", subject: `teacher:${TEACHER}` }, kept),
  press(104, "his week", { do: "write_cism", tap: "tap-cism-1", device: pc, week: TODAY, fields: [{ field: "i_1", before: "", proposal: "On plan", text: "On plan, one pupil behind", evidence: [recordOf("mira")] }] }, kept, { [`cism_week:${TEACHER}|${TODAY}`]: { state: "draft" } }),
  press(105, "[Save] the week", approve("vega", "tap-cism-2", "", { kind: "cism", subject: `teacher:${TEACHER}`, student: undefined, recipient: "lms:weekly", base: "", content: { changes: [{ field: "i_1", before: "", after: "On plan, one pupil behind", evidence: [recordOf("mira")] }] } }), kept, { [`cism_week:${TEACHER}|${TODAY}`]: { state: "approved" } }),
  runner(105.1, "tap-cism-2", { name: "turn" }, "queued"), runner(105.2, "tap-cism-2", begins("tap-cism-2"), "sending"), runner(106, "tap-cism-2", { name: "unclear", code: "cism_readback_mismatch" }, "uncertain"),
  press(106.1, "he may speak only when reading cannot settle it", { do: "his_word", tap: "tap-word-0", device: pc, effect: effectKey("tap-cism-2"), happened: true }, refused("keep_reading")),
  runner(106.2, "tap-cism-2", { name: "cannot_tell", why: "not_known_there" }, "uncertain", { why: "edu-ops never says `not there` for a week" }),
  press(106.5, "he looked himself: it is there", { do: "his_word", tap: "tap-word-1", device: pc, effect: effectKey("tap-cism-2"), happened: true }, kept, { [E("tap-cism-2")]: { state: "confirmed", reason: "his_word" } }),
  press(107, "the gaps of the book, read anew", { do: "check_book_report", tap: "tap-holes-1", device: pc, student_book: studentBookKey(P.deneb.key, "ZZ02"), missing: ["ZZ02|10|1"] }, kept, { [`book_report:${studentBookKey(P.deneb.key, "ZZ02")}`]: { state: "draft" } }),
  press(108, "hold the book report back: a section has no result", { do: "move_book_report", tap: "tap-report-1", device: pc, book_report: studentBookKey(P.deneb.key, "ZZ02"), state: "held_back", on: TODAY }, kept, { [`book_report:${studentBookKey(P.deneb.key, "ZZ02")}`]: { state: "held_back" } }),
  press(109, "then he goes on with the gap", { do: "move_book_report", tap: "tap-report-2", device: pc, book_report: studentBookKey(P.deneb.key, "ZZ02"), state: "go_on", on: TODAY, gaps: ["ZZ02|10|1"] }, kept, { [`book_report:${studentBookKey(P.deneb.key, "ZZ02")}`]: { gaps_accepted: [ref("book_unit", "ZZ02|10|1")] } }),
  press(110, "a rule of his own holds at once", { do: "adopt_standard", tap: "tap-std-1", device: pc, decided: said(), standard: "s-invented-1", opens: { title: "Clinic after three wrong", decides: "choose_clinic" }, number: 1, text: "Three wrong of one type: a clinic of similar items" }, kept, { "standard:s-invented-1": { state: "in_use" } }),
  press(120, "a talk on the way home, spoken, kept as his summary", { do: "keep_note", tap: "tap-note-1", device: phone, student: P.altair.key, kind: "talk", way: "spoken", text: "Slept badly, wants shorter homework" }, kept, { "field_note:n-tap-note-1": { seen: false } }),
  press(121, "a photo of a marked sheet", { do: "keep_photo", tap: "tap-photo-1", device: phone, student: P.rigel.key, kind: "marked_sheet", digest: "4".repeat(64) }, kept, { [`photo:${"4".repeat(64)}`]: { seen: false } }),
  press(122, "read", { do: "mark_read", tap: "tap-read-1", device: pc, what: "field_note", key: "n-invented-1" }, kept, { "field_note:n-invented-1": { seen: true } }),
  press(123, "said, so it is done", { do: "reminded", tap: "tap-reminded-1", device: pc, reminder: "r-invented-1" }, kept, { "reminder:r-invented-1": { status: "closed" } }),
  press(124, "the exception ends", { do: "end_exception", tap: "tap-exception-2", device: pc, exception: exceptionKey("tap-exception-1") }, kept, { [`standard_exception:${exceptionKey("tap-exception-1")}`]: { ended: true } }),
  press(125, "the done of December did not hold", { do: "record_outcome", tap: "tap-outcome-1", device: pc, decision: OLD_DONE, verdict: "not_held", evidence: [answer("vega_after", 2)], excused: false }, kept),
  press(126, "nor did the one of today, which a rule had proposed", { do: "record_outcome", tap: "tap-outcome-2", device: pc, decision: decisionKey("tap-rigel-6"), verdict: "not_held", evidence: [], excused: false }, kept),
  { min: 126.1, by: "runner", keeps: { action_type: "stop_rule", parameters: { this: ref("proposing_rule", "done_all_solved"), fault: "wrong_done" } }, why: "the service stops a rule that failed", then: { "proposing_rule:done_all_solved": { state: "stopped", fault: "wrong_done" } } },
  press(127, "only he starts it again", { do: "start_rule", tap: "tap-start-rule", device: pc, rule: "done_all_solved" }, kept, { "proposing_rule:done_all_solved": { state: "in_use" } }),

  // ---- The next days ---------------------------------------------------------------------------------------------
  press(1500, "the counselling was held", { do: "keep_counselling", tap: "tap-talk-1", device: pc, student: P.altair.key, day: "2027-01-12", step: "result", text: "Shorter homework until March", left: ["The next book"], promise: { text: "Send the plan", due: NEXT_LESSON }, closes: [] }, kept, { [`counseling:${recordKey(P.altair.key, "2027-01-12")}`]: { status: "held" }, [`reminder:${reminderKey("tap-talk-1", 1)}`]: { text: "The next book", status: "open" }, [`reminder:${reminderKey("tap-talk-1", 2)}`]: { due: NEXT_LESSON } }),
  press(1501, "he typed it into the LMS himself", { do: "keep_counselling", tap: "tap-talk-2", device: pc, student: P.altair.key, day: "2027-01-12", step: "entered", text: "", left: [], closes: [] }, kept, { [`counseling:${recordKey(P.altair.key, "2027-01-12")}`]: { entered_on: "2027-01-12" } }),
  press(1502, "and closes it", { do: "keep_counselling", tap: "tap-talk-3", device: pc, student: P.altair.key, day: "2027-01-12", step: "close", text: "", left: [], closes: [] }, kept, { [`counseling:${recordKey(P.altair.key, "2027-01-12")}`]: { status: "closed" } }),
  press(1503, "a closed talk does not open again", { do: "keep_counselling", tap: "tap-talk-4", device: pc, student: P.altair.key, day: "2027-01-12", step: "result", text: "Other", left: [], closes: [] }, refused("counselling_closed")),
  // The office has put Spica into the class from the first lesson day.
  runner(4320, "tap-save-spica-2", { name: "row_empty" }, "queued", { why: "the row of that very day is there and empty: it goes out by itself" }),
  ...goesOut(4320.1, "tap-save-spica-2", undefined, onLms("spica")),

  // ---- The store comes back from a dump --------------------------------------------------------------------------
  press(4330, "[Send] a report", approve("altair", "tap-report-altair", "", { kind: "study_report", recipient: "lms:report", content: { total: "B", form: ALTAIR_REPORT, warnings: [] }, base: "5".repeat(64) }), kept),
  press(4330.1, "[Send] a message", approve("altair", "tap-msg-altair", "", { kind: "alimtalk", recipient: "lms:parent-of-report", content: { report: REPORT_NO_2, mode: "immediate", shows: reportShows(ALTAIR_REPORT) }, base: "6".repeat(64) }), kept),
  press(4330.2, "[Print]", printed("tap-print-4", 5), kept),
  press(4330.3, "make a clinic", { do: "request_effect", tap: "tap-make-rigel", device: pc, kind: "clinic", subject: P.rigel.key, student: P.rigel.key, thing: paperKey("tap-clinic-rigel"), paper: paperKey("tap-clinic-rigel"), papers: [], day: TODAY, recipient: "lms:clinic", base: "", sheets_total: 0, content: { by: "wrong", course: "900000001001", book: "900000002001", testings: ["910000000003"] } }, kept),
  runner(4331, "tap-report-altair", { name: "restore", begun: false }, "queued", { by: "restore", then: { [E("tap-report-altair")]: { held: true } } }),
  runner(4331, "tap-msg-altair", { name: "restore", begun: false }, "queued", { by: "restore" }), runner(4331, "tap-print-4", { name: "restore", begun: false }, "queued", { by: "restore" }),
  runner(4331, "tap-make-rigel", { name: "restore", begun: true }, "uncertain", { by: "restore", why: "the journal of the runner knows that this call went out after the dump" }),
  { min: 4331, by: "runner", keeps: { action_type: "note_stray", parameters: { this: ref("stray_effect", STRAY), kind: "study_report", source: "journal", subject: P.vega.key, day: NEXT_LESSON, what: "study_report confirmed", found_at: timeAt(4331) } }, why: "a call that this store does not know at all", then: { [`stray_effect:${STRAY}`]: { seen: false } } },
  runner(4331.1, "tap-report-altair", { name: "turn" }, "queued", { refused: "held_after_restore", why: "look first" }),
  // One look that finds nothing ends each of them: what was pressed before the restore sends nothing (R15).
  ...["tap-report-altair", "tap-msg-altair", "tap-print-4"].map((tap) => runner(4331.2, tap, { name: "checked_absent" }, "refused", { then: { [E(tap)]: { state: "refused", reason: "restored", held: false } } })),
  runner(4331.7, "tap-make-rigel", { name: "cannot_tell", why: "not_known_there" }, "uncertain", { why: "edu-ops never says `not there` for a clinic" }),
  press(4331.8, "he looked himself: it is not there", { do: "his_word", tap: "tap-word-2", device: pc, effect: effectKey("tap-make-rigel"), happened: false }, kept, { [E("tap-make-rigel")]: { state: "refused" }, [`paper:${paperKey("tap-clinic-rigel")}`]: { state: "chosen" } }),
  { min: 4331.9, by: "runner", keeps: { action_type: "note_restore", parameters: { this: ref("store_restore", LOST), since: timeAt(4330), found_at: timeAt(4331), lost: 1, presses: [{ at: timeAt(4330.4), do: "remind", object: "", student: P.vega.key }] } }, why: "the service had kept a press that this store does not know", then: { [`store_restore:${LOST}`]: { seen: false } } },
  press(4332, "no text goes out before he has looked at the lost presses", approve("altair", "tap-report-altair-0", "", { kind: "study_report", recipient: "lms:report", content: { total: "B", form: ALTAIR_REPORT, warnings: [] }, base: "5".repeat(64) }), refused("restore_unseen")),
  press(4332.1, "he has looked", { do: "see_restore", tap: "tap-restore-1", device: pc, restore: LOST }, kept, { [`store_restore:${LOST}`]: { seen: true } }),
  press(4332.2, "and presses again", approve("altair", "tap-report-altair-2", "", { kind: "study_report", recipient: "lms:report", content: { total: "B", form: ALTAIR_REPORT, warnings: [] }, base: "5".repeat(64) }), kept),
  runner(4332.3, "tap-report-altair-2", { name: "turn" }, "queued"),
  { min: 4332.4, by: "runner", effect: effectKey("tap-report-altair-2"), event: begins("tap-report-altair-2"), kept: "stray_unseen", why: "nothing of that kind goes out before he has looked at the unknown call" },
  press(4333, "he has looked at it", { do: "see_stray", tap: "tap-stray-1", device: pc, stray: STRAY }, kept, { [`stray_effect:${STRAY}`]: { seen: true } }),
  ...goesOut(4333.5, "tap-report-altair-2", { report: REPORT_NO_2 }),
  press(4334, "the clinic that was never made will not be done", { do: "leave_out", tap: "tap-leave-1", device: pc, what: "paper", object: paperKey("tap-clinic-rigel"), student: P.rigel.key, on: TODAY, in_force: true }, kept, { [`paper:${paperKey("tap-clinic-rigel")}`]: { state: "waived" } }),

  // ---- The next lesson ----------------------------------------------------------------------------------------------
  press(10085, "not here: attendance, reason and homework in one press", { do: "not_here", tap: "tap-absent-1", device: pc, student: P.vega.key, day: NEXT_LESSON, here: false, reason: "ill", homework: homeworkKey("tap-hw-next") }, kept, { [`lesson_record:${recordKey(P.vega.key, NEXT_LESSON)}`]: { attendance: "N", absent_reason: "ill" }, [`homework:${homeworkKey("tap-hw-next")}`]: { state: "excused" } }),
  press(10095, "the pupil came after all: the excuse is taken back and the homework waits again", { do: "not_here", tap: "tap-absent-2", device: pc, student: P.vega.key, day: NEXT_LESSON, here: true, homework: homeworkKey("tap-hw-next") }, kept, { [`lesson_record:${recordKey(P.vega.key, NEXT_LESSON)}`]: { attendance: "Y", absent_reason: "" }, [`homework:${homeworkKey("tap-hw-next")}`]: { state: "given" } }, [`homework:${homeworkKey("tap-hw-next")}`]),
  press(10097, "and brought the homework: its check is the first word on it and corrects nothing", { do: "check_homework", tap: "tap-hw-after", device: pc, homework: homeworkKey("tap-hw-next"), all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, kept, { [`homework:${homeworkKey("tap-hw-next")}`]: { state: "checked" } }),
  { ...press(10100, "the text that stands on the LMS is kept as the saved one", { do: "keep_there", tap: "tap-there-1", device: pc, what: "lesson_record", object: recordKey(P.mira.key, NEXT_LESSON), digest: "e".repeat(64) }, kept, { [`lesson_record:${recordKey(P.mira.key, NEXT_LESSON)}`]: { state: "on_lms", progress: "Written in the office" } }), there: { digest: "e".repeat(64), fields: { progress: "Written in the office" } } } as DayStep,
  press(10110, "a book ends by his press alone", { do: "end_book", tap: "tap-end-book-1", device: pc, student_book: studentBookKey(P.deneb.key, "ZZ01"), on: NEXT_LESSON }, kept, { [`student_book:${studentBookKey(P.deneb.key, "ZZ01")}`]: { state: "finished" } }),
  press(10120, "a pupil leaves the class", { do: "end_class", tap: "tap-end-class-1", device: pc, enrollment: enrollmentKey(P.deneb.key, TEACHER, P.deneb.from), until_on: NEXT_LESSON }, kept, { [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, P.deneb.from)}`]: { until_on: NEXT_LESSON } }),
  press(10120.2, "the leaving was a mistake: stays with first start date", { do: "stay_in_class", tap: "tap-stay-1", device: pc, enrollment: enrollmentKey(P.deneb.key, TEACHER, P.deneb.from) }, kept, { [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, P.deneb.from)}`]: { stayed: true } }, [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, P.deneb.from)}`]),
  press(10120.5, "then leaves after all", { do: "end_class", tap: "tap-end-class-2", device: pc, enrollment: enrollmentKey(P.deneb.key, TEACHER, P.deneb.from), until_on: NEXT_LESSON }, kept, { [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, P.deneb.from)}`]: { until_on: NEXT_LESSON, stayed: false } }, [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, P.deneb.from)}`]),
  press(10121, "and comes back later, to the other part", { do: "join_class", tap: "tap-join-1", device: pc, student: P.deneb.key, class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: "2027-02-01" }, kept, { [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, "2027-02-01")}`]: { part: 1, weekdays: ["mon"] } }),
  press(10122, "a second class beside the first is asked about", { do: "join_class", tap: "tap-join-2", device: pc, student: P.deneb.key, class_label: "Part 2", part: 2, weekdays: ["wed"], from_on: "2027-03-01" }, refused("in_class_already")),
  press(10122.5, "and before a class that is still to begin, that one must be ended first", { do: "join_class", tap: "tap-join-2b", device: pc, student: P.deneb.key, class_label: "Part 2", part: 2, weekdays: ["wed"], from_on: "2027-01-25" }, refused("class_begins_later")),
  press(10123, "other weekdays from March on: the first ends the day before", { do: "join_class", tap: "tap-join-3", device: pc, student: P.deneb.key, ends: enrollmentKey(P.deneb.key, TEACHER, "2027-02-01"), class_label: "Part 1", part: 1, weekdays: ["wed"], from_on: "2027-03-01" }, kept, { [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, "2027-02-01")}`]: { until_on: "2027-02-28" }, [`enrollment:${enrollmentKey(P.deneb.key, TEACHER, "2027-03-01")}`]: { weekdays: ["wed"] } }),
];

/** How every effect of the day has ended: nothing is open, and no slot was sent twice. */
export const DAY_END: Readonly<Record<string, string>> = {
  "tap-save-rigel": "confirmed", "tap-save-vega-1": "replaced", "tap-save-vega-3": "refused", "tap-save-vega-4": "confirmed",
  "tap-save-mira-1": "refused", "tap-save-mira-2": "refused", "tap-save-mira-4": "confirmed", "tap-save-deneb": "confirmed", "tap-save-altair": "confirmed",
  "tap-make-mira": "confirmed", "tap-print-1": "refused", "tap-print-3": "confirmed", "tap-report-vega": "confirmed", "tap-msg-vega-1": "cancelled", "tap-msg-vega-2": "confirmed",
  "tap-save-spica-1": "replaced", "tap-save-spica-2": "confirmed", "tap-cism-2": "confirmed", "tap-report-altair": "refused", "tap-report-altair-2": "confirmed", "tap-msg-altair": "refused", "tap-print-4": "refused", "tap-make-rigel": "refused",
};
