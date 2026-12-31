/**
 * Q88 (contract R66): a store with one teacher and nothing else. Every press of the contract is made in the order of a term by the ways of
 * the jobs, never on a seed of the invented class. What a reading brings comes through the same pure functions as in the runner.
 * `tests/term.test.ts` walks it on the store in memory, `schema/try/rules.ts --term` on the real engine.
 */
import type { EffectEvent, Trace } from "../effect/states.ts";
import { approvalDigest, sha256 } from "../effect/approval.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { effectFromStore, move, revisionsNow, type StoreAction } from "../effect/store.ts";
import { answerKey, decisionKey, effectKey, homeworkKey, ownKey, paperKey, pupilKeyOf, recordKey, reminderKey, sectionStateKey, storeRef as ref, studentBookKey } from "../keys.ts";
import type { Drawn, PressContext, ShownItem, ThereNow } from "../messages/context.ts";
import type { Press } from "../messages/press.ts";
import { rulesToRegister } from "../rules.ts";
import { bookActions, inBatches, type Edition } from "../store/books.ts";
import { contentNow } from "../store/content.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import { fromResults, type TestRow } from "../store/from-results.ts";
import type { EffectKind } from "../vocabulary.ts";
import { timeAt, type PlannedPress } from "./day.ts";
import { complete, jobWith, type PlayStore } from "./play.ts";

const T = "t-1";
export const DAY = (n: number): string => timeAt(n * 1440).slice(0, 10);
const LMS = "900000000021", BOOK: Edition = {
  code: "ZZ21", courseKey: "900000001021", label: "Sundial 1-1 v1", name: "Sundial 1-1", id: null, workbook: false, revision: "v1", curriculum: "", skipped: 0,
  units: [
    { key: "ZZ21|10", parent: "", level: "large", title: "Angles", no: "1", position: 1, chapter: "1", code: "1" },
    { key: "ZZ21|11", parent: "ZZ21|10", level: "small", title: "Right angles", no: "1", position: 2, chapter: "1", code: "1-1" },
    { key: "ZZ21|11|1", parent: "ZZ21|11", level: "section", title: "Step 1", no: "1", position: 3, chapter: "1", code: "1-1", section: "Step 1", paper: "920000000001" },
    { key: "ZZ21|11|2", parent: "ZZ21|11", level: "section", title: "Step 2", no: "2", position: 4, chapter: "1", code: "1-1", section: "Step 2", paper: "920000000002" },
  ],
};
const item = (n: number): string => `9100000040${String(n).padStart(2, "0")}`;
const shown = (key: string): ShownItem | null => ({ item: key, label: `item ${key.slice(-2)}`, written: false, unit: "ZZ21|11", type: { key: "910000003001", label: "Angle in a clock", unit: "ZZ21|11" }, difficulty: 2 });
const wrongTest: TestRow = {
  ass_no: "1002", testing_no: "910000000021", paper_no: "920000000001", paper_title: "[Step 1] Right angles - Nova", taken_date: DAY(0), score: "80", correct_count: 9, item_count: 10, wrong_ordinals: [3],
  items: [{ ordinal: 3, lectureKey: item(1), patNo: "910000003001", patName: "Angle in a clock", type: "obj", difficulty: "2", maxScore: "10", score: "0", result: "X" }, { ordinal: 7, lectureKey: item(2), patNo: "910000003001", patName: "Angle in a clock", type: "des", difficulty: "3", maxScore: "10", score: "10", result: "O" }],
};
const said = { proposal_by: "nobody" as const, seen: [], options: ["a", "b"], blind: false, on_paper_first: false, expected: "as he thinks", check_on: DAY(7) };

