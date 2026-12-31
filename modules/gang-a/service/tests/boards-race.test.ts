/**
 * Point 11: a reading of the board that a press overtook is not told to the pages; it is made again.
 * Test: "Not here", then "Here", on a store whose reading is slower than the presses.
 */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey } from "../../contract/keys.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { Boards } from "../boards.ts";
import { Events } from "../events.ts";
import type { Store } from "../store.ts";

const VEGA = PUPILS.vega.key;
const REC_KEY = recordKey(VEGA, TODAY);

test("Point 11: Not here then Here on a store whose reading is slower than the presses never broadcasts stale Not here", async () => {
  let state: { kind: string; text: string; rev: string } = { kind: "", text: "", rev: "r0" };
  let readStartedResolve!: () => void;
  const readStarted = new Promise<void>((r) => { readStartedResolve = r; });
  let releaseFirstRead!: () => void;
  const firstReadGate = new Promise<void>((r) => { releaseFirstRead = r; });
  let rowReads = 0;

  const store: Store = {
    get: () => Promise.resolve(null),
    was: () => Promise.resolve(null),
    any: () => Promise.resolve(true),
    naming: () => Promise.resolve([]),
    batch: () => Promise.reject(new Error("unused")),
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
    fn: async (name) => {
      if (name === "sql_lesson_part") return [{ student: VEGA, part: 1 }];
      if (name === "sql_board") {
        const n = ++rowReads;
        const snapshot = { ...state };
        if (n === 2) {
          // First refresh (reading "Not here") stalls until "Here" is kept.
          readStartedResolve();
          await firstReadGate;
        }
        const row: BoardRow = {
          part: "record", student: VEGA, key: REC_KEY, revision: snapshot.rev,
          about: "", label: TODAY, state: "draft", kind: snapshot.kind, day: TODAY, n: 1,
          text: snapshot.text, early: 0, copied: 0, was: "",
        };
        return [row];
      }
      return [];
    },
  };

  const events = new Events(1);
  const told: { kind: string; rev: string }[] = [];
  const stream = events.open({ day: TODAY, part: 1 }, "t-1", []);
  const reader = stream.getReader();
  const dec = new TextDecoder();
  const readLoop = (async () => {
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (const chunk of buf.split("\n\n").slice(0, -1)) {
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        const e = JSON.parse(line.slice(6)) as { is: string; put?: BoardRow[] };
        if (e.is === "rows") for (const r of e.put ?? []) if (r.part === "record" && r.key === REC_KEY) told.push({ kind: r.kind, rev: r.revision });
      }
      buf = buf.split("\n\n").at(-1) ?? "";
    }
  })();

  const boards = new Boards(store, events, () => new Date("2027-01-11T09:30:00Z"));
  // Initial load has empty attendance (r0).
  await boards.get({ day: TODAY, part: 1 });
  expect(boards.held({ day: TODAY, part: 1 })?.rows[0]?.kind).toBe("");

  // "Not here" is written (r1), and a slow refresh starts reading it (stalls before returning).
  state = { kind: "N", text: "ill", rev: "r1" };
  const refreshPromise = boards.refresh(false);
  await readStarted;

  // Meanwhile "Here" is kept on the store (writes r2 with kind "Y").
  state = { kind: "Y", text: "", rev: "r2" };
  boards.wrote();

  // Now the slow reading finishes; it must NOT tell stale "N" (r1), and must re-read "Y" (r2).
  releaseFirstRead();
  await refreshPromise;
  events.close();
  await readLoop;

  expect(rowReads).toBeGreaterThanOrEqual(3);
  expect(told).toEqual([{ kind: "Y", rev: "r2" }]);
  expect(boards.held({ day: TODAY, part: 1 })?.rows[0]).toMatchObject({ kind: "Y", revision: "r2" });
});

test("Point 5 (hw5): after two overtaken readings, the third is told without rows written since it began; those come with the next", async () => {
  const HW_KEY = "h-pt5";
  let recState = { kind: "", text: "", rev: "r0" };
  let hwState = { state: "given", rev: "h0" };
  let readCount = 0;
  const gates: (() => void)[] = [];
  const started: (() => void)[] = [];
  const waitStart = (i: number) => new Promise<void>((r) => { started[i] = r; });

  const store: Store = {
    get: () => Promise.resolve(null),
    was: () => Promise.resolve(null),
    any: () => Promise.resolve(true),
    naming: () => Promise.resolve([]),
    batch: () => Promise.reject(new Error("unused")),
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
    fn: async (name) => {
      if (name === "sql_lesson_part") return [{ student: VEGA, part: 1 }];
      if (name === "sql_board") {
        const n = ++readCount;
        const snapRec = { ...recState };
        const snapHw = { ...hwState };
        if (n >= 2 && n <= 4) {
          started[n]?.();
          await new Promise<void>((r) => { gates[n] = r; });
        }
        return [
          { part: "record", student: VEGA, key: REC_KEY, revision: snapRec.rev, about: "", label: TODAY, state: "draft", kind: snapRec.kind, day: TODAY, n: 1, text: snapRec.text, early: 0, copied: 0, was: "" },
          { part: "homework", student: VEGA, key: HW_KEY, revision: snapHw.rev, about: "", label: "HW", state: snapHw.state, kind: "", day: TODAY, n: 1, text: "", early: 0, copied: 0, was: "" },
        ] satisfies BoardRow[];
      }
      return [];
    },
  };

  const events = new Events(1);
  const batches: BoardRow[][] = [];
  const stream = events.open({ day: TODAY, part: 1 }, "t-1", []);
  const reader = stream.getReader();
  const dec = new TextDecoder();
  const readLoop = (async () => {
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (const chunk of buf.split("\n\n").slice(0, -1)) {
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        const e = JSON.parse(line.slice(6)) as { is: string; put?: BoardRow[] };
        if (e.is === "rows" && e.put?.length) batches.push(e.put);
      }
      buf = buf.split("\n\n").at(-1) ?? "";
    }
  })();

  const boards = new Boards(store, events, () => new Date("2027-01-11T09:30:00Z"));
  await boards.get({ day: TODAY, part: 1 });

  // Clean record change arrives before read 2; hw will keep getting written during reads 2, 3, 4.
  recState = { kind: "Y", text: "", rev: "r1" };
  hwState = { state: "checked", rev: "h1" };
  const s2 = waitStart(2), s3 = waitStart(3), s4 = waitStart(4);
  const p = boards.refresh(false);
  await s2;
  (boards.wrote as (objs?: readonly string[]) => void)([`homework:${HW_KEY}`]);
  hwState = { state: "checked", rev: "h2" };
  gates[2]!();

  await s3;
  (boards.wrote as (objs?: readonly string[]) => void)([`homework:${HW_KEY}`]);
  hwState = { state: "checked", rev: "h3" };
  gates[3]!();

  await s4;
  (boards.wrote as (objs?: readonly string[]) => void)([`homework:${HW_KEY}`]);
  hwState = { state: "checked", rev: "h4" };
  gates[4]!();

  await p;
  // Next reading picks up the dirty homework row.
  await boards.refresh(false);
  events.close();
  await readLoop;

  expect(batches).toHaveLength(2);
  // Third overtaken reading told record (r1) WITHOUT dirty homework.
  expect(batches[0]!.map((r) => `${r.part}:${r.revision}`)).toEqual(["record:r1"]);
  // Next reading told homework (h4).
  expect(batches[1]!.map((r) => `${r.part}:${r.revision}`)).toEqual(["homework:h4"]);
});
