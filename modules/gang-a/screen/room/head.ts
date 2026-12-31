/** The upper edge of the room: its name, the two parts, where he is, and the few keys of the whole room. */
import { type Child, h, type Node0, sign, word, NAME } from "../kit.ts";
import { counter, type Desk, GA, goingOut, hideButton, leaving } from "./door.ts";

const LOOK = "M4 7h9M17 7h3M15 4.5v5M4 17h3M11 17h9M9 14.5v5", CLASS = "M7 7a2 2 0 1 0 .01 0M17 7a2 2 0 1 0 .01 0M12 4a2 2 0 1 0 .01 0M3 17h18M5 17v-3a2.5 2.5 0 0 1 5 0M14 14a2.5 2.5 0 0 1 5 0v3M10 12a2 2 0 0 1 4 0", OUT = "M15 5l-7 7 7 7", LIST = "M4 6h16M4 12h16M4 18h16", WHY = "M4 5h16v11H9l-5 4zM9 8l6 5M15 8l-6 5";
export function head(desk: Desk, narrow: boolean): Node0 {
  const other = desk.part === 1 ? 2 : 1, part = (n: 1 | 2): Node0 => word(`part:${n}`, () => desk.goPart(n), { pressed: desk.part === n, class: "r-part" }, desk.word("part_n", { n })), tool = (id: string, d: string, text: string, go: () => void, pressed?: boolean): Node0 => word(id, go, { said: text, class: "r-tool", ...(pressed === undefined ? {} : { pressed }) }, sign(d), !narrow && h("span", null, text));
  return h("header", { key: "head", class: "head r-head" },
    narrow ? word(`part:${other}`, () => desk.goPart(other), { class: "r-part", pressed: true }, desk.word("part_n", { n: desk.part })) : [h("div", { key: "mark", class: "r-mark" }, h("svg", { viewBox: "8 14 50 34", "aria-hidden": "true" }, h("path", { d: GA })), h("h1", null, NAME)), h("div", { key: "parts", class: "r-parts", role: "group", "aria-label": desk.word("pupils") }, part(1), part(2))],
    desk.at.pupil !== "" && (!narrow || desk.at.unit !== "") && word("out", () => desk.out(), { class: "r-out", said: desk.word("go_out") }, sign(OUT), h("span", null, narrow ? "" : desk.word("room.back"))),
    h("span", { key: "space", class: "r-space" }), counter(desk),
    !narrow && (desk.noReasons || (desk.board?.proposals.length ?? 0) > 0) && tool("reasons", WHY, desk.word("no_reasons"), () => desk.reasons(desk.noReasons), desk.noReasons),
    desk.hasClassTools && tool("class", CLASS, desk.word("the_class"), () => desk.show({ is: "class" })), hideButton(desk),
    !narrow && tool("scene", LIST, desk.word("list_scene"), () => desk.change({ scene: "flat" })), tool("look", LOOK, desk.word("look_settings"), () => desk.show({ is: "look" })));
}
/** The lower edge: in one line where the day stands, and what is about to leave the house. */
export function dayLine(desk: Desk, waits: number): Child {
  const open = desk.pupils().reduce((n, p) => n + p.count, 0), out = goingOut(desk);
  return h("p", { key: "line", class: "r-line", role: "status" }, h("span", null, desk.board?.day ?? ""), open || waits ? [open > 0 && h("b", null, desk.word("room.line_open", { n: open })), waits > 0 && h("b", null, desk.word("room.line_waits", { n: waits }))] : h("b", null, desk.word("room.line_clear")), leaving(desk, out));
}