export class Term {
  /** `before` sees each press with what the service knows, before it is made. */
  constructor(readonly store: PlayStore, readonly before: (p: Press, c: PressContext) => void = () => {}) {}
  readonly pressed = new Set<string>(); readonly wrong: string[] = [];
  there: ThereNow | null = null;
  #n = 0;
  keep(actions: readonly StoreAction[], at: number): void {
    if (!actions.length) return;
    const a = this.store.batch({ request_id: `term-run-${++this.#n}`, actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) }, timeAt(at));
    if (!a.ok) this.wrong.push(`${actions[a.item]?.action_type}: ${a.code} ${a.failed.join(" ")} ${a.field ?? ""}`);
  }
  /** `day` counts from the first lesson. The answer must be `kept`. */
  press(day: number, p: PlannedPress, sees: readonly string[] = [], draft: Partial<Drawn> = {}): string {
    const min = day * 1440 + ++this.#n * 0.02, find = (t: string, k: string) => this.store.get(t, k);
    const whole = complete({ by: "teacher", min, why: "", press: p, sees, gives: { is: "kept" } }, (id) => find(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? "");
    const c: PressContext = { teacher: T, now: timeAt(min), find, was: (t, k, r) => this.store.was(t, k, r), ask: (fn, args) => this.store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as EffectKind], shown, there: () => this.there, offered: () => null,
      draft: (x: Press) => ({ digest: "digest" in x ? x.digest : "", stops: [], decisions: "decisions" in x ? x.decisions : [], sittings: "sittings" in x ? x.sittings : [], job: "kind" in x && x.do !== "keep_note" && (x.do === "approve_text" || x.do === "request_effect") ? jobWith(x.kind) : "homework_check", pages: 1, ...draft }) };
    this.pressed.add(p.do);
    this.before(whole, c);
    let got: string;
    try {
      const m = fromPress(whole, c), a = answerTo(whole.tap, m.ok ? this.store.batch(m.batch, timeAt(min)) : m, this.#n);
      got = a.is + ("code" in a ? ` ${a.code}` : "") + ("field" in a ? ` ${a.field}` : "");
    } catch (e) { got = String(e); }
    if (got !== "kept") this.wrong.push(`${p.do} (${p.tap}): ${got}`);
    return p.tap;
  }
  runner(day: number, tap: string, ...events: EffectEvent["name"][]): void { for (const e of events) this.event(day, tap, { name: e } as EffectEvent); }
  event(day: number, tap: string, event: EffectEvent, by: "runner" | "restore" = "runner"): void {
    const at = day * 1440 + ++this.#n * 0.02, o = this.store.get("effect", effectKey(tap)), find = (t: string, k: string) => this.store.get(t, k);
    if (!o) { this.wrong.push(`${event.name}: no effect of ${tap}`); return; }
    const e = effectFromStore(effectKey(tap), o.props);
    const plan = { digest: approvalDigest({ ...e, content: contentNow({ ...e, content: JSON.parse(String(o.props["content"])) as unknown }, find) }), base: e.base, revisions: revisionsNow(e, (t, k) => find(t, k)?.revision ?? null, (d) => this.store.corrected(d)) };
    const m = move(e, event.name === "begin" ? { name: "begin", dir: `/tmp/invented/${tap}`, plan } : event, by, EFFECT_RULES[e.kind as EffectKind], Date.parse(timeAt(at)), find);
    if (!m.ok) { this.wrong.push(`${event.name} of ${tap}: ${m.code}`); return; }
    this.keep(m.action ? [m.action, ...m.also] : [], at);
  }
  goesOut(day: number, tap: string, trace: Trace): void { this.runner(day, tap, "turn", "begin"); this.event(day, tap, { name: "confirm", trace }); }
}

const pc = "pc" as const;
export const P = pupilKeyOf("term-take-in");
const SB = studentBookKey(P, BOOK.code), S1 = sectionStateKey(P, "ZZ21|11|1"), S2 = sectionStateKey(P, "ZZ21|11|2"), SIT = "lms:910000000021";
const file = (name: string, sheets: number) => ({ files: [{ name, sha256: sha256(name), pages: sheets * 2 }], sheets, sides: "two-sided-long-edge", color: "color", copies: 1 });

