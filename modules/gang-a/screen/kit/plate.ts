/** The rising plate: it bears what is open of one section, and stands one ring higher for each week it has waited. Rule: height is age and nothing else. */
import { h, type Child, type Node0 } from "../dom.ts";

export interface PlateLook { id: string; object?: string; said: string; press: () => void; held?: boolean; /** Weeks it has waited, 0 to 8. */ weeks: number; /** Pixels for a week. */ ring: number; /** The colour of the rings. */ tone?: string; asks?: "?" | "!" | ""; waits?: boolean; class?: string }
export const lift = (p: PlateLook, on: Child, words: Child, foot: Child): Node0 =>
  h("div", { key: p.id, class: ["k-lift", p.class].filter(Boolean).join(" ") }, h("div", { class: "k-on" }, on),
    h("button", { type: "button", class: ["k-plate", p.held && "held", p.waits && "waits"].filter(Boolean).join(" "), "data-press": p.id, "data-object": p.object, "data-b": "plate", "data-id": p.id, "data-c": p.held ? "touch" : "plate", "data-lip": "1", "aria-pressed": p.object ? String(Boolean(p.held)) : undefined, "aria-label": p.said, press: p.press }, words, p.asks && h("i", { "aria-hidden": "true" }, p.asks)),
    h("i", { class: "k-rings", css: { height: `${Math.round(p.weeks * p.ring)}px`, "--ring": `${p.ring}px` }, "data-b": "rings", "data-id": `rings:${p.id}`, "data-n": Math.round(p.weeks * 10) / 10, "data-step": p.ring, "data-c": p.tone ?? "bad", "aria-hidden": "true" }), h("span", { class: "k-foot" }, foot));
