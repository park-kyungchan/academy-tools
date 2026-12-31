/** One pupil's board: from the left the others, the sections as plates, the marbles of the chosen one; and in place of the case what else is known of the pupil. */
import { type Child, FLAGS, GAP, h, heap, lift, nameFits, type Node0, phoneRise, PLATE, PRESS, type RoomSizes, sheet, word } from "../kit.ts";
import { absent, BEFORE, beforeOf, type Desk, hasBefore, left, type Pupil, readingLine, remindSlip, results, slips } from "./door.ts";
import { calls, callsOf, isHidden } from "./calls.ts";
import { doubtsTold } from "./doubts.ts";
import { fitting, liftOf, liftsOf, type Lift } from "./lifts.ts";
import type { Machine } from "./machines.ts";
import { channel, earlyLift, lineOf, plateWords, restLift, sectionLift, SLIM, who } from "./shaft.ts";
import { tray } from "./tray.ts";

const RACK = 186;
/** On the phone: the line that says how much is open, and the two lines under a plate. */
const STATE_AND_FOOT = 96, STATE = 30;
/** The reading of the results shares the line of the state and is a key, so the line is so much higher; and so much of its width stays for the state, which may take two lines beside it. */
const READS = 14, STATE_WIDE = 98;
/** What the shaft of one pupil has left when one marble lies on a plate, below the line of the state. */
const leftOf = (z: RoomSizes, high: number): number => high - z.channel - PLATE - STATE_AND_FOOT - PRESS - GAP;
/** So much the bench gives of its height (at most `spare`), so that the key of the reading stands on a low phone too, and the flags with it where that is enough for both. */
export function benchGives(desk: Desk, p: Pupil, z: RoomSizes, high: number, machines: readonly Machine[], spare: number): number {
  const left = leftOf(z, high), both = READS + FLAGS;
  return Math.max(0, Math.min(spare, (callsOf(desk, p, machines).length > 0 && left + spare >= both ? both : READS) - left));
}
/** The line with the key comes before what calls for the pupil: where there is no room for both, the colours under the name tell that. */
const callsHere = (all: Child, left: number): { flags: Child; state: boolean; reads: number; less: number } => { const reads = left >= READS ? READS : 0, flags = all && left - reads >= FLAGS ? all : null; return { flags, state: left >= 0, reads, less: left < 0 ? -STATE : reads + (flags ? FLAGS : 0) }; };
/** The one whose marbles lie in the tray: where he is, else what he taught today, else the oldest. */
const chosenOf = (desk: Desk, p: Pupil, all: readonly Lift[]): Lift | undefined => {
  const held = desk.held(), of = (key: string | undefined): Lift | undefined => (key ? all.find((l) => l.section.key === key) : undefined);
  return of(held?.pupil.key === p.key ? held.section.key : undefined) ?? of(desk.at.section) ?? (desk.at.unit && desk.at.unit !== BEFORE ? all.find((l) => l.unit.key === desk.at.unit) : undefined) ?? all.find((l) => l.unit.today) ?? [...all].sort((a, b) => b.days - a.days)[0];
};
const liftsAt = (desk: Desk, p: Pupil): Lift[] => (desk.at.unit === BEFORE && hasBefore(p) ? beforeOf(p).flatMap((u) => u.sections.map((s) => liftOf(u, s))) : liftsOf(p, desk.at.section));
const allBefore = (desk: Desk, p: Pupil, ring: number): Child => { const id = `${BEFORE}:${p.key}`; return lift({ id: `all:${id}`, object: id, said: `${desk.word("before_you")}: ${desk.word("open_n", { n: p.before })}`, press: () => desk.take(id), held: desk.hand === id, weeks: 0, ring, class: "early" }, heap(id, { metal: p.before }, 40), plateWords(desk.word("before_you"), desk.word("all_n", { n: p.before }), 0), ""); };

