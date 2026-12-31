/** What the jobs still lacked in the shared parts (order K2): rules and presses, each on rows of the invented class, never rows written by hand. */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { NEXT_LESSON, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY, HOMEWORK } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { behind, decidedBetween, decidedRows, decisionList, toldRows } from "../job/parts.ts";
import { storeRef as ref } from "../keys.ts";
import { press as pressSchema } from "../messages/press.ts";
import { freeDays, homeworkInputFrom, homeworkSteps, type PastHomework } from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";

const { vega, altair, mira } = PUPILS, WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME };
let n = 0;
const keep = (s: MemoryStore, action_type: string, parameters: Record<string, unknown>): void => expect(s.batch({ request_id: `k2-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME)).toMatchObject({ ok: true });
/** A press as the service makes it, on what the store holds. Answers the names of its actions, or the code. */
function send(s: MemoryStore, more: Record<string, unknown>, sees: readonly string[] = []): string {
  const saw = Object.fromEntries(sees.map((id) => [id, s.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
  const p = pressSchema.parse({ tap: `tap-k2-${++n}`, at: SEED_TIME, device: "pc", saw, ...more });
  const made = fromPress(p, { teacher: TEACHER, now: `${TODAY}T01:00:00Z`, find: (t, k) => s.get(t, k), ...NOTHING_READ, ask: (fn, a) => s.fn(fn, a), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
  if (!made.ok) return made.code;
  const a = s.batch(made.batch, `${TODAY}T01:00:00Z`);
  return a.ok ? made.batch.actions.map((x) => x.action_type).join(" ") : a.failed[0] ?? a.code;
}
type Section = { section: string; parent: string; state: string; items: string };
const bookOf = (s: MemoryStore) => s.fn("sql_book", { edition: "ZZ01" }) as { key: string; parent: string; level: string; title: string }[];
const sectionsOf = (s: MemoryStore, student: string) => s.fn("sql_section_states", { student, edition: "ZZ01" }) as Section[];

for (const [reason, units] of [["ill", ["ZZ01|12|2"]], ["other", ["ZZ01|12|2"]], ["said_today", ["ZZ01|12|2", "ZZ01|21"]]] as const)
  test(`R16 after ${reason} the same homework is proposed${reason === "said_today" ? ", with two more small units (or what remains)" : ""}`, () => {
    const s = memoryStore();
    keep(s, "check_homework", { this: ref("homework", HOMEWORK.altair), check: ref("homework_check", "q-k2"), state: "excused", absent_reason: reason, blind: false, ...WHO });
    const past = s.fn("sql_homework_past", { student: altair.key }) as PastHomework[];
    const input = homeworkInputFrom({ book: bookOf(s), sections: sectionsOf(s, altair.key), at: "ZZ01|12", past, today: TODAY, due: NEXT_LESSON })!;
    expect(homeworkSteps(input)).toMatchObject({ units: [...units], reason: "hw_same_again", pale: [] });
  });

test("R19 the free days leave out the closed ones", () => {
  const ahead = memoryStore().fn("sql_days_ahead", { student: altair.key, today: TODAY }) as { day: string; what: string }[];
  // Monday to the next Monday: six days between, and the Wednesday is closed.
  expect(freeDays(ahead, TODAY, NEXT_LESSON)).toBe(5);
});

test("a reason for not being here is a key, never a word of one language", () => {
  const p = (reason: string) => pressSchema.safeParse({ tap: "tap-k2-reason", at: SEED_TIME, device: "pc", saw: {}, do: "not_here", student: vega.key, day: TODAY, here: false, reason }).success;
  expect([p("ill"), p("said_today"), p("other"), p("Ill"), p("아픔")]).toEqual([true, true, true, false, false]);
});

test("R87 'Yes' to 'The same pupil?' needs the number only; a new pupil still needs name, class and days", () => {
  const ok = (more: object) => pressSchema.safeParse({ tap: "tap-k2-take", at: SEED_TIME, device: "pc", saw: {}, do: "take_in", ...more }).success;
  expect([ok({ student: vega.key, lms: "900000000099" }), ok({ name: "Nova" }), ok({ name: "Nova", class_label: "A", part: 1, weekdays: ["mon"] })]).toEqual([true, false, false]);
  const s = memoryStore();
  keep(s, "register_student", { student: ref("student", "p-k2"), slug: "p-k2", name: "Nova", status: "active" });
  expect(send(s, { do: "take_in", student: "p-k2", lms: "900000000099" }, ["student:p-k2"])).toBe("register_student");
  expect(s.get("student", "p-k2")!.props).toMatchObject({ name: "Nova", student_id: "900000000099" });
});

test("R87 an exception goes on to the next book and takes the place of the old one in one batch", () => {
  const s = memoryStore(), of = (key: string) => (s.fn("sql_board", { students: [key], today: TODAY, recent: TODAY }) as { part: string; key: string; label: string }[]).filter((r) => r.part === "exception").map((r) => r.label);
  keep(s, "set_exception", { this: ref("standard_exception", "x-k2"), student: ref("student", vega.key), about: "daily_test_advanced", text: "Old" });
  const next = { do: "set_exception", about: "daily_test_advanced", text: "New", replaces: "x-k2" };
  expect(send(s, { ...next, student: mira.key }, ["standard_exception:x-k2"])).toBe("other_pupil");
  expect(send(s, { ...next, student: vega.key }, ["standard_exception:x-k2"])).toBe("end_exception set_exception");
  expect(of(vega.key)).toEqual(["New"]);
});

test("R79 a DailyTest that has a score is not taken again, by its unit and level or by its number", () => {
  const s = memoryStore(), take = (level: string, number: string) => send(s, { do: "take_test", student: vega.key, unit: "ZZ01|11", level, number, title: "DailyTest", on: TODAY });
  keep(s, "note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" });
  keep(s, "record_sitting", { this: ref("sitting", "own:k2"), student: ref("student", vega.key), label: "Test", kind: "daily_test", source: "paper", section: ref("book_unit", "ZZ01|11"), lms_paper_no: "940000000011", date_state: "known", taken_on: TODAY, read_at: SEED_TIME, try_state: "first", items_total: 10, items_wrong: 1, grading: "graded", ...WHO });
  expect([take("basic", "940000000099"), take("advanced", "940000000011"), take("advanced", "940000000012")]).toEqual(["test_open_already", "test_open_already", "register_paper note_daily_papers"]);
});

test("R11 a decision behind a text comes as kind and choice, not as codes put together", () => {
  const s = memoryStore();
  keep(s, "judge_item", { this: ref("lesson_decision", "d-k2"), ...WHO, proposal_by: "nobody", seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22", attempt_item: ref("attempt_item", `${SITTINGS.altair}|6`), verdict: "done", solved_again: true });
  const own = decidedRows.parse(s.fn("sql_decisions_of_day", { student: altair.key, ...decidedBetween("2027-01-10") }));
  const [block] = decisionList(behind(own, toldRows.parse([]), []).decisions);
  expect(block).toMatchObject({ is: "list", word: "decisions", lines: [{ text: "", kind: "judge_item", choice: "done", key: "d-k2" }] });
});
