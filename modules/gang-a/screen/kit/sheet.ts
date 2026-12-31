/** The sheet: whatever he reads at work lies on paper, as real letters. Rule: nothing inside a sheet has a body in the room, so it can scroll. */
import { h, type Child, type Node0, type Props } from "../dom.ts";

/** `stack`: more sheets lie under it. `inner`: what the scrolling part needs, such as the class by which the page sees how far he has read. */
export const sheet = (id: string, o: { class?: string; stack?: boolean; said?: string; inner?: Props }, ...on: Child[]): Node0 =>
  h("section", { key: `sheet:${id}`, class: ["k-sheet", o.class].filter(Boolean).join(" "), "data-b": "sheet", "data-id": `sheet:${id}`, "data-stack": o.stack ? "1" : undefined, "aria-label": o.said }, h("div", { key: "on", ...o.inner, class: ["k-on-sheet", o.inner?.["class"] as string | undefined].filter(Boolean).join(" ") }, ...on));
