/**
 * Order K10 contract tests:
 * 1. `unbegin_book` (takes back a book begun by mistake while nothing hangs on it; stays readable, hidden everywhere, re-beginnable same day with another role)
 *    and `set_book_role` (changes a book's role at any time, kept with its day).
 * 2. `stay_in_class` (takes back a leaving; first start date, part and days stay as they were; refused with `in_class_already` when joined anew since).
 */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { itemKey, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { answerKey, enrollmentKey, recordKey, sectionStateKey, stepKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { EffectKind } from "../vocabulary.ts";
import { inventedBoard } from "../../screen/invented/make.ts";
import { InventedClass } from "../../screen/transport/invented.ts";

const NOW = "2027-01-11T09:30:00Z";
const LATER = "2027-01-12T10:00:00Z";
const S = PUPILS.spica.key;
const V = PUPILS.vega.key;
const D = PUPILS.deneb.key;
const A = PUPILS.altair.key;
const WHO_RAW = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW };

function setup() {
  const store = memoryStore();
  const batches = new Map<string, Extract<ReturnType<typeof fromPress>, { ok: true }>["batch"]>();
  const send = (p: Record<string, unknown>, saw?: Record<string, string>) => {
    const raw = { at: NOW, device: "pc", saw: saw ?? {}, ...p };
    const parsed = pressSchema.parse(raw) as Press;
    const prevBatch = batches.get(parsed.tap);
    if (prevBatch) return answerTo(parsed.tap, store.batch(prevBatch, String(parsed.at)), 1);
    const autoSaw = saw ?? Object.fromEntries(writesOver(parsed, TEACHER).map((id) => {
      const cut = id.indexOf(":");
      return [id, store.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? ""];
    }));
    const full = { ...parsed, saw: autoSaw } as Press;
    const made = fromPress(full, {
      teacher: TEACHER,
      now: String(full.at),
      find: (t, k) => store.get(t, k),
      ...NOTHING_READ,
      ask: (fn, args) => store.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as EffectKind],
      draft: () => null,
    });
    const res = made.ok ? store.batch(made.batch, String(full.at)) : made;
    if (made.ok) batches.set(full.tap, made.batch);
    return answerTo(full.tap, res, 1, [], () => undefined, made.ok ? made.note : undefined);
  };
  const boardBooks = (student: string) =>
    (store.fn("sql_board", { students: [student], today: TODAY, recent: TODAY }) as { part: string; key: string; about: string; kind: string; state: string }[]).filter((r) => r.part === "book");
  const pupilBooks = (student: string) =>
    store.fn("sql_pupil_books", { student }) as { key: string; edition: string; role: string; state: string }[];
  const boardClasses = (student: string) =>
    (store.fn("sql_board", { students: [student], today: TODAY, recent: TODAY }) as { part: string; key: string; day: string; n: number; text: string; state: string }[]).filter((r) => r.part === "class");
  const enrollments = (student: string) =>
    store.fn("sql_enrollments", { student }) as { key: string; from_on: string; until_on: string; part: number; weekdays: string }[];
  return { store, send, boardBooks, pupilBooks, boardClasses, enrollments };
}

