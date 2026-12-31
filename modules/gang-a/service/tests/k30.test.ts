/**
 * K30 service tests (Items 3, 4, 5):
 * - Item 3: board proposal after a terminal homework with next-record grade starts from it, not from the older one.
 * - Item 4: unknown-size homework_amount proposal returned with item_count_known unchanged is found by offered() and agrees.
 * - Item 5: clinic_from_wrong_counts: false still emits its list, counts no rule case, and stops nothing; default true behaves as today.
 * Invented pupils only.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { itemKey, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { decisionKey, recordKey, storeRef as ref } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { ruleOfRows, type SeenRow } from "../../contract/rules/kept.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const openHouse = async (settings?: Record<string, unknown>): Promise<House> => {
  const h = new House((x) => memory(x.clock));
  if (settings) Object.assign(h.settings, settings);
  houses.push(h);
  return await h.open();
};
const { vega, mira } = PUPILS;
const JUDGED = { proposal_by: "nobody", seen: [], options: ["1 item"], blind: false, on_paper_first: false, expected: "ok", check_on: "2027-02-22" } as const;
let seq = 0;
const send = (h: House, p: Record<string, unknown>) =>
  h.press(pressSchema.parse({ tap: `tap-k30svc-${++seq}`, at: timeAt(1), device: "pc", saw: {}, ...p }));
const ofRule = (b: Board, rule: string, object?: string) =>
  b.proposals.filter((p) => (p.rule === `${rule}@1` || p.rule === `${rule}@2`) && (object === undefined || p.object === object));
async function settled(h: House, is: (b: Board) => boolean, part: 1 | 2 = 1): Promise<Board> {
  let b = await h.board(part);
  await until("proposals", async () => is((b = await h.board(part))));
  return b;
}

describe("K30.3 service proposal after terminal homework with record grade", () => {
  test("next homework_amount proposal starts from the newest terminal homework graded via next record", async () => {
    const h = await openHouse();
    // Vega already has h-invented-2 (given 2027-01-06, due 2027-01-11, unit ZZ01|12|2, no check).
    // Before any next lesson record exists, proposal still starts at ZZ01|12.
    const [before] = ofRule(await settled(h, (b) => ofRule(b, "homework_amount", `student:${vega.key}`).length > 0), "homework_amount", `student:${vega.key}`);
    expect(before!.value["units"]).toEqual(["ZZ01|12"]);

    // Add a next lesson_record on 2027-01-09 with previous_homework: "4" (no homework_check pressed!).
    const r = h.behind.play.batch({
      request_id: "k30-next-rec",
      actions: [
        { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(vega.key, "2027-01-09")), student: ref("student", vega.key), lesson_on: "2027-01-09", attendance: "Y", previous_homework: "4", version: 1, written_at: timeAt(1) } },
        { request_id: "2", action_type: "settle_record", parameters: { this: ref("lesson_record", recordKey(vega.key, "2027-01-09")), state: "on_lms" } },
      ],
    }, timeAt(1));
    expect(r.ok).toBe(true);

    // Proposal now moves past ZZ01|12|2 to ZZ01|21 without inventing last_done_percent.
    const [after] = ofRule(await settled(h, (b) => ofRule(b, "homework_amount", `student:${vega.key}`).some((p) => (p.value["units"] as string[]).includes("ZZ01|21"))), "homework_amount", `student:${vega.key}`);
    expect(after).toMatchObject({
      rule: "homework_amount@2",
      value: { units: ["ZZ01|21"] },
      reason: "hw_next_units",
      facts: { last_done_percent: null },
    });
  });
});

describe("K30.4 service finds basis and agrees when item_count_known is taken unchanged", () => {
  test("unknown-size homework_amount proposal sent back with item_count_known keeps rule.basis and agrees: true", async () => {
    const h = await openHouse();
    const him = `student:${mira.key}`;
    // Give Vega a chapter with an unmeasured section (ZZ01|21|2 has no sitting count so item_count is omitted).
    const r = h.behind.play.batch({
      request_id: "k30-unk-at",
      actions: [{
        request_id: "1",
        action_type: "choose_next",
        parameters: {
          this: ref("lesson_decision", "d-k30-unk-at"),
          teacher: ref("teacher", TEACHER),
          device: "pc",
          tapped_at: timeAt(1),
          proposal_by: "nobody",
          seen: [],
          options: ["ZZ01|21"],
          choice: "ZZ01|21",
          blind: false,
          on_paper_first: false,
          expected: "ok",
          check_on: "2027-02-22",
          student_book: ref("student_book", `${mira.key}|ZZ01`),
          unit: ref("book_unit", "ZZ01|21"),
          for_on: NEXT_LESSON,
        },
      }],
    }, timeAt(1));
    expect(r.ok).toBe(true);
    const b = await settled(h, (x) => ofRule(x, "homework_amount", him).some((p) => (p.value["units"] as string[]).includes("ZZ01|21")));
    const hwProp = ofRule(b, "homework_amount", him)[0]!;
    // ZZ01|21 sections have no sitting counts so item_count is absent on the proposal.
    expect(hwProp.value["item_count"]).toBeUndefined();

    const tap = `tap-k30-unk-${++seq}`;
    const res = await send(h, {
      tap,
      do: "set_homework",
      student: mira.key,
      given_on: TODAY,
      due_on: NEXT_LESSON,
      text: `- ${NEXT_LESSON}까지\n- Common divisors`,
      units: hwProp.value["units"],
      item_count_known: 0,
      free_days: 5,
      decided: {
        ...JUDGED,
        proposal_by: "code",
        proposal: hwProp.reason,
        proposal_version: hwProp.rule,
        rule: hwProp.rule,
        proposed: { units: hwProp.value["units"], item_count_known: 0 },
        blind: true,
      },
    });
    expect(res).toMatchObject({ is: "kept" });

    const dec = h.behind.play.get("lesson_decision", decisionKey(tap))!;
    expect(dec.props["agrees"]).toBe(true);
    expect(ruleOfRows(dec.props["seen"] as SeenRow[])).not.toBeNull();
  });
});

describe("K30.5 clinic_from_wrong_counts setting", () => {
  test("by default (clinic_from_wrong_counts: false), list is still emitted, no case is counted, and blind disagreements do not stop it", async () => {
    const h = await openHouse();
    expect(h.settings.clinic_from_wrong_counts).toBe(false);
    const him = `student:${mira.key}`;
    const b = await settled(h, (x) => ofRule(x, "clinic_from_wrong", him).length > 0);
    const clProp = ofRule(b, "clinic_from_wrong", him)[0]!;
    expect((clProp.value["items"] as string[]).length).toBeGreaterThan(0);

    // Two blind disagreements on clinic_from_wrong.
    for (const [pupil, sitting, item] of [[mira.key, SITTINGS.mira_new, itemKey(11)], [vega.key, SITTINGS.vega_after, itemKey(12)]] as const) {
      const tap = `tap-k30-cl-${++seq}`;
      expect(await send(h, {
        tap,
        do: "choose_clinic",
        student: pupil,
        kind: "similar_items",
        occasion: "book_or_lesson",
        title: "Clinic uncounted",
        sources: [sitting],
        items: [item],
        types: [],
        dropped: [],
        on: TODAY,
        decided: {
          ...JUDGED,
          proposal_by: "code",
          proposal: clProp.reason,
          proposal_version: clProp.rule,
          rule: clProp.rule,
          proposed: clProp.value,
          blind: true,
        },
      })).toMatchObject({ is: "kept" });
      const dec = h.behind.play.get("lesson_decision", decisionKey(tap))!;
      expect(dec.props["rule"]).toBeUndefined();
      expect(dec.props["proposal_by"]).toBe("nobody");
      expect(dec.props["blind"]).toBe(true);
      const seen = dec.props["seen"] as SeenRow[];
      expect(seen.some((r) => r.what === "rule.silent")).toBe(false);
      const shownText = seen.filter((r) => r.what === "shown.uncounted" && r.key === clProp.rule).map((r) => r.value).join("");
      expect(JSON.parse(shownText)).toEqual({
        proposal_by: "code",
        proposal: clProp.reason,
        proposal_version: clProp.rule,
        proposed: clProp.value,
      });
    }

    const rules = h.behind.play.fn("sql_rules", {}) as { key: string; state: string; cases: number; blind_differ: number }[];
    expect(rules.find((r) => r.key === "clinic_from_wrong")).toMatchObject({ state: "in_use", cases: 0, blind_differ: 0 });
    expect(h.behind.play.fn("sql_rule_cases", { rule: "clinic_from_wrong", since: "" })).toEqual([]);
    expect((await h.board()).rules_stopped).toEqual([]);
    // List is still emitted.
    expect(ofRule(await h.board(), "clinic_from_wrong", `student:${mira.key}`).length).toBeGreaterThan(0);
    void TEACHER;
  });

  test("with explicit clinic_from_wrong_counts: true, blind disagreements count as cases but do not stop the rule", async () => {
    const h = await openHouse({ clinic_from_wrong_counts: true });
    const him = `student:${mira.key}`;
    const b = await settled(h, (x) => ofRule(x, "clinic_from_wrong", him).length > 0);
    const clProp = ofRule(b, "clinic_from_wrong", him)[0]!;

    for (const [pupil, sitting, item] of [[mira.key, SITTINGS.mira_new, itemKey(11)], [vega.key, SITTINGS.vega_after, itemKey(12)]] as const) {
      const tap = `tap-k30-cldef-${++seq}`;
      expect(await send(h, {
        tap,
        do: "choose_clinic",
        student: pupil,
        kind: "similar_items",
        occasion: "book_or_lesson",
        title: "Clinic counted",
        sources: [sitting],
        items: [item],
        types: [],
        dropped: [],
        on: TODAY,
        decided: {
          ...JUDGED,
          proposal_by: "code",
          proposal: clProp.reason,
          proposal_version: clProp.rule,
          rule: clProp.rule,
          proposed: clProp.value,
          blind: true,
        },
      })).toMatchObject({ is: "kept" });
    }

    await Bun.sleep(100);
    const rules = h.behind.play.fn("sql_rules", {}) as { key: string; state: string; cases: number; blind_differ: number }[];
    expect(rules.find((r) => r.key === "clinic_from_wrong")).toMatchObject({ state: "in_use", cases: 2, blind_differ: 2 });
    expect((await h.board()).rules_stopped).toEqual([]);
  });
});
