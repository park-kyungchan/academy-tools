/** Keys. Rule: what is yellow and stands out is pressed; what is off lies sunk and says why. */
import { h, type Child, type Node0 } from "../dom.ts";

export const sign = (d: string): Node0 => h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d }));
export interface KeyLook { id: string; press: () => void; /** Why it is off, in words; "" is off without a word. */ off?: string | undefined; /** The part whose colour it has. */ colour?: string; as?: "key" | "round" | "knob"; said?: string | undefined; letter?: string; class?: string; lit?: boolean; pressed?: boolean; expanded?: boolean; z?: string }
export const key = (k: KeyLook, ...face: Child[]): Node0 =>
  h("button", { key: k.id, type: "button", class: ["k-key", `k-${k.as ?? "key"}`, k.off !== undefined && "off", k.lit && "lit", k.class].filter(Boolean).join(" "), "data-press": k.id, "data-b": k.as ?? "key", "data-id": `key:${k.id}`, "data-c": k.colour, "data-off": k.off !== undefined ? "1" : undefined, "data-z": k.z, "aria-disabled": k.off !== undefined ? "true" : undefined, "aria-pressed": k.pressed === undefined ? undefined : String(k.pressed), "aria-expanded": k.expanded === undefined ? undefined : String(k.expanded), "aria-keyshortcuts": k.letter, "aria-label": k.said, press: k.press }, ...face);
/** A word that is pressed and has no body: on paper, in the head. */
export const word = (id: string, press: () => void, o: { said?: string; pressed?: boolean; class?: string; current?: boolean; /** There is nothing behind it now. */ off?: boolean }, ...face: Child[]): Node0 =>
  h("button", { key: id, type: "button", class: ["k-word", o.class].filter(Boolean).join(" "), "data-press": id, "aria-label": o.said, "aria-pressed": o.pressed === undefined ? undefined : String(o.pressed), "aria-current": o.current ? "page" : undefined, "aria-disabled": o.off ? "true" : undefined, press: () => { if (!o.off) press(); } }, ...face);
