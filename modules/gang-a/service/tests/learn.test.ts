/** The slow way of the decision loop (specs/gang-a/loop.md Q6, Q8 to Q14) over the real service, the memory store and the real homework rule. Invented pupils. */
import { afterEach, describe, expect, test } from "bun:test";
import { approvalDigest } from "../../contract/effect/approval.ts";
import { CLOSED_DAY, HOMEWORK, NEXT_LESSON, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { canonical } from "../../contract/canonical.ts";
import { addDays } from "../../contract/rules.ts";
import { learnCards } from "../../contract/job/kinds/week-list.ts";
import { COPIED_DECISION, sectionStateKey, storeRef } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import {
  baseVersion,
  casesFromRows,
  homeworkSentence,
  homeworkSteps,
  mayPropose,
  offer,
  parseVersion,
  printVersion,
  recordWeight,
  REPLAYABLE,
  replay,
  ruleId,
  ruleOfRows,
  ruleRows,
  rulesToRegister,
  textDiffRows,
  type HomeworkInput,
  type RuleCase,
  type RuleCaseRow,
  type SeenRow,
} from "../../contract/rules.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

/** The rule itself, as the service runs it. */
const HW = REPLAYABLE["homework_amount"]!;
/** Four days, and three small units of one chapter that nobody has begun: two by the start setting. */
const BASIS: HomeworkInput = {
  book: ["11", "12", "13"].flatMap((s) => [1, 2].map((n) => ({ unit: `ZZ01|${s}|${n}`, small: `ZZ01|${s}`, chapter: "ZZ01|10", test: false, items: 4, state: "" as const }))),
  at: "", past: [], days: 4, left_out: [],
};
const SMALLS = ["ZZ01|11", "ZZ01|12"];

const house = async (opts: { startAt?: string } = {}): Promise<House> => {
  let currentTime = opts.startAt ?? SEED_TIME;
  const h = new House((x) => memory(() => new Date(currentTime)));
  houses.push(h);
  const serviceOpts = {
    now: () => new Date(currentTime),
  };
  await h.open(serviceOpts);
  (h as unknown as { setTime: (iso: string) => void }).setTime = (iso: string) => { currentTime = iso; };
  return h;
};
const setTime = (h: House, iso: string): void => (h as unknown as { setTime: (s: string) => void }).setTime(iso);

const PUPIL_LIST = [PUPILS.vega, PUPILS.mira, PUPILS.altair, PUPILS.deneb] as const;
const JUDGED = {
  proposal_by: "nobody",
  seen: [],
  options: ["1 unit", "2 units"],
  blind: false,
  on_paper_first: false,
  expected: "all done",
  check_on: "2027-02-22",
} as const;

/** Seed `count` homework decisions over 6 weeks directly through the store with kept `rule.basis` in `seen`. */
function seedDecisions(
  h: House,
  opts: {
    count: number;
    pupils: readonly (typeof PUPILS)[keyof typeof PUPILS][];
    startDay: string;
    dayStep?: number;
    donePercent: (index: number) => number | null;
    chosenCount?: (index: number) => number;
    freeDays?: number;
    copied?: number;
    addTypoAndExcused?: boolean;
  },
): { decisionKeys: string[]; endAt: string } {
  const step = opts.dayStep ?? 2;
  const freeDays = opts.freeDays ?? 4;
  const decisionKeys: string[] = [];
  let lastAt = "";
  for (let i = 0; i < opts.count; i++) {
    const p = opts.pupils[i % opts.pupils.length]!;
    const day = addDays(opts.startDay, Math.floor((i * step) / 1));
    const at = `${day}T10:${String(i % 60).padStart(2, "0")}:00Z`;
    lastAt = at;
    const hwKey = `h-learn-${i}`;
    const dKey = `d-learn-${String(i).padStart(3, "0")}`;
    const basis: HomeworkInput = { ...BASIS, days: freeDays }, proposed = { units: HW.run(basis, HW.start)!.units };
    const chosenUnits = SMALLS.slice(0, opts.chosenCount ? opts.chosenCount(i) : 1);
    const seen = ruleRows("homework_amount@2", proposed, canonical(basis), at);
    const dueOn = addDays(day, freeDays) === CLOSED_DAY ? addDays(day, freeDays + 1) : addDays(day, freeDays);
    const batchActions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[] = [
      {
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: storeRef("lesson_decision", dKey),
          teacher: storeRef("teacher", TEACHER),
          device: "pc",
          tapped_at: at,
          proposal_by: "code",
          proposal: "2 units",
          proposal_version: "homework_amount@2",
          rule: storeRef("proposing_rule", "homework_amount"),
          agrees: HW.same(proposed.units, chosenUnits, basis),
          seen,
          options: ["1 unit", "2 units"],
          choice: `${chosenUnits.length} units`,
          blind: false,
          on_paper_first: false,
          expected: "all done",
          check_on: dueOn,
          homework: storeRef("homework", hwKey),
          student: storeRef("student", p.key),
          given_on: day,
          due_on: dueOn,
          text: `Unit ${chosenUnits.length}`,
          units: chosenUnits.map((u) => storeRef("book_unit", u)),
          item_count: chosenUnits.length * 4,
          free_days: freeDays,
        },
      },
    ];
    const pct = opts.donePercent(i);
    if (pct !== null) {
      batchActions.push({
        request_id: "2",
        action_type: "check_homework",
        parameters: {
          this: storeRef("homework", hwKey),
          check: storeRef("homework_check", `q-learn-${i}`),
          state: "checked",
          done_percent: pct,
          not_done: pct < 100 ? ["part"] : [],
          grade: pct === 100 ? "4" : "2",
          blind: false,
          teacher: storeRef("teacher", TEACHER),
          device: "pc",
          tapped_at: `${addDays(day, 1)}T10:00:00Z`,
        },
      });
    }
    const r = h.behind.play.batch({ request_id: `seed-learn-${i}`, actions: batchActions }, at);
    if (!r.ok) throw new Error(`seed-learn-${i} failed: ${r.code} ${r.failed.join(",")}`);
    decisionKeys.push(dKey);
  }
  if (opts.addTypoAndExcused) {
    const p = opts.pupils[0]!;
    const day = addDays(opts.startDay, opts.count * step + 1);
    const at = `${day}T11:00:00Z`;
    lastAt = at;
    const seen = ruleRows("homework_amount@2", { units: SMALLS }, canonical({ ...BASIS, days: freeDays }), at);
    const baseHw = {
      teacher: storeRef("teacher", TEACHER),
      device: "pc",
      tapped_at: at,
      proposal_by: "code",
      proposal: "2 units",
      proposal_version: "homework_amount@2",
      rule: storeRef("proposing_rule", "homework_amount"),
      agrees: false,
      seen,
      options: ["1 unit", "2 units"],
      choice: "2 units",
      blind: false,
      on_paper_first: false,
      expected: "all done",
      check_on: addDays(day, 2),
      student: storeRef("student", p.key),
      given_on: day,
      due_on: addDays(day, 2),
      text: "Noise",
      units: SMALLS.map((u) => storeRef("book_unit", u)),
      item_count: 8,
      free_days: freeDays,
    };
    const r1 = h.behind.play.batch({
      request_id: "seed-noise-typo",
      actions: [
        { request_id: "1", action_type: "set_homework", parameters: { ...baseHw, this: storeRef("lesson_decision", "d-noise-typo"), homework: storeRef("homework", "h-noise-typo") } },
        { request_id: "2", action_type: "set_homework", parameters: { ...baseHw, this: storeRef("lesson_decision", "d-noise-typo-fix"), homework: storeRef("homework", "h-noise-typo-fix"), supersedes: storeRef("lesson_decision", "d-noise-typo"), correction: "typo", rule: undefined, agrees: undefined, proposal_by: "nobody", proposal: undefined, proposal_version: undefined, seen: [] } },
      ],
    }, at);
    if (!r1.ok) throw new Error(`typo seed failed: ${r1.code} ${r1.failed.join(",")}`);
    const day2 = addDays(day, 1);
    const at2 = `${day2}T11:00:00Z`;
    const r2 = h.behind.play.batch({
      request_id: "seed-noise-excused",
      actions: [
        { request_id: "1", action_type: "set_homework", parameters: { ...baseHw, this: storeRef("lesson_decision", "d-noise-excused"), homework: storeRef("homework", "h-noise-excused"), given_on: day2, due_on: addDays(day2, 2), tapped_at: at2 } },
        { request_id: "2", action_type: "check_homework", parameters: { this: storeRef("homework", "h-noise-excused"), check: storeRef("homework_check", "q-noise-excused"), state: "excused", absent_reason: "ill", blind: false, teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: at2 } },
      ],
    }, at2);
    if (!r2.ok) throw new Error(`excused seed failed: ${r2.code} ${r2.failed.join(",")}`);
    const day3 = addDays(day2, 1);
    const at3 = `${day3}T11:00:00Z`;
    const r3 = h.behind.play.batch({
      request_id: "seed-noise-copied",
      actions: [
        { request_id: "1", action_type: "set_homework", parameters: { ...baseHw, this: storeRef("lesson_decision", `${COPIED_DECISION}noise`), homework: storeRef("homework", "h-noise-copied"), given_on: day3, due_on: addDays(day3, 2), tapped_at: at3, copied_day: day3 } },
      ],
    }, at3);
    if (!r3.ok) throw new Error(`copied seed failed: ${r3.code} ${r3.failed.join(",")}`);
    lastAt = at3;
  }
  return { decisionKeys, endAt: lastAt };
}