/** On the PC: the board of all becomes the board of one. */
export function pupilBoard(desk: Desk, p: Pupil, colour: string, ink: string, z: RoomSizes, width: number, high: number, machines: readonly Machine[]): Child {
  const inner = width - RACK - 34, all = liftsAt(desk, p), then = desk.at.unit === BEFORE, chosen = chosenOf(desk, p, all), trayWide = Math.round(Math.max(390, inner * 0.54)), free = inner - trayWide - 14, first = then ? allBefore(desk, p, 6) : earlyLift(desk, p, SLIM, 6), room = Math.max(1, Math.floor((free + GAP * 2) / (SLIM + 10 + GAP * 2)) - (first ? 1 : 0)), at = windowOf(p, all, room, chosen), n = at.shown.length + Number(at.rest.length > 0) + (first ? 1 : 0), w = Math.min(150, Math.floor((free - (n - 1) * GAP * 2) / Math.max(1, n))), body = high - z.channel - 24;
  return [h("nav", { key: "rack", class: "r-rack", css: { width: `${RACK}px` }, "aria-label": desk.word("pupils") }, desk.pupils().map((x) => word(`pupil:${x.key}`, () => desk.goPupil(x.key), { class: isHidden(desk, x) ? "hidden" : "", pressed: x.key === p.key }, h("i", { class: "r-dot", css: { "--c": `var(--c-${x.key})` } }), h("strong", { css: { "--em": nameFits(x.name, RACK - 84, desk.settings.text_px, 1.12, 1) } }, x.name), h("b", null, x.count || "")))),
    h("section", { key: `one:${p.key}`, class: isHidden(desk, p) ? "r-shaft r-one hidden" : "r-shaft r-one", "data-b": "shaft", "data-id": `shaft:${p.key}`, "data-c": colour, css: { "--c": colour, "--on": ink }, "aria-label": p.name },
      h("div", { key: "open", class: "r-open" }, h("div", { key: "left", class: "r-left", css: { width: `${free}px` } }, who(desk, p, free, () => desk.goPupil(p.key)), calls(desk, p, machines), h("div", { key: "lifts", class: "r-lifts", css: { "--w": `${w}px` } }, first, at.shown.map((x) => sectionLift(desk, p, x, w, Math.min(z.ring, 11), { opens: true, chosen: x === chosen, ...(then ? { unit: BEFORE } : {}) })), restLift(desk, p, at.rest, w, Math.min(z.ring, 11), () => { at.on(); desk.changed(); }))),
        chosen && tray(desk, p, chosen, trayWide, body)), channel(desk, p, colour, inner))];
}
const from = new Map<string, number>();
/** Of many sections those that he has turned to; the plate for the others turns on. The chosen one is always among them. */
function windowOf(p: Pupil, all: readonly Lift[], room: number, chosen: Lift | undefined): { shown: Lift[]; rest: Lift[]; on: () => void } {
  if (all.length <= room) return { shown: [...all], rest: [], on: () => {} };
  const some = Math.max(1, room - 1), k = from.get(p.key);
  if (k === undefined) { const f = fitting(all, room); if (chosen && !f.shown.includes(chosen)) f.shown.splice(0, 1, chosen); return { shown: all.filter((l) => f.shown.includes(l)), rest: all.filter((l) => !f.shown.includes(l)), on: () => { from.set(p.key, 0); } }; }
  const shown = all.slice(k, k + some); return { shown, rest: all.filter((l) => !shown.includes(l)), on: () => { if (k + some >= all.length) from.delete(p.key); else from.set(p.key, k + some); } };
}
/** On the wall beside: what else is known of the pupil, on one sheet. Above the reading stands only what is as high for every pupil: what may be long comes below it, or it would push what came of his press out of sight. */
export function pupilNotes(desk: Desk, p: Pupil): Node0 {
  const collected = p.rest.filter((r) => r.part !== "reminder" && r.part !== "book" && !desk.faces.some((f) => f.waits(r, desk.board?.day ?? "")));
  return sheet(`notes:${p.key}`, { class: "r-notes" }, h("h2", null, p.name), h("p", null, p.toCome ? desk.word("to_come") : p.book), h("div", { class: "bench-keys" }, absent(desk, p), remindSlip(desk, p)), results(desk, p),
    doubtsTold(desk, p).map((t) => h("p", { class: "r-doubt" }, t)), slips(desk, p),
    collected.length > 0 && h("ul", { "aria-label": desk.word("collected") }, collected.map((r) => h("li", { key: r.key }, h("b", null, desk.word(r.part)), ` ${r.part === "photo" ? desk.word(r.kind) : r.label}`))), left(desk, p));
}
/** On the phone: the plates of one pupil, or the marbles of the section he opened. */
export function pupilPhone(desk: Desk, p: Pupil, colour: string, ink: string, z: RoomSizes, high: number, machines: readonly Machine[]): Node0 {
  const { flags, state, reads, less } = callsHere(calls(desk, p, machines), leftOf(z, high)), inner = z.shaft - 16, all = liftsAt(desk, p), then = desk.at.unit === BEFORE, open = desk.at.section ? all.find((l) => l.section.key === desk.at.section) : undefined, first = then ? allBefore(desk, p, 5) : earlyLift(desk, p, SLIM, 5), room = Math.max(1, Math.floor((inner + GAP) / (SLIM + GAP)) - (first ? 1 : 0)), at = windowOf(p, all, room, undefined), n = at.shown.length + Number(at.rest.length > 0) + (first ? 1 : 0), w = Math.min(180, Math.floor((inner - (n - 1) * GAP) / Math.max(1, n))), { rows, ring } = phoneRise(high - z.channel - PLATE - STATE_AND_FOOT - less);
  return h("section", { key: `one:${p.key}`, class: isHidden(desk, p) ? "r-shaft r-one hidden" : "r-shaft r-one", "data-b": "shaft", "data-id": `shaft:${p.key}`, "data-c": colour, css: { "--c": colour, "--on": ink, height: `${high}px` }, "aria-label": p.name },
    state && h("div", { key: "state", class: "r-state" }, h("p", null, lineOf(desk, p, reads ? STATE_WIDE : inner)), reads > 0 && readingLine(desk, p.key, inner - STATE_WIDE - 10)), flags,
    open ? tray(desk, p, open, inner, high - z.channel - 48 - less) : h("div", { key: "lifts", class: "r-lifts", css: { "--w": `${w}px` } }, first, at.shown.map((x) => sectionLift(desk, p, x, w, ring, then ? { opens: true, unit: BEFORE } : { rows })), restLift(desk, p, at.rest, w, ring, () => { at.on(); desk.changed(); })),
    channel(desk, p, colour, inner));
}
