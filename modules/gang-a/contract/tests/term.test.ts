/** Q88 (contract R66) on the store in memory: the term of `invented/term.ts`. `schema/try/rules.ts --term` walks the same on the real engine. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { hanging, walk } from "../invented/term.ts";
import { PRESS_NAMES } from "../messages/press.ts";
import { V7_PATH } from "../schema/build.ts";
import { MemoryStore } from "../store/memory.ts";

const empty = (): MemoryStore => new MemoryStore(JSON.parse(readFileSync(V7_PATH, "utf8")));

test("Q88 every press of a term finds its object on a store that holds one teacher and nothing else (R66)", () => {
  const t = walk(empty());
  expect(PRESS_NAMES.filter((n) => !t.pressed.has(n))).toEqual([]);
  expect(t.wrong).toEqual([]);
});

test("Q88 at the end of the term nothing hangs that no press could end (R59, R66)", () => {
  expect(hanging(walk(empty()).store)).toEqual([]);
});
