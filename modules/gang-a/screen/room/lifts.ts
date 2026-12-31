/** From a pupil's book to the plates that stand in the shaft: one for each section with open work, in the order of the book. Pure. */
import type { Tone } from "../kit.ts";
import { type Desk, type Held, type Item, type Pupil, type Section, sectionDays, type Unit, wayOf, weeksUp } from "./door.ts";

export interface Lift { unit: Unit; section: Section; open: Item[]; days: number; weeks: number; tones: Partial<Record<Tone, number>> }
export const toneOf = (i: Held): Tone => (!i.open ? "ok" : i.state === "ungraded" ? "written" : i.state === "assumed" ? "typer" : i.is === "item" && i.early ? "metal" : "bad");
export const tonesOf = (items: readonly Item[]): Partial<Record<Tone, number>> => { const t: Partial<Record<Tone, number>> = {}; for (const i of items) { const k = toneOf(i); t[k] = (t[k] ?? 0) + 1; } return t; };
export function liftOf(unit: Unit, section: Section): Lift {
  const open = section.items.filter((i) => i.open), days = sectionDays(section);
  return { unit, section, open, days, weeks: weeksUp(open.length > 0 || section.open, days, open.length ? "open" : section.state), tones: tonesOf(open) };
}
/** Sections with open work; `also` keeps the one he is at, though all of it has come home. */
export const liftsOf = (p: Pupil, also = ""): Lift[] => wayOf(p).flatMap((u) => u.sections.filter((s) => s.open || s.key === also || s.items.some((i) => i.open)).map((s) => liftOf(u, s)));
/** What fits, the oldest first, still in the order of the book; and what the others hold together. */
export function fitting(all: readonly Lift[], room: number): { shown: Lift[]; rest: Lift[] } {
  if (all.length <= room) return { shown: [...all], rest: [] };
  const oldest = new Set([...all].sort((a, b) => b.days - a.days || b.open.length - a.open.length).slice(0, Math.max(0, room - 1)));
  return { shown: all.filter((l) => oldest.has(l)), rest: all.filter((l) => !oldest.has(l)) };
}
export const sumOf = (all: readonly Lift[]): Partial<Record<Tone, number>> => tonesOf(all.flatMap((l) => l.open));
/** What he settled today: at the gate while it is being kept, then in the glass. */
export function homeOf(p: Pupil): { gate: Item[]; glass: Item[] } {
  const mine = p.units.flatMap((u) => u.sections.flatMap((s) => [...s.items, ...s.before])).filter((i) => i.own && !i.open);
  return { gate: mine.filter((i) => i.own!.how === "waiting"), glass: mine.filter((i) => i.own!.how === "kept") };
}
export const ageOf = (desk: Desk, days: number): string => { const w = Math.floor(days / 7); return w === 0 ? desk.word(days === 0 ? "today" : "room.new") : w === 1 ? desk.word("room.week_1") : desk.word("room.weeks_n", { n: w }); };
export const asksOf = (x: Held): "?" | "!" | "" => (x.own?.how === "question" ? "?" : x.own?.how === "refused" ? "!" : "");
