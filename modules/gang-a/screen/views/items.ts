/**
 * Items as cards, for clinic and exam alike: the picture from the service, why it lies here, and whether he takes it. A card that is taken
 * stands up out of the tray; one press lays it back. The picture is only ever asked of our own service (`Transport.card`).
 */
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { icon, MARK } from "./plate.ts";

export interface ItemCard {
  key: string; label: string;
  /** In one line, why it is offered: "wrong on Jan 5, 2 of 3". */
  reason?: string | undefined;
  /** Plain facts beside it: difficulty, form, right in a later clinic. */
  facts?: readonly string[];
  /** The day on which the pupil has met it. */
  met?: string | undefined;
  /** Why it cannot be taken, as a word. */
  off?: string | undefined;
}
export interface CardsOf { list: readonly ItemCard[]; taken: (key: string) => boolean; take: (key: string) => void; /** What a press does, when "Take in" and "Take out" are not the words. */ words?: readonly [take: string, out: string]; /** Said where nothing lies. */ none?: string }

/** `typed`: where the tool keeps which card is held close to the eye. */
export function cards(desk: Desk, typed: Map<string, string>, c: CardsOf): Node0 {
  const w = (x: string, fill?: Record<string, string>): string => desk.word(x, fill), close = typed.get("card.close") ?? "", n = c.list.filter((x) => c.taken(x.key)).length;
  const card = (x: ItemCard): Node0 => {
    const on = c.taken(x.key), big = close === x.key, word = w(on ? c.words?.[1] ?? "take_out" : c.words?.[0] ?? "take_it");
    return h("li", { key: x.key, class: ["item-card", on && "taken", big && "close"].filter(Boolean).join(" ") },
      h("button", { type: "button", class: "picture", "data-press": `look:${x.key}`, "aria-pressed": String(big), "aria-label": `${x.label}. ${w("look")}`, press: () => { typed.set("card.close", big ? "" : x.key); desk.touch(); } }, h("img", { src: desk.transport.card(x.key), alt: x.label, loading: "lazy", decoding: "async" })),
      h("div", { class: "about" }, h("b", null, x.label), x.reason && h("p", null, x.reason), (x.facts?.length ?? 0) > 0 && h("small", null, x.facts!.join(" \u00b7 ")), x.met && h("small", { class: "met" }, "! ", w("met_on", { day: x.met }))),
      h("button", { type: "button", class: on ? "plain take" : "yellow take", "data-press": `take:${x.key}`, "aria-pressed": String(on), "aria-disabled": x.off ? "true" : undefined, "aria-label": [x.label, word, x.off ? w(x.off) : ""].filter(Boolean).join(". "), press: () => { if (!x.off) c.take(x.key); } }, h("span", { class: "face" }, on && icon(MARK["done"]!), h("span", null, word), x.off && h("small", null, w(x.off)))));
  };
  const none: Child = c.list.length === 0 && h("p", { key: "none" }, w(c.none ?? "nothing_waits"));
  return h("div", { key: "cards", class: "item-cards" }, h("p", { key: "sum", class: "sum-line", role: "status" }, h("b", null, desk.word("taken_n", { n, of: c.list.length }))), none, h("ul", { key: "tray" }, c.list.map(card)));
}