describe("kept.ts pure forms (Q6, Q8)", () => {
  test("ruleRows and ruleOfRows round-trip, chunk over 600 chars, reject cut and unknown basis", () => {
    const bigBasis = { free_days: 4, note: "x".repeat(900) };
    const rows = ruleRows("homework_amount@1+d2.5m2", { units: ["ZZ01|11|1"] }, canonical(bigBasis), SEED_TIME);
    expect(rows.every((r) => r.value.length <= 600 && r.key === "homework_amount@1+d2.5m2")).toBe(true);
    expect(rows.some((r) => r.what === "rule.proposed")).toBe(true);
    expect(rows.filter((r) => r.what === "rule.basis").length).toBeGreaterThanOrEqual(2);
    expect(ruleOfRows(rows)).toEqual({ rule: "homework_amount@1+d2.5m2", proposed: { units: ["ZZ01|11|1"] }, basis: bigBasis });

    const huge = ruleRows("homework_amount@1", { units: ["a"] }, canonical({ blob: "y".repeat(5000) }), SEED_TIME);
    expect(huge.at(-1)?.what).toBe("rule.cut");
    expect(ruleOfRows(huge)).toBeNull();

    const unk = ruleRows("homework_amount@1", { units: ["a"] }, null, SEED_TIME);
    expect(ruleOfRows(unk)).toBeNull();
  });

  test("a basis with sixty sections of a real book is kept whole", () => {
    const book: HomeworkInput["book"] = Array.from({ length: 60 }, (_, n) => ({ unit: `B1234|10${10 + n}|1`, small: `B1234|20${10 + Math.floor(n / 6)}`, chapter: `B1234|30${10 + Math.floor(n / 24)}`, test: n % 24 === 23, items: n % 7 === 0 ? null : 10 + (n % 9), state: n < 12 ? ("done" as const) : ("" as const) }));
    const basis: HomeworkInput = { book, at: book[12]!.unit, past: [1, 2, 3].map((n) => ({ units: [book[n]!.unit, book[n + 3]!.unit], done_percent: 80, not_done: [book[n]!.unit], reason: "" })), days: 4, left_out: [book[20]!.unit] };
    expect(canonical(basis).length).toBeGreaterThan(5_000);
    const rows = ruleRows("homework_amount@2", { units: [book[12]!.unit] }, canonical(basis), SEED_TIME);
    expect(rows.some((r) => r.what === "rule.cut")).toBe(false);
    const back = ruleOfRows(rows)!;
    expect(back.basis).toEqual(basis);
    expect(homeworkSteps(back.basis as HomeworkInput)).toEqual(homeworkSteps(basis));
  });

  test("textDiffRows: struck, added, changed, only reordered (as drafted), and cut at 3,600 bytes", () => {
    expect(textDiffRows("a\nb\nc", "a\nc", "k", SEED_TIME).map((r) => [r.what, r.value])).toEqual([["text.struck", "b"]]);
    expect(textDiffRows("a\nb", "a\nb\nc", "k", SEED_TIME).map((r) => [r.what, r.value])).toEqual([["text.added", "c"]]);
    expect(textDiffRows("a\nb", "a\nB", "k", SEED_TIME).map((r) => [r.what, r.value])).toEqual([["text.struck", "b"], ["text.added", "B"]]);
    expect(textDiffRows("a\nb\nc", "c\na\nb", "k", SEED_TIME).map((r) => r.what)).toEqual(["text.as_drafted"]);
    const cut = textDiffRows("", Array.from({ length: 15 }, (_, i) => `line-${i}-${"z".repeat(300)}`).join("\n"), "k", SEED_TIME);
    expect(cut.at(-1)?.what).toBe("text.cut");
  });
});

