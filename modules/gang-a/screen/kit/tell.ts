/**
 * The front of a machine, told in rows. Rule: a pupil has the same row at the same height on every machine, so that one look along the bench
 * tells how far each one is; white and standing out wants him, sunk is settled, empty is nothing or not known.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Is, Tells } from "./form.ts";
import { shortName } from "./sizes.ts";

export interface TellRow { key: string; name: string; /** The pupil's colour as the room needs it. */ colour: string; is: Is; hidden: boolean }
const TICK = "M4 12.5l5.5 5.5L20 6.5";
/** What a card of the record has been through: written, saved, sent. */
const PUNCHED: Partial<Record<Is, number>> = { open: 0, written: 1, saved: 2, sent: 3 };
const STANDS_OUT: readonly Is[] = ["waits", "open", "written"];
export const standsOut = (is: Is): boolean => STANDS_OUT.includes(is);

/** So many rows of this height have room for a word; of more pupils those that want him come first. */
export const LEAST_ROW = 20;
export function fittingRows(all: readonly TellRow[], room: number): readonly TellRow[] {
  const most = Math.max(1, Math.floor(room / LEAST_ROW));
  if (all.length <= most) return all;
  const first = new Set([...all].filter((r) => r.is !== "").sort((a, b) => Number(standsOut(b.is)) - Number(standsOut(a.is))).slice(0, most));
  return all.filter((r) => first.has(r));
}
/** `as`: lamps are holes in which an unmarked marble lies; slats, slips and cards are boards that stand out or lie in. `wide`: pixels for a name. */
export function tells(kind: string, t: Tells, body: string, all: readonly TellRow[], wide: number): Node0 {
  // Cards bear three punch holes beside the name. Where one name is too long, all are said short: names of two kinds in one list read as two kinds of pupil.
  const room = t.as === "cards" ? wide - 36 : wide, short = all.some((r) => shortName(r.name, room) !== r.name);
  const row = (r: TellRow): Child => {
    const out = standsOut(r.is), named = out || ((t.as === "slats" || t.as === "cards") && r.is !== ""), id = `tell:${kind}:${r.key}`, name = named && h("b", null, shortName(r.name, short ? 0 : room)), cls = ["t-row", out ? "out" : "in", r.hidden && "hidden"].filter(Boolean).join(" "), css = { "--c": `var(--c-${r.key})` };
    if (t.as === "lamps") return h("span", { key: r.key, class: cls, css }, h("i", { class: out ? "t-lamp lit" : "t-lamp", "data-b": out ? "marble" : "hole", "data-id": id, "data-c": "written", "data-z": "tell" }), name);
    const n = PUNCHED[r.is];
    return h("span", { key: r.key, class: cls, css, "data-b": "slat", "data-id": id, "data-c": r.colour, "data-m": body, "data-in": out ? undefined : "1", "data-bare": r.is === "" ? "1" : undefined }, name,
      t.as === "slats" && r.is === "done" && h("svg", { viewBox: "0 0 24 24" }, h("path", { d: TICK })), t.as === "cards" && n !== undefined && h("span", { class: "t-punched" }, [1, 2, 3].map((i) => h("i", { class: i <= n ? "on" : "" }))));
  };
  return h("span", { key: "tells", class: `r-tells t-${t.as}`, css: { left: `${t.x * 100}%`, width: `${t.w * 100}%`, top: `${t.y * 100}%`, height: `${t.h * 100}%` }, "aria-hidden": "true" }, all.map(row));
}
