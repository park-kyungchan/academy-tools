/** R93 beside the batched reads (K53): a read that may fail costs its own fact and no record, and one object that leads to the next is fetched in lists. */
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { storeRef as ref } from "../../contract/keys.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { jobAsk, type JobAnswer } from "../../contract/messages/api.ts";
import { Jobs, type OpAnswers } from "../jobs.ts";
import { StoreAway, type Store, type StoreRead, type StoreReadAnswer } from "../store.ts";
import { memory } from "./house.ts";

afterAll(sweep);
const DAILY = { student: PUPILS.vega.key, day: TODAY }, now = (): number => Date.parse(timeAt(1));
const ops: OpAnswers = {
  async ask(c) {
    if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] } };
    if (c.op === "dailyrecord.draft") return { is: "ok", data: { composed: { progress: [] }, diff: [], suggestions: [], refusals: [], validators: { errors: 0, warnings: 0, violations: [] } } };
    if (c.op === "dailyrecord.check") return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
    return { is: "refused", code: "read_failed" };
  },
  async others() { return {}; },
};
const PAST = [{ key: "hw-a", due_on: TODAY, copied: 0 }, { key: "hw-b", due_on: TODAY, copied: 0 }];
const nameOf = (r: StoreRead): string => (r.op === "get" ? `${r.type}:${r.key}` : r.name);

/** The daily record of vega; `said` answers for the store where it has something to say, and a list that `dies` brings no answer at all. */
async function open(said: (r: StoreRead) => StoreReadAnswer | undefined, dies: (list: readonly string[]) => boolean = () => false): Promise<{ answer: JobAnswer; lists: string[][]; alone: string[] }> {
  const behind = memory(() => new Date(now())), lists: string[][] = [], alone: string[] = [];
  const one = async (r: StoreRead): Promise<StoreReadAnswer> => {
    const s = said(r);
    if (s) return s;
    try { return { ok: true, value: r.op === "get" ? await behind.store.get(r.type, r.key) : await behind.store.fn(r.name, r.parameters) }; } catch (error) { return { ok: false, error }; }
  };
  const value = async (r: StoreRead): Promise<unknown> => { alone.push(nameOf(r)); const a = await one(r); if (!a.ok) throw a.error; return a.value; };
  const store = Object.create(behind.store, {
    read: { value: async (reads: readonly StoreRead[]) => { const names = reads.map(nameOf); lists.push(names); if (dies(names)) throw new StoreAway("store_busy", false); return Promise.all(reads.map(one)); } },
    get: { value: (type: string, key: string) => value({ op: "get", type, key }) },
    fn: { value: (name: string, parameters: Record<string, unknown>) => value({ op: "fn", name, parameters }) },
  }) as Store;
  const jobs = new Jobs({ store, ops, now, dir: join(scratch("k93-list"), "views") }), answer = await jobs.view("daily_record", jobAsk.parse({ input: DAILY, edits: {}, size: "pc" }), TEACHER);
  behind.end();
  return { answer: answer!, lists, alone };
}

test("a read that may fail runs out of its time in the list: the record opens as without the fact, and nobody asks for it alone", async () => {
  const whole = await open(() => undefined);
  expect(whole.answer.code).toBeUndefined();
  for (const fn of ["sql_homework_past", "sql_days_ahead"]) {
    const x = await open((r) => (r.op === "fn" && r.name === fn ? { ok: false, error: new StoreAway("function_timeout", false) } : undefined));
    expect(x.answer.code).toBeUndefined();
    expect(x.answer.view.pages.length).toBe(whole.answer.view.pages.length);
    expect(x.lists.flat()).toContain(fn);
    expect(x.alone).not.toContain(fn);
  }
});

test("a read that may not fail still ends the record", async () => {
  await expect(open((r) => (r.op === "fn" && r.name === "sql_tests_of_day" ? { ok: false, error: new StoreAway("function_timeout", false) } : undefined))).rejects.toBeInstanceOf(StoreAway);
});

test("a list that dies whole: the record opens when all of it may fail, and ends when one of it may not", async () => {
  const past = (r: StoreRead): StoreReadAnswer | undefined => (r.op === "fn" && r.name === "sql_homework_past" ? { ok: true, value: PAST } : undefined);
  const x = await open(past, (list) => list.includes("homework:hw-a"));
  expect(x.answer.code).toBeUndefined();
  expect(x.lists).toContainEqual(["homework:hw-a", "homework:hw-b"]);
  expect(x.alone.filter((n) => n.startsWith("homework"))).toEqual([]);
  await expect(open(past, (list) => list.includes("sql_tests_of_day"))).rejects.toBeInstanceOf(StoreAway);
});

test("homework, its check and what the check corrects come in lists, two chains side by side, none alone", async () => {
  const object = (key: string, props: Record<string, unknown>): StoreReadAnswer => ({ ok: true, value: { key, revision: `r-${key}`, props } });
  const x = await open((r) => {
    if (r.op === "fn") return r.name === "sql_homework_past" ? { ok: true, value: PAST } : undefined;
    if (r.type === "homework") return object(r.key, { check: ref("homework_check", r.key === "hw-a" ? "q-a" : "q-b") });
    if (r.type === "homework_check") return object(r.key, { state: "done", tapped_at: timeAt(0), ...(r.key === "q-a" ? { corrects: ref("homework_check", "q-a0") } : {}) });
    return undefined;
  });
  expect(x.answer.code).toBeUndefined();
  const chains = x.lists.map((l) => l.filter((n) => n.startsWith("homework"))).filter((l) => l.length > 0);
  const once = [["homework:hw-a", "homework:hw-b"], ["homework_check:q-a", "homework_check:q-b"], ["homework_check:q-a0"]];
  // Twice: before the academy server is asked, and anew after its answer, because the store may have moved in between.
  expect(chains).toEqual([...once, ...once]);
  expect(x.alone.filter((n) => n.startsWith("homework"))).toEqual([]);
});
