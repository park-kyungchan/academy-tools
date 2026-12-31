import { expect, test } from "bun:test";
import { chanceOfAsManyWrong, checkOn, doneMayBeWrong, hideProposal, textWidth } from "../rules.ts";
import { effectKey, newPupilKey, PUPIL_KEY, rekey } from "../keys.ts";
import { play } from "../invented/play.ts";
import { DAY, DAY_END } from "../invented/day.ts";
import { PUPIL_LIST, PUPILS } from "../invented/class.ts";
import { memoryStore } from "../schema/try/rules.ts";

test("D1 the whole lesson day runs to its expected end, step by step", () => {
  const store = memoryStore();
  expect(play(store).filter((s) => s.wrong.length)).toEqual([]);
  expect(Object.fromEntries(Object.keys(DAY_END).map((t) => [t, store.get("effect", effectKey(t))?.props["state"]]))).toEqual({ ...DAY_END });
  expect(store.keys("effect")).toHaveLength(Object.keys(DAY_END).length);
  expect(store.fn("sql_effects_open")).toEqual([]);
});

test("D2 no pupil, day and kind of text is confirmed twice", () => {
  const store = memoryStore();
  play(store);
  const slots = store.keys("effect").map((k) => store.get("effect", k)!.props).filter((p) => p["state"] === "confirmed" && p["thing"] === "").map((p) => `${p["kind"]} ${p["subject"]} ${p["day"]}`);
  expect(slots.length).toBeGreaterThan(8);
  expect(new Set(slots).size).toBe(slots.length);
});

test("D3 the player finds a wrong expectation, so a green day means something", () => {
  const i = DAY.findIndex((s) => s.by === "teacher" && s.press.tap === "tap-hw-altair");
  const lie = DAY.slice(0, i + 1).map((s, n) => (n === i ? { ...s, then: { "homework:h-invented-1": { state: "given" } } } : s));
  expect(play(memoryStore(), lie).flatMap((s) => s.wrong)).toHaveLength(1);
});

test("D4 nobody of the invented class can be taken for a real pupil", () => {
  for (const p of PUPIL_LIST) expect(PUPIL_KEY.test(p.key) || p.lms.length !== 12).toBe(false);
});

test("K1 a new pupil key means nothing and has one form", () => {
  const keys = Array.from({ length: 500 }, newPupilKey);
  expect(keys.every((k) => PUPIL_KEY.test(k))).toBe(true);
  expect(new Set(keys).size).toBe(500);
});

test("K2 only the pupil's part of an old key changes", () => {
  const to = { "old-word": "p-abcdefgh23" };
  expect([rekey("old-word", to), rekey("old-word|2027-01-11", to), rekey("other|old-word", to), rekey("constructor", to)]).toEqual(["p-abcdefgh23", "p-abcdefgh23|2027-01-11", "other|old-word", "constructor"]);
});

test("R1 a done may be wrong from 4 of 8 at a rate of 20 %, from 7 at 50 % (his, D1)", () => {
  const at = (rate: number) => [1, 2, 3, 4, 5, 6, 7, 8].find((w) => chanceOfAsManyWrong(8, w, rate) <= 0.06);
  expect([at(0.2), at(0.5)]).toEqual([4, 7]);
  const own = { items: 48, wrong: 11 };
  expect([doneMayBeWrong({ items: 7, wrong: 7 }, own), doneMayBeWrong({ items: 8, wrong: 3 }, own), doneMayBeWrong({ items: 8, wrong: 5 }, { items: 27, wrong: 9 })]).toEqual(["too_few_tries", "holds", "not_known_yet"]);
});

test("R2 the invented done of December is found by the store's own numbers", () => {
  const store = memoryStore(), student = PUPILS.vega.key;
  const after = store.fn("sql_tries_after_done", { student }) as { items: number; wrong: number }[];
  const [own] = store.fn("sql_first_tries", { student, since: "2026-10-13" }) as [{ items: number; wrong: number }];
  expect(after).toHaveLength(1);
  expect(doneMayBeWrong(after[0]!, own)).toBe("may_be_wrong");
});

test("R3 homework is looked at in the next lesson, a clinic after three weeks, a done after six", () => {
  expect([checkOn("set_homework", "2027-01-11", "2027-01-18"), checkOn("choose_clinic", "2027-01-11", "2027-01-18"), checkOn("judge_section", "2027-01-11", "2027-01-18")]).toEqual(["2027-01-18", "2027-02-01", "2027-02-22"]);
});

test("R4 one proposal in four is hidden, never one he had chosen on paper", () => {
  const seeds = Array.from({ length: 4000 }, (_, i) => `tap-${i}`), hidden = seeds.filter((s) => hideProposal(s, false)).length;
  expect(hidden).toBeGreaterThan(880);
  expect(hidden).toBeLessThan(1120);
  expect(seeds.some((s) => hideProposal(s, true))).toBe(false);
});

test("R5 a Korean letter counts two for the LMS", () => { expect([textWidth("abc"), textWidth("소수 1")]).toEqual([3, 6]); });
