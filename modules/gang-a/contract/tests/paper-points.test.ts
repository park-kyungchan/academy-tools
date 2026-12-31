/** The points of a DailyTest marked on paper: the share right, or another number that he types (R23 of jobs.md). */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { EXAM, itemKey, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { storeRef as ref } from "../keys.ts";
import { press as pressSchema } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { dailyTestCode, dayWork, type DayTestInput, type DayToldInput } from "../rules/record.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";

const VEGA = PUPILS.vega.key, WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME }, NOW = `${TODAY}T09:00:00Z`;
let n = 0;
function act(s: MemoryStore, action_type: string, parameters: Record<string, unknown>): void {
  const a = s.batch({ request_id: `pp-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME);
  if (!a.ok) throw new Error(`${action_type}: ${a.failed[0] ?? a.code}`);
}
/** "kept", or the name of the refusal. */
function send(s: MemoryStore, more: Record<string, unknown>, sees: readonly string[] = []): string {
  const p = pressSchema.parse({ tap: `tap-pp-${++n}`, at: NOW, device: "pc", saw: {}, ...more });
  const saw = Object.fromEntries([...new Set([...sees, ...writesOver(p, TEACHER)])].map((id) => [id, s.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
  const made = fromPress(pressSchema.parse({ ...p, saw }), { teacher: TEACHER, now: NOW, find: (t, k) => s.get(t, k), ...NOTHING_READ, ask: (fn, args) => s.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
  if (!made.ok) return made.code;
  const a = s.batch(made.batch, NOW);
  return a.ok ? "kept" : a.failed[0] ?? a.code;
}
function daily(s: MemoryStore, key: string, items: number): string {
  act(s, "register_paper", { this: ref("paper", key), title: "DailyTest", student: ref("student", VEGA), section: ref("book_unit", "ZZ01|11"), level: "basic", lms_paper_no: `9400000001${++n + 10}`, made_on: TODAY, ...WHO });
  act(s, "fill_paper", { this: ref("paper", key), items: Array.from({ length: items }, (_, i) => ref("item", itemKey(i + 2))), dropped: [] });
  act(s, "move_paper", { this: ref("paper", key), state: "printed" });
  return key;
}
const WRONG = (...l: number[]): object[] => l.map((number) => ({ number, blank: false }));
const mark = (paper: string, wrong: object[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ do: "mark_paper", papers: [paper], on: TODAY, items_total: 5, wrong, ...more });
const sittingOf = (s: MemoryStore, paper: string): string => (s.fn("sql_sittings_of_paper", { paper, student: VEGA }) as { key: string }[])[0]!.key;
/** His points as every reader gets them, the code of the day, and the points in the line of the record. */
function told(s: MemoryStore, paper: string): unknown[] {
  const key = sittingOf(s, paper), tests = s.fn("sql_tests_of_day", { student: VEGA, day: TODAY }) as DayTestInput[], w = dayWork(s.fn("sql_day_told", { student: VEGA, day: TODAY }) as DayToldInput[], TODAY, { tests, draft_sources: [] });
  const line = w.entries.find((e) => e.row.key === key)?.done, today = (s.fn("sql_papers_marked_on", { students: [VEGA], day: TODAY }) as { sitting: string; final_points: string }[]).find((r) => r.sitting === key);
  return [tests.find((t) => t.key === key)?.points, today?.final_points, (s.fn("sql_sittings_of_paper", { paper, student: VEGA }) as { points?: string }[])[0]?.points, dailyTestCode(TODAY, w.dailyTests, []), line?.is === "daily_test" ? line.points : null];
}

test("a DailyTest on paper takes the points that he types, and the code and the line of the record rest on them", () => {
  const s = memoryStore(), p = daily(s, "c-pp-1", 5);
  expect(send(s, mark(p, WRONG(1, 2), { final_points: "75" }))).toBe("kept");
  expect(told(s, p)).toEqual(["75", "75", "75", "8", 75]);
  // Without a word of his it is the share right, as before, and nobody calls that his.
  const t = memoryStore(), q = daily(t, "c-pp-2", 5);
  expect(send(t, mark(q, WRONG(1, 2)))).toBe("kept");
  expect(told(t, q)).toEqual(["", "", "", "6", 60]);
});

test("they are corrected with a reason, also alone; the computed ones come back; a changed mark never drops them without a word", () => {
  const s = memoryStore(), p = daily(s, "c-pp-3", 5);
  expect(send(s, mark(p, WRONG(1, 2), { final_points: "75" }))).toBe("kept");
  const sees = [`sitting:${sittingOf(s, p)}`], again = (wrong: object[], more: Record<string, unknown> = {}): string => send(s, mark(p, wrong, { correction: "typo", ...more }), sees);
  expect(send(s, mark(p, WRONG(1, 2), { final_points: "80" }), sees)).not.toBe("kept");
  expect(again(WRONG(1, 2), { final_points: "75.0" })).toBe("nothing_changed");
  expect(again(WRONG(1, 2), { final_points: "80" })).toBe("kept");
  expect(told(s, p).slice(0, 4)).toEqual(["80", "80", "80", "8"]);
  expect(s.get("sitting", sittingOf(s, p))?.props["points_why"]).toBe("typo");
  // He corrects a number: his 80 neither stays nor goes by itself.
  expect(again(WRONG(1))).toBe("points_missing");
  expect(again(WRONG(1), { final_points: "80" })).toBe("kept");
  expect(told(s, p).slice(3)).toEqual(["8", 80]);
  expect(again(WRONG(1, 2, 3), { final_points: "" })).toBe("kept");
  expect(told(s, p)).toEqual(["", "", "", "4", 40]);
  // From now on the share follows the marks again, and nothing has to be said about points.
  expect(again(WRONG(1, 2, 3), { final_points: "" })).toBe("nothing_changed");
  expect(again(WRONG(1))).toBe("kept");
  expect(told(s, p)).toEqual(["", "", "", "8", 80]);
  expect(again(WRONG(1), { final_points: "70" })).toBe("kept");
  expect(told(s, p)).toEqual(["70", "70", "70", "7", 70]);
});

test("they are refused by name for an exam, a clinic, two papers, and above a hundred", () => {
  const s = memoryStore(), p = daily(s, "c-pp-4", 5), clinic = (key: string, from: number): void => act(s, "choose_clinic", { this: ref("lesson_decision", `d-${key}`), ...WHO, proposal_by: "nobody", seen: [], options: ["a"], choice: "a", blind: false, on_paper_first: false, expected: "e", check_on: "2027-02-01",
    paper: ref("paper", key), student: ref("student", VEGA), kind: "similar_items", occasion: "book_or_lesson", title: key, sources: [], items: Array.from({ length: 5 }, (_, i) => ref("item", itemKey(from + i))), types: [], dropped: [], made_on: TODAY });
  clinic("c-pp-5", 11); clinic("c-pp-6", 16);
  for (const more of [mark(EXAM, [], { student: VEGA, items_total: 3 }), mark("c-pp-5", []), mark("c-pp-5", [], { papers: ["c-pp-5", "c-pp-6"], items_total: 10 })]) expect(send(s, { ...more, final_points: "75" })).toBe("points_of_daily_test_only");
  expect(send(s, mark(p, [], { final_points: "755" }))).toBe("points_over_100");
  expect(s.fn("sql_sittings_of_paper", { paper: p, student: VEGA })).toEqual([]);
  expect(send(s, mark("c-pp-5", []))).toBe("kept");
});
