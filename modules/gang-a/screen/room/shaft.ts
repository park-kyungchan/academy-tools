/** A pupil's shaft: name, the plates with their marbles, and at its foot the channel through which a settled marble rolls into the glass. */
import { across, type Child, GAP, h, heap, heapSize, homeward, lift, marble, nameFits, type Node0, PRESS, type RoomSizes, shortName, word } from "../kit.ts";
import { calls, isAway, isHidden } from "./calls.ts";
import { doubtLine, doubtsTold } from "./doubts.ts";
import { BEFORE, type Desk, hasBefore, type Item, type Pupil, tagOf, told, weeksUp } from "./door.ts";
import { ageOf, asksOf, fitting, homeOf, liftsOf, sumOf, toneOf, type Lift } from "./lifts.ts";
import type { Machine } from "./machines.ts";

/** A lift is never narrower than this, or its plate could not say what it is. */
export const SLIM = 70, WIDE = 236;
/** Below this a plate with a count bears only the number of its unit; the name of the section stands under it. */
const ROWS = 2, ROOMY = 128, FULL = 8;

export const isDim = (desk: Desk, i: Item): boolean => desk.digits !== "" && !String(i.number).startsWith(desk.digits);
export const itemMarble = (desk: Desk, i: Item): Node0 =>
  marble({ id: i.object, object: i.object, no: i.label, said: told(desk, i), tone: toneOf(i), held: desk.hand === i.object, waits: i.own?.how === "waiting", asks: asksOf(i), dim: isDim(desk, i), press: () => desk.take(i.object), ...(desk.marks.has(i.object) ? { mark: desk.word(desk.marks.get(i.object)!) } : {}) });

const heapHigh = (n: number, w: number, most = 100): number => { const { r, deep } = heapSize(n, w - 8, most - 4), rows = Math.ceil(n / Math.max(1, Math.floor((w - 8) / (2 * r))) / deep + 0.4); return Math.min(most, Math.max(24, Math.round(2 * r + (rows - 1) * 1.75 * r + 2))); };
/** One plate. Few marbles bear their number and are pressed; many lie in a heap, and the plate opens the section. */
export function sectionLift(desk: Desk, p: Pupil, x: Lift, width: number, ring: number, o: { chosen?: boolean; opens?: boolean; /** Where a press leads, for work that lies apart from its unit. */ unit?: string; /** Rows of marbles there is room for. */ rows?: number; /** How high a heap may be. */ most?: number } = {}): Node0 {
  const { section: s, unit: u } = x, single = !o.opens && x.open.length <= across(width) * (o.rows ?? ROWS), n = x.open.length, take = single && s.known, on: Child = single ? x.open.map((i) => itemMarble(desk, i)) : heap(s.object, x.tones, heapHigh(n, width, o.most), width);
  return lift({ id: take ? s.object : `opens:${s.object}`, ...(take ? { object: s.object } : {}), said: [`${u.no} ${u.title}`, told(desk, s), n ? desk.word("open_n", { n }) : "", take ? "" : desk.word("room.opens")].filter(Boolean).join(", "), press: () => (take ? desk.take(s.object) : desk.goSection(p.key, o.unit ?? u.key, s.key)), held: take && desk.hand === s.object, weeks: x.weeks, ring, tone: n === 0 && s.state === "assumed" ? "typer" : n > 0 && !x.tones.bad ? (x.tones.written ? "written" : "typer") : "bad", asks: asksOf(s), waits: s.own?.how === "waiting", class: [o.chosen && "chosen", !take && "opens"].filter(Boolean).join(" ") },
    on, width < ROOMY && !single ? [h("span", { class: "k-title" }, h("small", null, u.no)), h("b", null, n)] : plateWords([u.no, width > 130 && shortName(s.title, width - 26) === s.title ? u.title : ""].filter(Boolean).join(" "), s.title, single ? 0 : n), width < ROOMY && !single ? [h("span", null, s.title), h("span", null, ageOf(desk, x.days))] : ageOf(desk, x.days));
}
/** What stands on a plate, from wide to narrow: the unit, its section, and the count where the marbles bear no numbers. A long section takes the lines of the name of its unit. */
export const plateWords = (unit: string, section: string, n: number): Child => [h("span", { class: "k-title" }, unit && h("small", null, unit), h("span", null, section)), n > 0 && h("b", null, n)];
/** Several sections that found no room: one plate for all of them, with every marble on it. */
export function restLift(desk: Desk, p: Pupil, rest: readonly Lift[], width: number, ring: number, go: () => void, more = true, most?: number): Child {
  const said = desk.word(more ? "room.rest" : "room.sections", { n: rest.length }), n = rest.reduce((m, l) => m + l.open.length, 0), days = Math.max(0, ...rest.map((l) => l.days));
  return rest.length > 0 && lift({ id: `rest:${p.key}`, said: desk.word("room.rest_long", { s: rest.length, n }), press: go, weeks: weeksUp(true, days, "open"), ring, class: "opens" }, n > 0 && heap(`rest:${p.key}`, sumOf(rest), heapHigh(n, width, most), width), width < ROOMY ? h("b", null, n) : plateWords("", said, n), width < ROOMY ? [h("span", null, said), h("span", null, ageOf(desk, days))] : ageOf(desk, days));
}
/** All of it that was open before his time, on one low plate. */
export const earlyLift = (desk: Desk, p: Pupil, width: number, ring: number, most?: number): Child =>
  hasBefore(p) && p.before > 0 && lift({ id: `${BEFORE}:${p.key}`, said: `${desk.word("before_you")}: ${desk.word("open_n", { n: p.before })}`, press: () => desk.goUnit(p.key, BEFORE), weeks: 0, ring, class: "early opens" }, heap(`${BEFORE}:${p.key}`, { metal: p.before }, heapHigh(p.before, width, most), width), plateWords("", desk.word("before_you"), p.before), "");

