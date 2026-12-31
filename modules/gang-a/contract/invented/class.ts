/**
 * The invented class. Nobody in it exists: pupils are named after stars, their keys do not have the form of a
 * pupil key (keys.ts PUPIL_KEY), the numbers have twelve digits, the books are ZZ01 and ZZ02.
 * It is data for the browser too, so nothing here needs Bun or Node.
 */
import { answerKey, recordKey, sectionStateKey, storeRef as ref, studentBookKey } from "../keys.ts";
import type { StoreAction } from "../effect/store.ts";
import { EFFECT_KINDS, TEXT_EFFECTS } from "../vocabulary.ts";

/** The lesson day: a Monday. Everything before it is the seed, everything on it is in day.ts. */
export const TODAY = "2027-01-11", NEXT_LESSON = "2027-01-18", CLOSED_DAY = "2027-01-13";
export const SEED_TIME = "2027-01-10T03:00:00Z";
export const TEACHER = "t-1", OTHER_TEACHER = "t-2";

export interface InventedPupil { key: string; name: string; lms: string; part: 1 | 2; from: string; is: string }
const pupil = (n: number, name: string, part: 1 | 2, from: string, is: string): InventedPupil =>
  ({ key: `p-invented-${n}`, name, lms: `90000000000${n}`, part, from, is });
export const PUPILS = {
  vega: pupil(1, "Vega 베가", 1, "2026-09-07", "one section called done that may be wrong"),
  rigel: pupil(2, "Rigel 리겔", 1, "2026-09-07", "a written answer nobody has marked"),
  mira: pupil(3, "Mira 미라", 1, "2026-10-05", "open items of three ages"),
  altair: pupil(4, "Altair 알타이르", 2, "2026-09-07", "a stuck point, homework to check, a counselling this week"),
  deneb: pupil(5, "Deneb 데네브", 2, "2026-11-02", "a finished book and its report"),
  spica: pupil(6, "Spica 스피카", 2, "2027-01-18", "comes today, but is in the class on the LMS only from next week"),
} as const;
export type PupilName = keyof typeof PUPILS;
export const PUPIL_LIST = Object.values(PUPILS);

/** Edition ZZ01 with two units, ZZ02 with one. Sections are the leaves. */
export const BOOKS = [
  { code: "ZZ01", book: "b-orrery", title: "Orrery 1-1", course: "900000001001", no: "900000002001", grade: "M1" },
  { code: "ZZ02", book: "b-lantern", title: "Lantern 1-1", course: "900000001002", no: "900000002002", grade: "M1" },
] as const;
export interface InventedUnit { key: string; edition: string; parent: string; level: "large" | "small" | "section"; title: string; no: string }
const unit = (edition: string, key: string, parent: string, level: InventedUnit["level"], title: string, no: string): InventedUnit =>
  ({ edition, key: `${edition}|${key}`, parent: parent ? `${edition}|${parent}` : "", level, title, no });
export const UNITS: readonly InventedUnit[] = [
  unit("ZZ01", "10", "", "large", "Whole numbers", "1"),
  unit("ZZ01", "11", "10", "small", "Prime factors", "1"),
  unit("ZZ01", "11|1", "11", "section", "Step 1", "1"), unit("ZZ01", "11|2", "11", "section", "Step 2", "2"),
  unit("ZZ01", "12", "10", "small", "Common divisors", "2"),
  unit("ZZ01", "12|1", "12", "section", "Step 1", "1"), unit("ZZ01", "12|2", "12", "section", "Step 2", "2"),
  // The printed number starts again at 1 here: the reason why it is no key.
  unit("ZZ01", "20", "", "large", "Letters and equations", "1"),
  unit("ZZ01", "21", "20", "small", "Linear equations", "1"),
  unit("ZZ01", "21|1", "21", "section", "Step 1", "1"), unit("ZZ01", "21|2", "21", "section", "Step 2", "2"),
  unit("ZZ02", "10", "", "large", "Review", "1"), unit("ZZ02", "10|1", "10", "section", "All of it", "1"),
];

