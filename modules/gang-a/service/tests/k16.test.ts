/** K16 service tests: R79 daily test items read via paper.show and backfilled onto sittings, R30 daily stays out of clinic sources until added, R33/proposals drop answered wrong_items clinic proposals. */
import { afterEach, describe, expect, test } from "bun:test";
import { itemKey, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { answerKey, ownKey, storeRef as ref } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { ClinicItems } from "../clinic-items.ts";
import { Seen } from "../answers.ts";
import type { Store } from "../store.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const house = async (): Promise<House> => { const h = new House((x) => memory(x.clock)); houses.push(h); return await h.open(); };
const { mira, vega } = PUPILS;
const JUDGED = { proposal_by: "nobody", seen: [], options: ["1 item"], blind: false, on_paper_first: false, expected: "wrong items solved", check_on: "2027-02-22" } as const;

let seq = 0;
const tap = (name: string) => `k16-${name}-${++seq}`;
const send = (h: House, p: Record<string, unknown>, sees: readonly string[] = []) =>
  h.press(pressSchema.parse({ tap: tap("p"), at: timeAt(1), device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }));
const of = (b: Board, rule: string, object?: string) =>
  b.proposals.filter((p) => p.rule === `${rule}@1` && (object === undefined || p.object === object));
async function settled(h: House, is: (b: Board) => boolean, part: 1 | 2 = 1): Promise<Board> {
  let b = await h.board(part);
  await until("board settled", async () => is((b = await h.board(part))));
  return b;
}

describe("K16 R79 ClinicItems reads daily_test items via paper.show and backfills marked sittings", () => {
  test("reads paper.show without fresh, fills paper items, and attaches items to already-marked answers", async () => {
    const calls: { op: string; input: Record<string, unknown> }[] = [];
    const wrote: { action_type: string; parameters: Record<string, unknown> }[] = [];
    const seen = new Seen();
    const paper = { key: "c-k16-dt", revision: "r1", props: { kind: "daily_test", state: "printed", student: ref("student", vega.key), lms_paper_no: "920000000101", items: [] } };
    const sitting = { key: ownKey("mark-1") };
    const answers = [{ key: answerKey(sitting.key, 1), number: 1, item: "" }, { key: answerKey(sitting.key, 2), number: 2, item: "" }];

    const store = {
      get: (type: string, key: string) => Promise.resolve(type === "paper" && key === paper.key ? paper : null),
      fn: (name: string) => Promise.resolve(name === "sql_sittings_of_paper" ? [sitting] : name === "sql_answers_of_sitting" ? answers : []),
      batch: (b: { actions: typeof wrote }) => { wrote.push(...b.actions); return Promise.resolve({ ok: true, again: false, edits: [] }); },
    } as unknown as Store;

    const ops = {
      ask: (call: { op: string; input: Record<string, unknown> }) => {
        calls.push(call);
        return Promise.resolve({
          is: "ok",
          data: {
            paperNo: "920000000101",
            examList: [
              { lecture_key: 900000004011, pat_no: 900000003001, pat_name: "Number of divisors", sel_type: "obj", difficulty: 2 },
              { lecture_key: 900000004012, pat_no: 900000003002, pat_name: "Word problem", sel_type: "obj", difficulty: 3 },
            ],
          },
        });
      },
      others: () => Promise.resolve({}),
    } as never;

    const ci = new ClinicItems({
      store,
      ops,
      seen,
      rows: () => [{ part: "paper", kind: "daily_test", state: "printed", key: paper.key } as never],
      wrote: () => {},
    });
    await ci.look();

    expect(calls).toEqual([{ op: "paper.show", input: { paper: "920000000101" } }]);
    const fillPaper = wrote.find((a) => a.action_type === "fill_paper");
    expect(fillPaper?.parameters["items"]).toEqual([ref("item", "900000004011"), ref("item", "900000004012")]);
    expect(fillPaper?.parameters["dropped"]).toEqual([]);
    const fillAnswers = wrote.filter((a) => a.action_type === "fill_answer_item");
    expect(fillAnswers.map((a) => [(a.parameters["this"] as { native_key: string }).native_key, (a.parameters["item"] as { native_key: string }).native_key])).toEqual([
      [answers[0]!.key, "900000004011"],
      [answers[1]!.key, "900000004012"],
    ]);
  });
});

describe("K16 ClinicItems goes on after an interruption between two batches", () => {
  for (const breaks of ["fill_paper", "fill_answer_item"])
    test(`broken off at ${breaks}: the next process brings the rest`, async () => {
      const N = 70, items = new Set<string>(), used = new Map<string, string>(), key = "c-k16-broken", sitting = { key: ownKey("mark-2") };
      const paper = { key, revision: "r1", props: { kind: "daily_test", state: "printed", student: ref("student", vega.key), lms_paper_no: "920000000102", items: [] as unknown[] } };
      const answers = Array.from({ length: N }, (_, i) => ({ key: answerKey(sitting.key, i + 1), number: i + 1, item: "" }));
      let broken = false;
      const store = {
        get: (type: string, k: string) => Promise.resolve(type === "paper" && k === key ? paper : type === "item" && items.has(k) ? { key: k } : null),
        fn: (name: string) => Promise.resolve(name === "sql_sittings_of_paper" ? [sitting] : name === "sql_answers_of_sitting" ? answers.map((a) => ({ ...a })) : []),
        // As the store does it: an id it knows with other content is refused (R22).
        batch: (b: { request_id: string; actions: { action_type: string; parameters: Record<string, unknown> }[] }) => {
          const a = b.actions[0]!, last = a.action_type === "fill_paper" || (a.action_type === "fill_answer_item" && b.actions.length < 64), text = JSON.stringify(b.actions), had = used.get(b.request_id);
          if (!broken && last && a.action_type === breaks) { broken = true; return Promise.reject(new Error("the process ends")); }
          if (had !== undefined) return Promise.resolve(had === text ? { ok: true, again: true, edits: [] } : { ok: false, code: "request_id_reused", failed: [] });
          used.set(b.request_id, text);
          for (const { action_type, parameters: p } of b.actions) {
            const it = (p["this"] as { native_key: string }).native_key;
            if (action_type === "record_item") items.add(it);
            if (action_type === "fill_paper") paper.props.items = p["items"] as unknown[];
            if (action_type === "fill_answer_item") answers.find((x) => x.key === it)!.item = (p["item"] as { native_key: string }).native_key;
          }
          return Promise.resolve({ ok: true, again: false, edits: [] });
        },
      } as unknown as Store;
      const examList = Array.from({ length: N }, (_, i) => ({ lecture_key: 900000005000 + i, pat_no: 900000003001, pat_name: "Number of divisors", sel_type: "obj", difficulty: 2 }));
      const ops = { ask: () => Promise.resolve({ is: "ok", data: { paperNo: "920000000102", examList } }), others: () => Promise.resolve({}) } as never;
      const life = () => new ClinicItems({ store, ops, seen: new Seen(), rows: () => [{ part: "paper", kind: "daily_test", state: "printed", key } as never], wrote: () => {} }).look();
      await life();
      expect(broken).toBe(true);
      await life();
      expect([paper.props.items.length, answers.filter((a) => a.item === "").length]).toEqual([N, 0]);
    });
});

describe("K16 answered clinic_from_wrong proposal leaves the board", () => {
  test("after wrong_items clinic is chosen and printed, board no longer proposes clinic_from_wrong for those items", async () => {
    const h = await house();
    const first = await settled(h, (b) => of(b, "clinic_from_wrong", `student:${mira.key}`).length > 0);
    const prop = of(first, "clinic_from_wrong", `student:${mira.key}`)[0]!;
    const propItems = prop.value["items"] as string[];
    const propSources = prop.value["sources"] as string[];
    expect(propItems.length).toBeGreaterThan(0);

    const makeTap = tap("clinic");
    expect(await send(h, {
      do: "choose_clinic",
      tap: makeTap,
      decided: JUDGED,
      student: mira.key,
      kind: "wrong_items",
      occasion: "book_or_lesson",
      title: "Wrong Clinic",
      sources: propSources,
      items: propItems,
      types: [],
      dropped: [],
      on: TODAY,
    })).toMatchObject({ is: "kept" });

    // Proposal disappears once the wrong_items clinic covering those items/sources exists.
    await settled(h, (b) => b.rows.some((r) => r.part === "paper" && r.student === mira.key && r.kind === "wrong_items") && of(b, "clinic_from_wrong", `student:${mira.key}`).length === 0);

    // Move to printed and confirm it stays gone.
    const paperKey = `c-${makeTap}`;
    expect(h.behind.play.batch({ request_id: "k16-print-clinic", actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", paperKey), state: "printed" } }] }, timeAt(2))).toMatchObject({ ok: true });
    const afterPrint = await settled(h, (b) => b.rows.some((r) => r.part === "paper" && r.key === paperKey && r.state === "printed"));
    expect(of(afterPrint, "clinic_from_wrong", `student:${mira.key}`)).toEqual([]);

    // Confirm a DailyTest sitting stays out of clinic_from_wrong proposals.
    expect(of(afterPrint, "clinic_from_wrong", `student:${vega.key}`).length).toBeGreaterThan(0);
    void SITTINGS;
    void itemKey;
  });
});
