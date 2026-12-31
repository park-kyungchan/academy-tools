/**
 * K11: whose book, whose paper.
 * 1. `take_test` refuses units outside the pupil's books (in_use or finished <= 30d, never taken_back) with `not_his_book`,
 *    and refuses silently overwriting a standing number with `paper_no_differs` unless `replaces_no: true`.
 * 2. One paper number for basic and advanced of one unit, or for two units, is refused with `paper_no_twice` naming where it stands.
 * 3. `set_homework` and `choose_next` refuse units outside the pupil's books with `not_his_book`; unitless homework stays possible.
 * 4. `choose_clinic` (explicit section), `keep_step`, `note_stuck`, `ask_stuck` refuse `not_his_book`; `keep_note` accepts any unit.
 * 5. `fromResults` (LMS facts) is never refused for a book the pupil does not have here.
 */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { itemKey, NEXT_LESSON, PUPILS, SITTINGS, STUCK, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { stepKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import { fromResults } from "../store/from-results.ts";
import type { EffectKind } from "../vocabulary.ts";
import { CODES } from "../words/codes.ts";

const NOW = "2027-01-11T09:30:00Z";
const V = PUPILS.vega.key;
const M = PUPILS.mira.key;
const D = PUPILS.deneb.key;
const S = PUPILS.spica.key;
const WHO_RAW = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW };
const DECIDED = {
  proposal_by: "nobody" as const,
  seen: [],
  options: ["ok"],
  blind: false,
  on_paper_first: false,
  expected: "checked later",
  check_on: NEXT_LESSON,
};

function setup() {
  const store = memoryStore();
  const send = (p: Record<string, unknown>, saw?: Record<string, string>) => {
    const parsed = pressSchema.parse({ at: NOW, device: "pc", saw: saw ?? {}, ...p }) as Press;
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
    return answerTo(full.tap, res, 1, [], () => undefined, made.ok ? made.note : undefined);
  };
  const direct = (id: string, action_type: string, parameters: Record<string, unknown>) =>
    store.batch({ request_id: id, actions: [{ request_id: "1", action_type, parameters }] }, NOW);
  return { store, send, direct };
}

test("K11 codes have English and Korean words", () => {
  for (const code of ["not_his_book", "paper_no_differs", "paper_no_twice"] as const) {
    const line = (CODES as Readonly<Record<string, readonly [string, string]>>)[code];
    expect(line).toBeDefined();
    expect(line![0].length).toBeGreaterThan(0);
    expect(line![1].length).toBeGreaterThan(0);
  }
});

test("K11.1 take_test enforces book ownership: in_use and finished <= 30d allowed; wrong, taken_back, finished > 30d refused", () => {
  const { store, send, direct } = setup();

  // Vega has ZZ01 only; ZZ02|10 is not his book.
  const wrongBook = send({
    do: "take_test", tap: "t-k11-wb-1", student: V, unit: "ZZ02|10",
    level: "basic", number: "940000110001", title: "Wrong book", on: TODAY,
  });
  expect(wrongBook).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });
  expect(store.get("book_unit", "ZZ02|10")?.props["daily_basic"]).toBeUndefined();

  // Deneb finished ZZ02 on 2027-01-06 (5 days before 2027-01-11) -> allowed.
  expect(send({
    do: "take_test", tap: "t-k11-fin-ok", student: D, unit: "ZZ02|10",
    level: "basic", number: "940000110002", title: "Recent finished", on: TODAY,
  })).toMatchObject({ is: "kept" });

  // Spica gets ZZ02, finished 30 days ago (2026-12-12) -> exact boundary allowed.
  expect(direct("seed-k11-s-30", "give_book", {
    this: ref("student_book", studentBookKey(S, "ZZ02")),
    student: ref("student", S), edition: ref("book_edition", "ZZ02"), role: "review", from_on: "2026-10-01",
  }).ok).toBe(true);
  expect(direct("seed-k11-s-30-end", "end_book", {
    this: ref("student_book", studentBookKey(S, "ZZ02")), state: "finished", until_on: "2026-12-12",
  }).ok).toBe(true);
  expect(send({
    do: "take_test", tap: "t-k11-fin-30", student: S, unit: "ZZ02|10",
    level: "basic", number: "940000110002", title: "30 days ago", on: TODAY,
  })).toMatchObject({ is: "kept" });

  // On 2027-01-12 it is 31 days after 2026-12-12 -> refused not_his_book.
  expect(send({
    do: "take_test", tap: "t-k11-fin-31", student: S, unit: "ZZ02|10",
    level: "advanced", number: "940000110003", title: "31 days ago", on: "2027-01-12",
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // Taken back book is never allowed.
  expect(direct("seed-k11-m-tb", "give_book", {
    this: ref("student_book", studentBookKey(M, "ZZ02")),
    student: ref("student", M), edition: ref("book_edition", "ZZ02"), role: "review", from_on: TODAY,
  }).ok).toBe(true);
  expect(direct("seed-k11-m-tb-end", "unbegin_book", {
    this: ref("student_book", studentBookKey(M, "ZZ02")), ...WHO_RAW,
  }).ok).toBe(true);
  expect(send({
    do: "take_test", tap: "t-k11-tb", student: M, unit: "ZZ02|10",
    level: "basic", number: "940000110002", title: "Taken back", on: TODAY,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // Direct store action register_paper also refuses not_his_book.
  const directBad = direct("t-k11-rp-bad", "register_paper", {
    this: ref("paper", "c-k11-rp-bad"), title: "DT", student: ref("student", V),
    section: ref("book_unit", "ZZ02|10"), level: "basic", lms_paper_no: "940000110099", made_on: TODAY, ...WHO_RAW,
  });
  expect(directBad.ok).toBe(false);
  if (!directBad.ok) expect(directBad.failed).toContain("not_his_book");
});

test("K11.1 take_test and note_daily_papers refuse silent overwrite with paper_no_differs and allow replaces_no: true", () => {
  const { store, send, direct } = setup();

  expect(send({
    do: "take_test", tap: "t-k11-ow-1", student: V, unit: "ZZ01|12",
    level: "basic", number: "940000120001", title: "Basic 1", on: TODAY,
  })).toMatchObject({ is: "kept" });
  expect(store.get("book_unit", "ZZ01|12")?.props["daily_basic"]).toBe("940000120001");

  // Mira tries to register a different number on ZZ01|12 basic without replaces_no -> refused with both numbers named.
  const differs = send({
    do: "take_test", tap: "t-k11-ow-2", student: M, unit: "ZZ01|12",
    level: "basic", number: "940000120002", title: "Basic 2", on: TODAY,
  });
  expect(differs).toMatchObject({ is: "refused", code: "paper_no_differs" });
  expect((differs as { field?: string }).field).toContain("940000120001");
  expect((differs as { field?: string }).field).toContain("940000120002");
  expect(store.get("book_unit", "ZZ01|12")?.props["daily_basic"]).toBe("940000120001");

  // Direct store action note_daily_papers also refuses paper_no_differs.
  const directDiffers = direct("t-k11-ndp-diff", "note_daily_papers", {
    this: ref("book_unit", "ZZ01|12"), daily_basic: "940000120002",
  });
  expect(directDiffers.ok).toBe(false);
  if (!directDiffers.ok) expect(directDiffers.failed).toContain("paper_no_differs");

  // With replaces_no: true -> kept and number updated.
  expect(send({
    do: "take_test", tap: "t-k11-ow-3", student: M, unit: "ZZ01|12",
    level: "basic", number: "940000120002", title: "Basic 2", on: TODAY, replaces_no: true,
  })).toMatchObject({ is: "kept" });
  expect(store.get("book_unit", "ZZ01|12")?.props["daily_basic"]).toBe("940000120002");
});

test("K11.2 same paper number across two levels or two units is refused with paper_no_twice naming where it stands", () => {
  const { send, direct } = setup();

  expect(send({
    do: "take_test", tap: "t-k11-tw-1", student: V, unit: "ZZ01|12",
    level: "basic", number: "940000130001", title: "Basic", on: TODAY,
  })).toMatchObject({ is: "kept" });

  // Same number for advanced of the same unit.
  const sameUnitAdv = send({
    do: "take_test", tap: "t-k11-tw-2", student: V, unit: "ZZ01|12",
    level: "advanced", number: "940000130001", title: "Advanced", on: TODAY,
  });
  expect(sameUnitAdv).toMatchObject({ is: "refused", code: "paper_no_twice" });
  expect((sameUnitAdv as { field?: string }).field).toContain("ZZ01|12");
  expect((sameUnitAdv as { field?: string }).field).toContain("basic");

  // Same number for another unit (even with replaces_no: true).
  const otherUnit = send({
    do: "take_test", tap: "t-k11-tw-3", student: V, unit: "ZZ01|11",
    level: "basic", number: "940000130001", title: "Other unit", on: TODAY, replaces_no: true,
  });
  expect(otherUnit).toMatchObject({ is: "refused", code: "paper_no_twice" });
  expect((otherUnit as { field?: string }).field).toContain("ZZ01|12");
  expect((otherUnit as { field?: string }).field).toContain("basic");

  // Direct store action note_daily_papers refuses same number for both levels in one call.
  const directSamePair = direct("t-k11-ndp-pair", "note_daily_papers", {
    this: ref("book_unit", "ZZ01|11"), daily_basic: "940000130099", daily_advanced: "940000130099",
  });
  expect(directSamePair.ok).toBe(false);
  if (!directSamePair.ok) expect(directSamePair.failed).toContain("paper_no_twice");

  // Direct store action register_paper refuses a number standing on another unit/level.
  const directRp = direct("t-k11-rp-twice", "register_paper", {
    this: ref("paper", "c-k11-rp-twice"), title: "DT", student: ref("student", M),
    section: ref("book_unit", "ZZ01|11"), level: "basic", lms_paper_no: "940000130001", made_on: TODAY, ...WHO_RAW,
  });
  expect(directRp.ok).toBe(false);
  if (!directRp.ok) expect(directRp.failed).toContain("paper_no_twice");
});

test("K11.3 set_homework and choose_next enforce not_his_book; homework without units stays possible", () => {
  const { send, direct } = setup();

  // set_homework with wrong book unit -> refused not_his_book with the unit.
  expect(send({
    do: "set_homework", tap: "t-k11-hw-1", decided: DECIDED, student: V,
    given_on: TODAY, due_on: NEXT_LESSON, text: "Lantern review", units: ["ZZ02|10|1"], item_count: 5, free_days: 5,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10|1" });

  // Mixed list with one wrong unit -> refused naming that unit.
  expect(send({
    do: "set_homework", tap: "t-k11-hw-2", decided: DECIDED, student: V,
    given_on: TODAY, due_on: NEXT_LESSON, text: "Mixed", units: ["ZZ01|12|1", "ZZ02|10|1"], item_count: 5, free_days: 5,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10|1" });

  // Sentence-only homework (no units) -> kept.
  expect(send({
    do: "set_homework", tap: "t-k11-hw-3", decided: DECIDED, student: V,
    given_on: TODAY, due_on: NEXT_LESSON, text: "Bring notebook and finish corrections", units: [], free_days: 5,
  })).toMatchObject({ is: "kept" });

  // Direct store action set_homework refuses not_his_book.
  const directHw = direct("t-k11-hw-direct", "set_homework", {
    this: ref("lesson_decision", "d-k11-hw-direct"), ...WHO_RAW, ...DECIDED, choice: "hw",
    homework: ref("homework", "h-k11-hw-direct"), student: ref("student", M),
    given_on: TODAY, due_on: NEXT_LESSON, text: "Lantern", units: [ref("book_unit", "ZZ02|10|1")], free_days: 5,
  });
  expect(directHw.ok).toBe(false);
  if (!directHw.ok) expect(directHw.failed).toContain("not_his_book");

  // Direct store action choose_next reports both unit_of_other_book and not_his_book for a unit outside the pupil's books.
  const directNext = direct("t-k11-cn-direct", "choose_next", {
    this: ref("lesson_decision", "d-k11-cn-direct"), ...WHO_RAW, ...DECIDED, choice: "ZZ02|10",
    student_book: ref("student_book", studentBookKey(V, "ZZ01")), unit: ref("book_unit", "ZZ02|10"), for_on: NEXT_LESSON,
  });
  expect(directNext.ok).toBe(false);
  if (!directNext.ok) {
    expect(directNext.failed).toContain("unit_of_other_book");
    expect(directNext.failed).toContain("not_his_book");
  }
});

test("K11.4 choose_clinic, keep_step, note_stuck, ask_stuck refuse not_his_book; keep_note accepts any unit", () => {
  const { send } = setup();

  // choose_clinic with explicit wrong-book section -> refused not_his_book.
  expect(send({
    do: "choose_clinic", tap: "t-k11-cl-1", decided: DECIDED, student: M,
    kind: "similar_items", occasion: "weak_concept", title: "Clinic", sources: [SITTINGS.mira_mid],
    section: "ZZ02|10", items: [itemKey(11)], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // keep_step on wrong book -> refused not_his_book.
  expect(send({
    do: "keep_step", tap: "t-k11-st-1", student: V, unit: "ZZ02|10",
    step: "preview", done: true, on: TODAY,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // keep_step on own book -> kept; take-back allowed even if book is later ended >30d ago.
  expect(send({
    do: "keep_step", tap: "t-k11-st-2", student: D, unit: "ZZ02|10",
    step: "preview", done: true, on: TODAY,
  })).toMatchObject({ is: "kept" });
  expect(send({
    do: "keep_step", tap: "t-k11-st-3", student: D, unit: "ZZ02|10",
    step: "preview", done: true, on: "2027-03-01", takes_back: stepKey("t-k11-st-2"),
  })).toMatchObject({ is: "kept" });

  // note_stuck with wrong-book unit or ask_unit -> refused not_his_book.
  expect(send({
    do: "note_stuck", tap: "t-k11-ns-1", student: V, concept: "Fractions",
    level: "nothing", unit: "ZZ02|10", on: TODAY, ask_on: NEXT_LESSON,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });
  expect(send({
    do: "note_stuck", tap: "t-k11-ns-2", student: V, concept: "Fractions",
    level: "nothing", ask_unit: "ZZ02|10", on: TODAY, ask_on: NEXT_LESSON,
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // ask_stuck with wrong-book ask_unit -> refused not_his_book.
  expect(send({
    do: "ask_stuck", tap: "t-k11-as-1", stuck_point: STUCK,
    level: "partly", ask_on: NEXT_LESSON, ask_unit: "ZZ02|10",
  })).toMatchObject({ is: "refused", code: "not_his_book", field: "ZZ02|10" });

  // keep_note may name ANY unit (even from a book the pupil does not have).
  expect(send({
    do: "keep_note", tap: "t-k11-kn-1", student: V, kind: "talk", way: "typed",
    text: "Asked about Lantern review", unit: "ZZ02|10",
  })).toMatchObject({ is: "kept" });
});

test("K11.5 fromResults keeps an LMS sitting from a book the pupil does not have here", () => {
  const { store } = setup();
  const reading = fromResults(
    {
      student: V,
      now: NOW,
      day: TODAY,
      name: "Vega",
      tests: [{
        ass_no: "1005",
        testing_no: "910000999001",
        paper_no: "940000999001",
        paper_title: "[DailyTest] 1-1. Review - Vega",
        taken_date: TODAY,
        score: 90,
        correct_count: 9,
        item_count: 10,
        wrong_ordinals: [2],
        items: [{ ordinal: 2, lectureKey: itemKey(1), patNo: "900000003001", patName: "Type 1", type: "obj", difficulty: 2, maxScore: 10, score: 0, result: "X" }],
      }],
      editions: [{
        code: "ZZ02", courseKey: "900000001002", label: "Lantern 1-1", name: "Lantern 1-1",
        id: null, workbook: false, revision: "v1", curriculum: "", skipped: 0,
        units: [{ key: "ZZ02|10", parent: "", level: "large", title: "Review", no: "1", position: 1, chapter: "1", code: "1", paper: "940000999001" }],
      }],
      daysWithoutGap: true,
    },
    { find: (t, k) => store.get(t, k), ask: (fn, args) => store.fn(fn, args) },
  );
  for (const batch of reading.batches) {
    const r = store.batch(batch, NOW);
    expect(r.ok).toBe(true);
  }
  expect(store.get("sitting", "lms:910000999001")?.props["lms_paper_no"]).toBe("940000999001");
});
