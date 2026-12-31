/** One pupil's book as a way of plates in its bed, with the ball at the first one that stands up. */
import { bedCss } from "../colour.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Desk } from "../desk.ts";
import { rowOfEffect, waitingFor } from "../frame.ts";
import { goingOut, shutter, unsent } from "./going.ts";
import type { Layout } from "../layout.ts";
import { hasBefore, sectionDays, stopOf, weeksUp, type Pupil, type Unit } from "../model.ts";
import { fit, labelWidth, type Cell } from "../way.ts";
import { beforePlate, itemPlate, plate, sectionPlate, unitPlate } from "./plate.ts";

export const GAP = 7;
export interface LaneSize { width: number; layout: Layout; /** Unfolds the unit of today, and others while there is room. */ unfolds: boolean; /** Whether the plate for the work from before his time stands on it. */ before: boolean }

export function way(desk: Desk, p: Pupil, z: LaneSize): Node0 {
  const chosen = desk.at.unit || p.today, l = z.layout, early = z.before && hasBefore(p) ? Math.round(l.text * (l.key >= 78 ? 9.6 : 12.4)) : 0;
  const room = { width: z.width - (z.unfolds ? 40 : 58) - (early && early + 15), key: l.key, gap: GAP, text: l.text, open: z.unfolds ? p.today : "", more: z.unfolds }, cells = fit(p, room);
  const units = (c: Cell): Unit[] => (c.is === "run" ? c.units : [c.unit]), open = (c: Cell): boolean => units(c).some((u) => u.open);
  const stop = stopOf(p), id = (c: Cell): string => `${p.key}/${c.is === "run" ? c.units[0]!.key : c.unit.key}`;
  const holds = (c: Cell): boolean => stop !== null && units(c).some((u) => u.key === stop.unit);
  const large = (c: Cell): string => units(c)[0]!.large;
  const lip = (units: Unit[], titled: boolean): Child => {
    const [a, z] = [units[0]!, units.at(-1)!];
    if (a !== z) return h("span", { class: "lip", "aria-hidden": "true" }, a.alone && z.alone ? h("b", null, `${a.no}\u2013${z.no}`) : desk.word("units_n", { n: units.length }));
    return h("span", { class: "lip", "aria-hidden": "true" }, titled || a.alone ? h("b", null, a.no) : a.title, titled && ` ${a.title}`);
  };
  return h("div", { class: "way", role: "group", "aria-label": [p.name, p.book].filter(Boolean).join(", ") },
    early > 0 && h("div", { key: `${p.key}/early`, class: "cell early" }, h("div", { class: "row", "data-solid": "well", "data-id": `well:early:${p.key}` }, beforePlate(desk, p, { wide: early })), h("span", { class: "lip" })),
    cells.map((c, i) => {
      const cls = ["cell", c.is, i > 0 && large(c) !== large(cells[i - 1]!) && "joint", c.is !== "run" && c.unit.today && "today", !open(c) && !units(c).some((u) => u.behind || u.today) && "ahead", holds(c) && "stop", cells[i + 1] !== undefined && holds(cells[i + 1]!) && "before"].filter(Boolean).join(" ");
      if (c.is === "open") return h("div", { key: id(c), class: cls }, h("div", { class: "row" }, c.sections.map((s) => h("div", { key: s.section.key, class: stop?.section === s.section.key ? "group stop" : "group", "data-solid": "well", "data-id": `well:${s.section.object}` },
        sectionPlate(desk, s.section, { wide: labelWidth(s.section, room) }), s.items.map((x) => itemPlate(desk, x)),
        s.more > 0 && plate({ id: `${s.section.object}+`, weeks: weeksUp(true, sectionDays(s.section), "open"), tone: "", class: "more", label: desk.word("more_n", { n: s.more }), press: () => desk.goSection(p.key, c.unit.key, s.section.key) }, h("b", null, `+${s.more}`)))),
        c.rest && h("div", { key: "rest", class: "group", "data-solid": "well", "data-id": `well:rest:${id(c)}` }, plate({ id: `rest:${id(c)}`, weeks: weeksUp(c.rest.count > 0 || c.rest.days > 0, c.rest.days, "open"), tone: "", class: "more", label: [desk.word("sections_n", { n: c.rest.sections }), desk.word("open_n", { n: c.rest.count })].join(", "), press: () => desk.goUnit(p.key, c.unit.key) }, h("b", null, `+${c.rest.count}`)))),
        lip([c.unit], true));
      const us = units(c), count = c.is === "run" ? c.count : c.unit.count, days = c.is === "run" ? c.days : c.unit.days;
      const go = (): void => (us.length === 1 ? desk.goUnit(p.key, us[0]!.key) : z.unfolds ? desk.goPupil(p.key) : desk.goUnit(p.key, (us.find((u) => u.open) ?? us[0]!).key));
      return h("div", { key: id(c), class: cls }, h("div", { class: "row", "data-solid": "well", "data-id": `well:${id(c)}` }, unitPlate(desk, `unit:${id(c)}`, us, count, days, open(c), go, !z.unfolds && us.some((u) => u.key === chosen))), lip(us, c.is === "unit" && c.titled));
    }),
    stop && h("i", { class: "peg", "data-solid": "peg", "data-id": `peg:${p.key}` }),
    h("i", { class: "ball", "data-solid": "ball", "data-id": `ball:${p.key}` }));
}

