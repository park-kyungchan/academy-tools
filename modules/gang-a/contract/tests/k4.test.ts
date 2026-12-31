/** Order K4: clinic uniqueness & empty wrong_items, today's marks correction, decision object/label, conform ask. */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { EFFECT_RULES } from "../effect/rules.ts";
import { EXAM, itemKey, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { conform } from "../job/conform.ts";
import { job as makeJob, type Fixture } from "../job/kind.ts";
import { decidedBetween, decidedRows, objectOf, show } from "../job/parts.ts";
import { sweep } from "../job/scratch.ts";
import { answerKey, effectKey, paperKey, sectionStateKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { press as pressSchema } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";
import type { JobKindId } from "../vocabulary.ts";
import { approvalDigest } from "../effect/approval.ts";

afterAll(sweep);

const { vega, altair, mira, rigel } = PUPILS;
const WHO = (at = SEED_TIME, device = "pc") => ({ teacher: ref("teacher", TEACHER), device, tapped_at: at });
const DECIDED = { proposal_by: "nobody", seen: [], options: ["a"], blind: false, on_paper_first: false, expected: "e", check_on: "2027-02-01" };

let n = 0;
function act(s: MemoryStore, action_type: string, parameters: Record<string, unknown>, now = SEED_TIME): string {
  const a = s.batch({ request_id: `k4-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, now);
  return a.ok ? "ok" : a.failed[0] ?? a.code;
}
function send(s: MemoryStore, more: Record<string, unknown>, now = `${TODAY}T09:00:00Z`, sees: string[] = []): { ok: boolean; code?: string; actions?: string[] } {
  const p = pressSchema.parse({ tap: `tap-k4-${++n}`, at: now, device: "pc", saw: {}, ...more });
  const autoSaw = Object.fromEntries([...new Set([...sees, ...writesOver(p, TEACHER)])].map((id) => [id, s.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
  const full = pressSchema.parse({ ...p, saw: autoSaw });
  const made = fromPress(full, {
    teacher: TEACHER, now, find: (t, k) => s.get(t, k), ...NOTHING_READ,
    ask: (fn, args) => s.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: (x) => ("digest" in x ? { digest: x.digest, stops: [], decisions: [], sittings: [], job: "clinic", pages: 1 } : null),
  });
  if (!made.ok) return { ok: false, code: made.code };
  const a = s.batch(made.batch, now);
  return a.ok ? { ok: true, actions: made.batch.actions.map((x) => x.action_type) } : { ok: false, code: a.failed[0] ?? a.code };
}

test("K4.1 sql_clinics_unfinished lists each unfinished clinic paper per source with made and out", () => {
  const s = memoryStore();
  // Clinic A: two sources, chosen, made=no, out=0
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-k4-a"), ...WHO(), ...DECIDED, choice: "a",
    paper: ref("paper", "c-k4-a"), student: ref("student", mira.key), kind: "similar_items", occasion: "weak_concept",
    title: "Clinic A", sources: [ref("sitting", SITTINGS.mira_mid), ref("sitting", SITTINGS.mira_old)],
    items: [ref("item", itemKey(11))], types: [], dropped: [], made_on: TODAY,
  })).toBe("ok");
  // Clinic B: zero sources, wrong_items
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-k4-b"), ...WHO(), ...DECIDED, choice: "b",
    paper: ref("paper", "c-k4-b"), student: ref("student", mira.key), kind: "wrong_items", occasion: "book_or_lesson",
    title: "Clinic B", sources: [],
    items: [ref("item", itemKey(12))], types: [], dropped: [], made_on: TODAY,
  })).toBe("ok");
  // Open clinic effect for A -> being_made
  expect(act(s, "name_first", { this: ref("effect_gate", "clinic"), kind: "clinic", subject: mira.key, teacher: ref("teacher", TEACHER) })).toBe("ok");
  expect(act(s, "request_effect", {
    this: ref("effect", "e-k4-a"), kind: "clinic", job: "clinic", subject: mira.key, student: ref("student", mira.key),
    thing: "c-k4-a", paper: ref("paper", "c-k4-a"), papers: [], day: TODAY, recipient: "lms:clinic",
    digest: "a".repeat(64), base: "", content: "{}", uses: [], sheets_total: 0, ...WHO(),
  })).toBe("ok");
  // Print B -> out = 1
  expect(act(s, "move_paper", { this: ref("paper", "c-k4-b"), state: "printed" })).toBe("ok");

  const rows = s.fn("sql_clinics_unfinished", { student: mira.key }) as Record<string, unknown>[];
  expect(rows.map((r) => [r["paper"], r["kind"], r["state"], r["decision"], r["source"], r["made"], r["out"], r["made_on"]])).toEqual([
    ["c-k4-a", "similar_items", "chosen", "d-k4-a", SITTINGS.mira_old, "being_made", 0, TODAY],
    ["c-k4-a", "similar_items", "chosen", "d-k4-a", SITTINGS.mira_mid, "being_made", 0, TODAY],
    ["c-k4-b", "wrong_items", "printed", "d-k4-b", "", "no", 1, TODAY],
  ]);

  // Confirm effect for A -> made = 'made'
  expect(act(s, "take_turn", { effect: ref("effect", "e-k4-a") })).toBe("ok");
  expect(act(s, "begin_effect", { effect: ref("effect", "e-k4-a"), digest: "a".repeat(64), base: "", plan_dir: "/p" })).toBe("ok");
  expect(act(s, "confirm_effect", { effect: ref("effect", "e-k4-a"), readback: "{}" })).toBe("ok");
  const after = s.fn("sql_clinics_unfinished", { student: mira.key }) as Record<string, unknown>[];
  expect(after.filter((r) => r["paper"] === "c-k4-a").map((r) => r["made"])).toEqual(["made", "made"]);

  // Waived paper leaves the list
  expect(act(s, "waive_paper", { this: ref("paper", "c-k4-b") })).toBe("ok");
  expect((s.fn("sql_clinics_unfinished", { student: mira.key }) as Record<string, unknown>[]).some((r) => r["paper"] === "c-k4-b")).toBe(false);
});

test("K4.1 choose_clinic refuses clinic_chosen_already, allows replaces in one press, and enforces paper_in_use", () => {
  const s = memoryStore();
  const baseClinic = {
    do: "choose_clinic", decided: DECIDED, student: mira.key, kind: "similar_items", occasion: "weak_concept",
    title: "Clinic 1", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY,
  };
  expect(send(s, { ...baseClinic, tap: "tap-k4-c1" })).toEqual({ ok: true, actions: ["choose_clinic"] });
  const c1 = paperKey("tap-k4-c1");

  // Same pupil, kind, source (with a new item so met_before does not hide it) -> clinic_chosen_already
  expect(send(s, { ...baseClinic, tap: "tap-k4-c2", title: "Clinic 2", items: [itemKey(12)] })).toEqual({ ok: false, code: "clinic_chosen_already" });
  // Different kind -> allowed
  expect(send(s, { ...baseClinic, tap: "tap-k4-c3", kind: "retest", title: "Retest" })).toEqual({ ok: true, actions: ["choose_clinic"] });
  // Replace with wrong kind -> paper_in_use
  expect(send(s, { ...baseClinic, tap: "tap-k4-c4", items: [itemKey(12)], replaces: paperKey("tap-k4-c3") })).toEqual({ ok: false, code: "paper_in_use" });
  // Replace valid chosen clinic -> waives old and creates new in one batch
  expect(send(s, { ...baseClinic, tap: "tap-k4-c5", title: "Clinic 5", items: [itemKey(12)], replaces: c1 })).toEqual({ ok: true, actions: ["choose_clinic", "waive_paper"] });
  const c5 = paperKey("tap-k4-c5");
  expect(s.get("paper", c1)?.props["state"]).toBe("waived");
  expect(s.get("paper", c5)?.props["state"]).toBe("chosen");

  // Print c5 -> out, cannot replace
  expect(act(s, "move_paper", { this: ref("paper", c5), state: "printed" })).toBe("ok");
  expect(send(s, { ...baseClinic, tap: "tap-k4-c6", title: "Clinic 6", items: [itemKey(13)], replaces: c5 })).toEqual({ ok: false, code: "paper_in_use" });
});

test("K4.1 request_effect clinic refuses clinic_made_already when another unfinished clinic of same pupil & kind shares source and is made or being made", () => {
  const s = memoryStore();
  expect(act(s, "name_first", { this: ref("effect_gate", "clinic"), kind: "clinic", subject: mira.key, teacher: ref("teacher", TEACHER) })).toBe("ok");
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-k4-m1"), ...WHO(), ...DECIDED, choice: "m1",
    paper: ref("paper", "c-k4-m1"), student: ref("student", mira.key), kind: "similar_items", occasion: "weak_concept",
    title: "M1", sources: [ref("sitting", SITTINGS.mira_mid)], items: [ref("item", itemKey(11))], types: [], dropped: [], made_on: TODAY,
  })).toBe("ok");
  // An old record (R68) brought a second unfinished clinic of the same pupil, kind and source.
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-copy-k4-m2"), ...WHO(SEED_TIME, "terminal"), ...DECIDED, copied_day: "2027-01-06", choice: "m2",
    paper: ref("paper", "c-k4-m2"), student: ref("student", mira.key), kind: "similar_items", occasion: "weak_concept",
    title: "M2", sources: [ref("sitting", SITTINGS.mira_mid)], items: [ref("item", itemKey(12))], types: [], dropped: [], made_on: "2027-01-06",
  })).toBe("ok");
  const req = (tap: string, paper: string) => {
    const p = { do: "request_effect", kind: "clinic", subject: mira.key, student: mira.key, thing: paper, paper, papers: [], day: TODAY, recipient: "lms:clinic", content: {}, base: "", sheets_total: 0, pages_shown: 1 };
    return send(s, { ...p, tap, digest: approvalDigest(p as never) });
  };
  // First clinic goes out (being_made); second sharing its source is refused with clinic_made_already.
  expect(req("tap-k4-req1", "c-k4-m1")).toEqual({ ok: true, actions: ["request_effect"] });
  expect(req("tap-k4-req2", "c-k4-m2")).toEqual({ ok: false, code: "clinic_made_already" });
  // Confirm M1 -> made; still refused.
  expect(act(s, "take_turn", { effect: ref("effect", effectKey("tap-k4-req1")) })).toBe("ok");
  expect(act(s, "begin_effect", { effect: ref("effect", effectKey("tap-k4-req1")), digest: approvalDigest({ kind: "clinic", subject: mira.key, thing: "c-k4-m1", day: TODAY, recipient: "lms:clinic", content: {} }), base: "", plan_dir: "/p" })).toBe("ok");
  expect(act(s, "confirm_effect", { effect: ref("effect", effectKey("tap-k4-req1")), readback: "{}" })).toBe("ok");
  expect(req("tap-k4-req3", "c-k4-m2")).toEqual({ ok: false, code: "clinic_made_already" });
  // Waiving M1 clears the block for M2.
  expect(act(s, "waive_paper", { this: ref("paper", "c-k4-m1") })).toBe("ok");
  expect(act(s, "open_kind", { this: ref("effect_gate", "clinic") })).toBe("ok");
  expect(req("tap-k4-req4", "c-k4-m2")).toEqual({ ok: true, actions: ["request_effect"] });
});

test("K4.2 choose_clinic allows empty items & types for wrong_items when sources has a test with a wrong answer", () => {
  const s = memoryStore();
  // A test with 0 wrong answers
  expect(act(s, "record_sitting", {
    this: ref("sitting", "own:k4-clean"), student: ref("student", mira.key), label: "Clean", kind: "daily_test", source: "paper",
    date_state: "known", taken_on: TODAY, read_at: SEED_TIME, try_state: "first", items_total: 5, items_wrong: 0, grading: "graded", ...WHO(),
  })).toBe("ok");
  const choose = (tag: string, kind: string, sources: string[]) => act(s, "choose_clinic", {
    this: ref("lesson_decision", `d-k4-e-${tag}`), ...WHO(), ...DECIDED, choice: tag,
    paper: ref("paper", `c-k4-e-${tag}`), student: ref("student", mira.key), kind, occasion: "weak_concept",
    title: "Empty", sources: sources.map((k) => ref("sitting", k)), items: [], types: [], dropped: [], made_on: TODAY,
  });
  expect(choose("w-ok", "wrong_items", [SITTINGS.mira_mid])).toBe("ok");
  expect(choose("w-zero", "wrong_items", ["own:k4-clean"])).toBe("clinic_empty");
  expect(choose("s-no", "similar_items", [SITTINGS.mira_mid])).toBe("clinic_empty");
  expect(choose("r-no", "retest", [SITTINGS.mira_mid])).toBe("clinic_empty");
});

test("K4.3 sql_papers_marked_on returns papers, written tests and exam rows marked today in Seoul (excluding copy) and allows correcting them", () => {
  const s = memoryStore();
  const TODAY_EARLY = `${TODAY}T01:00:00Z`; // 10:00 Seoul on 2027-01-11
  const SEOUL_LATE = "2027-01-10T15:30:00Z"; // 00:30 Seoul on 2027-01-11
  const YESTERDAY = "2027-01-10T14:00:00Z";  // 23:00 Seoul on 2027-01-10

  // 1) Clinic paper marked today with 1 wrong, 1 blank
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-k4-mk1"), ...WHO(YESTERDAY), ...DECIDED, choice: "c",
    paper: ref("paper", "c-k4-mk1"), student: ref("student", vega.key), kind: "wrong_items", occasion: "book_or_lesson",
    title: "Clinic Mark", sources: [], items: [1, 2, 3, 4].map((i) => ref("item", itemKey(i))), types: [], dropped: [], made_on: TODAY,
  })).toBe("ok");
  expect(send(s, { do: "mark_paper", papers: ["c-k4-mk1"], on: TODAY, items_total: 4, wrong: [{ number: 1, blank: false }, { number: 3, blank: true }] }, TODAY_EARLY).ok).toBe(true);

  // 2) Clinic paper marked with 0 wrong at Seoul midnight boundary
  expect(act(s, "choose_clinic", {
    this: ref("lesson_decision", "d-k4-mk0"), ...WHO(YESTERDAY), ...DECIDED, choice: "c0",
    paper: ref("paper", "c-k4-mk0"), student: ref("student", vega.key), kind: "similar_items", occasion: "book_or_lesson",
    title: "Perfect Clinic", sources: [], items: [11, 12].map((i) => ref("item", itemKey(i))), types: [], dropped: [], made_on: TODAY,
  })).toBe("ok");
  expect(send(s, { do: "mark_paper", papers: ["c-k4-mk0"], on: TODAY, items_total: 2, wrong: [] }, SEOUL_LATE).ok).toBe(true);

  // 3) Written LMS test marked today via mark_answers with final_points
  const rigelAns = answerKey(SITTINGS.rigel, 7);
  expect(send(s, { do: "mark_answers", sitting: SITTINGS.rigel, answers: [{ attempt_item: rigelAns, result: "wrong" }], final_points: "85" }, `${TODAY}T03:00:00Z`).ok).toBe(true);

  // 4) Exam row marked today with unsolved: true (choose the seeded draft exam first per R64)
  expect(act(s, "set_exam_slot", { this: ref("exam_slot", `${EXAM}|3`), paper: ref("paper", EXAM), number: 3, candidates: [ref("item", itemKey(23))], item: ref("item", itemKey(23)), meant_to_catch: "c", expected_percent: 50 }, YESTERDAY)).toBe("ok");
  expect(act(s, "choose_exam_items", { this: ref("lesson_decision", "d-k4-ex"), ...WHO(YESTERDAY), ...DECIDED, choice: "ex", paper: ref("paper", EXAM), items: [21, 22, 23].map((i) => ref("item", itemKey(i))) }, YESTERDAY)).toBe("ok");
  expect(send(s, { do: "mark_paper", papers: [EXAM], student: vega.key, on: TODAY, items_total: 3, wrong: [{ number: 1, blank: false, unsolved: true }] }, `${TODAY}T04:00:00Z`).ok).toBe(true);

  // 5) Sitting marked by copy (device: terminal) today -> MUST be excluded
  expect(act(s, "record_sitting", {
    this: ref("sitting", "lms:k4-copy"), student: ref("student", vega.key), label: "Copied", kind: "daily_test", source: "lms",
    date_state: "known", taken_on: TODAY, read_at: TODAY_EARLY, try_state: "first", items_total: 5, items_wrong: 0, grading: "graded",
  })).toBe("ok");

  const rows = s.fn("sql_papers_marked_on", { students: [vega.key, rigel.key], day: TODAY }) as Record<string, unknown>[];
  expect(rows.map((r) => [r["paper"], r["student"], r["kind"], r["item_count"], r["wrong"], r["blank"], r["unsolved"], r["final_points"], r["marked_at"]])).toEqual([
    [EXAM, vega.key, "exam", 3, 1, 0, 1, "", `${TODAY}T04:00:00Z`],
    ["", rigel.key, "section", 10, 2, 0, 0, "85", `${TODAY}T03:00:00Z`],
    ["c-k4-mk1", vega.key, "wrong_items", 4, 1, 1, 0, "", TODAY_EARLY],
    ["c-k4-mk0", vega.key, "similar_items", 2, 0, 0, 0, "", SEOUL_LATE],
  ]);

  // Correcting each mark of today using what sql_papers_marked_on names
  const examRow = rows[0]!;
  expect(send(s, { do: "mark_paper", papers: [String(examRow["paper"])], student: String(examRow["student"]), on: TODAY, items_total: Number(examRow["item_count"]), wrong: [{ number: 1, blank: false, unsolved: false }], correction: "typo" }, `${TODAY}T05:00:00Z`, [`sitting:${examRow["sitting"]}`]).ok).toBe(true);
  const writtenRow = rows[1]!;
  expect(send(s, { do: "mark_answers", sitting: String(writtenRow["sitting"]), answers: [{ attempt_item: rigelAns, result: "right" }], final_points: "95", correction: "typo" }, `${TODAY}T05:05:00Z`, [`sitting:${writtenRow["sitting"]}`]).ok).toBe(true);
  const clinicRow = rows[2]!;
  expect(send(s, { do: "mark_paper", papers: [String(clinicRow["paper"])], on: TODAY, items_total: Number(clinicRow["item_count"]), wrong: [{ number: 2, blank: false }], correction: "typo" }, `${TODAY}T05:10:00Z`, [`sitting:${clinicRow["sitting"]}`]).ok).toBe(true);
});

test("K4.4 sql_decisions_of_day returns object and label for each decision kind", () => {
  const s = memoryStore();
  const secKey = sectionStateKey(altair.key, "ZZ01|21|1");
  const itemAns = answerKey(SITTINGS.altair, 6);
  const sbKey = studentBookKey(vega.key, "ZZ01");
  expect(act(s, "judge_section", { this: ref("lesson_decision", "d-k4-sec"), ...WHO(`${TODAY}T08:00:00Z`), ...DECIDED, choice: "assumed", section_state: ref("section_state", secKey), verdict: "assumed", since_on: TODAY })).toBe("ok");
  expect(act(s, "judge_item", { this: ref("lesson_decision", "d-k4-itm"), ...WHO(`${TODAY}T08:01:00Z`), ...DECIDED, choice: "done", attempt_item: ref("attempt_item", itemAns), verdict: "done", solved_again: true })).toBe("ok");
  expect(act(s, "choose_clinic", { this: ref("lesson_decision", "d-k4-cln"), ...WHO(`${TODAY}T08:02:00Z`), ...DECIDED, choice: "c", paper: ref("paper", "c-k4-obj"), student: ref("student", altair.key), kind: "similar_items", occasion: "weak_concept", title: "My Clinic", sources: [], items: [ref("item", itemKey(11))], types: [], dropped: [], made_on: TODAY })).toBe("ok");
  expect(act(s, "set_homework", { this: ref("lesson_decision", "d-k4-hw"), ...WHO(`${TODAY}T08:03:00Z`), ...DECIDED, choice: "hw", homework: ref("homework", "h-k4-obj"), student: ref("student", altair.key), given_on: TODAY, due_on: "2027-01-18", text: "Page 12", units: [], item_count: 5, free_days: 5 })).toBe("ok");
  expect(act(s, "choose_next", { this: ref("lesson_decision", "d-k4-nxt"), ...WHO(`${TODAY}T08:00:00Z`), ...DECIDED, choice: "next", student_book: ref("student_book", sbKey), unit: ref("book_unit", "ZZ01|21"), for_on: "2027-01-18" })).toBe("ok");

  const altairRows = decidedRows.parse(s.fn("sql_decisions_of_day", { student: altair.key, ...decidedBetween(TODAY) }));
  expect(altairRows.map((r) => [r.key, r.object, r.label])).toEqual([
    ["d-k4-cln", "paper:c-k4-obj", "My Clinic"],
    ["d-k4-hw", "homework:h-k4-obj", "Page 12"],
    ["d-k4-itm", `attempt_item:${itemAns}`, "6"],
    ["d-k4-sec", `section_state:${secKey}`, "Step 1"],
  ]);
  const vegaRows = decidedRows.parse(s.fn("sql_decisions_of_day", { student: vega.key, ...decidedBetween(TODAY) }));
  expect(vegaRows.filter((r) => r.key === "d-k4-nxt").map((r) => [r.object, r.label])).toEqual([
    [`student_book:${sbKey}`, "Linear equations"],
  ]);
});

test("K4.5 conform hands the store's functions to fromPress", async () => {
  const s = memoryStore();
  const ans = answerKey(SITTINGS.rigel, 7);
  const input = z.object({ sitting: z.string(), answer: z.string() });
  const facts = z.object({ sitting: objectOf({ grading: z.string() }) });
  const edits = z.object({});
  type I = z.infer<typeof input>; type F = z.infer<typeof facts>; type E = z.infer<typeof edits>;
  const fx: Fixture<I, F, E> = {
    input: { sitting: SITTINGS.rigel, answer: ans },
    facts: { sitting: { key: SITTINGS.rigel, revision: "r1", props: { grading: "ungraded" } } },
    edits: {}, stops: [], ends: "kept",
  };
  const j = makeJob<I, F, E, {}>({
    id: "try_mark" as JobKindId, input, facts, edits,
    reads: (i) => [{ name: "sitting", from: "object", type: "sitting", key: i.sitting }],
    derive: (i) => ({ subject: rigel.key, student: rigel.key, thing: i.sitting, day: TODAY, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
    effects: [],
    view: (_d, size) => show(size, "marks", [{ is: "text", word: "marks", text: "mark" }], []),
    // `mark_answers` queries `sql_answers_of_sitting` via `fromPress` context `ask`!
    press: (i) => ({ do: "mark_answers", sitting: i.sitting, answers: [{ attempt_item: i.answer, result: "right" }], sees: [`sitting:${i.sitting}`, `attempt_item:${i.answer}`] }),
    fixtures: {
      ok: fx,
      refused: { ...fx, input: { sitting: SITTINGS.rigel, answer: "lms:missing|99" }, stops: [], ends: "refused" },
      drift: { ...fx, ends: "question" },
      unverified: { ...fx, ends: "not_kept" },
    },
  });
  // `refused` has an empty stop list only because fromPress queries sql_answers_of_sitting and returns attempt_item_missing;
  // with NOTHING_READ even `ok` failed with `attempt_item_missing`!
  const errors = await conform(j, s);
  expect(errors.filter((e) => e.includes(" ok:"))).toEqual([]);
});
