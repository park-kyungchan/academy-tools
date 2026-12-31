/**
 * A year of invented history behind the invented class: two lessons a week for each pupil, and all that a lesson
 * leaves in the store. For measuring only; nobody and nothing in it exists.
 */
import { approvalDigest, canonical } from "../../contract/effect/approval.ts";
import type { StoreAction } from "../../contract/effect/store.ts";
import { PUPIL_LIST, SEED_TIME, TEACHER } from "../../contract/invented/class.ts";
import { answerKey, recordKey, sectionStateKey, storeRef as ref, type StoreRef, studentBookKey } from "../../contract/keys.ts";
import type { Batch } from "../../contract/store/memory.ts";

const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const LESSONS = 100, WRONG = 4, EDITION = "ZZ03", ITEMS = 200;
const dayOf = (n: number): string => new Date(Date.parse("2026-01-12T00:00:00Z") + (Math.floor(n / 2) * 7 + (n % 2) * 2) * 86_400_000).toISOString().slice(0, 10);
const sectionOf = (n: number): string => `${EDITION}|${100 + Math.floor(n / 10)}|${(n % 10) + 1}`;
const itemOf = (n: number): StoreRef => ref("item", `90000001${String(n % ITEMS).padStart(4, "0")}`);

const books: StoreAction[] = [
  act("record_book", { this: ref("book", "b-almanac"), title: "Almanac 1-1", grade: "M1" }), act("record_edition", { this: ref("book_edition", EDITION), book: ref("book", "b-almanac"), label: "Almanac 1-1", course_key: "900000001003" }),
  ...Array.from({ length: LESSONS / 10 }, (_, u) => [
    act("record_unit", { this: ref("book_unit", `${EDITION}|${100 + u}`), edition: ref("book_edition", EDITION), level: "small", title: `Unit ${u + 1}`, printed_no: String(u + 1), position: u * 100 + 1 }),
    ...Array.from({ length: 10 }, (_, s) => act("record_unit", { this: ref("book_unit", sectionOf(u * 10 + s)), edition: ref("book_edition", EDITION), parent: ref("book_unit", `${EDITION}|${100 + u}`), level: "section", title: `Step ${s + 1}`, printed_no: String(s + 1), position: u * 100 + s + 2 })),
  ]).flat(),
  ...Array.from({ length: ITEMS }, (_, i) => act("record_item", { this: itemOf(i), label: `ZZ year ${i}`, unit: ref("book_unit", sectionOf(i % LESSONS)), item_type: ref("item_type", `90000000300${(i % 3) + 1}`), difficulty: (i % 4) + 1, written: false })),
];

/** What one lesson of one pupil leaves behind: a test, its wrong answers, verdicts, homework, the record and its way out. */
function lesson(pupil: string, n: number): StoreAction[] {
  const day = dayOf(n), id = `${pupil}-${n}`, who = ref("student", pupil), section = ref("book_unit", sectionOf(n)), state = ref("section_state", sectionStateKey(pupil, sectionOf(n))), sitting = `year:${id}`;
  const decided = (key: string, choice: string): Record<string, unknown> => ({
    this: ref("lesson_decision", `d-${key}`), teacher: ref("teacher", TEACHER), proposal_by: "nobody", options: ["done", "open"], choice, blind: false, on_paper_first: false, device: "pc", tapped_at: `${day}T09:00:00Z`,
    seen: [{ what: "open items", value: "4", key: sitting, revision: "r", read_at: `${day}T08:00:00Z` }],
  });
  const check = { expected: "first tries right later", check_on: "2027-02-22" };
  // The last lessons still have open work; everything older is finished.
  const settled = n < LESSONS - 3 ? WRONG : WRONG - 2;
  const content = { progress: `Unit ${Math.floor(n / 10) + 1}, step ${(n % 10) + 1}`, homework: "- next lesson: the next step", lessonMemo: "", attendance: "Y" };
  const digest = approvalDigest({ kind: "daily_record", subject: pupil, thing: "", day, recipient: "lms:record", content }), effect = ref("effect", `e-year-${id}`), record = ref("lesson_record", recordKey(pupil, day));
  return [
    act("open_section", { this: state, student: who, section, since_on: day }),
    act("record_sitting", { this: ref("sitting", sitting), student: who, label: "Step", kind: "section", source: "lms", section, date_state: "known", taken_on: day, read_at: SEED_TIME, try_state: "first", items_total: 20, items_wrong: WRONG, grading: "graded" }),
    ...Array.from({ length: WRONG }, (_, i) => act("record_answer", { this: ref("attempt_item", answerKey(sitting, i + 1)), student: who, sitting: ref("sitting", sitting), item: itemOf(n * WRONG + i), section, number: i + 1, label: String(i + 1), result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: day })),
    ...Array.from({ length: settled }, (_, i) => act("judge_item", { ...decided(`year-${id}-${i}`, "done"), ...check, attempt_item: ref("attempt_item", answerKey(sitting, i + 1)), verdict: "done", solved_again: true })),
    ...(settled === WRONG ? [act("judge_section", { ...decided(`year-${id}-s`, "done"), ...check, section_state: state, verdict: "done", since_on: day })] : []),
    act("set_homework", { ...decided(`year-${id}-h`, "8 items"), ...check, homework: ref("homework", `h-year-${id}`), student: who, given_on: day, due_on: dayOf(n + 1), text: "The next step, items 1 to 8", units: [section], item_count: 8, free_days: 2 }),
    act("check_homework", { this: ref("homework", `h-year-${id}`), check: ref("homework_check", `q-year-${id}`), state: "checked", done_percent: 90, not_done: ["8"], grade: "4", blind: false, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: `${day}T09:00:00Z` }),
    act("write_record", { this: record, student: who, lesson_on: day, progress: content.progress, homework: content.homework, lesson_memo: "", attendance: "Y", version: 1, written_at: SEED_TIME }),
    act("approve_record", { this: record }),
    act("approve_text", { ...decided(`year-${id}-t`, "daily_record"), text: ref("text_version", `x-year-${id}`), effect, kind: "daily_record", job: "daily_record", subject: pupil, student: who, day, recipient: "lms:record", digest, base: "", content: canonical(content), uses: [], decisions: [], sittings: [] }),
    act("take_turn", { effect }), act("begin_effect", { effect, digest, base: "", plan_dir: "/invented/plan" }), act("confirm_effect", { effect, readback: "{}" }), act("settle_record", { this: record, state: "on_lms" }),
  ];
}

/** Batches of at most 64 actions and 64 KiB, the bounds of the engine; a lesson is never cut in two. */
export function* year(pupils: readonly string[] = PUPIL_LIST.map((p) => p.key), lessons = LESSONS): Generator<Batch> {
  const batch = (name: string, actions: StoreAction[]): Batch => ({ request_id: name, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) });
  const first = [...books, ...pupils.map((p) => act("give_book", { this: ref("student_book", studentBookKey(p, EDITION)), student: ref("student", p), edition: ref("book_edition", EDITION), role: "main", from_on: dayOf(0), at_unit: ref("book_unit", sectionOf(0)), teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME }))];
  for (let i = 0; i < first.length; i += 60) yield batch(`year-books-${i}`, first.slice(i, i + 60));
  let held: StoreAction[] = [], n = 0;
  for (let l = 0; l < lessons; l++) for (const p of pupils) {
    const next = lesson(p, l);
    if (held.length + next.length > 60) { yield batch(`year-${++n}`, held); held = []; }
    held.push(...next);
  }
  if (held.length) yield batch(`year-${++n}`, held);
}
