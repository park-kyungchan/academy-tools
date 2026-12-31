/**
 * The way of one book in the width there is: which plates stand alone, which lie together as a run, and which unit is
 * open so far that its items can be pressed. Pure: numbers in, cells out. No open work is ever left out; what has no
 * room of its own is counted on a plate that leads to it.
 */
import { sectionDays, wayOf, type Item, type Pupil, type Section, type Unit } from "./model.ts";

export interface Shown { section: Section; items: Item[]; more: number }
export type Cell =
  | { is: "run"; units: Unit[]; count: number; days: number; open: boolean }
  | { is: "unit"; unit: Unit; titled: boolean }
  | { is: "open"; unit: Unit; sections: Shown[]; /** Sections that have no room, as one plate that leads to the unit: how many answers are open in them, and how old the oldest is. */ rest?: { sections: number; count: number; days: number } };
export interface Room { width: number; key: number; gap: number; text: number; /** The unit that is unfolded; "" for none. */ open: string; /** Whether others may unfold when there is room. */ more: boolean }

/** Letters are about this wide; a little too much is better than a word cut off. */
const words = (s: string, text: number): number => [...s].reduce((n, c) => n + (c > "\u1100" ? 0.95 : 0.56), 0) * text;
export const labelWidth = (s: Section, r: Room): number => Math.max(r.key * 1.25, Math.min(Math.max(190, r.key * 2.1), words(s.title, Math.min(1.25 * r.text, Math.max(r.text, r.key * 0.2))) + 24 + (s.known && !s.open ? r.text * 1.6 : 0)));
const UNIT_PAD = 0;

