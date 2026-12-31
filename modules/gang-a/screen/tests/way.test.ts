import { expect, test } from "bun:test";
import { SIZES } from "../../contract/device/made-up.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import { contrast, inkOn, PASTELS, pupilColours } from "../colour.ts";
import { inventedBoard } from "../invented/make.ts";
import { layoutOf, SMALLEST_KEY } from "../layout.ts";
import { pupilsOf, rowsById, stopOf, unitsOf, weeksUp, type Pupil } from "../model.ts";
import { crowded, lengthened } from "../transport/invented.ts";
import { fit, labelWidth, type Cell, type Room } from "../way.ts";

const board = inventedBoard(), books = new Map(Object.entries(board.books));
const pupils = (rows = board.rows[1], part: 1 | 2 = 1): Pupil[] => pupilsOf({ day: board.day, part }, rowsById(rows), books, new Map(), { other: "Other" });
const room = (width: number, open: string, more = true): Room => ({ width, key: 48, gap: 6, text: 18, open, more });
const counted = (cells: Cell[]): number => cells.reduce((n, c) => n + (c.is === "open" ? c.sections.reduce((m, s) => m + s.items.filter((i) => i.open).length + s.more, 0) + (c.rest?.count ?? 0) : c.is === "unit" ? c.unit.count : c.count), 0);

test("L1 no open item is lost, however narrow the way is", () => {
  for (const rows of [board.rows[1], board.rows[2], crowded(board).rows[1], crowded(board, 700).rows[1]]) for (const p of pupils(rows)) for (const width of [150, 312, 560, 900, 1040, 1700]) for (const more of [true, false])
    for (const open of ["", p.today]) expect({ p: p.name, width, n: counted(fit(p, room(width, open, more))) }).toEqual({ p: p.name, width, n: p.count });
});

test("L2 today's unit is unfolded, so an item of it is one press away; with room the other open units are too", () => {
  const mira = pupils().find((p) => p.name.startsWith("Mira"))!;
  const shown = (w: number): number[] => fit(mira, room(w, mira.today)).flatMap((c) => (c.is === "open" ? c.sections.flatMap((s) => s.items.map((i) => i.number)) : []));
  expect(shown(1040)).toEqual([4, 9, 1, 5]);
  expect(shown(420)).toEqual([1, 5]);
});

test("L9 in a long book far units lie together before an item of today gives way, and two items never become one and a count", () => {
  const long = new Map(Object.entries(lengthened(board).books)), all = pupilsOf({ day: board.day, part: 1 }, rowsById(board.rows[1]), long, new Map(), { other: "Other" });
  const mira = all.find((p) => p.name.startsWith("Mira"))!, items = (w: number): number[] => fit(mira, { ...room(w, mira.today), key: 88 }).flatMap((c) => (c.is === "open" && c.unit.today ? c.sections.flatMap((s) => s.items.map((i) => i.number)) : []));
  expect(mira.units.length).toBe(17);
  for (const w of [640, 760, 860, 1040]) expect(items(w)).toEqual([1, 5]);
  const old = fit(mira, { ...room(1500, mira.today), key: 88 }).find((c) => c.is === "open" && !c.unit.today);
  expect(old?.is === "open" && old.sections.map((s) => s.items.map((i) => i.number))).toEqual([[4, 9]]);
  for (const p of all) for (const w of [312, 560, 900]) expect(counted(fit(p, room(w, p.today)))).toBe(p.count);
});

test("L10 units with nothing open lie together before one with open work gives up its own place", () => {
  const long = new Map(Object.entries(lengthened(board).books)), all = pupilsOf({ day: board.day, part: 1 }, rowsById(board.rows[1]), long, new Map(), { other: "Other" });
  for (const p of all) for (const width of [560, 700, 860]) {
    const cells = fit(p, { ...room(width, p.today, false), key: 60 }), hidden = cells.filter((c) => c.is === "run" && c.open).length, level = cells.filter((c) => c.is === "run" && !c.open).length;
    // Before and behind the open unit one heap of level units each is all that may stand beside a heap with open work in it.
    expect({ p: p.name, width, ok: hidden === 0 || level <= 2 }).toEqual({ p: p.name, width, ok: true });
  }
});

