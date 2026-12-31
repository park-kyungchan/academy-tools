/** When the room gives way to a slow computer, and what does not count as slow. */
import { expect, test } from "bun:test";
import { JERKS_MS, LATE_MS, Speed } from "../kit/speed.ts";

const run = (s: Speed, n: number, ms: number, sure = true): boolean[] => Array.from({ length: n }, () => s.heard(ms, sure));
test("a page that was busy or out of sight says nothing about the graphics: the 3D stays however long it took", () => {
  const s = new Speed(); run(s, 50, 1200, false);
  expect([s.is, s.light]).toEqual(["moves", false]);
});
test("a jerk now and then changes nothing, and a quick picture between them begins the count anew", () => {
  const s = new Speed(); for (let i = 0; i < 30; i++) { run(s, 3, 60); run(s, 1, 9); }
  expect(s.is).toBe("moves");
});
test("slow pictures one after the other: first coarser, then nothing moves, and the bodies stay as long as one picture a press is in time", () => {
  const s = new Speed();
  expect(run(s, 5, JERKS_MS + 5)).toEqual([false, false, false, false, true]);
  expect(s.is).toBe("still"); run(s, 100, LATE_MS - 5); expect(s.is).toBe("still");
});
test("a computer that cannot do even that gets the drawn room, and it is told once", () => {
  const s = new Speed(); run(s, 5, 300);
  expect(run(s, 5, 300).filter(Boolean).length).toBe(1); expect(s.is).toBe("gone"); expect(s.heard(300, true)).toBe(false);
});