test("K10 unbegin_book takes back an unused in_use book: row stays readable, hidden from board/pupil_books/reports, re-beginnable same day with another role", () => {
  const { store, send, boardBooks, pupilBooks } = setup();
  const key = studentBookKey(S, "ZZ02");
  expect(send({ do: "begin_book", tap: "t-k10-bg-1", student: S, edition: "ZZ02", role: "main", on: TODAY })).toMatchObject({ is: "kept" });
  expect(boardBooks(S).some((r) => r.key === key && r.kind === "main")).toBe(true);
  expect(pupilBooks(S).some((r) => r.key === key && r.role === "main")).toBe(true);

  const parsed = pressSchema.parse({ do: "unbegin_book", tap: "t-k10-ub-1", at: NOW, device: "pc", student_book: key, saw: { [`student_book:${key}`]: store.get("student_book", key)!.revision } }) as Press;
  expect(writesOver(parsed, TEACHER)).toEqual([`student_book:${key}`]);
  expect(send({ do: "unbegin_book", tap: "t-k10-ub-1", student_book: key })).toMatchObject({ is: "kept" });

  // Same tap twice returns kept with again: true.
  expect(send({ do: "unbegin_book", tap: "t-k10-ub-1", student_book: key })).toMatchObject({ is: "kept", again: true });

  // Row stays readable in the store, hidden from board and sql_pupil_books and sql_pupils_by_grade.
  expect(store.get("student_book", key)?.props).toMatchObject({ state: "taken_back", role: "main" });
  expect(boardBooks(S).some((r) => r.key === key)).toBe(false);
  expect(pupilBooks(S).some((r) => r.key === key)).toBe(false);

  // Unbegin again with a new tap is refused with book_not_in_use.
  expect(send({ do: "unbegin_book", tap: "t-k10-ub-2", student_book: key })).toMatchObject({ is: "refused", code: "book_not_in_use" });

  // End and report on a taken_back book are refused with book_not_in_use.
  expect(send({ do: "end_book", tap: "t-k10-eb-1", student_book: key, on: TODAY })).toMatchObject({ is: "refused", code: "book_not_in_use" });
  const draft = store.batch({ request_id: "t-k10-dr-1", actions: [{ request_id: "1", action_type: "draft_book_report", parameters: { this: ref("book_report", key), student: ref("student", S), student_book: ref("student_book", key), missing: [], made_at: NOW } }] }, NOW);
  expect(draft.ok).toBe(false);
  if (!draft.ok) expect(draft.failed).toContain("book_not_in_use");

  // Re-beginning the same book the same day with another role succeeds.
  expect(send({ do: "begin_book", tap: "t-k10-bg-2", student: S, edition: "ZZ02", role: "review", on: TODAY })).toMatchObject({ is: "kept" });
  expect(store.get("student_book", key)?.props).toMatchObject({ state: "in_use", role: "review", from_on: TODAY });
  expect(boardBooks(S).some((r) => r.key === key && r.kind === "review")).toBe(true);
  expect(pupilBooks(S).some((r) => r.key === key && r.role === "review")).toBe(true);
});

test("K10 unbegin_book refuses non-in_use books and two devices with older saw return a question", () => {
  const { store, send } = setup();
  // Deneb's ZZ02 is already finished.
  const finishedKey = studentBookKey(D, "ZZ02");
  expect(send({ do: "unbegin_book", tap: "t-k10-fin-1", student_book: finishedKey })).toMatchObject({ is: "refused", code: "book_not_in_use" });

  // Two devices on an unused book.
  const key = studentBookKey(S, "ZZ02");
  expect(send({ do: "begin_book", tap: "t-k10-dv-1", student: S, edition: "ZZ02", role: "main", on: TODAY })).toMatchObject({ is: "kept" });
  const initialRev = store.get("student_book", key)!.revision;
  expect(send({ do: "set_book_role", tap: "t-k10-dv-2", student_book: key, role: "extra" })).toMatchObject({ is: "kept" });
  expect(send({ do: "unbegin_book", tap: "t-k10-dv-3", student_book: key }, { [`student_book:${key}`]: initialRev })).toMatchObject({ is: "question", code: "changed_since" });
  expect(send({ do: "unbegin_book", tap: "t-k10-dv-4", student_book: key }, {})).toMatchObject({ is: "question", code: "changed_since" });
});