test("L11 a unit with many full sections stays in its lane: what has no room is counted, the oldest section keeps its name", () => {
  const rows = [...board.rows[1]], mira = PUPILS.mira.key, item = rows.find((r) => r.part === "item" && r.student === mira)!, section = rows.find((r) => r.part === "section" && r.student === mira)!, parent = "ZZ01|12";
  const units = [...(board.books["ZZ01"] ?? [])];
  for (let s = 3; s <= 9; s++) {
    const key = `${parent}|${s}`;
    units.push({ key, parent, level: "section", title: `A long name ${s}`, printed_no: String(s), position: 100 + s, page: 0, paper_no: "" });
    rows.push({ ...section, key: `${mira}|${key}`, about: key, kind: parent, label: `A long name ${s}`, state: "open", day: `2026-12-${10 + s}` });
    for (let n = 1; n <= 6; n++) rows.push({ ...item, key: `lms:7${s}|${n}`, about: key, n, label: String(n), state: "open", day: `2026-12-${10 + s}` });
  }
  const p = pupilsOf({ day: board.day, part: 1 }, rowsById(rows), new Map([["ZZ01", units]]), new Map(), { other: "Other" }).find((x) => x.key === mira)!;
  for (const width of [420, 560, 760, 1040]) {
    const r = { ...room(width, p.today), key: 88 }, cells = fit(p, r), today = cells.find((c) => c.is === "open" && c.unit.today)!;
    if (today.is !== "open") throw new Error("today is not unfolded");
    const wide = today.sections.reduce((n, s) => n + labelWidth(s.section, r) + 17 + (s.items.length + (s.more ? 1 : 0)) * (r.key + r.gap), 0) + (today.rest ? r.key + 17 : 0);
    expect({ width, fits: wide <= width || today.sections.length === 1, counted: counted(cells), rest: (today.rest?.sections ?? 0) > 0 }).toEqual({ width, fits: true, counted: p.count, rest: true });
  }
});

test("L3 the height is the age: one notch a week, at most eight, assumed half-way, settled level", () => {
  expect([weeksUp(true, 0, "open"), weeksUp(true, 21, "open"), weeksUp(true, 400, "open"), weeksUp(true, 400, "assumed"), weeksUp(false, 400, "done")]).toEqual([0.8, 3.8, 8, 4, 0]);
});

test("L4 the ball lies at the first plate that stands up, and nowhere when the way is level", () => {
  expect(pupils().map((p) => [p.name.slice(0, 4), stopOf(p)])).toEqual([["Mira", { unit: "ZZ01|11", section: "ZZ01|11|2" }], ["Rige", { unit: "ZZ01|12", section: "ZZ01|12|1" }], ["Vega", { unit: "ZZ01|11", section: "ZZ01|11|1" }]]);
  expect(stopOf({ ...pupils()[0]!, units: [] })).toBeNull();
});

test("L5 work of a unit the book does not know is still on the board", () => {
  const rows = [...board.rows[1], { ...board.rows[1].find((r) => r.part === "item")!, key: "lms:9|1", about: "ZZ09|1", n: 1 }, { ...board.rows[1].find((r) => r.part === "item")!, key: "lms:8|1", about: "", n: 2 }];
  const vega = pupils(rows).find((p) => p.name.startsWith("Vega"))!;
  expect([vega.count, vega.units.at(-1)!.title, vega.units.at(-1)!.count]).toEqual([3, "Other", 2]);
});

test("L6 the layout asks for width, height and fold, never for a device", () => {
  const mode = (width: number, height: number, fold: "flat" | "half" | "unknown" = "unknown", n = 6): string => layoutOf({ width, height, fold }, { text_px: 18, parts_scale: 1, pupils: n }).mode;
  expect([mode(1280, 800), mode(1920, 1080), mode(360, 760), mode(360, 760, "half"), mode(360, 880, "flat"), mode(374, 360), mode(430, 932), mode(512, 641), mode(900, 420)]).toEqual(["bench", "bench", "one", "half", "one", "glance", "one", "one", "one"]);
  for (const s of Object.values(SIZES)) for (const text_px of [11, 12, 18, 28]) for (const parts_scale of [0.7, 1, 1.6]) {
    const l = layoutOf(s, { text_px, parts_scale, pupils: 6 });
    expect({ s, ok: l.key >= SMALLEST_KEY && l.bigKey >= SMALLEST_KEY && l.text === text_px }).toEqual({ s, ok: true });
  }
});

test("L7 every colour he may choose has an ink that reads on it, and no two pupils of a part share one", () => {
  for (const c of [...PASTELS, "#ffc61a", "#808080", "#0000ff", "#ff0000", "#777777"]) expect({ c, ok: contrast(inkOn(c), c) >= 4.5 }).toEqual({ c, ok: true });
  expect(new Set(pupilColours(["a", "b", "c", "d", "e", "f"], { b: PASTELS[0] }).values()).size).toBe(6);
});

test("L8 a number that the book uses again does not name the second unit", () => {
  const unit = (key: string, parent: string, level: "large" | "small", printed_no: string, position: number) => ({ key, parent, level, title: key, printed_no, position, page: 0, paper_no: "" });
  const made = unitsOf([unit("A", "", "large", "1", 1), unit("A1", "A", "small", "1", 2), unit("A2", "A", "small", "2", 3), unit("B", "", "large", "1", 4), unit("B1", "B", "small", "1", 5)]);
  expect(made.map((m) => [m.unit.key, m.no, m.alone])).toEqual([["A1", "1.1", true], ["A2", "1.2", true], ["B1", "1.1", false]]);
});
