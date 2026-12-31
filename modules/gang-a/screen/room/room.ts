/**
 * The room as a whole: what stands on the page when the look is `bench`. Rule: it draws the desk and changes nothing in it.
 * The page (page.ts) calls `room` in place of the present look and gives the result to the stage (kit/stage.ts), which lays the bodies beneath.
 */
import { type Child, h, LOW_BENCH, type Node0, partVar, type RoomSizes, sizesOf } from "../kit.ts";
import { callsOf, isAway } from "./calls.ts";
import { asideBar, type Desk, drawer, inkOn, KEPT_BAND, keptBand, type Layout, list, outcome, overdueBar, type Pupil, question, tabs, toTell } from "./door.ts";
import { colours } from "./colours.ts";
import { dayLine, head } from "./head.ts";
import { strip } from "./keys.ts";
import { machinesOf, thingKey, type Machine } from "./machines.ts";
import { near } from "./near.ts";
import { benchGives, pupilBoard, pupilNotes, pupilPhone } from "./pupil.ts";
import { shaft } from "./shaft.ts";

/** What a bar above the room takes, and the verdict keys of the phone below it. */
const BAR = 48, STRIP = 196;
export interface Room { nodes: Child[]; place: string }
export function room(desk: Desk, l: Layout, height: number, colour: (k: string) => string, beds: ReadonlyMap<string, string>, night: boolean): Room {
  const all = desk.pupils(), bar = asideBar(desk), late = overdueBar(desk), less = BAR * [bar, late].filter(Boolean).length + (desk.keptAt ? KEPT_BAND : 0), z = sizesOf(l.width, height, l.text, desk.settings.parts_scale, all.length, less), one = z.narrow || desk.at.pupil ? desk.pupil() : null, flat = desk.settings.scene === "flat", machines = machinesOf(desk, colour), s = desk.sheet;
  const asking = desk.asking(), ask = asking.find((a) => a.object === desk.hand) ?? asking[0], said = s ? undefined : toTell(desk), ink = (p: Pupil): string => inkOn(colour(p.key) || "#ffffff");
  const main = flat ? list(desk, one ? [one] : all) : z.narrow ? phone(desk, one ?? all[0]!, machines, z, height - less, colour, ink, l) : bench(desk, all, one, machines, z, l, colour, ink);
  return { place: [desk.part, desk.at.pupil, flat].join("/"), nodes: [
    head(desk, z.narrow), keptBand(desk), bar, late, z.narrow && called(tabs(desk, beds, true), desk, machines),
    h("main", { key: "main", class: `scene r-main ${flat ? "flat" : z.narrow ? "r-phone" : "r-home"}` }, main, ask && question(desk, ask.object, ask.own), said && outcome(desk, said)),
    (flat || z.narrow) && strip(desk, l.mode === "half"), !z.narrow && !flat && dayLine(desk, machines.reduce((n, m) => n + m.shown.n, 0)),
    s?.is === "job" ? near(desk, s.job, machines, { w: l.width, h: height, text: l.text, colour }) : s?.is === "look" ? colours(desk, night, z.narrow) : drawer(desk, l),
  ] };
}
/** On the phone he sees one pupil: under each name the colours of what calls for that one, as the flags have them. */
const called = (nav: Node0, desk: Desk, machines: readonly Machine[]): Node0 => ({ ...nav, children: nav.children.map((t) => {
  const p = typeof t === "string" ? undefined : desk.pupils().find((x) => t.props["data-press"] === `tab:${x.key}`);
  if (!p || typeof t === "string") return t;
  const all = callsOf(desk, p, machines), away = isAway(desk, p);
  return { ...t, props: { ...t.props, class: away ? "tab away" : "tab", "aria-label": [t.props["aria-label"], away ? desk.word("press.not_here") : "", ...all.map((c) => desk.word(`call.${c.kind}`))].filter(Boolean).join(", ") }, children: [...t.children, h("i", { class: "r-called", "aria-hidden": "true" }, all.map((c) => h("i", { css: { "--f": partVar(c.colour) } })))] };
}) });
const body = (b: string, cls: string): Child => h("i", { key: b, class: cls, "data-b": b, "data-id": b, "aria-hidden": "true" });
function bench(desk: Desk, all: readonly Pupil[], one: Pupil | null, machines: readonly Machine[], z: RoomSizes, l: Layout, colour: (k: string) => string, ink: (p: Pupil) => string): Child {
  const wide = l.width - z.case - 44, on = machines.filter((m) => m.thing.stands === "bench"), kept = machines.filter((m) => m.thing.stands === "case"), rows = Math.max(1, Math.ceil(kept.length / 2)), hole = Math.floor((z.board - 16) / rows);
  return [body("wall", "r-wall"),
    h("section", { key: "board", class: "r-board", "data-b": "board", "data-id": "board", css: { height: `${z.board}px` }, "aria-label": desk.word("room.board") }, h("div", { key: "shafts", class: "r-shafts" }, one ? pupilBoard(desk, one, colour(one.key), ink(one), z, wide - 2 * z.frame, z.board - z.strip - 2 * z.frame, machines) : all.map((p) => shaft(desk, p, colour(p.key), ink(p), z, machines))), strip(desk, false)),
    one ? h("div", { key: "side", class: "r-side", css: { width: `${z.case}px`, height: `${z.board}px` } }, pupilNotes(desk, one)) : h("section", { key: "case", class: "r-case", "data-b": "case", "data-id": "case", "data-cols": 2, "data-rows": rows, css: { width: `${z.case}px`, height: `${z.board}px`, "--rows": rows }, "aria-label": desk.word("room.case") }, kept.map((m) => thingKey(desk, m, hole - Math.round(l.text * 2.2), z.case / 2 - 10))),
    h("section", { key: "bench", class: "r-bench", css: { height: `${z.bench + z.apron}px`, "--apron": `${z.apron}px` }, "aria-label": desk.word("room.machines") }, body("apron", "r-apron"), on.map((m) => thingKey(desk, m, z.bench)))];
}
/** One pupil's board above, one machine at a time on the bench below it. */
function phone(desk: Desk, p: Pupil, machines: readonly Machine[], z: RoomSizes, height: number, colour: (k: string) => string, ink: (p: Pupil) => string, l: Layout): Child {
  const strip = l.mode === "half" ? Math.round(height / 2) : STRIP, label = Math.round(l.text * 3.3), rest = height - z.head - 58 - strip - z.bench - label - 14 - (height - z.head > 900 ? 10 : 0), given = l.mode === "half" ? 0 : benchGives(desk, p, z, rest, machines, z.bench - LOW_BENCH), low = z.bench - given, high = Math.max(190, rest + given);
  return [body("wall", "r-wall"), pupilPhone(desk, p, colour(p.key), ink(p), z, high, machines),
    l.mode !== "half" && h("section", { key: "bench", class: "r-bench r-rolls", css: { height: `${low + label}px`, "--apron": `${label}px` }, "aria-label": desk.word("room.machines") }, h("i", { key: "apron", class: "r-apron", "data-b": "apron", "data-id": "apron", "aria-hidden": "true" }), h("div", { key: "roll", class: "r-roll" }, machines.map((m) => thingKey(desk, m, low - 14))))];
}
export type { Machine };