/** Item types and items; `written` ones need his marking. */
export const ITEM_TYPES = [
  { key: "900000003001", label: "Number of divisors", unit: "ZZ01|11" }, { key: "900000003002", label: "Word problem with a common divisor", unit: "ZZ01|12" },
  { key: "900000003003", label: "Equation from a sentence", unit: "ZZ01|21" },
] as const;
export const itemKey = (n: number): string => `9000000040${String(n).padStart(2, "0")}`;
export const ITEMS = Array.from({ length: 30 }, (_, i) => ({
  key: itemKey(i + 1), label: `ZZ item ${i + 1}`, type: ITEM_TYPES[i % 3]!.key, unit: ITEM_TYPES[i % 3]!.unit, difficulty: (i % 4) + 1, written: i === 6,
}));

export const SITTINGS = { vega_old: "lms:910000000001", vega_after: "lms:910000000002", rigel: "lms:910000000003", mira_old: "lms:910000000004", mira_mid: "lms:910000000005", mira_new: "lms:910000000006", altair: "lms:910000000007", deneb: "lms:910000000008" } as const;
export const EXAM = "c-invented-exam", STUCK = "k-invented-1", HOMEWORK = { altair: "h-invented-1", vega: "h-invented-2" } as const;
/** The decision of December that may be wrong. */
export const OLD_DONE = "d-invented-done-1";

/** Who pressed, in the past that the seed tells. */
const WHO = { teacher: ref("teacher", TEACHER), device: "terminal", tapped_at: SEED_TIME } as const;
const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const who = (p: PupilName): unknown => ref("student", PUPILS[p].key);

interface Open { n: number; item: number; label: string; result?: "wrong" | "blank"; ungraded?: true }
function sitting(p: PupilName, key: string, label: string, on: string, section: string, total: number, wrong: number, open: Open[]): StoreAction[] {
  const ungraded = open.some((o) => o.ungraded), unlisted = wrong - open.filter((o) => !o.ungraded).length;
  return [
    act("record_sitting", { this: ref("sitting", key), student: who(p), label, kind: "section", source: "lms", section: ref("book_unit", section), date_state: "known", taken_on: on, read_at: SEED_TIME, try_state: "first", items_total: total, items_wrong: wrong, ...(unlisted ? { wrong_unlisted: unlisted } : {}), grading: ungraded ? "ungraded" : "graded" }),
    ...open.map((o) => act("record_answer", { this: ref("attempt_item", answerKey(key, o.n)), student: who(p), sitting: ref("sitting", key), item: ref("item", itemKey(o.item)), section: ref("book_unit", section), number: o.n, label: o.label,
      result: o.ungraded ? "unread" : o.result ?? "wrong", try_state: "first", help: "alone", grading: o.ungraded ? "ungraded" : "graded", opened_on: on })),
  ];
}
const openSection = (p: PupilName, section: string, since: string): StoreAction =>
  act("open_section", { this: ref("section_state", sectionStateKey(PUPILS[p].key, section)), student: who(p), section: ref("book_unit", section), since_on: since });
/** A choice of the past, with the parts every choice has. */
const past = (key: string, at: string, more: Record<string, unknown>): Record<string, unknown> =>
  ({ this: ref("lesson_decision", key), teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, device: "terminal", tapped_at: at, ...more });

/**
 * Every kind of effect opened for all, by the one way there is: a subject named, one effect for it read back, then `open_kind`. It is no part
 * of the seed, because a store begins with every kind locked (R17); who needs an open one sends this batch after it. The subject is no pupil.
 */
export const OPENED: { name: string; actions: readonly StoreAction[] } = { name: "opened-kinds", actions: [
  act("draft_exam", { this: ref("paper", "c-invented-opened"), title: "Opened", grade: "M1", items: [], types: [], dropped: [], pupils: [], made_on: "2026-12-30", ...WHO }),
  act("move_paper", { this: ref("paper", "c-invented-opened"), state: "on_lms", lms_paper_no: "940000000001" }),
  ...EFFECT_KINDS.flatMap((kind) => {
    const effect = ref("effect", `e-invented-opened-${kind}`), gate = ref("effect_gate", kind), digest = "0".repeat(64);
    const one = { kind, job: kind === "exam_assign" ? "exam_paper" : kind === "drive" ? "book_report" : kind, subject: "class:opened", day: "2026-12-30", recipient: "invented", digest, base: "", content: "{}", uses: [] };
    return [
      act("name_first", { this: gate, kind, subject: one.subject, teacher: WHO.teacher }),
      (TEXT_EFFECTS as readonly string[]).includes(kind)
        ? act("approve_text", past(`d-invented-opened-${kind}`, SEED_TIME, { ...one, options: ["save"], choice: kind, text: ref("text_version", `x-invented-opened-${kind}`), effect, decisions: [], sittings: [] }))
        : act("request_effect", { this: effect, ...one, ...WHO, thing: "opened", ...(kind === "exam_assign" ? { paper: ref("paper", "c-invented-opened") } : {}), papers: [], sheets_total: 0 }),
      act("take_turn", { effect }), act("begin_effect", { effect, digest, base: "", plan_dir: "/invented/plan" }), act("confirm_effect", { effect, readback: "{}" }), act("open_kind", { this: gate }),
    ];
  }),
] };