test("K10 unbegin_book refuses with book_has_work naming what hangs on the book for every kind of work", () => {
  const cases: { name: string; word: RegExp; seed: (store: ReturnType<typeof setup>["store"]) => void }[] = [
    {
      name: "sitting",
      word: /sitting/i,
      seed: (store) => {
        store.batch({ request_id: "w-sit", actions: [{ request_id: "1", action_type: "record_sitting", parameters: { this: ref("sitting", "own:k10-sit"), student: ref("student", S), label: "Quiz", kind: "section", source: "paper", section: ref("book_unit", "ZZ02|10|1"), date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "first", items_total: 5, items_wrong: 0, grading: "graded", ...WHO_RAW } }] }, NOW);
      },
    },
    {
      name: "judged section",
      word: /section/i,
      seed: (store) => {
        const ss = sectionStateKey(S, "ZZ02|10|1");
        store.batch({ request_id: "w-sec", actions: [
          { request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", ss), student: ref("student", S), section: ref("book_unit", "ZZ02|10|1"), since_on: TODAY } },
          { request_id: "2", action_type: "judge_section", parameters: { this: ref("lesson_decision", "d-k10-sec"), ...WHO_RAW, proposal_by: "nobody", seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "ok", check_on: "2027-02-22", section_state: ref("section_state", ss), verdict: "done", since_on: TODAY } },
        ] }, NOW);
      },
    },
    {
      name: "judged item",
      word: /item/i,
      seed: (store) => {
        store.batch({ request_id: "w-itm", actions: [
          { request_id: "1", action_type: "record_sitting", parameters: { this: ref("sitting", "own:k10-is"), student: ref("student", S), label: "Quiz", kind: "section", source: "paper", section: ref("book_unit", "ZZ02|10|1"), date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "first", items_total: 5, items_wrong: 1, grading: "graded", ...WHO_RAW } },
          { request_id: "2", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey("own:k10-is", 1)), student: ref("student", S), sitting: ref("sitting", "own:k10-is"), section: ref("book_unit", "ZZ02|10|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY } },
          { request_id: "3", action_type: "judge_item", parameters: { this: ref("lesson_decision", "d-k10-itm"), ...WHO_RAW, proposal_by: "nobody", seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "ok", check_on: "2027-02-22", attempt_item: ref("attempt_item", answerKey("own:k10-is", 1)), verdict: "done", solved_again: true } },
        ] }, NOW);
      },
    },
    {
      name: "lesson step",
      word: /step/i,
      seed: (store) => {
        store.batch({ request_id: "w-stp", actions: [{ request_id: "1", action_type: "keep_step", parameters: { this: ref("lesson_step", stepKey("k10-step-1")), student: ref("student", S), unit: ref("book_unit", "ZZ02|10|1"), step: "preview", done: true, on_day: TODAY, ...WHO_RAW } }] }, NOW);
      },
    },
    {
      name: "homework",
      word: /homework/i,
      seed: (store) => {
        store.batch({ request_id: "w-hw", actions: [{ request_id: "1", action_type: "set_homework", parameters: { this: ref("lesson_decision", "d-k10-hw"), ...WHO_RAW, proposal_by: "nobody", seen: [], options: ["hw"], choice: "hw", blind: false, on_paper_first: false, expected: "ok", check_on: "2027-01-18", homework: ref("homework", "h-k10-1"), student: ref("student", S), given_on: TODAY, due_on: "2027-01-18", text: "Review", units: [ref("book_unit", "ZZ02|10|1")], item_count: 5, free_days: 4 } }] }, NOW);
      },
    },
    {
      name: "paper",
      word: /paper/i,
      seed: (store) => {
        store.batch({ request_id: "w-pap", actions: [{ request_id: "1", action_type: "register_paper", parameters: { this: ref("paper", "c-k10-1"), title: "DT", student: ref("student", S), section: ref("book_unit", "ZZ02|10|1"), level: "basic", lms_paper_no: "940000000099", made_on: TODAY, ...WHO_RAW } }] }, NOW);
      },
    },
    {
      name: "stuck point",
      word: /stuck/i,
      seed: (store) => {
        store.batch({ request_id: "w-stk", actions: [{ request_id: "1", action_type: "record_stuck_point", parameters: { this: ref("stuck_point", "k-k10-1"), student: ref("student", S), concept: "Ratios", level: "partly", unit: ref("book_unit", "ZZ02|10|1"), found_on: TODAY, ask_on: "2027-01-18", ...WHO_RAW } }] }, NOW);
      },
    },
    {
      name: "record naming book",
      word: /record/i,
      seed: (store) => {
        store.batch({ request_id: "w-rec", actions: [{ request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(S, TODAY)), student: ref("student", S), lesson_on: TODAY, progress: "Lantern 1-1 step 1", version: 1, written_at: NOW } }] }, NOW);
      },
    },
    {
      name: "book report",
      word: /report/i,
      seed: (store) => {
        store.batch({ request_id: "w-rep", actions: [{ request_id: "1", action_type: "draft_book_report", parameters: { this: ref("book_report", studentBookKey(S, "ZZ02")), student: ref("student", S), student_book: ref("student_book", studentBookKey(S, "ZZ02")), missing: [], made_at: NOW } }] }, NOW);
      },
    },
    {
      name: "next step",
      word: /next step/i,
      seed: (store) => {
        store.batch({ request_id: "w-nxt", actions: [{ request_id: "1", action_type: "choose_next", parameters: { this: ref("lesson_decision", "d-k10-nxt"), ...WHO_RAW, proposal_by: "nobody", seen: [], options: ["next"], choice: "next", blind: false, on_paper_first: false, expected: "ok", check_on: "2027-02-22", student_book: ref("student_book", studentBookKey(S, "ZZ02")), unit: ref("book_unit", "ZZ02|10|1"), for_on: "2027-01-18" } }] }, NOW);
      },
    },
  ];

  for (const c of cases) {
    const { store, send } = setup();
    const key = studentBookKey(S, "ZZ02");
    expect(send({ do: "begin_book", tap: `t-k10-hw-bg-${c.name.replace(/\s+/g, "-")}`, student: S, edition: "ZZ02", role: "main", on: TODAY })).toMatchObject({ is: "kept" });
    c.seed(store);
    const ans = send({ do: "unbegin_book", tap: `t-k10-hw-ub-${c.name.replace(/\s+/g, "-")}`, student_book: key });
    expect({ case: c.name, ans }).toMatchObject({ case: c.name, ans: { is: "refused", code: "book_has_work" } });
    if (ans.is === "refused") expect(ans.field ?? "").toMatch(c.word);
    // Row stays in_use after refusal.
    expect(store.get("student_book", key)?.props["state"]).toBe("in_use");
  }
});

