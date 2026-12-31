/**
 * Order homework-6 Point 12: when the list of written objects is not known (`null`), that reading is not told; the next one is.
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

test("Point 12: when written objects are unknown (null), overtaken reading is not told; the next reading is", async () => {
  let recState = { kind: "", rev: "r0" };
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
        const snap = { ...recState };
        if (n >= 2 && n <= 4) {
          started[n]?.();
          await new Promise<void>((r) => { gates[n] = r; });
        }
        return [
          { part: "record", student: VEGA, key: REC_KEY, revision: snap.rev, about: "", label: TODAY, state: "draft", kind: snap.kind, day: TODAY, n: 1, text: "", early: 0, copied: 0, was: "" },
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

  // Overtake all 3 attempts with unknown written objects (`wrote()` with no list -> null).
  recState = { kind: "N", rev: "r1" };
  const s2 = waitStart(2), s3 = waitStart(3), s4 = waitStart(4);
  const p = boards.refresh(false);
  await s2;
  boards.wrote();
  recState = { kind: "Y", rev: "r2" };
  gates[2]!();

  await s3;
  boards.wrote();
  recState = { kind: "N", rev: "r3" };
  gates[3]!();

  await s4;
  boards.wrote();
  recState = { kind: "Y", rev: "r4" };
  gates[4]!();

  await p;
  // The third overtaken reading with `dirty === null` MUST NOT have been told.
  expect(batches).toHaveLength(0);

  // The next reading (no concurrent write) IS told with the fresh state r4.
  await boards.refresh(false);
  events.close();
  await readLoop;

  expect(batches).toHaveLength(1);
  expect(batches[0]!.map((r) => `${r.part}:${r.kind}:${r.revision}`)).toEqual(["record:Y:r4"]);
});
