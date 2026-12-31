/**
 * What was read of the LMS is thrown away when something of the pupil has changed. A verdict changes only our own store, which every view reads
 * anew: it throws away nothing, of no pupil. Before, one that names an item, a paper or a homework threw away the readings of all of them.
 */
import { afterEach, expect, test } from "bun:test";
import { canonical } from "../../contract/canonical.ts";
import { emptyWorld } from "../../contract/fake/edu-ops.ts";
import { HOMEWORK, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { DAY, timeAt } from "../../contract/invented/day.ts";
import { play, type PlayStore } from "../../contract/invented/play.ts";
import { call } from "../../contract/job/carry-out.ts";
import { fakeTools } from "../../contract/job/conform.ts";
import { filesOf, paperOf } from "../../contract/job/print-item.ts";
import { answerKey } from "../../contract/keys.ts";
import { jobAnswer, type JobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { StoredObject } from "../../contract/store/memory.ts";
import { Answers, FOR_MS, PRINTER_FOR_MS } from "../answers.ts";
import { LEAVES_READINGS } from "../jobs.ts";
import { House, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

const VEGA = { student: PUPILS.vega.key, day: TODAY }, JUDGED = { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" };
/** The service with a false edu-ops behind it, whose draft takes until it is let go. */
async function house() {
  const h = new House(), world = emptyWorld(), asked: string[] = [], line = { hold: Promise.resolve() };
  houses.push(h);
  await h.open({ draft: undefined, there: undefined, ops: { others: () => Promise.resolve({}), ask: async (c) => { asked.push(c.op); if (c.op === "dailyrecord.draft") await line.hold; return call(c, fakeTools(world, "ok", [])); } } });
  const page = await h.page().come(), told = (): number => page.got.filter((e) => e.is === "job").length;
  const view = async (input: object = VEGA, again = false): Promise<JobAnswer> => jobAnswer.parse(await (await h.ask("/api/job/daily_record", { body: { input, edits: {}, size: "pc", ...(again ? { again } : {}) } })).json());
  /** As the page: it asks again when it is told that the reading is there. */
  const whole = async (input: object = VEGA, again = false): Promise<JobAnswer> => {
    const before = told();
    let v = await view(input, again);
    if (v.code === "reading") { await until("the reading is told", () => told() > before); v = await view(input); }
    return v;
  };
  const press = (p: object, ...sees: string[]) => h.press(pressSchema.parse({ at: timeAt(1), device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }));
  return { h, asked, line, told, view, whole, press, n: (op: string) => asked.filter((x) => x === op).length };
}
const checked = (homework: string, tap: string) => [{ do: "check_homework", tap, homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, `homework:${homework}`] as const;

test("while the record of one pupil is read he checks the homework of another and judges an item: the reading is there when it ends, and is made once", async () => {
  const { asked, line, told, view, press, n } = await house(), go = Promise.withResolvers<void>();
  line.hold = go.promise;
  expect((await view()).code).toBe("reading");
  await until("the draft is asked for", () => n("dailyrecord.draft") === 1);
  expect(await press(...checked(HOMEWORK.altair, "tap-verdict-1"))).toMatchObject({ is: "kept" });
  const item = answerKey(SITTINGS.rigel, 3);
  expect(await press({ do: "judge_item", tap: "tap-verdict-2", decided: JUDGED, attempt_item: item, verdict: "done", solved_again: true }, `attempt_item:${item}`)).toMatchObject({ is: "kept" });
  const before = told();
  go.resolve();
  await until("the reading is told", () => told() > before);
  const v = await view();
  expect({ code: v.code, asked: asked.filter((op) => op.startsWith("dailyrecord.")) }).toEqual({ code: undefined, asked: ["dailyrecord.get", "dailyrecord.draft"] });
});

test("a verdict on the pupil whose record lies open is in the next draft: what it changes of the question is asked anew, and nothing else", async () => {
  const { whole, press, n } = await house();
  const before = await whole();
  expect(await press(...checked(HOMEWORK.vega, "tap-verdict-3"))).toMatchObject({ is: "kept" });
  const after = await whole();
  expect(after.code).toBeUndefined();
  expect(after.view).not.toEqual(before.view);
  expect(n("dailyrecord.get")).toBe(1);
  // The same as when everything is read anew.
  expect(after).toEqual(await whole(VEGA, true));
  expect(n("dailyrecord.get")).toBe(2);
});

test("none of these presses throws a reading away; the sheets he counted, his word on what happened, a paper made shorter and the end of an effect do", async () => {
  const { h, whole, n } = await house();
  await whole();
  for (const name of LEAVES_READINGS) h.service.jobs.changed({ do: name });
  expect((await whole()).code).toBeUndefined();
  expect(n("dailyrecord.get")).toBe(1);
  for (const [i, p] of [{ do: "count_sheets" }, { do: "his_word" }, { do: "take_out" }, { subject: PUPILS.vega.key }, { subject: "class:t-1" }].entries()) {
    h.service.jobs.changed(p);
    await whole();
    expect(n("dailyrecord.get")).toBe(i + 2);
  }
});

test("on the whole invented day none of these presses changes what a kept answer was made from: the files of a paper, the content of an effect and its counted sheets", () => {
  const s = memoryStore(), seen = new Set<string>(), changed: string[] = [];
  const all = (type: string, of: (o: StoredObject) => unknown): unknown => s.keys(type).map((k) => [k, of(s.get(type, k)!)]);
  const madeFrom = (): string => canonical([all("paper", (o) => filesOf([paperOf(o)])), all("effect", (o) => [o.props["content"], o.props["sheets_out"] ?? null, o.props["papers"] ?? []]), all("book_edition", (o) => o.props["label"])]);
  let press: Press | null = null;
  const watched: PlayStore = { get: (t, k) => s.get(t, k), was: (t, k, r) => s.was(t, k, r), fn: (n, a) => s.fn(n, a), corrected: (d) => s.corrected(d), batch: (b, now) => {
    const p = press, before = p && LEAVES_READINGS.has(p.do) ? madeFrom() : "", a = s.batch(b, now);
    press = null;
    if (p && before && a.ok) { seen.add(p.do); if (madeFrom() !== before) changed.push(p.tap); }
    return a;
  } };
  expect(play(watched, DAY, (p) => { press = p; }).flatMap((x) => x.wrong)).toEqual([]);
  expect(changed).toEqual([]);
  expect([...LEAVES_READINGS].filter((x) => !seen.has(x as Press["do"]))).toEqual([]);
});

test("a printer that is not ready is asked for again after a minute, though no verdict empties the answer any more; a ready one stands as long as any", () => {
  let now = 0;
  const a = new Answers(() => now), keep = (key: string, state: string): void => a.keep(key, "", { is: "ok", data: { files: [], printers: [{ name: "bench", state }] } }, a.mark(""), "others");
  keep("off", "away"); keep("at work", "busy"); keep("on", "ready");
  now = PRINTER_FOR_MS;
  expect(["off", "at work", "on"].map((k) => a.get(k) !== null)).toEqual([true, true, true]);
  now = PRINTER_FOR_MS + 1;
  expect(["off", "at work", "on"].map((k) => a.get(k) !== null)).toEqual([false, false, true]);
  now = FOR_MS + 1;
  expect(a.get("on")).toBeNull();
});