/** A term in twenty minutes. Each line is a press of his, or what the runner and the service do between two of them. */
export function walk(store: PlayStore, before?: Term["before"]): Term {
  const t = new Term(store, before), D = DAY(0), next = DAY(2);
  t.keep([{ action_type: "record_teacher", parameters: { this: ref("teacher", T), name: "Teacher One", active: true } }], -1);
  t.keep(rulesToRegister(() => null), -1);
  // ---- The pupil comes, by name first ----
  t.press(0, { do: "take_in", tap: "term-take-in", device: pc, name: "Nova", class_label: "Mon 1", part: 1, weekdays: ["mon", "wed"], from_on: D });
  t.press(0, { do: "take_in", tap: "term-take-in-2", device: pc, student: P, name: "Nova", lms: LMS, class_label: "Mon 1", part: 1, weekdays: ["mon", "wed"], from_on: D });
  t.press(0, { do: "set_day", tap: "term-day-closed", device: pc, day: DAY(4), kind: "closed", label: "Closed" });
  t.press(0, { do: "set_day", tap: "term-day-usual", device: pc, day: DAY(4), kind: "as_usual", label: "As usual", student: P });
  t.press(0, { do: "set_day", tap: "term-day-label", device: pc, day: DAY(4), kind: "closed", label: "Closed for repairs" });
  // ---- What the LMS brings: the book of the course, then a test of today ----
  const find = (ty: string, k: string) => t.store.get(ty, k);
  for (const b of inBatches(bookActions(BOOK, (ty, k) => find(ty, k) !== null))) t.keep(b, 1);
  t.press(0, { do: "begin_book", tap: "term-book-0", device: pc, student: P, edition: BOOK.code, role: "extra", on: D });
  t.press(0, { do: "unbegin_book", tap: "term-book-undo", device: pc, student_book: SB }, [`student_book:${SB}`]);
  t.press(0, { do: "begin_book", tap: "term-book", device: pc, student: P, edition: BOOK.code, role: "review", on: D }, [`student_book:${SB}`]);
  t.press(0, { do: "set_book_role", tap: "term-book-role", device: pc, student_book: SB, role: "main" }, [`student_book:${SB}`]);
  t.press(0, { do: "begin_book", tap: "term-book-own", device: pc, student: P, own: { title: "Loose sheets", page: 3 }, role: "extra", on: D });
  for (const b of fromResults({ student: P, day: D, now: timeAt(2), tests: [wrongTest], editions: [BOOK], daysWithoutGap: true }, { find, ask: (fn, a) => t.store.fn(fn, a) }).batches) t.keep(b.actions, 2);
  // ---- The lesson ----
  t.press(0, { do: "mark_answers", tap: "term-written", device: pc, sitting: SIT, answers: [{ attempt_item: answerKey(SIT, 7), result: "right" }], final_points: "80" });
  t.press(0, { do: "judge_item", tap: "term-item", device: pc, decided: said, attempt_item: answerKey(SIT, 3), verdict: "done", solved_again: true });
  t.press(0, { do: "judge_section", tap: "term-section-1", device: pc, decided: said, section_state: S1, verdict: "done", on: D, with_items: [] });
  t.press(0, { do: "judge_section", tap: "term-section-2", device: pc, decided: said, section_state: S2, verdict: "checked_on_paper", on: D, with_items: [] });
  t.press(0, { do: "keep_step", tap: "term-step", device: pc, student: P, unit: "ZZ21|11", step: "preview", done: true, on: D });
  t.press(0, { do: "note_stuck", tap: "term-stuck", device: pc, student: P, concept: "Why it is right", level: "nothing", unit: "ZZ21|11", ask_unit: "ZZ21|11|2", on: D, ask_on: next });
  t.press(0, { do: "remind", tap: "term-remind", device: pc, student: P, text: "Bring the compass", kind: "follow_up", due: next });
  t.press(0, { do: "remind", tap: "term-notice", device: pc, student: P, text: "A new book soon", kind: "parent_notice", due: next });
  t.press(0, { do: "remind", tap: "term-class-notice", device: pc, text: "Holiday closed", kind: "parent_notice", due: D, until_on: DAY(10) });
  t.press(0, { do: "remind", tap: "term-class-notice-mend", device: pc, reminder: reminderKey("term-class-notice"), text: "Holiday closed (updated)", kind: "parent_notice", due: D, until_on: DAY(10) }, [`reminder:${reminderKey("term-class-notice")}`]);
  t.press(0, { do: "set_exception", tap: "term-exception", device: pc, student: P, about: "daily_test_advanced", text: "Basic only", until_book: SB });
  t.press(0, { do: "adopt_standard", tap: "term-standard", device: pc, decided: { ...said, expected: undefined, check_on: undefined }, standard: "s-term", opens: { title: "Clinic after three", decides: "choose_clinic" }, number: 1, text: "Three wrong: a clinic" });
  t.press(0, { do: "adopt_standard", tap: "term-standard-2", device: pc, decided: { ...said, expected: undefined, check_on: undefined }, standard: "s-term", number: 2, text: "Three wrong of one type: a clinic" });
  t.press(0, { do: "choose_next", tap: "term-next", device: pc, decided: said, student_book: SB, unit: "ZZ21|11|2", for_on: next });
  t.press(0, { do: "set_homework", tap: "term-homework", device: pc, decided: { ...said, check_on: next }, student: P, given_on: D, due_on: next, text: `- ${next}까지\nStep 2, 6문항`, units: ["ZZ21|11|2"], item_count: 6, free_days: 1 });
  // ---- A clinic of our own items and a daily test, printed as two files ----
  const C = paperKey("term-clinic"), DT = paperKey("term-test");
  t.press(0, { do: "choose_clinic", tap: "term-clinic", device: pc, decided: said, student: P, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic A", sources: [SIT], items: [11, 12, 13].map(item), types: [], dropped: [], on: D });
  t.press(0, { do: "take_out", tap: "term-out", device: pc, paper: C, items: [11, 12, 13].map(item), dropped: [item(13)] });
  t.press(0, { do: "take_test", tap: "term-test", device: pc, student: P, unit: "ZZ21|11", level: "basic", number: "920000000009", title: "DailyTest", on: D });
  t.press(0, { do: "name_first", tap: "term-first-print", device: pc, kind: "print", subject: P });
  const print = (tap: string, papers: string[], sheets: number): PlannedPress => ({ do: "request_effect", tap, device: pc, kind: "print", subject: P, student: P, thing: papers[0]!, papers, day: D, recipient: "printer:bench", base: "", sheets_total: sheets, content: file(`${tap}.pdf`, sheets) });
  t.press(0, print("term-print-0", [C, DT], 2));
  t.press(0, { do: "cancel", tap: "term-cancel", device: pc, effect: effectKey("term-print-0") });
  t.press(0, print("term-print", [C, DT], 2));
  t.goesOut(0, "term-print", { batch: "a".repeat(64) });
  t.press(0, { do: "open_kind", tap: "term-open-print", device: pc, kind: "print" });
  t.press(0, { do: "mark_paper", tap: "term-mark-c", device: pc, papers: [C], on: D, items_total: 2, wrong: [{ number: 2, blank: false }] });
  t.press(0, { do: "mark_paper", tap: "term-mark-t", device: pc, papers: [DT], on: D, items_total: 10, wrong: [{ number: 4, blank: false }] });
  // ---- An unclear print: the sheets are his ----
  t.press(0, { do: "choose_clinic", tap: "term-clinic-2", device: pc, decided: said, student: P, kind: "wrong_items", occasion: "book_or_lesson", title: "Clinic B", sources: [SIT], items: [item(1)], types: [], dropped: [], on: D });
  t.press(0, print("term-print-2", [paperKey("term-clinic-2")], 1));
  t.runner(0, "term-print-2", "turn", "begin"); t.event(0, "term-print-2", { name: "unclear", code: "printer_unreachable" }); t.event(0, "term-print-2", { name: "cannot_tell", why: "how_many_sheets" });
  t.press(0, { do: "count_sheets", tap: "term-count", device: pc, effect: effectKey("term-print-2"), sheets: 0, printer_stopped: false });
  t.press(0, { do: "leave_out", tap: "term-leave-paper", device: pc, what: "paper", object: paperKey("term-clinic-2"), student: P, on: D, in_force: true });
  t.press(0, { do: "choose_clinic", tap: "term-clinic-3", device: pc, decided: said, student: P, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic C", sources: [SIT], items: [item(14)], types: [], dropped: [], on: D });
  t.press(0, { do: "call_marked", tap: "term-called", device: pc, paper: paperKey("term-clinic-3"), why: "not_entered" });
  t.press(0, { do: "name_first", tap: "term-first-clinic", device: pc, kind: "clinic", subject: P });
  t.press(0, { do: "name_first", tap: "term-first-clinic-2", device: pc, kind: "clinic", subject: "class:Mon 1" });
  // ---- Record, report, message ----
  const text = { progress: "Right angles", homework: "Step 2", lesson_memo: "", attendance: "Y" };
  t.press(0, { do: "write_record", tap: "term-record", device: pc, student: P, day: D, text });
  for (const kind of ["daily_record", "study_report", "alimtalk"] as const) t.press(0, { do: "name_first", tap: `term-first-${kind}`, device: pc, kind, subject: P });
  const approve = (kind: "daily_record" | "study_report" | "alimtalk", recipient: string, content: Record<string, unknown>): PlannedPress =>
    ({ do: "approve_text", tap: `term-save-${kind}`, device: pc, decided: { ...said, expected: undefined, check_on: undefined }, kind, subject: P, student: P, day: D, recipient, base: "", content, decisions: [decisionKey("term-section-1")], sittings: [SIT] });
  t.press(0, approve("daily_record", "lms:record", { progress: "- Right angles", homework: "- Step 2", lessonMemo: "", attendance: "Y" }), [`lesson_record:${recordKey(P, D)}`, `reminder:${reminderKey("term-notice")}`]);
  t.goesOut(0, "term-save-daily_record", { fields: ["progress", "homework", "attendance"] });
  t.press(0, approve("study_report", "lms:report", { total: "A" })); t.goesOut(0, "term-save-study_report", { report: "930000000021" });
  t.press(0, approve("alimtalk", "lms:parent-of-report", { report: "930000000021" }));
  t.press(0, { do: "still_yes", tap: "term-still", device: pc, effect: effectKey("term-save-alimtalk") });
  t.runner(0, "term-save-alimtalk", "turn"); t.runner(0.001, "term-save-alimtalk", "begin"); t.event(0.001, "term-save-alimtalk", { name: "confirm", trace: { report: "930000000021", messages: ["940000000021"] } });
  // ---- On the way ----
  t.press(1, { do: "keep_note", tap: "term-note", device: "phone", student: P, kind: "talk", way: "typed", text: "Likes clocks", unit: "ZZ21|11|2" });
  t.press(1, { do: "keep_photo", tap: "term-photo", device: "phone", student: P, kind: "marked_sheet", digest: "8".repeat(64) });
  // The same bytes once more: it is one photo, and the press says what it saw of it.
  t.press(1, { do: "keep_photo", tap: "term-photo-again", device: "phone", student: P, kind: "marked_sheet", digest: "8".repeat(64) }, [`photo:${"8".repeat(64)}`]);
  // ---- The next lesson: not here, then here ----
  const H = homeworkKey("term-homework");
  t.press(2, { do: "not_here", tap: "term-absent", device: pc, student: P, day: next, here: false, reason: "ill", homework: H });
  t.press(2, { do: "not_here", tap: "term-present", device: pc, student: P, day: next, here: true, homework: H }, [`homework:${H}`]);
  t.press(2, { do: "check_homework", tap: "term-check", device: pc, homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, rule: "all_done_a@1", proposed: { all_done: true, grade: "4" } });
  t.press(2, { do: "uncheck_homework", tap: "term-uncheck", device: pc, homework: H }, [`homework:${H}`]);
  t.press(2, { do: "check_homework", tap: "term-recheck", device: pc, homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, rule: "all_done_a@1", proposed: { all_done: true, grade: "4" } }, [`homework:${H}`]);
  t.press(2, { do: "mark_read", tap: "term-read-1", device: pc, what: "field_note", key: "n-term-note" });
  t.press(2, { do: "mark_read", tap: "term-read-2", device: pc, what: "photo", key: "8".repeat(64) });
  t.press(2, { do: "ask_stuck", tap: "term-ask", device: pc, stuck_point: "k-term-stuck", level: "partly", ask_on: DAY(7) });
  t.press(7, { do: "close_stuck", tap: "term-unstuck", device: pc, stuck_point: "k-term-stuck", end: "wrote_it", on: DAY(7) });
  t.press(2, { do: "reminded", tap: "term-reminded", device: pc, reminder: reminderKey("term-remind") });
  t.press(2, { do: "reminded", tap: "term-reminded-class", device: pc, reminder: reminderKey("term-class-notice") });
  t.there = { digest: "9".repeat(64), fields: { progress: "Written elsewhere" } };
  t.press(2, { do: "keep_there", tap: "term-there", device: pc, what: "lesson_record", object: recordKey(P, next), digest: "9".repeat(64) });
  for (const what of ["report", "message"] as const) for (const u of (t.store.fn("sql_unfinished", { students: [P], since: D }) as { what: string; object: string }[]).filter((x) => x.what === what))
    t.press(2, { do: "leave_out", tap: `term-leave-${what}`, device: pc, what, object: u.object, student: P, on: next, in_force: true });
  // Taken back, and left out after all: the second word on one thing stands under the same key.
  for (const in_force of [false, true]) t.press(2, { do: "leave_out", tap: `term-leave-report-${in_force}`, device: pc, what: "report", object: recordKey(P, next), student: P, on: next, in_force });
  // ---- A talk with the parent ----
  t.press(3, { do: "keep_counselling", tap: "term-talk-1", device: pc, student: P, day: DAY(3), step: "prepare", text: "1. Pace", purpose: "The term", left: [], closes: [] });
  t.press(3, { do: "keep_counselling", tap: "term-talk-2", device: pc, student: P, day: DAY(3), step: "result", text: "All well", left: ["Next book"], promise: { text: "Send the plan", due: DAY(7) }, closes: [] });
  t.press(3, { do: "keep_counselling", tap: "term-talk-3", device: pc, student: P, day: DAY(3), step: "entered", text: "", left: [], closes: [] });
  t.press(3, { do: "keep_counselling", tap: "term-talk-4", device: pc, student: P, day: DAY(3), step: "close", text: "", left: [], closes: [reminderKey("term-talk-2", 1), reminderKey("term-talk-2", 2)] });
  // ---- The week ----
  t.press(4, { do: "write_cism", tap: "term-week", device: pc, week: D, fields: [{ field: "i_1", before: "", proposal: "On plan", text: "On plan", evidence: [recordKey(P, D)] }] });
  t.press(4, { do: "name_first", tap: "term-first-week", device: pc, kind: "cism", subject: `teacher:${T}` });
  t.press(4, { do: "approve_text", tap: "term-save-week", device: pc, decided: { ...said, expected: undefined, check_on: undefined }, kind: "cism", subject: `teacher:${T}`, day: D, recipient: "lms:weekly", base: "", content: { changes: [{ field: "i_1", before: "", after: "On plan", evidence: [recordKey(P, D)] }] }, decisions: [], sittings: [] }, [`effect:${effectKey("term-save-daily_record")}`]);
  t.runner(4, "term-save-week", "turn", "begin"); t.event(4, "term-save-week", { name: "unclear", code: "cism_readback_mismatch" }); t.event(4, "term-save-week", { name: "cannot_tell", why: "not_known_there" });
  t.press(4, { do: "his_word", tap: "term-word", device: pc, effect: effectKey("term-save-week"), happened: true });
  // ---- An exam for one pupil ----
  t.press(5, { do: "begin_exam", tap: "term-exam", device: pc, paper: "c-term-exam", title: "Review", student: P, on: DAY(5), pupils: [P] });
  t.press(5, { do: "set_exam_slot", tap: "term-slot", device: pc, paper: "c-term-exam", number: 1, candidates: [item(21), item(22)], item: item(21), meant_to_catch: "Counts the wrong side", expected_percent: 60 });
  t.press(5, { do: "choose_exam_items", tap: "term-exam-items", device: pc, decided: said, paper: "c-term-exam", items: [item(21)] });
  t.press(5, { do: "mark_paper", tap: "term-mark-e", device: pc, papers: ["c-term-exam"], student: P, on: DAY(5), items_total: 1, wrong: [{ number: 1, blank: false, unsolved: true }] });
  // One of a grade that nobody sat: his word on the last pupil ends it.
  t.press(5, { do: "begin_exam", tap: "term-exam-2", device: pc, paper: "c-term-exam-2", title: "Review of the grade", grade: "M1", on: DAY(5), pupils: [P] });
  t.press(5, { do: "leave_out", tap: "term-leave-exam", device: pc, what: "exam_marks", object: `c-term-exam-2|${P}`, on: DAY(5), in_force: true });
  // ---- What came of it, and a rule that failed ----
  t.press(7, { do: "record_outcome", tap: "term-outcome", device: pc, decision: decisionKey("term-section-1"), verdict: "not_held", evidence: [answerKey(SIT, 3)], excused: false });
  t.keep([{ action_type: "renew_rule", parameters: { this: ref("proposing_rule", "all_done_a"), version: "2" } }], 7 * 1440);
  for (const [n, h] of ["term-hw-a", "term-hw-b"].entries()) {
    t.press(8 + n, { do: "set_homework", tap: h, device: pc, decided: { ...said, check_on: DAY(9 + n) }, student: P, given_on: DAY(8 + n), due_on: DAY(9 + n), text: "Step 2", units: ["ZZ21|11|2"], item_count: 6, free_days: 1 });
    t.press(9 + n, { do: "check_homework", tap: `${h}-check`, device: pc, homework: homeworkKey(h), all_done: false, not_done: ["1"], done_percent: 80, grade: "3", blind: true, rule: "all_done_a@2", proposed: { all_done: true, grade: "4" } });
  }
  t.keep([
    { action_type: "judge_section", parameters: { this: ref("lesson_decision", "d-term-rule-done"), teacher: ref("teacher", T), device: pc, tapped_at: timeAt(10 * 1440), proposal_by: "code", proposal: "{}", proposal_version: "2", rule: ref("proposing_rule", "all_done_a"), agrees: true, seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "holds", check_on: DAY(10), section_state: ref("section_state", S2), verdict: "done", since_on: DAY(10), supersedes: ref("lesson_decision", decisionKey("term-section-2")), correction: "new_fact" } },
    { action_type: "record_outcome", parameters: { decision: ref("lesson_decision", "d-term-rule-done"), verdict: "not_held", evidence: [], excused: false, teacher: ref("teacher", T), device: pc, tapped_at: timeAt(10 * 1440 + 1) } },
    { action_type: "stop_rule", parameters: { this: ref("proposing_rule", "all_done_a"), fault: "wrong_done" } },
  ], 11 * 1440);
  t.press(11, { do: "start_rule", tap: "term-start-rule", device: pc, rule: "all_done_a" });
  t.press(11, { do: "retire_standard", tap: "term-retire", device: pc, decided: { ...said, expected: undefined, check_on: undefined }, standard: "s-term", why: "The book has its own" });
  // ---- The store comes back from a dump ----
  t.keep([{ action_type: "note_stray", parameters: { this: ref("stray_effect", "journal:e-term-lost"), kind: "drive", source: "journal", subject: P, day: D, what: "drive confirmed", found_at: timeAt(12 * 1440) } },
    { action_type: "note_restore", parameters: { this: ref("store_restore", "r-term"), since: timeAt(11 * 1440), found_at: timeAt(12 * 1440), lost: 1, presses: [{ at: timeAt(11 * 1440), do: "remind", object: "", student: P }] } }], 12 * 1440);
  t.press(12, { do: "see_stray", tap: "term-stray", device: pc, stray: "journal:e-term-lost" });
  t.press(12, { do: "see_restore", tap: "term-restore", device: pc, restore: "r-term" });
  // ---- The book ends, and the pupil leaves ----
  t.press(20, { do: "judge_section", tap: "term-open-late", device: pc, decided: { ...said, supersedes: decisionKey("term-section-1"), correction: "changed_mind" }, section_state: S1, verdict: "waived", on: DAY(20), with_items: [answerKey(ownKey("term-mark-c"), 2)] }, [`section_state:${S1}`]);
  t.press(20, { do: "end_book", tap: "term-book-end", device: pc, student_book: SB, on: DAY(20) });
  t.press(20, { do: "end_book", tap: "term-book-end-2", device: pc, student_book: studentBookKey(P, ownKey("term-book-own")), on: DAY(20) });
  t.press(20, { do: "check_book_report", tap: "term-holes", device: pc, student_book: SB, missing: ["ZZ21|11|2"] });
  t.press(20, { do: "move_book_report", tap: "term-go-on", device: pc, book_report: SB, state: "go_on", on: DAY(20), gaps: ["ZZ21|11|2"] });
  t.press(21, { do: "move_book_report", tap: "term-handed", device: pc, book_report: SB, state: "submitted", on: DAY(21) });
  t.press(21, { do: "leave_out", tap: "term-leave-hand", device: pc, what: "hand_in", object: studentBookKey(P, ownKey("term-book-own")), student: P, on: DAY(21), in_force: true });
  t.press(21, { do: "end_exception", tap: "term-exception-end", device: pc, exception: "v-term-exception" });
  // What the marks of the papers opened is settled one by one.
  for (const [n, a] of (t.store.fn("sql_board", { students: [P], today: DAY(21), recent: DAY(21) }) as { part: string; key: string }[]).filter((r) => r.part === "item").entries())
    t.press(21, { do: "judge_item", tap: `term-last-item-${n}`, device: pc, decided: said, attempt_item: a.key, verdict: "waived", solved_again: false });
  t.press(20, { do: "join_class", tap: "term-join", device: pc, student: P, ends: `${P}|${T}|${D}`, class_label: "Tue 2", part: 2, weekdays: ["tue"], from_on: DAY(21) });
  t.press(21, { do: "end_class", tap: "term-end-class", device: pc, enrollment: `${P}|${T}|${DAY(21)}`, until_on: DAY(21) });
  t.press(21, { do: "stay_in_class", tap: "term-stay", device: pc, enrollment: `${P}|${T}|${DAY(21)}` }, [`enrollment:${P}|${T}|${DAY(21)}`]);
  t.press(21, { do: "end_class", tap: "term-end-class-2", device: pc, enrollment: `${P}|${T}|${DAY(21)}`, until_on: DAY(21) }, [`enrollment:${P}|${T}|${DAY(21)}`]);
  return t;
}

/** What still hangs after the end of the term, by name; no press could end it, so there must be nothing (R59). */
export const hanging = (s: PlayStore): string[] => [
  ...(s.fn("sql_board", { students: [P], today: DAY(40), recent: DAY(40) }) as { part: string; key: string }[]).filter((r) => r.part !== "pupil").map((r) => `${r.part} ${r.key}`),
  ...(s.fn("sql_unfinished", { students: [P], since: DAY(0) }) as { what: string; object: string }[]).map((r) => `${r.what} ${r.object}`),
];
