import { expect, test } from "bun:test";
import { Motion, type Solid } from "../motion.ts";

/** A plate without a page: it keeps what was written on it. A clock and pictures by hand. */
const plate = (id: string, to: number): Solid & { at: () => number } => {
  let v = "0px";
  return { id, is: "plate", to, el: { style: { setProperty: (_: string, x: string) => { v = x; } } } as unknown as HTMLElement, at: () => parseFloat(v) };
};
function bench(): { m: Motion; picture: (ms: number) => boolean } {
  let now = 0, due: (() => void) | null = null;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = (f: () => void) => { due = f; return 1; };
  return { m: new Motion(() => now), picture: (ms) => { now += ms; const f = due; due = null; f?.(); return f !== null; } };
}

test("A1 a bench at rest draws nothing", () => {
  const { m, picture } = bench(), p = plate("a", 40);
  m.set([p], { amount: "full", jump: false, rises: true });
  let n = 0;
  while (picture(40)) n++;
  expect(p.at()).toBe(40);
  expect(n).toBeLessThan(20);
  expect([m.moving, picture(1000)]).toEqual([false, false]);
});

test("A2 the first press ends the opening; what he pushes afterwards still moves", () => {
  const { m, picture } = bench(), all = [plate("a", 40), plate("b", 20)];
  m.set(all, { amount: "full", jump: false, rises: true });
  picture(80);
  expect(all[1]!.at()).toBeLessThan(20);
  m.opened();
  expect(all.map((p) => p.at())).toEqual([40, 20]);
  const down = { ...all[0]!, to: 0 };
  m.set([down, all[1]!], { amount: "full", jump: false, rises: false });
  picture(60); m.opened();
  expect(all[0]!.at()).toBeGreaterThan(0);
});

test("A3 who wishes no movement sees each plate at its place at once", () => {
  const { m } = bench(), p = plate("a", 40);
  m.set([p], { amount: "none", jump: false, rises: true });
  expect(p.at()).toBe(40);
  m.set([{ ...p, to: 0 }], { amount: "none", jump: false, rises: false });
  expect(p.at()).toBe(0);
});