const chevron = (): Node0 => h("span", { class: "knob", "aria-hidden": "true" }, h("svg", { viewBox: "0 0 24 24" }, h("path", { d: "M9 5l7 7-7 7" })));

export interface Tag { /** An effect is not certain and asks him: of which tool. */ asks?: string; word: string; /** What he left half done in it, as a word. */ left: string; more: number; sign?: string | undefined; go: () => void }
/** What hangs at the end of a bed: an effect that asks him, for nothing goes on without his answer; a tool he left half done, else one that opens at once, else what waits on the pupil's bench. */
export function tagOf(desk: Desk, p: Pupil): Tag | null {
  const rest = p.rest.filter((r) => r.part !== "book" || (r.state === "in_use" && r.n > 0));
  for (const f of desk.faces) {
    const l = desk.linesOf(f, p.key, {}).findLast((x) => x.ask !== "nothing");
    if (!l) continue;
    const input = f.input(p, rowOfEffect(l), desk.board?.day ?? "");
    return { asks: f.kind, word: `asks_${l.ask}`, left: "", more: rest.filter((r) => r.key !== l.effect).length, sign: f.sign, go: () => (input ? void desk.openJob(f.kind, p.key, input) : desk.goPupil(p.key)) };
  }
  for (const j of desk.jobs.values()) { const left = j.pupil === p.key && j.face.unfinished?.(j); if (left) return { word: j.face.kind, left, more: 0, sign: j.face.sign, go: () => void desk.openJob(j.face.kind, j.subject, j.input) }; }
  const more = rest.length - 1, day = desk.board?.day ?? "", message = unsent(desk, p.key) && desk.faces.find((f) => f.kind === "alimtalk");
  if (message) return { word: message.kind, left: "not_out", more: 0, sign: message.sign, go: () => void desk.openJob(message.kind, p.key, { student: p.key, day }) };
  for (const f of desk.faces) { const row = f.atOnce && waitingFor(desk, f, p)[0]; if (row) return { word: row.part, left: "", more, sign: f.sign, go: () => void desk.openJob(f.kind, p.key, f.input(p, row, day)) }; }
  return more < 0 ? null : { word: (rest.find((r) => r.part !== "book") ?? rest[0]!).part, left: "", more, go: () => desk.goPupil(p.key) };
}
export function tag(desk: Desk, p: Pupil, t: Tag, width: number, worded: boolean): Node0 {
  const small = t.asks ? desk.word(t.asks) : t.left ? desk.word(t.left) : t.more > 0 ? desk.word("more_n", { n: t.more }) : "";
  return h("button", { key: "tag", type: "button", class: t.asks ? "tray asks" : t.left ? "tray left" : "tray", css: { width: `${width}px` }, "data-press": `tray:${p.key}`, press: t.go, "aria-label": [`${desk.word("jobs")}: ${desk.word(t.word)}`, small].filter(Boolean).join(", ") },
    h("span", null, worded ? [h("span", null, desk.word(t.word)), small && h("small", null, small)] : t.sign ? [h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: t.sign })), t.left || t.asks ? h("b", null, "?") : t.more > 0 && h("b", null, t.more + 1)] : h("b", null, t.more + 1)));
}

/** The lane of the whole lesson part: name, way, and what else waits for the pupil. */
export function lane(desk: Desk, p: Pupil, l: Layout, colour: string, trays: boolean): Node0 {
  const hangs = tagOf(desk, p), out = goingOut(desk).filter((g) => g.line.subject === p.key), name = Math.round(214 * Math.max(1, l.text / 19)), worded = l.width >= 1200 && l.text <= 20, tray = trays ? (worded ? 122 : 66) : 10;
  return h("section", { key: p.key, class: ["lane", "bed", desk.present === p.key && "present", desk.hidden && (desk.settings.hide === "all" || desk.present !== p.key) && "hidden"].filter(Boolean).join(" "), "data-solid": "bed", "data-id": `bed:${p.key}`, css: bedCss(colour), "aria-label": p.name },
    h("button", { type: "button", class: "name", css: { width: `${name}px` }, "data-press": `pupil:${p.key}`, press: () => desk.goPupil(p.key), "aria-label": [p.name, p.book, p.count ? desk.word("open_n", { n: p.count }) : desk.word("all_level"), p.toCome ? desk.word("to_come") : ""].filter(Boolean).join(", ") },
      h("strong", null, p.name), h("span", null, p.toCome ? desk.word("to_come") : p.book), l.lane > 122 && h("span", null, p.count ? `${desk.word("open_n", { n: p.count })}, ${desk.age(p.days)}` : p.days ? desk.age(p.days) : desk.word("all_level")), chevron()),
    way(desk, p, { width: l.width - 32 - name - tray, layout: l, unfolds: true, before: true }),
    out.length > 0 ? h("div", { key: "leaving", class: "leaving-tray", css: { width: `${tray}px` } }, out.map((g) => shutter(desk, g, false)), hangs && tag(desk, p, hangs, tray, worded)) : hangs ? tag(desk, p, hangs, tray, worded) : h("span", { class: "tray none", css: { width: `${tray}px` } }));
}
