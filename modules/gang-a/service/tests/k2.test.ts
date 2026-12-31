/** Order K2 over the service: an answer to an item is kept nowhere (R61, R81). The job that shows answers is not built, so one stands in its place here. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { z } from "zod";
import { TODAY } from "../../contract/invented/class.ts";
import { gather, Readings, type Sources } from "../../contract/job/gather.ts";
import { job, type Call, type JobKind } from "../../contract/job/kind.ts";
import { show, text } from "../../contract/job/parts.ts";
import { JOBS } from "../../contract/job/registry.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { jobAsk } from "../../contract/messages/api.ts";
import type { Outcome } from "../../contract/ops/table.ts";
import { Jobs, type OpAnswers } from "../jobs.ts";
import { memory, until } from "./house.ts";

const answers = job<Record<string, never>, { answers?: unknown }, Record<string, never>, Record<string, never>>({
  id: "marks", input: z.strictObject({}), facts: z.object({ answers: z.unknown() }), edits: z.strictObject({}),
  reads: () => [{ name: "answers", from: "op", call: { op: "item.answers", input: { items: ["1"] } } }],
  derive: () => ({ subject: "class:one", thing: "", day: TODAY, recipient: "", content: {}, base: "", stops: [], decisions: [], sittings: [] }),
  effects: [], view: (_d, size) => show(size, "marks", [text("answers", "3")], []), press: () => ({ do: "mark_read", what: "photo", key: "k", sees: [] }),
  fixtures: {} as never,
});

test("R61 R81 each draft asks for the answers anew: the service keeps none, and tells the page to drop them", async () => {
  const all = JOBS as JobKind[], at = all.findIndex((j) => j.id === "marks"), was = all[at]!, calls: Call[] = [], behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  const ops: OpAnswers = { ask: (c): Promise<Outcome> => { calls.push(c); return Promise.resolve({ is: "ok", data: { answers: [] } }); }, others: () => Promise.resolve({}) };
  all[at] = answers;
  try {
    const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k2"), "views") }), ask = jobAsk.parse({ input: {}, edits: {}, size: "pc" });
    const one = await jobs.view("marks", ask), two = await jobs.view("marks", ask);
    expect([one?.code, one?.screen_only, two?.screen_only, calls.length]).toEqual([undefined, true, true, 2]);
  } finally { all[at] = was; behind.end(); sweep(); }
});

/** The stand-in with a second reading, and a press that is kept for its digest. */
const two: JobKind = {
  ...answers, facts: z.object({ answers: z.unknown(), him: z.unknown() }),
  reads: () => [{ name: "answers", from: "op", call: { op: "item.answers", input: { items: ["1"] } } }, { name: "him", from: "op", call: { op: "read.student", input: { student: "1" } } }],
  press: () => ({ do: "request_effect", kind: "print", subject: "class:one", thing: "t", day: TODAY, recipient: "bench", papers: [], content: {}, base: "", sheets_total: 0, sees: [] }),
};

test("R61 R81 with a second reading not there yet, no answer is kept: not by the reading, and not with the view of the press", async () => {
  const all = JOBS as JobKind[], at = all.findIndex((j) => j.id === "marks"), was = all[at]!, behind = memory(() => new Date(`${TODAY}T09:00:00Z`)), second = Promise.withResolvers<void>();
  const ops: OpAnswers = { ask: async (c): Promise<Outcome> => { if (c.op === "read.student") await second.promise; return { is: "ok", data: c.op === "item.answers" ? { answers: ["7"] } : {} }; }, others: () => Promise.resolve({}) };
  all[at] = two;
  try {
    let ready = false;
    const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k1b"), "views"), ready: () => { ready = true; } }), ask = jobAsk.parse({ input: {}, edits: {}, size: "pc" });
    expect((await jobs.view("marks", ask))?.code).toBe("reading");
    second.resolve();
    await until("it is there", () => ready);
    const v = (await jobs.view("marks", ask))!, kept = jobs.views.find({ ...v.press, device: "pc" } as never)!;
    expect([v.code, Object.keys(kept.facts as object)]).toEqual([undefined, ["him"]]);
    // The draft behind his press asks for the answers once more, since nothing of them was kept.
    expect((await jobs.draft({ ...v.press, device: "pc" } as never))?.digest).toBe(v.digest);
  } finally { all[at] = was; behind.end(); sweep(); }
});

test("R61 a reading that nobody took does not stay with its answers", async () => {
  const calls: string[] = [], behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  const s: Sources = { ask: (c) => { calls.push(c.op); return Promise.resolve({ is: "ok", data: {} }); }, writeFile: () => {}, object: () => null, fn: () => [] };
  let done = 0;
  const readings = new Readings({ ready: () => { done++; }, now: Date.now, dir: () => "/invented" });
  await readings.ask(two as unknown as JobKind, {}, {}, s);
  await until("it is read", () => done === 1);
  expect((await readings.ask(two as unknown as JobKind, {}, {}, s)).is).toBe("reading");
  await until("it is read again", () => done === 2);
  expect(calls.filter((c) => c === "item.answers")).toHaveLength(2);
  expect((await gather(two as unknown as JobKind, {}, {}, "/invented", s)).is).toBe("facts");
  behind.end();
});