test("K10 set_book_role changes role at any time (in_use, finished), kept with its day, same tap twice, older saw asks", () => {
  const { store, send, boardBooks, pupilBooks } = setup();
  // In use book (Altair ZZ01).
  const activeKey = studentBookKey(A, "ZZ01");
  const rev0 = store.get("student_book", activeKey)!.revision;
  expect(send({ do: "set_book_role", tap: "t-k10-rl-1", at: NOW, student_book: activeKey, role: "review" })).toMatchObject({ is: "kept" });
  expect(store.get("student_book", activeKey)?.props).toMatchObject({ role: "review", role_on: TODAY, state: "in_use", teacher: ref("teacher", TEACHER), device: "pc" });
  expect(boardBooks(A).find((r) => r.key === activeKey)?.kind).toBe("review");
  expect(pupilBooks(A).find((r) => r.key === activeKey)?.role).toBe("review");

  // Same tap twice.
  expect(send({ do: "set_book_role", tap: "t-k10-rl-1", at: NOW, student_book: activeKey, role: "review" }, { [`student_book:${activeKey}`]: rev0 })).toMatchObject({ is: "kept", again: true });

  // Older saw returns question.
  expect(send({ do: "set_book_role", tap: "t-k10-rl-2", at: LATER, student_book: activeKey, role: "extra" }, { [`student_book:${activeKey}`]: rev0 })).toMatchObject({ is: "question", code: "changed_since" });

  // Finished book (Deneb ZZ02) can also have its role changed, kept with its day.
  const finKey = studentBookKey(D, "ZZ02");
  expect(send({ do: "set_book_role", tap: "t-k10-rl-3", at: LATER, student_book: finKey, role: "reference" })).toMatchObject({ is: "kept" });
  expect(store.get("student_book", finKey)?.props).toMatchObject({ role: "reference", role_on: "2027-01-12", state: "finished" });
});

