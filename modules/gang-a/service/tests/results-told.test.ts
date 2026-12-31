/** Readings told from asking to outcome (contract R94), with a held runner, its own clock and a scratch file. */
import { afterAll, afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUPILS } from "../../contract/invented/class.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import type { Board } from "../../contract/messages/api.ts";
import type { ResultsAnswer, ResultsAsk } from "../../runner/ask.ts";
import { Results } from "../results.ts";
import { memory, until } from "./house.ts";

type Row = Board["results"][number];
interface Held { q: ResultsAsk; resolve: (a: ResultsAnswer | null) => void; reject: (e: Error) => void }
interface Rig {
  r: Results; file: string; calls: Held[]; writes: string[]; told: Board["results"][]; reads: [string, boolean][];
  setNow: (ms: number) => void; advance: (ms: number) => void;
  reopen: (ask?: Results["p"]["ask"] | null) => { r: Results; calls: Held[]; writes: string[]; told: Board["results"][]; reads: [string, boolean][] };
  close: () => void;
}

const { vega, rigel, mira } = PUPILS, MINUTE = 60_000;
const stamp = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const at = (hhmm: string): number => Date.parse(`2027-01-11T${hhmm}:00Z`);
const rowOf = (rows: readonly Row[], student: string): Row | undefined => rows.find((r) => r.student === student);
const waitCall = async (calls: readonly Held[], i: number): Promise<Held> => { await until(`call ${i}`, () => calls.length > i); return calls[i]!; };
const open: Rig[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });
afterAll(sweep);

function make(start = at("07:52")): Rig {
  let now = start;
  const dir = scratch("results-told"), file = join(dir, "results.json"), behind = memory(() => new Date(now));
  const stops: (() => void)[] = [];
  const openOne = (ask?: Results["p"]["ask"] | null): { r: Results; calls: Held[]; writes: string[]; told: Board["results"][]; reads: [string, boolean][] } => {
    const calls: Held[] = [], writes: string[] = [], told: Board["results"][] = [], reads: [string, boolean][] = [];
    const heldAsk: Results["p"]["ask"] = ask === null ? undefined : ask ?? ((q) => new Promise<ResultsAnswer | null>((resolve, reject) => { calls.push({ q, resolve, reject }); }));
    let r!: Results;
    r = new Results({
      store: behind.store, now: () => now, ask: heldAsk, file,
      write: (path, text) => { writes.push(text); writeFileSync(path, text); },
      changed: () => { told.push(structuredClone(r.rows)); },
      read: (student, more) => { reads.push([student, more]); told.push(structuredClone(r.rows)); },
    });
    stops.push(() => r.stop());
    return { r, calls, writes, told, reads };
  };
  const first = openOne();
  const rig: Rig = {
    ...first, file,
    setNow: (ms) => { now = ms; },
    advance: (ms) => { now += ms; },
    reopen: (ask) => openOne(ask),
    close: () => { for (const stop of stops) stop(); behind.end(); },
  };
  open.push(rig);
  return rig;
}

test("R94 (a) a press on a pupil never read goes asked (by press), begun, then at, ended and fresh_results with one write per change", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", asked: stamp(at("07:52")), by: "press" });
  expect("fresh" in rowOf(h.r.rows, vega.key)!).toBe(false);
  expect([h.writes.length, h.told.length]).toEqual([1, 1]);

  h.setNow(Date.parse("2027-01-11T07:52:10Z"));
  const c = await waitCall(h.calls, 0);
  expect(c.q.fresh).toBe(true);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", begun: "2027-01-11T07:52:10Z", by: "press" });
  expect([h.writes.length, h.told.length]).toEqual([2, 2]);

  h.setNow(Date.parse("2027-01-11T07:52:40Z"));
  c.resolve({ at: "2027-01-11T07:52:40Z", differs: [], kept: 2, tests: 1 });
  await until("reading ended", () => rowOf(h.r.rows, vega.key)?.ended !== undefined);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "2027-01-11T07:52:40Z", ended: "2027-01-11T07:52:40Z", fresh_results: 1 });
  expect([h.writes.length, h.told.length, h.reads]).toEqual([3, 3, [[vega.key, true]]]);
});

