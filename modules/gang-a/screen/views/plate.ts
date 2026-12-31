/** A plate of the way: a real button that stands as high as its work is old. The same for unit, section and item. */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Desk } from "../desk.ts";
import { BEFORE, sectionDays, standsBy, weeksUp, type Held, type Item, type Pupil, type Section, type Unit } from "../model.ts";

export const MARK: Readonly<Record<string, string>> = {
  done: "M4 12l5 5L20 6", done_no_working: "M4 12l5 5L20 6M4 21h16", right: "M4 12l5 5L20 6", checked_on_paper: "M6 3h9l4 4v14H6zM9 14l2 2 4-5", waived: "M4 12h16", assumed: "M4 14c3-6 5-6 8-3s5 3 8-3",
};
export const icon = (d: string, name = "mark"): Node0 => h("svg", { class: name, viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d }));

export interface PlateLook {
  id: string; object?: string; weeks: number; tone: string; big?: boolean;
  label: string; press: () => void; held?: boolean; own?: string; class?: string; /** Width in pixels, for a plate that bears a name. */ wide?: number;
}
export function plate(p: PlateLook, ...face: Child[]): Node0 {
  return h("button", {
    key: p.id, type: "button", class: ["plate", p.class, p.big && "big", p.held && "held", p.weeks > 0 ? "up" : "level", p.tone && `t-${p.tone}`].filter(Boolean).join(" "),
    "data-press": p.id, "data-solid": "plate", "data-id": p.id, "data-weeks": Math.round(p.weeks * 100) / 100, "data-object": p.object, "data-own": p.own, css: p.wide ? { width: `${Math.round(p.wide)}px` } : {},
    "aria-label": p.label, "aria-pressed": p.object ? String(Boolean(p.held)) : undefined, press: p.press,
  }, h("i", { class: "shade" }), h("i", { class: "flank" }), h("span", { class: "cap" }, ...face));
}

/** What a reader hears, and what the list writes: the thing, how it stands, since when. */
export function told(desk: Desk, x: Held): string {
  const state = x.is === "section" && x.early ? desk.word("before_you") : x.state ? desk.word(x.state) : "", age = x.open ? desk.age(x.is === "section" ? sectionDays(x) : x.days) : "";
  const was = wasBefore(desk, x);
  return [x.is === "item" ? desk.word("item_n", { n: x.label }) : x.title, x.is === "section" && x.items.some((i) => i.open) ? desk.word("open_n", { n: x.items.filter((i) => i.open).length }) : "", age, state, was].filter(Boolean).join(", ");
}
/** The word of his that the present one corrects stays readable (R7 of jobs.md). */
export const wasBefore = (desk: Desk, x: Held): string => (x.was && x.was !== x.state ? desk.word("was_before", { what: desk.word(x.was) }) : "");
const markOf = (x: Held): Child => (!x.open && MARK[x.state] ? icon(MARK[x.state]!) : x.state === "assumed" ? icon(MARK["assumed"]!, "mark small") : null);
const waits = (x: Held): string | undefined => (x.own ? x.own.how : undefined);

export function itemPlate(desk: Desk, i: Item, o: { big?: boolean } = {}): Node0 {
  const mark = desk.marks.get(i.object);
  return plate({ id: i.object, object: i.object, weeks: weeksUp(i.open, i.days, i.state), tone: i.early && i.open ? "early" : i.state === "ungraded" ? "unmarked" : i.state === "assumed" ? "assumed" : "", big: o.big ?? false, label: told(desk, i), held: desk.hand === i.object, ...(waits(i) ? { own: waits(i)! } : {}), class: "item", press: () => desk.take(i.object) },
    h("b", null, i.label), mark ? h("small", null, desk.word(mark)) : markOf(i));
}
export function sectionPlate(desk: Desk, s: Section, o: { big?: boolean; wide?: number } = {}): Node0 {
  return plate({ id: s.object, object: s.object, weeks: weeksUp(s.open, sectionDays(s), s.state), tone: s.early && s.open ? "early" : s.state === "assumed" ? "assumed" : "", big: o.big ?? false, ...(o.wide ? { wide: o.wide } : {}), label: told(desk, s), held: desk.hand === s.object, ...(waits(s) ? { own: waits(s)! } : {}), class: s.known ? "section" : "section unknown", press: () => desk.take(s.object) },
    h("span", { class: "title" }, s.title), standsBy(s.own) || s.known ? markOf(s) : null);
}
/** One plate for all that is open since before his time. It stands low and in no red: it asks for a look, it does not say that something is late. */
export function beforePlate(desk: Desk, p: Pupil, o: { wide: number; big?: boolean; /** The one he takes in his hand; the others lead to it. */ all?: boolean }): Node0 {
  const id = `${BEFORE}:${p.key}`, own = desk.undo.findLast((u) => u.object === id)?.own.state ?? "";
  return plate({ id: o.all ? `all:${id}` : id, ...(o.all ? { object: id } : {}), weeks: p.before ? 1 : 0, tone: "early", big: o.big ?? false, wide: o.wide, label: `${desk.word("before_you")}: ${desk.word("open_n", { n: p.before })}`, held: desk.hand === id, class: "early", press: () => (o.all ? desk.take(id) : desk.goUnit(p.key, BEFORE)) },
    h("span", { class: "title" }, desk.word("before_you")), p.before ? h("b", null, p.before) : MARK[own] ? icon(MARK[own]!) : null);
}
/** The count on it and its height are what a plate says about work he has not opened. */
export function unitPlate(desk: Desk, id: string, units: readonly Unit[], count: number, days: number, open: boolean, go: () => void, chosen = false): Node0 {
  const name = units.length === 1 ? [units[0]!.no, units[0]!.title].filter(Boolean).join(" ") : `${desk.word("units_n", { n: units.length })}: ${[units[0]!, units.at(-1)!].map((u) => (u.alone ? u.no : u.title)).join("\u2013")}`;
  return plate({ id, weeks: weeksUp(open, days, "open"), tone: "", class: chosen ? "unit chosen" : "unit", label: [name, open ? desk.word("open_n", { n: count }) : desk.word("all_level"), open ? desk.age(days) : ""].filter(Boolean).join(", "), press: go },
    // Never a bare figure: that is an item. Where the words have no room, "+2" says what it says on a full section: two behind this.
    open && count > 0 ? h("span", { class: "sum" }, h("span", { class: "title" }, desk.word("open_n", { n: count })), h("b", null, `+${count}`)) : null);
}
