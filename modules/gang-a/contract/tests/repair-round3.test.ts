/** Third repair of the contract (academy-platform#366): the findings of the fresh review, each under the number of its rule. The stories of the store are in schema/try/cases.ts. */
import { afterAll, expect, test } from "bun:test";
import { HOMEWORK, PUPILS, TEACHER, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { sweep } from "../job/scratch.ts";
import { storeRef as ref } from "../keys.ts";
import { settings } from "../messages/api.ts";
import type { PressContext } from "../messages/context.ts";
import { madeUp, recordings } from "../recordings/read.ts";
import { metWord, type FindAnswer } from "../rules/clinic.ts";
import { doneAllSolved } from "../rules/propose.ts";
import type { StoredObject } from "../store/memory.ts";
import { sheetOf, wholeSheets } from "../store/papers.ts";
import { goesOutUntil } from "../store/from-press.ts";
import { Rig } from "./rig.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { STORIES, tellStory } from "../schema/try/cases.ts";

afterAll(sweep);

test("R42 the day until which a record waits is a day of Seoul", () => {
  // 15:30 UTC is half past midnight of the next day there; the same time of day holds some days later.
  const late = goesOutUntil("2027-01-11T15:30:00Z"), early = goesOutUntil("2027-01-11T14:30:00Z");
  expect(Date.parse(late) - Date.parse(early)).toBe(86_400_000);
});

// ---- Stories of the store, which `schema/try/rules.ts` also tells on both engines ------------------------------------
for (const name of ["R42 what was said in the morning", "R42 a test without a day", "R56 who closed a stuck point", "R47 a rule that fails", "R42 a homework check is corrected"]) test(`S13 ${name}`, () => {
  expect(tellStory(memoryStore(), Object.keys(STORIES).find((x) => x.startsWith(name))!).filter((x) => !x.ok)).toEqual([]);
});

// ---- An exam and a clinic on one print (R60) -----------------------------------------------------------------------
type Props = Record<string, unknown>;
const V = PUPILS.vega.key;
const obj = (key: string, props: Props): StoredObject => ({ key, revision: "1", props });
/** As the store holds them after the confirmed print of `order`: an exam begins at 1, and so does the sheet of the clinics. */
function printed(order: readonly string[]): PressContext {
  const has: Record<string, Props> = {
    "paper:x": { kind: "exam", state: "printed", grade: "E5", first_no: 1 },
    "paper:c": { kind: "similar_items", state: "printed", student: ref("student", V), first_no: 1 },
    "paper:d": { kind: "similar_items", state: "printed", student: ref("student", V), first_no: 3 },
    "effect:e-1": { papers: order.map((k) => ref("paper", k)) },
  };
  return {
    teacher: TEACHER, now: "2027-01-11T09:00:00Z",
    find: (type: string, key: string) => (has[`${type}:${key}`] ? obj(key, has[`${type}:${key}`]!) : null),
    ask: (fn: string, a: Readonly<Props>) => (fn === "sql_sheet_of_paper" && order.includes(String(a["paper"])) ? [{ key: "e-1" }] : []),
  } as unknown as PressContext;
}

test("R60 an exam stands in no other paper's sheet: after a common print each goes again alone and both together", () => {
  for (const order of [["x", "c"], ["c", "x"]]) {
    const c = printed(order);
    expect(sheetOf(c, c.find("paper", "c")!)).toEqual(["c"]);
    expect(sheetOf(c, c.find("paper", "x")!)).toEqual(["x"]);
    for (const papers of [["c"], ["x"], ["x", "c"], ["c", "x"]]) expect(() => wholeSheets(c, papers)).not.toThrow();
  }
});

test("R60 two clinics of one sheet still go only together, with an exam beside them or not", () => {
  const c = printed(["x", "c", "d"]);
  for (const papers of [["c"], ["d"], ["x", "c"], ["d", "c"]]) expect(() => wholeSheets(c, papers)).toThrow("sheet_incomplete");
  for (const papers of [["c", "d"], ["x", "c", "d"], ["c", "x", "d"]]) expect(() => wholeSheets(c, papers)).not.toThrow();
});

// ---- The word on an item found (R30 to R34 of jobs.md) -------------------------------------------------------------
type Attempts = NonNullable<FindAnswer["missing"]["attempts"]>;
const word = (attempts: Attempts, today: string) => metWord({ missing: { attempts } }, today);
const attemptsOf = (all: ReturnType<typeof recordings>, about: string): Attempts =>
  (all.find((r) => r.op === "item_bank.find" && r.about.includes(about))!.answer as unknown as { data: { missing: { attempts: Attempts } } }).data.missing.attempts;

test("Q4 the days of the ranges that edu-ops gives are counted", () => {
  // One range from 2030-09-01 to 2031-03-02: 30 + 31 + 30 + 31 + 31 + 28 + 2 days. Two tests are without items besides.
  const part = attemptsOf(madeUp(), "read in part");
  expect(word(part, "2031-03-02")).toEqual({ word: "not_known_days", n: 183 });
  expect(word(part, "2031-04-01")).toEqual({ word: "not_known_days", n: 183 });
  expect(word(attemptsOf(recordings(), "nothing was read of the pupil"), "2031-03-02")).toEqual({ word: "not_known_yet" });
});

test("Q4 up to yesterday only when nothing but today is unread", () => {
  const of = (...daysNotRead: { from: string; to: string }[]) => word({ daysNotRead, sittingsWithoutItems: 0 }, "2027-03-01");
  expect(of({ from: "2027-03-01", to: "2027-03-01" })).toEqual({ word: "not_met_yesterday" });
  expect(of({ from: "2027-02-27", to: "2027-03-01" })).toEqual({ word: "not_known_days", n: 3 });
  expect(of({ from: "2027-02-01", to: "2027-02-02" }, { from: "2027-03-01", to: "2027-03-01" })).toEqual({ word: "not_known_days", n: 3 });
  expect(of()).toEqual({ word: "not_met" });
});

// ---- Done (R48) ----------------------------------------------------------------------------------------------------
test("R48 a waived answer that nobody marked does not light Done", () => {
  const w = (state: "waived" | "checked_on_paper", grading: string) => doneAllSolved({ tests: 1, clinics_waiting: 0, answers: [{ result: "unread", state, grading, copied: 0 }] });
  expect([w("waived", "ungraded"), w("waived", "graded"), w("checked_on_paper", "ungraded")]).toEqual([false, true, true]);
});

// ---- Excused and checked (R16, R42) --------------------------------------------------------------------------------
const H = HOMEWORK.vega, record = `lesson_record:${PUPILS.vega.key}|${TODAY}`;
const send = (r: Rig, p: Record<string, unknown>, sees: readonly string[]): string => { const a = r.send({ device: "pc", ...p } as unknown as PlannedPress, sees); return "code" in a ? a.code : a.is; };
const excused = (r: Rig, tap: string): string => send(r, { do: "not_here", tap, student: PUPILS.vega.key, day: TODAY, here: false, reason: "ill", homework: H }, [record, `homework:${H}`]);
/** The job as a page that is opened now drafts it. */
const reopened = (r: Rig, edits: Record<string, unknown> = {}) => r.draft("homework_check", { student: PUPILS.vega.key, homework: H, day: TODAY }, edits);
const held = (r: Rig): unknown[] => { const h = r.store.get("homework", H)!.props; return [h["state"], h["absent_reason"] ?? "", h["grade"] ?? "", h["not_done"] ?? [], h["done_percent"]]; };
async function checked(r: Rig, tap: string, edits: Record<string, unknown>): Promise<string> {
  const a = await r.press("homework_check", tap, { student: PUPILS.vega.key, homework: H, day: TODAY }, edits);
  return "code" in a ? a.code : a.is;
}

test("R42 excused, checked, reopened, corrected: the old excuse does not come back", async () => {
  const r = new Rig();
  expect(excused(r, "tap-r3-away")).toBe("kept");
  expect(await checked(r, "tap-r3-check", { not_done: ["7"], grade: "3", correction: "new_fact" })).toBe("kept");
  expect(held(r)).toEqual(["checked", "", "3", ["7"], 0]);
  const again = await reopened(r, { correction: "typo" });
  expect(again.press).not.toHaveProperty("absent_reason", "ill");
  expect(await checked(r, "tap-r3-correct", { correction: "typo" })).toBe("kept");
  expect(held(r)).toEqual(["checked", "", "3", ["7"], 0]);
}, 60_000);

test("R42 checked, excused, reopened: an excused one keeps no grade, share or list", async () => {
  const r = new Rig();
  expect(await checked(r, "tap-r3-first", { not_done: ["7"], grade: "3" })).toBe("kept");
  expect(excused(r, "tap-r3-later")).toBe("kept");
  // -1 is what the store says of the share of an excused one.
  expect(held(r)).toEqual(["excused", "ill", "", [], -1]);
  const content = (await reopened(r)).d.content as Record<string, unknown>;
  expect([content["absent_reason"], content["grade"], content["not_done"]]).toEqual(["ill", undefined, []]);
}, 60_000);

// ---- Small ---------------------------------------------------------------------------------------------------------
test("his colours of the parts may name one part alone", () => {
  expect(settings.safeParse({ part_colours: { plate: "#112233" } }).success).toBe(true);
  expect(settings.safeParse({ part_colours: { roof: "#112233" } }).success).toBe(false);
});
