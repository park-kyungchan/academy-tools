/** The rules of the room that need no page: each kind of job has its place, no marble is dropped, the default look stays, every colour reads. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { settings } from "../../contract/messages/api.ts";
import { FACES } from "../faces.ts";
import { asRoot, GUARDS, hardToRead, mended, PALETTES, paintOf, ROOM_PARTS } from "../kit/colours.ts";
import { heapOf } from "../kit/heap.ts";
import { DEEP, PARTS } from "../kit/parts.ts";
import { across, sizesOf } from "../kit/sizes.ts";
import { NAME } from "../kit/words.ts";
import type { Item, Section, Unit } from "../model.ts";
import type { Desk } from "../desk.ts";
import type { Face } from "../frame.ts";
import { fitting, type Lift } from "../room/lifts.ts";
import { machinesOf } from "../room/machines.ts";
import { PAGES } from "../room/pages/all.ts";
import { THINGS } from "../room/things/all.ts";
import { knows, wordOf } from "../words.ts";

test("the room opens by itself, also where his settings were kept before there was a room, and the page of today stays where he chose it", () => {
  expect(settings.parse({}).look).toBe("bench");
  expect(settings.parse({ language: "ko", text_px: 20 }).look).toBe("bench");
  expect(settings.parse({ look: "today" }).look).toBe("today");
});
test("every kind of job has one thing, in one place, and every page belongs to a kind", () => {
  const kinds = FACES.map((f) => f.kind).sort(), things = THINGS.map((t) => t.kind);
  expect([...things].sort()).toEqual(kinds);
  expect(new Set(things).size).toBe(things.length);
  for (const p of PAGES) expect(kinds).toContain(p.kind);
  for (const t of THINGS.filter((x) => x.stands === "bench")) expect(t.wide ?? 0).toBeGreaterThan(0);
});
test("a heap has one marble for each item, inside its rectangle, up to 350 and beyond", () => {
  for (const [n, w, h] of [[1, 60, 24], [58, 160, 96], [350, 160, 96], [350, 74, 96], [900, 300, 96]] as const) {
    const all = heapOf(`bad:${n - 1},written:1`, w, h);
    expect(all.length).toBe(n);
    expect(all.filter((m) => m.c === "written").length).toBe(1);
    for (const m of all) expect(Math.abs(m.x) + m.r).toBeLessThanOrEqual(w / 2 + 1);
  }
});
test("what finds no room is told together: no section is dropped, and the oldest stands alone", () => {
  const lift = (i: number, days: number): Lift => ({ unit: {} as Unit, section: { key: String(i) } as Section, open: Array.from({ length: i }, () => ({}) as Item), days, weeks: 1, tones: {} });
  const all = [3, 50, 7, 20, 1].map((d, i) => lift(i, d)), { shown, rest } = fitting(all, 3);
  expect(shown.map((l) => l.days)).toEqual([50, 20]);
  expect(shown.length + rest.length).toBe(all.length);
  expect(fitting(all, 5).rest).toEqual([]);
});
test("the shafts of six pupils lie side by side, and a marble keeps its size", () => {
  for (const n of [1, 3, 6]) { const z = sizesOf(1440, 900, 18, 1, n, 0); expect(z.shaft * n + 8 * (n - 1) + 28 + 44 + z.case).toBeLessThanOrEqual(1440); expect(z.board + z.bench + z.apron + z.head + z.line).toBeLessThanOrEqual(900); }
  expect(across(102)).toBe(2);
});
test("a machine that says something waits opens for whom it waits: the pupil, else the class, never an empty one", () => {
  const paper = { part: "paper", key: "c-1", state: "chosen" }, face = { kind: "print", of: "both", waits: (r: { part: string }) => r.part === "paper" || r.part === "effect", input: (_: unknown, row: unknown) => row ?? null } as unknown as Face;
  const whom = (of: string): string | null | undefined => {
    const pupils = ["a", "b", "c"].map((key) => ({ key, name: key, count: 0, rest: key === of ? [paper] : [] }));
    const desk = { pupils: () => pupils, at: { pupil: "" }, present: "a", faces: [face], classSubject: "class:x", board: { day: "", effects: of === "class" ? [{ kind: "print", subject: "class:x", state: "refused" }] : [], unfinished: [] }, linesOf: () => [], word: (w: string) => w } as unknown as Desk;
    const m = machinesOf(desk, () => "")[0]!; return m.whom && m.whom.key;
  };
  expect(whom("b")).toBe("b");
  expect(whom("a")).toBe("a");
  expect(whom("class")).toBeNull();
});
test("every palette names every part, reads, and can be mended when he spoils it", () => {
  for (const p of PALETTES) { expect(Object.keys(p.paint)).toEqual([...ROOM_PARTS]); for (const c of Object.values(p.paint)) expect(c).toMatch(/^#[0-9a-f]{6}$/); expect(`${p.word}: ${hardToRead(p.paint).map((g) => `${g.ink} on ${g.on}`).join()}`).toBe(`${p.word}: `); }
  const bad = paintOf(settings.parse({ room_day: { ink: "#fbfcfa", touchInk: "#ffc61a" } }), false);
  expect(hardToRead(bad).length).toBeGreaterThan(0);
  expect(hardToRead(mended(bad))).toEqual([]);
  expect(Object.keys(asRoot(bad)).length).toBeGreaterThan(GUARDS.length);
});
test("each part and palette has its word in both languages, and each body its depth", () => {
  for (const w of [...PALETTES.map((p) => p.word), ...ROOM_PARTS.map((p) => `part.${p}`)]) { expect(knows(w)).toBe(true); expect(wordOf(w, "en")).not.toBe(wordOf(w, "ko")); }
  expect(Object.keys(PARTS).filter((p) => !(p in DEEP) && p !== "box")).toEqual([]);
});
test("the name on it is Palantir Gang-A and no other", () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const screen = join(import.meta.dir, ".."), files = [...walk(join(screen, "kit")), ...walk(join(screen, "room")), join(screen, "kit.css"), join(screen, "kit.ts"), join(screen, "words.ts")];
  expect(files.filter((f) => /clack/i.test(readFileSync(f, "utf8")))).toEqual([]);
  expect(NAME).toBe("Palantir Gang-A");
});