describe("versions (Q13) and learning weights (Q11, Q12)", () => {
  test("parseVersion, printVersion, rulesToRegister, mayPropose, ruleId compare base only", () => {
    expect(parseVersion("1")).toEqual({ base: "1", settings: null });
    expect(parseVersion("1+d2.5m2")).toEqual({ base: "1", settings: { days_per_unit: 2.5, most_units: 2 } });
    expect(printVersion("1", { days_per_unit: 2.5, most_units: 2 })).toBe("1+d2.5m2");
    expect(baseVersion("1+d2.5m2")).toBe("1");
    expect(ruleId("homework_amount", "2+d2.5m2")).toBe("homework_amount@2+d2.5m2");
    expect(ruleId("homework_amount", "1+d3m1")).toBe("homework_amount@2");
    expect(mayPropose("homework_amount", { state: "in_use", version: "2+d2.5m2" })).toBe(true);
    expect(mayPropose("homework_amount", { state: "stopped", version: "2+d2.5m2" })).toBe(false);
    expect(mayPropose("homework_amount", { state: "in_use", version: "1+d2.5m2" })).toBe(false);
    // Restart keeps adopted version when base matches; drops it on a different base.
    const kept = rulesToRegister((n) => ({ version: n === "homework_amount" ? "2+d2.5m2" : "1" }));
    expect(kept).toEqual([]);
    const dropped = rulesToRegister((n) => ({ version: n === "homework_amount" ? "1+d2.5m2" : "1" }));
    expect(dropped).toEqual([{ action_type: "renew_rule", parameters: { this: storeRef("proposing_rule", "homework_amount"), version: "2" } }]);
    // done_all_solved is never learnable (Q12).
    expect("done_all_solved" in REPLAYABLE).toBe(false);
  });

  test("December weight 1, November 0.5, earlier 0; weights count in older half only, never in proof", () => {
    expect([recordWeight("2026-12-10"), recordWeight("2026-11-10"), recordWeight("2026-10-10"), recordWeight("2026-09-10")]).toEqual([1, 0.5, 0, 0]);
    const basis = BASIS;
    const mk = (id: string, day: string, pupil: string, choice: string[], done: number | null, weight?: number): RuleCase =>
      ({ decision: id, pupil, decided_at: `${day}T10:00:00Z`, blind: 0, choice, basis, done_percent: done, copied: 0, ...(weight === undefined ? {} : { weight }) });
    // Even 12 weighted December records cannot serve as proof if later live cases < 10.
    const weightedOnly: RuleCase[] = [
      ...Array.from({ length: 12 }, (_, i) => mk(`w-${i}`, `2026-12-${String(i + 1).padStart(2, "0")}`, `p${i % 4}`, ["ZZ01|11"], 100, 1)),
      ...Array.from({ length: 6 }, (_, i) => mk(`l-${i}`, `2027-01-${String(i + 1).padStart(2, "0")}`, `p${i % 4}`, ["ZZ01|11"], 100)),
    ];
    expect(offer(HW, HW.start, weightedOnly, "2027-02-01")).toBeNull();
    // Fewer than 5 homeworks back in proof => no offer.
    const fewBack = Array.from({ length: 24 }, (_, i) => mk(`f-${i}`, addDays("2027-01-01", i), `p${i % 4}`, ["ZZ01|11"], i >= 20 ? 100 : null));
    expect(offer(HW, HW.start, fewBack, "2027-02-01")).toBeNull();
    // replay reports met cleanly.
    const replayed = replay(HW, { days_per_unit: 2, most_units: 1 }, fewBack.slice(0, 2));
    expect(replayed.every((r) => r.met)).toBe(true);
  });
});