export function fit(p: Pupil, r: Room): Cell[] {
  const unitWidth = (u: Unit, titled: boolean): number => (titled ? Math.max(r.key * 1.4, Math.min(240, words(`${u.no} ${u.title}`, r.text) + 14)) : r.key);
  const openWidth = (c: { sections: Shown[]; rest?: unknown }): number => (c.rest ? r.key + 17 : 0) + c.sections.reduce((n, s) => n + labelWidth(s.section, r) + 17 + (s.items.length + (s.more ? 1 : 0)) * (r.key + r.gap), UNIT_PAD);
  const width = (c: Cell): number => (c.is === "run" ? r.key * 1.15 : c.is === "unit" ? unitWidth(c.unit, c.titled) : openWidth(c)) + 15;
  const total = (cells: readonly Cell[]): number => cells.reduce((n, c) => n + width(c), 0);
  const unfold = (u: Unit): Cell => ({ is: "open", unit: u, sections: u.sections.map((section) => ({ section, items: [...section.items], more: 0 })) });
  const run = (units: Unit[]): Cell => ({ is: "run", units, count: units.reduce((n, u) => n + u.count, 0), days: Math.max(0, ...units.map((u) => u.days)), open: units.some((u) => u.open) });

  let cells: Cell[] = [];
  for (const u of wayOf(p)) {
    const last = cells.at(-1);
    if (r.open !== "" && u.key === r.open) cells.push(unfold(u));
    else if (u.open || u.today) cells.push({ is: "unit", unit: u, titled: false });
    else if (last?.is === "run" && last.units.at(-1)!.large === u.large) last.units.push(u);
    else cells.push(run([u]));
  }

  const at = cells.findIndex((c) => c.is === "open"), it = cells[at];
  if (total(cells) > r.width && it?.is === "open" && it.sections.length > 1) {
    // Sections with nothing open are only names; they go first.
    const left = it.sections.filter((s) => s.section.open || s.items.some((i) => i.open));
    it.sections = left.length ? left : it.sections.slice(0, 1);
  }
  // Neighbours far from the open unit lie together: first those with nothing open, then the outermost.
  while (total(cells) > r.width && cells.length > 2) {
    const mid = cells.findIndex((c) => c.is === "open"), units = (c: Cell): Unit[] => (c.is === "run" ? c.units : [c.unit]);
    const pairs = cells.slice(1).map((_, i) => i).filter((i) => i !== mid && i + 1 !== mid);
    if (!pairs.length) break;
    const some = (i: number): number => Number([cells[i]!, cells[i + 1]!].some((c) => units(c).some((u) => u.open)));
    const i = pairs.sort((a, b) => some(a) - some(b) || Math.abs(b - mid) - Math.abs(a - mid))[0]!;
    cells.splice(i, 2, run([...units(cells[i]!), ...units(cells[i + 1]!)]));
  }
  // His items give way last, and only where at least two make room for the one plate that counts them.
  while (total(cells) > r.width && it?.is === "open") {
    const full = it.sections.filter((s) => s.items.length > 2).sort((a, b) => b.items.length - a.items.length)[0];
    if (!full) break;
    // The youngest gives way; the oldest is what he looks for.
    const youngest = full.items.reduce((a, b) => (Number(b.open) - Number(a.open) || b.days - a.days) >= 0 ? a : b);
    full.items.splice(full.items.indexOf(youngest), 1); full.more++;
    if (full.more === 1 && full.items.length > 1) { const y = full.items.reduce((a, b) => (b.days <= a.days ? b : a)); full.items.splice(full.items.indexOf(y), 1); full.more++; }
  }

  // A unit with many sections has no room even so. Then the answers of a section are one count, and at last the section itself goes
  // with others onto one plate: the youngest first, and the oldest stays with its name.
  const age = (s: Shown): number => sectionDays(s.section), youngest = (l: readonly Shown[]): Shown | undefined => l.reduce<Shown | undefined>((a, b) => (!a || age(b) <= age(a) ? b : a), undefined);
  while (total(cells) > r.width && it?.is === "open") {
    const s = youngest(it.sections.filter((x) => x.items.length + (x.more ? 1 : 0) > 1));
    if (!s) break;
    s.more += s.items.length; s.items = [];
  }
  while (total(cells) > r.width && it?.is === "open" && it.sections.length > 1) {
    const s = youngest(it.sections)!, rest = it.rest ?? { sections: 0, count: 0, days: 0 };
    it.sections.splice(it.sections.indexOf(s), 1);
    it.rest = { sections: rest.sections + 1, count: rest.count + s.section.items.filter((i) => i.open).length, days: Math.max(rest.days, age(s)) };
  }

  const tryWith = (next: Cell[]): boolean => { if (total(next) > r.width) return false; cells = next; return true; };
  const byAge = (): Unit[] => cells.flatMap((c) => (c.is === "unit" ? [c.unit] : [])).sort((a, b) => b.days - a.days);
  // Whole if there is room; else only its sections with something open, for those are why he looks.
  const short = (u: Unit): Cell => { const c = unfold(u); return c.is === "open" ? { ...c, sections: c.sections.filter((s) => s.section.open || s.items.some((i) => i.open)) } : c; };
  // A run comes apart where there is room, those with something open first: they are why he looks.
  const loosen = (which: (c: Cell) => boolean): void => {
    for (let i = 0; i < cells.length; i++) if (cells[i]!.is === "run" && which(cells[i]!)) tryWith(cells.flatMap((c, j): Cell[] => (j === i && c.is === "run" ? c.units.map((unit) => ({ is: "unit", unit, titled: false })) : [c])));
  };
  loosen((c) => c.is === "run" && c.open);
  if (r.more) for (const u of byAge()) if (u.open) for (const way of [unfold, short]) if (tryWith(cells.map((c) => (c.is === "unit" && c.unit === u ? way(u) : c)))) break;
  for (const u of byAge()) tryWith(cells.map((c) => (c.is === "unit" && c.unit === u ? { ...c, titled: true } : c)));
  loosen(() => true);
  for (const u of byAge()) tryWith(cells.map((c) => (c.is === "unit" && c.unit === u ? { ...c, titled: true } : c)));
  return cells;
}