test("R94 (b) opened at 7:52 and pressed at 7:53 while being read: begun 7:52 and again 7:53, then a second reading with no again", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true });
  const c1 = await waitCall(h.calls, 0);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", begun: stamp(at("07:52")), by: "open" });

  h.setNow(at("07:53"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", begun: stamp(at("07:52")), by: "open", again: stamp(at("07:53")) });
  const writesAfterAgain = h.writes.length;

  h.setNow(Date.parse("2027-01-11T07:53:30Z"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  expect(rowOf(h.r.rows, vega.key)?.again).toBe(stamp(at("07:53")));
  expect(h.writes.length).toBe(writesAfterAgain);

  h.setNow(at("07:54"));
  c1.resolve({ at: stamp(at("07:54")), differs: [], kept: 0, tests: 0 });
  const c2 = await waitCall(h.calls, 1);
  expect(c2.q.fresh).toBe(true);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:54")), begun: stamp(at("07:54")), by: "press", ended: stamp(at("07:54")), fresh_results: 0 });

  h.setNow(at("07:55"));
  c2.resolve({ at: stamp(at("07:55")), differs: [], kept: 1, tests: 1 });
  await until("second ended", () => rowOf(h.r.rows, vega.key)?.ended === stamp(at("07:55")));
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:55")), ended: stamp(at("07:55")), fresh_results: 1 });
  expect(h.calls).toHaveLength(2);
});

test("R94 (c) nothing new gives fresh_results 0, one new test gives 1, and an opening within five minutes asks and says nothing", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 0, tests: 0 });
  await until("first ended", () => rowOf(h.r.rows, vega.key)?.fresh_results === 0);
  const writesAfter = h.writes.length, toldAfter = h.told.length;

  h.setNow(at("07:55"));
  h.r.want([vega.key], { first: true });
  expect([h.calls.length, h.writes.length, h.told.length]).toEqual([1, writesAfter, toldAfter]);

  h.setNow(at("08:02"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 1)).resolve({ at: stamp(at("08:02")), differs: [], kept: 3, tests: 1 });
  await until("second ended", () => rowOf(h.r.rows, vega.key)?.fresh_results === 1);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:02")), ended: stamp(at("08:02")), fresh_results: 1 });
});

test("R94 (d) a refusal or throw ends with code and ended, keeps previous at, and omits fresh_results", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 1, tests: 2 });
  await until("seed read", () => rowOf(h.r.rows, vega.key)?.at === stamp(at("07:52")));

  h.setNow(at("08:00"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 1)).resolve({ at: stamp(at("08:00")), code: "lms_refused", differs: [], kept: 0, tests: 0 });
  await until("refused", () => rowOf(h.r.rows, vega.key)?.code === "lms_refused");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:52")), code: "lms_refused", ended: stamp(at("08:00")) });

  h.setNow(at("08:05"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 2)).reject(new Error("boom"));
  await until("failed", () => rowOf(h.r.rows, vega.key)?.code === "read_failed");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:52")), code: "read_failed", ended: stamp(at("08:05")) });
});

test("R94 (e) after restart, in-flight and waiting pupils are all told as asked with pressed ones first, and forget keeps what is wanted", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key]);
  const stale = await waitCall(h.calls, 0);
  h.setNow(Date.parse("2027-01-11T07:52:10Z"));
  h.r.want([rigel.key]);
  h.setNow(Date.parse("2027-01-11T07:52:20Z"));
  h.r.want([mira.key], { fresh: true, press: true });
  h.r.stop();
  const saved = readFileSync(h.file, "utf8");

  const h2 = h.reopen();
  expect(h2.r.rows).toEqual([
    { student: vega.key, at: "", asked: "2027-01-11T07:52:00Z", by: "open" },
    { student: rigel.key, at: "", asked: "2027-01-11T07:52:10Z", by: "open" },
    { student: mira.key, at: "", asked: "2027-01-11T07:52:20Z", by: "press" },
  ]);
  // Resolving the stopped instance's call must not overwrite the file.
  stale.resolve({ at: stamp(at("07:59")), differs: [], kept: 0, tests: 0 });
  expect(saved).toContain(mira.key);
  h2.r.forget();
  expect(h2.r.rows.every((r) => r.at === "" && r.asked !== undefined)).toBe(true);

  for (const [i, who] of [mira, vega, rigel].entries()) {
    const c = await waitCall(h2.calls, i);
    expect(c.q.student).toBe(who.key);
    if (who === mira) expect(c.q.fresh).toBe(true);
    c.resolve({ at: stamp(at("08:00")), differs: [], kept: 0, tests: 0 });
  }
  await until("all done", () => h2.r.rows.every((r) => r.asked === undefined && r.begun === undefined));
  expect(h2.calls.map((c) => c.q.student)).toEqual([mira.key, vega.key, rigel.key]);
});

