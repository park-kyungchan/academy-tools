/**
 * A list of reads has five seconds in the engine; what stands behind that in it comes back as `refused / read_list_timeout`, though each
 * of them would be answered (rehearsal of 2026-12-27: 12 presses on the daily record got HTTP 500). It was not asked, so it is asked again.
 */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OntStore, StoreAway, StoreRefused, type StoreRead } from "../store.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** An engine that answers the first `perList` reads of each list, and every single one. `sql_no` is refused, `gone` is not there. */
function engine(perList: number, single = ""): { store: OntStore; lists: () => number[]; singles: () => number } {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-list-tail-")); dirs.push(dir);
  const log = join(dir, "log"), ont = join(dir, "ont"); writeFileSync(log, "");
  writeFileSync(ont, `#!${process.execPath}
const { appendFileSync } = require("node:fs"), args = process.argv.slice(2), ask = JSON.parse(await Bun.stdin.text());
const object = (key) => key === "gone" ? { status: "refused", code: "unavailable" } : { status: "ok", result: { objects: [{ head: "r-" + key, observations: [{ revision: "r-" + key, fields: { n: { kind: "value", value: key } } }] }] } };
const fn = (name) => name === "sql_no" ? { status: "refused", code: "parameter_invalid" } : name === "sql_slow" ? { status: "refused", code: "function_timeout", timeout_ms: 2000 } : { answer: [{ name }] };
const put = (x) => { console.log(JSON.stringify(x)); process.exit(x.status === "refused" ? 2 : 0); };
if (args.includes("describe")) put({ status: "ok", result: { object_types: [{ name: "student" }] } });
if (args.includes("read")) {
  appendFileSync(${JSON.stringify(log)}, "list " + ask.reads.length + "\\n");
  put({ status: "ok", answers: ask.reads.map((r, i) => { const answer = i >= ${perList} ? { status: "refused", code: "read_list_timeout", timeout_ms: 5000 } : r.op === "get" ? object(r.request.id.native_key) : fn(r.name); return { exit: answer.status === "refused" ? 2 : 0, answer }; }) });
}
appendFileSync(${JSON.stringify(log)}, "single\\n");
${single}
put(args.includes("get") ? object(ask.id.native_key) : fn(args.at(-1)));
`);
  chmodSync(ont, 0o700);
  const lines = (): string[] => readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { store: new OntStore({ ont, dir }), lists: () => lines().filter((l) => l.startsWith("list")).map((l) => Number(l.slice(5))), singles: () => lines().filter((l) => l === "single").length };
}
const READS: StoreRead[] = [
  { op: "fn", name: "sql_a", parameters: {} }, { op: "get", type: "student", key: "k1" }, { op: "fn", name: "sql_no", parameters: {} },
  { op: "get", type: "student", key: "gone" }, { op: "fn", name: "sql_b", parameters: {} },
];
const told = (l: readonly { ok: boolean }[]): unknown[] => l.map((x) => ("value" in x ? x.value : (x as unknown as { error: unknown }).error instanceof StoreRefused ? "no" : "away"));
const WHOLE = [[{ name: "sql_a" }], { key: "k1", revision: "r-k1", props: { n: "k1" } }, "no", null, [{ name: "sql_b" }]];

for (const press of [true, false]) test(`a job (${press ? "his press" : "the board"}): the tail is asked again until all of it is answered; a real "no" and an absence stay what they are`, async () => {
  const whole = engine(32); expect(told(await whole.store.read(READS, press))).toEqual(WHOLE); expect([whole.lists(), whole.singles()]).toEqual([[5], 0]);
  const two = engine(2); expect(told(await two.store.read(READS, press))).toEqual(WHOLE); expect([two.lists(), two.singles()]).toEqual([[5, 3], 1]);
  const none = engine(0); expect(told(await none.store.read(READS, press))).toEqual(WHOLE); expect([none.lists(), none.singles()]).toEqual([[5], 5]);
});

test("the objects of a press: the same", async () => {
  const ids = ["k1", "k2", "gone", "k3", "k4"].map((key) => ({ type: "student", key })), keys = ["k1", "k2", undefined, "k3", "k4"];
  for (const [perList, lists, singles] of [[32, [5], 0], [2, [5, 3, 1], 0], [0, [5], 5]] as const) {
    const e = engine(perList);
    expect((await e.store.gets(ids)).map((o) => o?.key)).toEqual(keys as string[]);
    expect([e.lists(), e.singles()]).toEqual([[...lists], singles]);
  }
});

test("a list that brings nothing and a store that dies with the first two: it is away, and nobody waits for the rest", async () => {
  const e = engine(0, 'process.kill(process.pid, "SIGKILL"); await new Promise(() => {});');
  const said = await e.store.read(READS, true).catch((x: unknown) => x);
  expect(said).toBeInstanceOf(StoreAway);
  expect([(said as StoreAway).code, e.singles()]).toEqual(["killed_or_timed_out", 2]);
});

test("a function that runs out of its time in the middle of a list: that one is away, no 'no'; what the list did not come to behind it is asked again", async () => {
  const reads: StoreRead[] = [{ op: "fn", name: "sql_a", parameters: {} }, { op: "fn", name: "sql_slow", parameters: {} }, { op: "get", type: "student", key: "k1" }, { op: "fn", name: "sql_b", parameters: {} }];
  const e = engine(2), said = await e.store.read(reads, true);
  expect(told(said)).toEqual([[{ name: "sql_a" }], "away", { key: "k1", revision: "r-k1", props: { n: "k1" } }, [{ name: "sql_b" }]]);
  expect(e.lists()).toEqual([4, 2]);
  const slow = (said[1] as unknown as { error: StoreAway }).error;
  expect([slow.code, slow.nothingHappened]).toEqual(["function_timeout", false]);
  const single = await e.store.fn("sql_slow", {}).catch((x: unknown) => x);
  expect(single).toBeInstanceOf(StoreAway);
});