test("K10 stay_in_class takes back a leaving preserving first start date, part and weekdays; refuses not_ended and in_class_already", () => {
  const { store, send, boardClasses, enrollments } = setup();
  const enKey = enrollmentKey(V, TEACHER, PUPILS.vega.from);

  // Not left yet -> refused with not_ended.
  expect(send({ do: "stay_in_class", tap: "t-k10-st-0", enrollment: enKey })).toMatchObject({ is: "refused", code: "not_ended" });

  // End the enrollment (mistake).
  expect(send({ do: "end_class", tap: "t-k10-ec-1", enrollment: enKey, until_on: "2027-01-04" })).toMatchObject({ is: "kept" });
  expect(boardClasses(V)).toEqual([]);
  expect(enrollments(V).find((e) => e.key === enKey)?.until_on).toBe("2027-01-04");
  const endedRev = store.get("enrollment", enKey)!.revision;

  // Stay in class takes back the leaving, keeping original from_on, part, weekdays.
  const parsed = pressSchema.parse({ do: "stay_in_class", tap: "t-k10-st-1", at: NOW, device: "pc", enrollment: enKey, saw: { [`enrollment:${enKey}`]: endedRev } }) as Press;
  expect(writesOver(parsed, TEACHER)).toEqual([`enrollment:${enKey}`]);
  expect(send({ do: "stay_in_class", tap: "t-k10-st-1", enrollment: enKey })).toMatchObject({ is: "kept" });
  expect(send({ do: "stay_in_class", tap: "t-k10-st-1", enrollment: enKey }, { [`enrollment:${enKey}`]: endedRev })).toMatchObject({ is: "kept", again: true });

  expect(boardClasses(V)).toMatchObject([{ key: enKey, day: PUPILS.vega.from, n: PUPILS.vega.part, text: "mon wed", state: "here" }]);
  expect(enrollments(V).find((e) => e.key === enKey)).toMatchObject({ from_on: PUPILS.vega.from, until_on: "", part: PUPILS.vega.part, weekdays: "mon wed" });
  expect(store.get("enrollment", enKey)?.props).toMatchObject({ stayed: true, from_on: PUPILS.vega.from, part: PUPILS.vega.part, weekdays: ["mon", "wed"] });

  // Second stay_in_class with new tap is refused with not_ended.
  expect(send({ do: "stay_in_class", tap: "t-k10-st-2", enrollment: enKey })).toMatchObject({ is: "refused", code: "not_ended" });

  // Can leave again after staying.
  expect(send({ do: "end_class", tap: "t-k10-ec-2", enrollment: enKey, until_on: "2027-01-08" })).toMatchObject({ is: "kept" });
  expect(boardClasses(V)).toEqual([]);
  const endedRev2 = store.get("enrollment", enKey)!.revision;

  // Older saw returns question.
  expect(send({ do: "stay_in_class", tap: "t-k10-st-3", enrollment: enKey }, { [`enrollment:${enKey}`]: endedRev })).toMatchObject({ is: "question", code: "changed_since" });
  expect(send({ do: "stay_in_class", tap: "t-k10-st-4", enrollment: enKey }, {})).toMatchObject({ is: "question", code: "changed_since" });

  // If the pupil joined anew since, stay_in_class is refused with in_class_already.
  expect(send({ do: "join_class", tap: "t-k10-jc-1", student: V, class_label: "Part 2", part: 2, weekdays: ["tue"], from_on: "2027-01-09" })).toMatchObject({ is: "kept" });
  expect(send({ do: "stay_in_class", tap: "t-k10-st-5", enrollment: enKey }, { [`enrollment:${enKey}`]: endedRev2 })).toMatchObject({ is: "refused", code: "in_class_already" });
});

test("K10 stay_in_class ignores an enrollment of another teacher and allows staying when an older class already ended", () => {
  const { store, send, boardClasses } = setup();
  // Seed an older enrollment for Altair that ended before her current one, and an enrollment with t-2.
  const oldKey = enrollmentKey(A, TEACHER, "2026-01-05");
  const curKey = enrollmentKey(A, TEACHER, PUPILS.altair.from);
  const otherTeacherKey = enrollmentKey(A, "t-2", "2027-01-12");
  expect(store.batch({ request_id: "seed-old-en", actions: [
    { request_id: "1", action_type: "enroll_student", parameters: { this: ref("enrollment", oldKey), student: ref("student", A), teacher: ref("teacher", TEACHER), class_label: "Old", part: 1, weekdays: ["fri"], from_on: "2026-01-05", until_on: "2026-08-31" } },
    { request_id: "2", action_type: "enroll_student", parameters: { this: ref("enrollment", otherTeacherKey), student: ref("student", A), teacher: ref("teacher", "t-2"), class_label: "Other", part: 1, weekdays: ["thu"], from_on: "2027-01-12" } },
  ] }, SEED_TIME).ok).toBe(true);

  expect(send({ do: "end_class", tap: "t-k10-a-ec", enrollment: curKey, until_on: "2027-01-04" })).toMatchObject({ is: "kept" });
  // Cannot stay in t-2's enrollment as t-1.
  expect(send({ do: "stay_in_class", tap: "t-k10-a-ny", enrollment: otherTeacherKey })).toMatchObject({ is: "refused", code: "not_yours" });
  // Can stay in curKey despite oldKey (ended before curKey started) and otherTeacherKey (different teacher).
  expect(send({ do: "stay_in_class", tap: "t-k10-a-st", enrollment: curKey })).toMatchObject({ is: "kept" });
  expect(boardClasses(A).some((r) => r.key === curKey && r.day === PUPILS.altair.from)).toBe(true);
});