test("R94 (f) while one pupil is read, the other says asked, and pressing a waiting pupil changes only by", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key, rigel.key]);
  const c1 = await waitCall(h.calls, 0);
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", begun: stamp(at("07:52")), by: "open" });
  expect(rowOf(h.r.rows, rigel.key)).toEqual({ student: rigel.key, at: "", asked: stamp(at("07:52")), by: "open" });

  h.setNow(Date.parse("2027-01-11T07:52:30Z"));
  h.r.want([rigel.key], { first: true, fresh: true, press: true });
  expect(rowOf(h.r.rows, rigel.key)).toEqual({ student: rigel.key, at: "", asked: stamp(at("07:52")), by: "press" });
  const writesAfterPress = h.writes.length;
  h.r.want([rigel.key], { first: true, fresh: true, press: true });
  expect(h.writes.length).toBe(writesAfterPress);

  c1.resolve({ at: stamp(at("07:53")), differs: [], kept: 0, tests: 0 });
  const c2 = await waitCall(h.calls, 1);
  expect(c2.q.fresh).toBe(true);
  c2.resolve({ at: stamp(at("07:53")), differs: [], kept: 0, tests: 0 });
  await until("both done", () => h.r.rows.every((r) => r.asked === undefined && r.begun === undefined));
});

test("R94 (g) when the runner is not there, no begun is left standing even on repeated failures", async () => {
  const h = make(at("07:52"));
  const absent = h.reopen(() => Promise.resolve(null));
  absent.r.want([vega.key], { first: true, fresh: true, press: true });
  await until("first absent", () => rowOf(absent.r.rows, vega.key)?.ended === stamp(at("07:52")));
  expect(rowOf(absent.r.rows, vega.key)).toEqual({ student: vega.key, at: "", code: "not_known_yet", ended: stamp(at("07:52")) });

  h.setNow(at("07:53"));
  absent.r.want([vega.key], { first: true, fresh: true, press: true });
  await until("second absent", () => rowOf(absent.r.rows, vega.key)?.ended === stamp(at("07:53")));
  expect(rowOf(absent.r.rows, vega.key)).toEqual({ student: vega.key, at: "", code: "not_known_yet", ended: stamp(at("07:53")) });

  const none = h.reopen(null);
  h.setNow(at("07:54"));
  none.r.want([rigel.key], { first: true, fresh: true, press: true });
  await until("no runner", () => rowOf(none.r.rows, rigel.key)?.ended === stamp(at("07:54")));
  expect(rowOf(none.r.rows, rigel.key)).toEqual({ student: rigel.key, at: "", code: "not_known_yet", ended: stamp(at("07:54")) });
});

test("R94 (h) an older results.json without R94 fields is read as before without rewriting or asking", async () => {
  const h = make(at("07:03"));
  const legacy: Board["results"] = [
    { student: vega.key, at: stamp(at("07:00")) },
    { student: rigel.key, at: "", code: "not_known_yet", differs: [{ sitting: "lms:1", label: "Test 1", numbers: [2] }] },
  ];
  writeFileSync(h.file, JSON.stringify(legacy));
  const h2 = h.reopen();
  expect(h2.r.rows).toEqual(legacy);
  expect([h2.writes.length, h2.calls.length]).toEqual([0, 0]);
  h2.r.want([vega.key]);
  expect([h2.writes.length, h2.calls.length]).toEqual([0, 0]);
});

