/** The verdict buttons, always in the same place, and above them what is in his hand. Folded, the number keys join them. */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Desk } from "../desk.ts";
import type { Layout } from "../layout.ts";
import { icon, MARK, told } from "./plate.ts";
import { offerSlip, whySlip } from "./why.ts";

function inHand(desk: Desk): Child {
  const held = desk.held(), all = desk.heldBefore();
  if (all && !desk.line) return h("p", { class: "what", key: "what" }, h("i", { class: "dot", css: { "--bed": `var(--c-${all.key})` } }), h("span", { class: "who" }, all.name), h("b", null, `${desk.word("all_n", { n: all.before })}: ${desk.word("before_you")}`));
  if (desk.line && !(held && desk.line.word === "no_such_item")) return h("p", { class: "says", key: "says" }, desk.word(desk.line.word, desk.line.fill));
  const away = desk.away();
  if (!held && away) return h("p", { class: "says", key: "away" }, away);
  if (!held) return h("p", { class: "hint", key: "hint" }, desk.digits ? h("b", { class: "digits" }, desk.digits) : desk.word("hand_empty"));
  const { pupil, unit, section, held: x } = held;
  return h("p", { class: "what", key: "what" }, h("i", { class: "dot", css: { "--bed": `var(--c-${pupil.key})` } }), h("span", { class: "who" }, pupil.name), h("b", null, x.is === "item" ? `${section.title}, ${told(desk, x)}` : told(desk, x)), h("small", null, `${unit.no} ${unit.title}`));
}

export function deck(desk: Desk, l: Layout): Node0 {
  const held = desk.held(), undo = desk.undoable(), pending = desk.hand !== "" && desk.marks.has(desk.hand);
  const back = pending ? desk.word(desk.marks.get(desk.hand)!) : undo ? desk.word(undo.own.mark ?? undo.own.state) : "";
  // The one word a rule may light (R5 of jobs.md): a ring and a word on the key, never a colour alone; hidden, nothing shows it.
  const offer = desk.offer(), lit = (k: { word: string }): boolean => offer !== null && !offer.blind && k.word === offer.verdict;
  const keys = desk.keys().map((k, i) => h("button", {
    key: `v${i}`, type: "button", class: `yellow verdict v-${k.word}${lit(k) ? " lit" : ""}`, "data-press": `verdict:${i}`, "aria-disabled": (!held && !desk.heldBefore()) || k.off ? "true" : undefined, "aria-keyshortcuts": k.letter,
    "aria-label": desk.word(k.word) + (k.off ? `. ${desk.word(k.off)}` : "") + (lit(k) ? `. ${desk.word("proposed_n")}` : ""), press: () => desk.press(k),
  }, h("span", { class: "face" }, MARK[k.word] && icon(MARK[k.word]!), h("span", null, desk.word(k.word), lit(k) && h("small", null, desk.word("proposed_n"))), h("kbd", { "aria-hidden": "true" }, k.letter))));
  return h("footer", { key: "deck", class: `deck ${l.mode}`, "data-place": desk.settings.button_places["verdict"] ?? "middle", "aria-label": desk.word("verdict_keys") },
    (!desk.sheet && whySlip(desk)) || offerSlip(desk),
    h("div", { class: "in-hand", role: "status" }, inHand(desk)),
    l.mode === "half" && h("div", { class: "pad", role: "group", "aria-label": desk.word("number_keys") }, [..."1234567890"].map((d) => h("button", { type: "button", class: "digit", "data-press": `digit:${d}`, press: () => desk.type(d) }, h("span", { class: "face" }, d)))),
    h("div", { class: "keys", role: "group", "aria-label": desk.word("verdict_keys") }, keys),
    h("button", { type: "button", class: "back", "data-press": "take-back", "aria-disabled": undo || pending ? undefined : "true", "aria-keyshortcuts": "Backspace", "aria-label": back ? `${desk.word("cancel")}: ${back}` : desk.word("cancel"), press: () => desk.takeBack() },
      h("span", { class: "face" }, icon("M9 6L4 11l5 5M4 11h10a6 6 0 010 12h-3"), h("span", null, desk.word("cancel")), back && h("small", null, back))));
}
