/** The marble: one item that has not come home. Rule: red is open, blue is not marked, pale is come home; a yellow ring is what he holds or what is still being kept. */
import { h, type Child, type Node0 } from "../dom.ts";
import { heapOf } from "./heap.ts";

export type Tone = "bad" | "written" | "ok" | "typer" | "metal";
export interface MarbleLook {
  id: string; object: string; /** Its number, the only word on it. */ no: string; /** What a reader hears. */ said: string; tone: Tone; press: () => void;
  held?: boolean; /** Being kept: it waits at the gate. */ waits?: boolean; /** The service said no, or asks. */ asks?: "?" | "!" | ""; /** Not what he is typing. */ dim?: boolean; /** A second word below, such as his mark. */ mark?: string; /** The depth it lies at, where that is not the board. */ z?: string;
}
export const marble = (m: MarbleLook): Node0 =>
  h("button", { key: m.id, type: "button", class: ["k-marble", `t-${m.tone}`, m.held && "held", m.waits && "waits", m.dim && "dim"].filter(Boolean).join(" "), "data-press": m.id, "data-object": m.object, "data-b": "marble", "data-id": m.id, "data-c": m.tone, "data-z": m.z, "data-milk": m.tone === "ok" ? "0.75" : m.dim ? "0.5" : "0", "data-ring": m.held || m.waits ? "touch" : undefined, "aria-pressed": String(Boolean(m.held)), "aria-label": m.said, press: m.press },
    h("b", null, m.no), m.mark && h("small", null, m.mark), m.asks && h("i", { "aria-hidden": "true" }, m.asks));
/** One that he does not press: on its way home, or in the glass. The number stays with it for as long as it rolls. */
export const homeward = (id: string, no: string, waits: boolean, tone: Tone = "ok"): Node0 => h("i", { key: id, class: "k-small", "data-b": "marble", "data-id": id, "data-c": tone, "data-milk": "0.7", "data-ring": waits ? "touch" : undefined, "aria-hidden": "true" }, no);
/** So many that a number for each would say nothing: they lie in a heap, one for each, and the plate below says how many. */
export function heap(id: string, tones: Readonly<Partial<Record<Tone, number>>>, high: number, wide = 160): Child {
  const colours = Object.entries(tones).filter(([, n]) => n).map(([c, n]) => `${c}:${n}`).join();
  return h("i", { key: "heap", class: "k-heap", css: { height: `${high}px` }, "data-b": "heap", "data-id": `heap:${id}`, "data-z": "marble", "data-c": colours, "aria-hidden": "true" }, flat(colours, wide - 8, high));
}
/** The same heap for the page without 3D, by the same sum: one outline for each colour, the marbles behind drawn first. */
function flat(colours: string, w: number, high: number): Node0 {
  // Without depth the rows behind would hide: they look out over the shoulders of those before them.
  const all = heapOf(colours, w, high).sort((a, b) => a.z - b.z).map((m) => { const back = (-m.z - 2) / 2; return { ...m, x: m.x + back * 0.5, y: m.y + back * 0.6 }; }), one = (n: number): string => String(Math.round(n * 10) / 10);
  return h("svg", { viewBox: `0 0 ${w} ${high}`, preserveAspectRatio: "xMidYMax meet" }, [...new Set(all.map((m) => m.c))].map((c) => h("path", { class: `t-${c}`, d: all.filter((m) => m.c === c).map(({ x, y, r }) => `M${one(w / 2 + x - r)} ${one(high / 2 - y)}a${one(r)} ${one(r)} 0 1 0 ${one(2 * r)} 0a${one(r)} ${one(r)} 0 1 0 ${one(-2 * r)} 0`).join("") })));
}