test("R94 (i) a reading answered by the copy with 0 new tests tells copy without fresh_results, and keeps copy across restart and while reading again", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 0, tests: 0, copy: true });
  await until("copy ended", () => rowOf(h.r.rows, vega.key)?.ended === stamp(at("07:52")));
  const wantRow = { student: vega.key, at: stamp(at("07:52")), ended: stamp(at("07:52")), copy: true };
  expect(rowOf(h.r.rows, vega.key)).toEqual(wantRow);
  expect("fresh_results" in rowOf(h.r.rows, vega.key)!).toBe(false);
  expect(JSON.parse(readFileSync(h.file, "utf8"))).toEqual([wantRow]);

  const h2 = h.reopen();
  expect(rowOf(h2.r.rows, vega.key)).toEqual(wantRow);
  h2.r.want([vega.key], { first: true, fresh: true, press: true });
  expect(rowOf(h2.r.rows, vega.key)).toEqual({ ...wantRow, asked: stamp(at("07:52")), by: "press" });
  await waitCall(h2.calls, 0);
  expect(rowOf(h2.r.rows, vega.key)).toEqual({ ...wantRow, begun: stamp(at("07:52")), by: "press" });
});

test("R94 (j) a reading answered by the copy with new tests tells fresh_results beside copy; a later live reading clears copy", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 2, tests: 1, copy: true });
  await until("copy with test", () => rowOf(h.r.rows, vega.key)?.ended === stamp(at("07:52")));
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:52")), ended: stamp(at("07:52")), fresh_results: 1, copy: true });
  expect(h.reads).toEqual([[vega.key, true]]);

  h.setNow(at("08:00"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 1)).resolve({ at: stamp(at("08:00")), differs: [], kept: 0, tests: 0 });
  await until("live ended", () => rowOf(h.r.rows, vega.key)?.ended === stamp(at("08:00")));
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:00")), ended: stamp(at("08:00")), fresh_results: 0 });
  expect("copy" in rowOf(h.r.rows, vega.key)!).toBe(false);
});

test("R94 (k) a failed reading keeps the copy and part marks of the reading that at names, takes none of its own, and forget drops them", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 0, tests: 0, copy: true });
  await until("seed copy", () => rowOf(h.r.rows, vega.key)?.copy === true);

  h.setNow(at("08:00"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 1)).resolve({ at: stamp(at("08:00")), code: "lms_refused", differs: [], kept: 0, tests: 0, copy: true });
  await until("refused", () => rowOf(h.r.rows, vega.key)?.code === "lms_refused");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("07:52")), code: "lms_refused", ended: stamp(at("08:00")), copy: true });

  h.setNow(at("08:05"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 2)).resolve({ at: stamp(at("08:05")), differs: [], kept: 0, tests: 0 });
  await until("whole", () => rowOf(h.r.rows, vega.key)?.at === stamp(at("08:05")));
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:05")), ended: stamp(at("08:05")), fresh_results: 0 });

  h.setNow(at("08:06"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 3)).resolve({ at: stamp(at("08:06")), code: "lms_refused", differs: [], kept: 0, tests: 0, copy: true, part: true });
  await until("refused after whole", () => rowOf(h.r.rows, vega.key)?.code === "lms_refused");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:05")), code: "lms_refused", ended: stamp(at("08:06")) });

  h.setNow(at("08:10"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 4)).resolve({ at: stamp(at("08:10")), differs: [], kept: 0, tests: 0, copy: true, part: true });
  await until("copy again", () => rowOf(h.r.rows, vega.key)?.copy === true);

  h.setNow(at("08:11"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 5)).resolve(null);
  await until("runner away", () => rowOf(h.r.rows, vega.key)?.code === "not_known_yet");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:10")), code: "not_known_yet", ended: stamp(at("08:11")), copy: true, part: true });
  h.r.forget();
  expect(rowOf(h.r.rows, vega.key)).toBeUndefined();
});