/** What the store holds when the lesson day begins, as its own actions, in batches of at most 64. */
export const SEED: readonly { name: string; actions: readonly StoreAction[] }[] = [
  { name: "seed-people", actions: [
    act("record_teacher", { this: ref("teacher", TEACHER), name: "Teacher One", active: true }), act("record_teacher", { this: ref("teacher", OTHER_TEACHER), name: "Teacher Two", active: true }),
    ...PUPIL_LIST.flatMap((p) => [
      act("register_student", { student: ref("student", p.key), slug: p.key, name: p.name, student_id: p.lms, status: p.from > TODAY ? "onboarding" : "active", surface: p.is }),
      act("enroll_student", { this: ref("enrollment", `${p.key}|${TEACHER}|${p.from}`), student: ref("student", p.key), teacher: ref("teacher", TEACHER), class_label: `Part ${p.part}`, part: p.part, weekdays: ["mon", "wed"], from_on: p.from }),
    ]),
    act("set_calendar_day", { this: ref("calendar_day", `${CLOSED_DAY}|all`), day: CLOSED_DAY, kind: "closed", label: "Closed" }),
  ] },
  { name: "seed-books", actions: [
    ...BOOKS.flatMap((b) => [act("record_book", { this: ref("book", b.book), title: b.title, grade: b.grade }), act("record_edition", { this: ref("book_edition", b.code), book: ref("book", b.book), label: b.title, course_key: b.course })]),
    ...UNITS.map((u, i) => act("record_unit", { this: ref("book_unit", u.key), edition: ref("book_edition", u.edition), parent: u.parent ? ref("book_unit", u.parent) : undefined, level: u.level, title: u.title, printed_no: u.no, position: i + 1 })),
    ...PUPIL_LIST.map((p) => act("give_book", { this: ref("student_book", studentBookKey(p.key, "ZZ01")), student: ref("student", p.key), edition: ref("book_edition", "ZZ01"), role: "main", from_on: p.from, at_unit: ref("book_unit", "ZZ01|12") })),
    act("give_book", { this: ref("student_book", studentBookKey(PUPILS.deneb.key, "ZZ02")), student: who("deneb"), edition: ref("book_edition", "ZZ02"), role: "review", from_on: "2026-11-02" }),
    act("end_book", { this: ref("student_book", studentBookKey(PUPILS.deneb.key, "ZZ02")), state: "finished", until_on: "2027-01-06" }),
    act("draft_book_report", { this: ref("book_report", studentBookKey(PUPILS.deneb.key, "ZZ02")), student: who("deneb"), student_book: ref("student_book", studentBookKey(PUPILS.deneb.key, "ZZ02")), missing: [ref("book_unit", "ZZ02|10|1")], made_at: SEED_TIME }),
  ] },
  { name: "seed-items", actions: [
    ...ITEM_TYPES.map((t) => act("record_item_type", { this: ref("item_type", t.key), label: t.label, unit: ref("book_unit", t.unit) })),
    ...ITEMS.map((i) => act("record_item", { this: ref("item", i.key), label: i.label, unit: ref("book_unit", i.unit), item_type: ref("item_type", i.type), difficulty: i.difficulty, written: i.written })),
  ] },
  { name: "seed-results", actions: [
    // Own rate of Vega: 8 of 40 wrong. After the done: 5 of 8 wrong.
    ...sitting("vega", SITTINGS.vega_old, "Prime factors, step 2", "2026-11-23", "ZZ01|11|2", 40, 8, []),
    openSection("vega", "ZZ01|11|1", "2026-12-14"),
    act("judge_section", past(OLD_DONE, "2026-12-21T09:10:00Z", { choice: "done", expected: "first tries right later", check_on: "2027-02-01", section_state: ref("section_state", sectionStateKey(PUPILS.vega.key, "ZZ01|11|1")), verdict: "done", since_on: "2026-12-21" })),
    ...sitting("vega", SITTINGS.vega_after, "Prime factors, step 1", "2027-01-06", "ZZ01|11|1", 8, 5, [{ n: 2, item: 1, label: "2" }]),
    openSection("rigel", "ZZ01|12|1", "2027-01-06"),
    ...sitting("rigel", SITTINGS.rigel, "Common divisors, step 1", "2027-01-06", "ZZ01|12|1", 10, 1, [{ n: 3, item: 2, label: "3" }, { n: 7, item: 7, label: "7", ungraded: true }]),
    openSection("mira", "ZZ01|11|2", "2026-11-30"), openSection("mira", "ZZ01|12|1", "2026-12-21"),
    ...sitting("mira", SITTINGS.mira_old, "Prime factors, step 2", "2026-11-30", "ZZ01|11|2", 12, 2, [{ n: 4, item: 4, label: "4" }, { n: 9, item: 10, label: "9", result: "blank" }]),
    ...sitting("mira", SITTINGS.mira_mid, "Common divisors, step 1", "2026-12-21", "ZZ01|12|1", 10, 1, [{ n: 5, item: 5, label: "5" }]),
    ...sitting("mira", SITTINGS.mira_new, "Common divisors, step 1", "2027-01-04", "ZZ01|12|1", 6, 1, [{ n: 1, item: 8, label: "1" }]),
    ...sitting("altair", SITTINGS.altair, "Linear equations, step 1", "2027-01-06", "ZZ01|21|1", 10, 1, [{ n: 6, item: 3, label: "6" }]),
    ...sitting("deneb", SITTINGS.deneb, "Common divisors, step 2", "2027-01-06", "ZZ01|12|2", 10, 0, []),
    openSection("deneb", "ZZ01|12|2", "2027-01-06"), openSection("spica", "ZZ01|11|1", "2027-01-10"), openSection("altair", "ZZ01|21|1", "2027-01-06"),
  ] },
  { name: "seed-rest", actions: [
    ...(["altair", "vega"] as const).map((p) => act("set_homework", past(`d-invented-hw-${p}`, "2027-01-06T10:00:00Z", { options: ["8 items"], choice: "8 items", expected: "all done", check_on: TODAY, homework: ref("homework", HOMEWORK[p]), student: who(p), given_on: "2027-01-06", due_on: TODAY, text: "Common divisors, step 2, items 1 to 8", units: [ref("book_unit", "ZZ01|12|2")], item_count: 8, free_days: 4 }))),
    act("record_stuck_point", { this: ref("stuck_point", STUCK), student: who("altair"), concept: "Why both sides may be divided by the same number", level: "spoken_only", unit: ref("book_unit", "ZZ01|21"), found_on: "2027-01-04", ask_on: TODAY, ...WHO }),
    act("prepare_counseling", { counseling: ref("counseling", recordKey(PUPILS.altair.key, "2027-01-12")), student: who("altair"), date: "2027-01-12", purpose: "How the winter goes", form: "Points to cover\n- Pace\n- Homework\n- Next book" }),
    act("draft_exam", { this: ref("paper", EXAM), title: "Winter review M1", grade: "M1", items: [], types: [], dropped: [], pupils: [who("vega"), who("rigel"), who("mira")], made_on: "2027-01-08", ...WHO }),
    ...[1, 2, 3].map((n) => act("set_exam_slot", { this: ref("exam_slot", `${EXAM}|${n}`), paper: ref("paper", EXAM), number: n, candidates: [ref("item", itemKey(20 + n)), ref("item", itemKey(23 + n))], item: ref("item", itemKey(20 + n)),
      ...(n === 3 ? {} : { meant_to_catch: "Counts the number itself as no divisor", expected_percent: 70 }) })),
    act("open_reminder", { reminder: ref("reminder", "r-invented-1"), student: who("deneb"), text: "Ask for the next book", due: TODAY, kind: "follow_up" }),
    act("keep_field_note", { this: ref("field_note", "n-invented-1"), student: who("mira"), kind: "talk", way: "spoken", text: "Wants to finish unit 1 before the holidays end", noted_at: "2027-01-09T02:00:00Z", teacher: WHO.teacher, device: WHO.device }),
    act("write_cism_week", { this: ref("cism_week", `${TEACHER}|${TODAY}`), teacher: ref("teacher", TEACHER), week: TODAY, fields: [], written_at: SEED_TIME }),
  ] },
];