export function channel(desk: Desk, p: Pupil, colour: string, width: number): Node0 {
  const { gate, glass } = homeOf(p), fit = Math.max(1, Math.floor((width * 0.5) / 27)), n = gate.length + glass.length;
  return h("div", { key: "channel", class: "r-channel", "data-b": "channel", "data-id": `channel:${p.key}`, "data-c": colour, role: n ? "status" : undefined, "aria-label": n ? [gate.length > 0 && desk.word("room.gate_n", { n: gate.length }), glass.length > 0 && desk.word("room.home_n", { n: glass.length })].filter(Boolean).join(", ") : undefined },
    h("span", { class: "r-gate" }, gate.slice(-fit).map((i) => homeward(i.object, i.label, true))),
    h("span", { class: "r-glass", "data-b": "glass", "data-id": `glass:${p.key}` }, glass.slice(-fit).map((i) => homeward(i.object, i.label, false)), glass.length > fit && h("b", null, glass.length)));
}
/** In one line: how much is open, and since when. */
export const stateOf = (desk: Desk, p: Pupil): string => (p.count ? `${desk.word("open_n", { n: p.count })}, ${ageOf(desk, p.days)}` : p.toCome ? desk.word("to_come") : p.days ? ageOf(desk, p.days) : desk.word("room.clear"));
/** The line under the name: how much is open, but first of all what he called done and what is in doubt since. */
export const lineOf = (desk: Desk, p: Pupil, width: number): Node0 => { const doubt = doubtLine(desk, p, width - 12); return h("span", { class: doubt ? "r-doubt" : "" }, doubt || stateOf(desk, p)); };
/** Name and state. What asks him hangs beside it. */
export function who(desk: Desk, p: Pupil, width: number, go: () => void): Child {
  const t = tagOf(desk, p), asks = t && (t.asks || t.left) ? t : null, em = nameFits(p.name, width - (asks ? 54 : 0), desk.settings.text_px, 1.55);
  return h("div", { key: "who", class: "r-who" }, h("button", { type: "button", class: "r-name", "data-press": `pupil:${p.key}`, "aria-label": [p.name, p.book, stateOf(desk, p), ...doubtsTold(desk, p)].filter(Boolean).join(", "), press: go }, h("strong", { css: { "--em": em } }, p.name), lineOf(desk, p, width - (asks ? 54 : 0))),
    asks && word(`tray:${p.key}`, asks.go, { class: "r-asks", said: [desk.word(asks.word), desk.word(asks.asks || asks.left)].join(", ") }, "?"));
}
export function shaft(desk: Desk, p: Pupil, colour: string, ink: string, z: RoomSizes, machines: readonly Machine[]): Node0 {
  const inner = z.shaft - 20, early = hasBefore(p) && p.before > 0, room = Math.max(1, Math.floor((inner + GAP * 2) / (SLIM + GAP * 2)) - Number(early)), { shown, rest } = fitting(liftsOf(p), room), n = Math.max(1, shown.length + Number(rest.length > 0) + Number(early)), w = Math.min(WIDE, Math.floor((inner - (n - 1) * GAP * 2) / n)), away = isAway(desk, p);
  // A low tower leaves room for a second row of marbles with their numbers.
  const rows = (x: Lift): number => Math.max(1, Math.min(ROWS, Math.floor((z.heap + (FULL - x.weeks) * z.ring + GAP) / (PRESS + GAP))));
  return h("section", { key: `shaft:${p.key}`, class: ["r-shaft", desk.present === p.key && "present", isHidden(desk, p) && "hidden"].filter(Boolean).join(" "), "data-b": "shaft", "data-id": `shaft:${p.key}`, "data-c": colour, css: { "--c": colour, "--on": ink }, "aria-label": p.name },
    who(desk, p, inner, () => desk.goPupil(p.key)), calls(desk, p, machines),
    // Nobody is there tonight: the blind is down, and what is open keeps its number in the line below the name.
    away ? word(`opens:blind:${p.key}`, () => desk.goPupil(p.key), { class: "r-blind", said: `${p.name}: ${desk.word("press.not_here")}` }, h("i", { class: "r-slats", "data-b": "blind", "data-id": `blind:${p.key}`, "data-c": colour }), h("strong", { "data-b": "tag", "data-id": `away:${p.key}` }, desk.word("press.not_here"))) :
    h("div", { key: "lifts", class: "r-lifts", css: { "--w": `${w}px` } }, earlyLift(desk, p, w, z.ring, z.heap), shown.map((x) => sectionLift(desk, p, x, w, z.ring, { rows: rows(x), most: z.heap })), restLift(desk, p, rest, w, z.ring, () => desk.goPupil(p.key), shown.length > 0, z.heap)),
    channel(desk, p, colour, inner));
}