test("K10 InventedClass handles unbegin_book, set_book_role, and stay_in_class", async () => {
  const page = new InventedClass(inventedBoard(), () => ({ view: { title: "x", pages: [{ blocks: [] }], presses: [] }, example: true }), () => NOW);
  const b1 = await page.board(1);
  const b2 = await page.board(2);
  const spicaBook = b2.rows.find((r) => r.part === "book" && r.student === S)!;
  const vegaBook = b1.rows.find((r) => r.part === "book" && r.student === V)!;
  const vegaClass = b1.rows.find((r) => r.part === "class" && r.student === V)!;

  // Spica's ZZ01 has no work -> set_book_role then unbegin_book.
  expect(page.answer({ do: "set_book_role", tap: "t-k10-ic-1", at: NOW, device: "pc", student_book: spicaBook.key, role: "review", saw: { [`student_book:${spicaBook.key}`]: spicaBook.revision } })).toMatchObject({ is: "kept" });
  expect(page.answer({ do: "unbegin_book", tap: "t-k10-ic-2", at: NOW, device: "pc", student_book: spicaBook.key, saw: { [`student_book:${spicaBook.key}`]: spicaBook.revision } })).toMatchObject({ is: "question", code: "changed_since" });
  expect(page.answer({ do: "unbegin_book", tap: "t-k10-ic-3", at: NOW, device: "pc", student_book: spicaBook.key, saw: { [`student_book:${spicaBook.key}`]: page.revisionOf(`student_book:${spicaBook.key}`) } })).toMatchObject({ is: "kept" });
  expect((await page.board(2)).rows.some((r) => r.part === "book" && r.key === spicaBook.key)).toBe(false);

  // Vega's ZZ01 has work -> refused with book_has_work.
  expect(page.answer({ do: "unbegin_book", tap: "t-k10-ic-4", at: NOW, device: "pc", student_book: vegaBook.key, saw: { [`student_book:${vegaBook.key}`]: vegaBook.revision } })).toMatchObject({ is: "refused", code: "book_has_work" });

  // End class then stay_in_class restores the class row with original start date, part, weekdays.
  expect(page.answer({ do: "stay_in_class", tap: "t-k10-ic-5", at: NOW, device: "pc", enrollment: vegaClass.key, saw: { [`enrollment:${vegaClass.key}`]: vegaClass.revision } })).toMatchObject({ is: "refused", code: "not_ended" });
  expect(page.answer({ do: "end_class", tap: "t-k10-ic-6", at: NOW, device: "pc", enrollment: vegaClass.key, until_on: "2027-01-04", saw: { [`enrollment:${vegaClass.key}`]: vegaClass.revision } })).toMatchObject({ is: "kept" });
  expect((await page.board(1)).rows.some((r) => r.part === "class" && r.key === vegaClass.key)).toBe(false);
  expect(page.answer({ do: "stay_in_class", tap: "t-k10-ic-7", at: NOW, device: "pc", enrollment: vegaClass.key, saw: { [`enrollment:${vegaClass.key}`]: page.revisionOf(`enrollment:${vegaClass.key}`) } })).toMatchObject({ is: "kept" });
  expect((await page.board(1)).rows.find((r) => r.part === "class" && r.key === vegaClass.key)).toMatchObject({ day: vegaClass.day, n: vegaClass.n, text: vegaClass.text });
});