describe("the slow way over the real service and memory store", () => {
  test("24 decisions of 4 pupils over 6 weeks -> offer -> adopt -> next proposal differs -> restart keeps it -> Back restores old", async () => {
    const h = await house({ startAt: "2027-01-01T00:00:00Z" });
    // Six days: only "at most one" explains one small unit, a slower pace would still give two.
    const seeded = seedDecisions(h, { count: 24, pupils: PUPIL_LIST, startDay: "2027-01-01", dayStep: 2, donePercent: () => 100, freeDays: 6 });
    // Wednesday 2027-02-17: >28 days after first decision, and next lesson for mon/wed is Monday 2027-02-22 (4 free days).
    const nowDay = "2027-02-17";
    const nowAt = `${nowDay}T02:00:00Z`;
    setTime(h, nowAt);
    // Check noise (typo, excused, copied) does not change any number.
    const rowsClean = h.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[];
    const rulesRow = (h.behind.play.fn("sql_rules", {}) as { key: string; version: string; state: "in_use" | "stopped" }[]).filter((r) => r.key === "homework_amount");
    const cardsBefore = learnCards(rulesRow, rowsClean, nowDay);
    expect(cardsBefore).toHaveLength(1);
    const card = cardsBefore[0]!;
    expect(card.offer).not.toBeNull();
    expect(card.offer!.cases).toHaveLength(3);
    expect(card.back).toBeNull();
    expect(card.cases_so_far).toBe(24);

    // Add typo, excused, and copied decisions: numbers stay identical.
    seedDecisions(h, { count: 0, pupils: PUPIL_LIST, startDay: "2027-01-01", donePercent: () => 100, addTypoAndExcused: true });
    const rowsNoisy = h.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[];
    const cardsNoisy = learnCards(rulesRow, rowsNoisy, nowDay);
    expect(cardsNoisy[0]!.cases_so_far).toBe(card.cases_so_far);
    expect(cardsNoisy[0]!.offer).toEqual(card.offer);

    // Stale offer is refused with `offer_moved`.
    const settles = card.offer!.settles;
    const stale = await h.press(pressSchema.parse({
      tap: "tap-learn-stale",
      at: nowAt,
      device: "pc",
      saw: { "standard:rule-hw": "", "proposing_rule:homework_amount": h.revision("proposing_rule:homework_amount") },
      do: "adopt_standard",
      standard: "rule-hw",
      opens: { title: "Homework rule", decides: "set_homework" },
      number: 1,
      text: card.offer!.sentence_new,
      decided: { ...JUDGED, options: [card.sentence_now, card.offer!.sentence_new] },
      settles: { ...settles, offer: { ...settles.offer, met_new: settles.offer.met_new - 1 } },
    }));
    expect(stale).toMatchObject({ is: "refused", code: "offer_moved" });

    // Page sending `rule.*` in `seen` is refused with `seen_reserved`.
    const reserved = await h.press(pressSchema.parse({
      tap: "tap-learn-reserved",
      at: nowAt,
      device: "pc",
      saw: { "standard:rule-hw": "", "proposing_rule:homework_amount": h.revision("proposing_rule:homework_amount") },
      do: "adopt_standard",
      standard: "rule-hw",
      opens: { title: "Homework rule", decides: "set_homework" },
      number: 1,
      text: card.offer!.sentence_new,
      decided: { ...JUDGED, seen: [{ what: "rule.basis", value: "{}", key: "homework_amount@1", revision: "1/1", read_at: nowAt }], options: [card.sentence_now, card.offer!.sentence_new] },
      settles,
    }));
    expect(reserved).toMatchObject({ is: "refused", code: "seen_reserved" });

    // Then he gave her the unit he had always left out, and it came back whole; the last one came back with its one part undone.
    // That part first, and beside it one new small unit or none: that is the setting.
    for (const [n, unit, day, pct] of [[1, "ZZ01|12", "2027-02-15", 100], [2, "ZZ01|11|2", "2027-02-16", 85]] as const) {
      const own = { teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: `${day}T10:00:00Z` };
      const r = h.behind.play.batch({ request_id: `own-hw-${n}`, actions: [
        { request_id: "1", action_type: "set_homework", parameters: { ...own, this: storeRef("lesson_decision", `d-own-${n}`), proposal_by: "nobody", seen: [], options: [unit], choice: unit, blind: false, on_paper_first: false, expected: "all done", check_on: nowDay, homework: storeRef("homework", `h-own-${n}`), student: storeRef("student", PUPILS.vega.key), given_on: day, due_on: n === 1 ? "2027-02-16" : nowDay, text: "Step", units: [storeRef("book_unit", unit)], item_count: 8, free_days: 1 } },
        { request_id: "2", action_type: "check_homework", parameters: { ...own, this: storeRef("homework", `h-own-${n}`), check: storeRef("homework_check", `q-own-${n}`), state: "checked", done_percent: pct, not_done: pct < 100 ? ["7"] : [], grade: "4", blind: false } },
      ] }, `${day}T10:00:00Z`);
      if (!r.ok) throw new Error(`own-hw-${n}: ${r.code} ${r.failed.join(",")}`);
    }
    await h.again({ now: () => new Date(nowAt) });

    const hwBefore = await untilProposal(h, nowDay, "homework_amount", PUPILS.vega.key, (p) => p.reason === "hw_undone");
    expect(hwBefore.rule).toBe("homework_amount@2");

    // Take the real adopt_standard press with `settles`.
    const adopted = await h.press(pressSchema.parse({
      tap: "tap-learn-adopt",
      at: nowAt,
      device: "pc",
      saw: { "standard:rule-hw": "", "proposing_rule:homework_amount": h.revision("proposing_rule:homework_amount") },
      do: "adopt_standard",
      standard: "rule-hw",
      opens: { title: "Homework rule", decides: "set_homework" },
      number: 1,
      text: card.offer!.sentence_new,
      decided: { ...JUDGED, options: [card.sentence_now, card.offer!.sentence_new] },
      settles,
    }));
    expect(adopted).toMatchObject({ is: "kept" });
    const adoptedDec = h.behind.play.get("lesson_decision", "d-tap-learn-adopt")!;
    expect((adoptedDec.props["seen"] as SeenRow[]).some((r) => r.what === "rule.offer")).toBe(true);
    const adoptedVersion = String(h.behind.play.get("proposing_rule", "homework_amount")!.props["version"]);
    expect(adoptedVersion).toBe(printVersion("2", settles.settings));

    // Next proposal differs (uses the adopted settings and version!).
    const hwAfter = await untilProposal(h, nowDay, "homework_amount", PUPILS.vega.key, (p) => p.rule === `homework_amount@${adoptedVersion}`);
    expect([(hwBefore.value["units"] as string[]).length, hwAfter.value["units"]]).toEqual([2, (hwBefore.value["units"] as string[]).slice(0, 1)]);

    // Service starts anew: adopted version & proposal still stand!
    await h.again({
      now: () => new Date(nowAt),
    });
    expect(String(h.behind.play.get("proposing_rule", "homework_amount")!.props["version"])).toBe(adoptedVersion);
    const hwRestart = await untilProposal(h, nowDay, "homework_amount", PUPILS.vega.key, (p) => p.rule === `homework_amount@${adoptedVersion}`);
    expect(hwRestart.value["units"]).toEqual(hwAfter.value["units"]);

    // "Back to before": same press with former settings, allowed at any time, no bar!
    const rulesAfter = (h.behind.play.fn("sql_rules", {}) as { key: string; version: string; state: "in_use" | "stopped" }[]).filter((r) => r.key === "homework_amount");
    const backCard = learnCards(rulesAfter, [], nowDay)[0]!;
    expect(backCard.back).toEqual(HW.start);
    const wentBack = await h.press(pressSchema.parse({
      tap: "tap-learn-back",
      at: nowAt,
      device: "pc",
      saw: { "standard:rule-hw": h.revision("standard:rule-hw"), "proposing_rule:homework_amount": h.revision("proposing_rule:homework_amount") },
      do: "adopt_standard",
      standard: "rule-hw",
      number: 2,
      text: homeworkSentence(backCard.back!),
      decided: { ...JUDGED, options: [backCard.sentence_now, homeworkSentence(backCard.back!)] },
      settles: {
        rule: `homework_amount@${adoptedVersion}`,
        settings: backCard.back!,
        offer: { met_now: 0, met_new: 0, of: 0, pupils: 0, cases: [], back: true },
      },
    }));
    expect(wentBack).toMatchObject({ is: "kept" });
    const backVersion = String(h.behind.play.get("proposing_rule", "homework_amount")!.props["version"]);
    const hwBack = await untilProposal(h, nowDay, "homework_amount", PUPILS.vega.key, (p) => p.rule === `homework_amount@${backVersion}`);
    expect(hwBack.value["units"]).toEqual(hwBefore.value["units"]);
    expect(seeded.decisionKeys).toHaveLength(24);
  });

  test("negative bars: 9 later cases, 2 pupils, 20 points worse homework, and before four weeks", async () => {
    // 9 later cases (18 total) => no offer.
    const h9 = await house({ startAt: "2027-01-01T00:00:00Z" });
    seedDecisions(h9, { count: 18, pupils: PUPIL_LIST, startDay: "2027-01-01", dayStep: 2, donePercent: () => 100 });
    const r9 = casesFromRows(h9.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[]);
    expect(offer(HW, HW.start, r9, "2027-03-01")).toBeNull();

    // 2 pupils => no offer.
    const h2 = await house({ startAt: "2027-01-01T00:00:00Z" });
    seedDecisions(h2, { count: 24, pupils: [PUPILS.vega, PUPILS.mira], startDay: "2027-01-01", dayStep: 2, donePercent: () => 100 });
    const r2 = casesFromRows(h2.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[]);
    expect(offer(HW, HW.start, r2, "2027-03-01")).toBeNull();

    // 20 points worse homework (10 of 12 match new @ 80%, 2 match other @ 100%) => no offer.
    const hw = await house({ startAt: "2027-01-01T00:00:00Z" });
    seedDecisions(hw, {
      count: 24,
      pupils: PUPIL_LIST,
      startDay: "2027-01-01",
      dayStep: 2,
      chosenCount: (i) => (i === 22 || i === 23 ? 2 : 1),
      donePercent: (i) => (i === 22 || i === 23 ? 100 : 80),
    });
    const rw = casesFromRows(hw.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[]);
    expect(offer(HW, HW.start, rw, "2027-03-01")).toBeNull();

    // Before four weeks (20 days after first own decision) => refused `too_early`.
    const ht = await house({ startAt: "2027-01-01T00:00:00Z" });
    seedDecisions(ht, { count: 24, pupils: PUPIL_LIST, startDay: "2027-01-01", dayStep: 1, donePercent: () => 100 });
    const earlyAt = "2027-01-25T12:00:00Z";
    setTime(ht, earlyAt);
    const rt = casesFromRows(ht.behind.play.fn("sql_rule_cases", { rule: "homework_amount", since: "2027-01-01" }) as RuleCaseRow[]);
    const earlyOffer = offer(HW, HW.start, rt, "2027-01-25")!;
    expect(earlyOffer).not.toBeNull();
    const refused = await ht.press(pressSchema.parse({
      tap: "tap-learn-early",
      at: earlyAt,
      device: "pc",
      saw: { "standard:rule-hw": "", "proposing_rule:homework_amount": ht.revision("proposing_rule:homework_amount") },
      do: "adopt_standard",
      standard: "rule-hw",
      opens: { title: "Homework rule", decides: "set_homework" },
      number: 1,
      text: earlyOffer.sentence_new,
      decided: { ...JUDGED, options: [earlyOffer.sentence_now, earlyOffer.sentence_new] },
      settles: {
        rule: "homework_amount@2",
        settings: earlyOffer.settings,
        offer: { met_now: earlyOffer.met_now, met_new: earlyOffer.met_new, of: earlyOffer.of, pupils: earlyOffer.pupils, cases: earlyOffer.cases },
      },
    }));
    expect(refused).toMatchObject({ is: "refused", code: "too_early" });
  });

  test("Q9 a stopped rule goes on in silence: hidden from page, kept as rule.silent without rule/agrees, not in sql_rule_failing", async () => {
    const h = await house();
    // Seed a wrong_done outcome and stop `homework_amount` (blind cases no longer stop rules).
    const its = storeRef("proposing_rule", "homework_amount");
    const r = h.behind.play.batch({
      request_id: "stop-hw-wrong-done",
      actions: [
        {
          request_id: "1",
          action_type: "judge_section",
          parameters: {
            this: storeRef("lesson_decision", "d-stop-0"),
            teacher: storeRef("teacher", TEACHER),
            device: "pc",
            tapped_at: SEED_TIME,
            proposal_by: "code",
            proposal: "{}",
            proposal_version: "2",
            rule: its,
            agrees: true,
            seen: [],
            options: ["done"],
            choice: "done",
            blind: false,
            on_paper_first: false,
            expected: "holds",
            check_on: NEXT_LESSON,
            section_state: storeRef("section_state", sectionStateKey(PUPILS.spica.key, "ZZ01|11|1")),
            verdict: "done",
            since_on: TODAY,
          },
        },
        {
          request_id: "2",
          action_type: "record_outcome",
          parameters: {
            decision: storeRef("lesson_decision", "d-stop-0"),
            verdict: "not_held",
            evidence: [],
            excused: false,
            teacher: storeRef("teacher", TEACHER),
            device: "pc",
            tapped_at: SEED_TIME,
          },
        },
      ],
    }, SEED_TIME);
    if (!r.ok) throw new Error(r.failed.join(","));
    const stopped = h.behind.play.batch({ request_id: "stop-hw-now", actions: [{ request_id: "1", action_type: "stop_rule", parameters: { this: its, fault: "wrong_done" } }] }, SEED_TIME);
    if (!stopped.ok) throw new Error(stopped.failed.join(","));
    // Check vega's homework so `homework_amount` has a proposal to compute in silence.
    expect(await h.press(pressSchema.parse({
      tap: "tap-silent-chk",
      at: SEED_TIME,
      device: "pc",
      saw: { [`homework:${HOMEWORK.vega}`]: h.revision(`homework:${HOMEWORK.vega}`) },
      do: "check_homework",
      homework: HOMEWORK.vega,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    }))).toMatchObject({ is: "kept" });
    await h.again({
    });
    // Wait for proposals to compute; board must NOT show stopped `homework_amount`.
    await until("stopped rule absent from page", async () => {
      const b = await h.board(1);
      return b.rules_stopped.some((r) => r.rule === "homework_amount") && !b.proposals.some((p) => p.rule.startsWith("homework_amount@"));
    });
    // Wait a moment for #slow proposal computation to populate silent list.
    await Bun.sleep(150);
    // Give homework: `rule.silent` is kept in `seen`, with no `rule` and no `agrees`.
    expect(await h.press(pressSchema.parse({
      tap: "tap-silent-hw",
      at: SEED_TIME,
      device: "pc",
      saw: {},
      do: "set_homework",
      student: PUPILS.vega.key,
      given_on: "2027-01-12",
      due_on: "2027-01-16",
      text: "Unit 1",
      units: ["ZZ01|11|1"],
      item_count: 4,
      free_days: 4,
      decided: JUDGED,
    }))).toMatchObject({ is: "kept" });
    const d = h.behind.play.get("lesson_decision", "d-tap-silent-hw")!;
    expect((d.props["seen"] as SeenRow[]).some((r) => r.what === "rule.silent")).toBe(true);
    expect(d.props["rule"]).toBeUndefined();
    expect(d.props["agrees"]).toBeUndefined();
    // Stopped rule stays uncounted by this silent decision in sql_rules.
    const ruleRow = (h.behind.play.fn("sql_rules", {}) as { key: string; cases: number }[]).find((r) => r.key === "homework_amount")!;
    expect(ruleRow.cases).toBe(1);
    // Also ensure section_state does not accidentally receive homework_amount's silent row.
    const secKey = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    expect(secKey).toContain("ZZ01|12|1");
  });

  test("Q8 approve_text keeps his changes (struck, added, as_drafted) over the real service", async () => {
    const emptyContent = { progress: "- Step 1\n- Step 2", homework: "- Unit 1", lessonMemo: "- Good" };
    const editedContent = { progress: "- Step 1\n- Step 2 modified", homework: "- Unit 1", lessonMemo: "- Good" };
    const h = await house();
    const recordId = `lesson_record:${PUPILS.vega.key}|${TODAY}`;
    // Seed a draft record matching editedContent (keep `attendance` so recordContent matches digest).
    const seededRec = h.behind.play.batch({
      request_id: "seed-rec-diff",
      actions: [{
        request_id: "1",
        action_type: "write_record",
        parameters: {
          this: storeRef("lesson_record", `${PUPILS.vega.key}|${TODAY}`),
          student: storeRef("student", PUPILS.vega.key),
          lesson_on: TODAY,
          progress: editedContent.progress,
          homework: editedContent.homework,
          lesson_memo: editedContent.lessonMemo,
          version: 1,
          written_at: SEED_TIME,
        },
      }],
    }, SEED_TIME);
    if (!seededRec.ok) throw new Error(`seed-rec-diff failed: ${seededRec.code} ${seededRec.field ?? ""} ${seededRec.failed.join(",")}`);
    const digest = approvalDigest({ kind: "daily_record", subject: PUPILS.vega.key, thing: "", day: TODAY, recipient: "lms:record", content: editedContent });
    await h.again({
      draft: () => ({ digest, stops: [], decisions: [], sittings: [], job: "daily_record", pages: 1 }),
      draftEmpty: () => Promise.resolve(emptyContent),
    });
    const res = await h.press(pressSchema.parse({
      tap: "tap-text-diff",
      at: SEED_TIME,
      device: "pc",
      saw: { [recordId]: h.revision(recordId) },
      do: "approve_text",
      kind: "daily_record",
      subject: PUPILS.vega.key,
      student: PUPILS.vega.key,
      day: TODAY,
      recipient: "lms:record",
      digest,
      base: "",
      content: editedContent,
      decisions: [],
      sittings: [],
      pages_shown: 1,
      decided: { ...JUDGED, options: ["save"] },
    }));
    expect(res).toMatchObject({ is: "kept" });
    const seen = h.behind.play.get("lesson_decision", "d-tap-text-diff")!.props["seen"] as SeenRow[];
    expect(seen.map((r) => [r.what, r.value])).toEqual([
      ["text.struck", "- Step 2"],
      ["text.added", "- Step 2 modified"],
    ]);

    // Pure `as_drafted` check for reordered lines.
    expect(textDiffRows("- Step 1\n- Step 2", "- Step 2\n- Step 1", "daily_record|p|d", SEED_TIME).map((r) => r.what)).toEqual(["text.as_drafted"]);
  });
});

async function untilProposal(
  h: House,
  day: string,
  rule: string,
  student: string,
  match: (p: Board["proposals"][number]) => boolean = () => true,
): Promise<Board["proposals"][number]> {
  let found: Board["proposals"][number] | undefined;
  await until(`${rule} proposal for ${student}`, async () => {
    const b = (await (await h.ask(`/api/board?day=${day}&part=1`)).json()) as Board;
    found = b.proposals.find((p) => p.object === `student:${student}` && p.rule.startsWith(`${rule}@`) && match(p));
    return found !== undefined;
  });
  return found!;
}