test("R94 a press that failed with a retryable code is retried as fresh and by press across restart; a whole reading clears both and a non-retryable code keeps neither", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve(null);
  await until("runner away", () => rowOf(h.r.rows, vega.key)?.code === "not_known_yet");
  expect(rowOf(h.r.rows, vega.key)).toEqual({ student: vega.key, at: "", code: "not_known_yet", ended: stamp(at("07:52")) });
  expect(JSON.parse(readFileSync(h.file, "utf8"))).toMatchObject([{ student: vega.key, code: "not_known_yet", fresh: true, press: true }]);
  h.r.stop();

  const h2 = h.reopen();
  h2.r.again();
  const c2 = await waitCall(h2.calls, 0);
  expect([c2.q.fresh, rowOf(h2.r.rows, vega.key)?.by]).toEqual([true, "press"]);
  h.setNow(at("08:00"));
  c2.resolve({ at: stamp(at("08:00")), differs: [], kept: 0, tests: 0 });
  await until("whole read", () => rowOf(h2.r.rows, vega.key)?.ended === stamp(at("08:00")));
  const done = (JSON.parse(readFileSync(h.file, "utf8")) as Record<string, unknown>[])[0]!;
  expect(["fresh" in done, "press" in done]).toEqual([false, false]);

  h.setNow(at("08:10"));
  h2.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h2.calls, 1)).resolve({ at: stamp(at("08:10")), code: "too_many_at_once", differs: [], kept: 0, tests: 0 });
  await until("non-retryable", () => rowOf(h2.r.rows, vega.key)?.code === "too_many_at_once");
  const capped = (JSON.parse(readFileSync(h.file, "utf8")) as Record<string, unknown>[])[0]!;
  expect(["fresh" in capped, "press" in capped]).toEqual([false, false]);
  h2.r.again();
  expect(h2.calls).toHaveLength(2);
});

test("R94 a pending row with empty at writes code into the file so the older release reads on opening, while the page sees no code and reload drops it", async () => {
  const olderReadsOnOpen = (r: Row | undefined, now: number): boolean => !r || r.code !== undefined || now - Date.parse(r.at) >= 5 * MINUTE;
  const h = make(at("07:52"));
  const fileRow = (): Row | undefined => rowOf(JSON.parse(readFileSync(h.file, "utf8")) as Row[], vega.key);
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  expect(rowOf(h.r.rows, vega.key)?.code).toBeUndefined();
  expect(olderReadsOnOpen(fileRow(), at("07:52"))).toBe(true);
  expect(fileRow()?.code).toBe("not_known_yet");

  await waitCall(h.calls, 0);
  expect(rowOf(h.r.rows, vega.key)?.code).toBeUndefined();
  expect(olderReadsOnOpen(fileRow(), at("07:52"))).toBe(true);
  expect(fileRow()?.code).toBe("not_known_yet");
  h.r.stop();

  const h2 = h.reopen();
  expect(rowOf(h2.r.rows, vega.key)).toMatchObject({ student: vega.key, at: "", asked: stamp(at("07:52")), by: "press" });
  expect(rowOf(h2.r.rows, vega.key)?.code).toBeUndefined();
  h2.r.forget();
  expect(rowOf(h2.r.rows, vega.key)?.code).toBeUndefined();
  expect(olderReadsOnOpen(fileRow(), at("07:52"))).toBe(true);
});

test("R94 (l) a reading that lacks a part tells it without fresh_results 0, keeps it across a restart, and a whole one clears it", async () => {
  const h = make(at("07:52"));
  h.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h.calls, 0)).resolve({ at: stamp(at("07:52")), differs: [], kept: 0, tests: 0, part: true });
  await until("part ended", () => rowOf(h.r.rows, vega.key)?.ended === stamp(at("07:52")));
  const wantRow = { student: vega.key, at: stamp(at("07:52")), ended: stamp(at("07:52")), part: true };
  expect(rowOf(h.r.rows, vega.key)).toEqual(wantRow);
  const h2 = h.reopen();
  expect(rowOf(h2.r.rows, vega.key)).toEqual(wantRow);
  h.setNow(at("08:00"));
  h2.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h2.calls, 0)).resolve({ at: stamp(at("08:00")), differs: [], kept: 1, tests: 2, part: true });
  await until("two new", () => rowOf(h2.r.rows, vega.key)?.ended === stamp(at("08:00")));
  expect(rowOf(h2.r.rows, vega.key)).toMatchObject({ fresh_results: 2, part: true });
  h.setNow(at("08:10"));
  h2.r.want([vega.key], { first: true, fresh: true, press: true });
  (await waitCall(h2.calls, 1)).resolve({ at: stamp(at("08:10")), differs: [], kept: 0, tests: 0 });
  await until("whole", () => rowOf(h2.r.rows, vega.key)?.ended === stamp(at("08:10")));
  expect(rowOf(h2.r.rows, vega.key)).toEqual({ student: vega.key, at: stamp(at("08:10")), ended: stamp(at("08:10")), fresh_results: 0 });
});
