/** The tray: every open marble of one section, in the order of its numbers. Rule: he finds one by its place or by typing it; then it is lit and the others go pale. */
import { across, GAP, h, key, type Node0, PRESS, sign } from "../kit.ts";
import { BEFORE, type Desk, type Pupil } from "./door.ts";
import type { Lift } from "./lifts.ts";
import { isDim, itemMarble } from "./shaft.ts";

/** Which part of a long section he has turned to. A way of looking, kept while the page is open. */
const turned = new Map<string, number>();
export function tray(desk: Desk, p: Pupil, x: Lift, width: number, high: number): Node0 {
  const { section: s, unit: u } = x, cols = across(width - 24), fits = Math.max(1, Math.floor((high - 78 + GAP) / (PRESS + GAP))), all = x.open, per = cols * fits, pages = Math.max(1, Math.ceil(all.length / per));
  const found = desk.digits ? all.findIndex((i) => !isDim(desk, i)) : all.findIndex((i) => i.object === desk.hand), at = Math.min(pages - 1, found >= 0 ? Math.floor(found / per) : turned.get(s.object) ?? 0), turn = (by: number) => (): void => { turned.set(s.object, (at + by + pages) % pages); if (desk.hand) desk.drop(); desk.changed(); };
  const some = all.slice(at * per, (at + 1) * per);
  return h("section", { key: `tray:${s.object}`, class: "r-tray", "data-b": "plate", "data-id": `tray:${p.key}`, "data-z": "tray", "data-c": "plate", "aria-label": `${u.no} ${u.title}, ${s.title}` },
    h("header", null, h("h2", null, h("b", null, u.no), ` ${s.title} `, h("small", null, u.title)), pages > 1 && [key({ id: "tray:back", press: turn(-1), colour: "slip", said: desk.word("room.earlier"), z: "traykey" }, sign("M15 5l-7 7 7 7")), h("span", null, `${at * per + 1}\u{2013}${at * per + some.length} / ${all.length}`), key({ id: "tray:on", press: turn(1), colour: "slip", said: desk.word("room.later"), z: "traykey" }, sign("M9 5l7 7-7 7"))], s.known && desk.at.unit !== BEFORE && key({ id: s.object, press: () => desk.take(s.object), pressed: desk.hand === s.object, colour: desk.hand === s.object ? "touch" : "slip", class: "r-whole", z: "traykey" }, desk.word("room.whole"))),
    all.length === 0 ? h("p", null, desk.word(s.known ? "room.no_number" : "nothing_waits")) : h("div", { class: "r-marbles" }, some.map((i) => itemMarble(desk, i))));
}
