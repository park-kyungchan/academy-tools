/**
 * The flag that drops in a pupil's shaft when something calls. Rule: it has the colour of the machine it leads to, and one press leads there, for this pupil.
 * The first in the order of the lesson is all colour; what comes after it is a pale slip with an edge of its colour.
 */
import { h, type Node0 } from "../dom.ts";

/** The ink that reads on a part, by the names of `asRoot`. */
export const inkOf = (part: string): string => (part === "desk" ? "var(--on-machine)" : `var(--ink-${part})`);
export const partVar = (part: string): string => `var(--p-${part.toLowerCase()})`;
export const flag = (o: { id: string; text: string; said: string; colour: string; first: boolean; press: () => void }): Node0 =>
  h("button", { key: o.id, type: "button", class: o.first ? "k-flag first" : "k-flag", css: { "--f": partVar(o.colour), "--fi": inkOf(o.colour) }, "data-press": o.id, "data-b": "flag", "data-id": o.id, "data-c": o.colour, "data-first": o.first ? "1" : undefined, "aria-label": o.said, press: o.press }, h("span", null, o.text));
