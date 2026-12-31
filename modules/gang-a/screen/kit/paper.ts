/** What stands on a sheet: rows, fields he writes in, lines that are offered, questions, small keys. Rule: ink is what goes out, pale is what is only offered, a red marble at the edge asks him. */
import { h, type Child, type Node0 } from "../dom.ts";
import { sign } from "./button.ts";

const PLUS = "M12 5v14M5 12h14", MINUS = "M5 12h14";
export interface Row { id: string; /** The number of the block in the view, by which the page knows that he has seen it. */ n?: number | undefined; class?: string }
export const row = (r: Row, name: Child, ...on: Child[]): Node0 => h("section", { key: r.id, class: ["p-row", r.class].filter(Boolean).join(" "), "data-n": r.n }, h("div", { class: "p-name" }, name), h("div", { class: "p-body" }, ...on));
export const small = (id: string, press: () => void, text: string, o: { off?: string | undefined; pressed?: boolean; expanded?: boolean; class?: string; said?: string } = {}): Node0 =>
  h("button", { key: id, type: "button", class: o.class ? `p-key ${o.class}` : "p-key", "data-press": id, "aria-disabled": o.off !== undefined ? "true" : undefined, "aria-label": o.said ?? (o.off ? `${text}. ${o.off}` : undefined), "aria-pressed": o.pressed === undefined ? undefined : String(o.pressed), "aria-expanded": o.expanded === undefined ? undefined : String(o.expanded), press }, text);
/** A field as high as its text. The same letters lie beneath it, so that a line in question can be lit. */
export const write = (id: string, o: { field: string; label: string; empty: string; text: string; lines: readonly { text: string; lit: boolean }[]; input: (v: string) => void }): Node0 =>
  h("div", { key: id, class: "p-write" }, h("div", { class: "p-ghost", "aria-hidden": "true" }, o.lines.map((l, i) => h("span", { key: String(i), class: l.lit ? "lit" : "" }, l.text || " "))), h("textarea", { rows: 1, "data-field": o.field, "aria-label": o.label, placeholder: o.empty, spellcheck: "false", value: o.text, input: o.input }));
/** One line that is offered: one press puts it in, the same press takes it out. */
export const offer = (o: { id: string; text: string; note?: string | undefined; in: boolean; does: string; press: () => void }): Node0 =>
  h("button", { key: o.id, type: "button", class: o.in ? "p-offer in" : "p-offer", "data-press": o.id, "aria-pressed": String(o.in), press: o.press }, h("i", { "aria-hidden": "true" }, sign(o.in ? MINUS : PLUS)), h("span", null, o.text, o.note && h("small", null, ` ${o.note}`)), h("b", null, o.does));
export const struck = (id: string, text: string, back: string, press: () => void): Node0 => h("button", { key: id, type: "button", class: "p-struck", "data-press": id, press }, h("s", null, text), h("b", null, back));
/** What asks him, with the answers beside it. */
export const asks = (r: Row, text: string, more: Child, answers: readonly { id: string; text: string; said: string; press: () => void }[]): Node0 =>
  h("section", { key: r.id, class: r.class ? `p-asks ${r.class}` : "p-asks", "data-n": r.n, "data-ask": r.id }, h("i", { class: "p-drop", "aria-hidden": "true" }), h("div", null, h("h3", null, text), more), answers.length > 0 && h("div", { class: "p-answers" }, answers.map((a) => small(a.id, a.press, a.text, { class: "yes", said: a.said }))));
/** A short word on the sheet that opens its choices. */
export const blank = (o: { id: string; label: string; value: string; said: string; empty: boolean; lit: boolean; open: boolean; press: () => void }): Node0 =>
  h("button", { key: o.id, type: "button", class: ["p-blank", o.empty && "empty", o.lit && "lit", o.open && "open"].filter(Boolean).join(" "), "data-press": o.id, "aria-label": o.said, "aria-expanded": String(o.open), press: o.press }, h("small", null, o.label), h("strong", null, o.value));
export const choices = (label: string, all: readonly { id: string; text: string; on: boolean; press: () => void }[]): Node0 => h("div", { key: "choices", class: "p-choices", role: "group", "aria-label": label }, all.map((c) => small(c.id, c.press, c.text, { pressed: c.on })));
