/** The strip in the frame of the board: what is in his hand, the verdict keys, and the wheel that takes back. */
import { type Child, h, key, type Node0, sign } from "../kit.ts";
import { type Desk, offerSlip, told, whySlip } from "./door.ts";

function inHand(desk: Desk): Child {
  const held = desk.held(), all = desk.heldBefore(), away = desk.away(), of = (k: string): Node0 => h("i", { class: "r-dot", css: { "--c": `var(--c-${k})` } });
  if (all && !desk.line) return [of(all.key), h("b", null, all.name), h("span", null, `${desk.word("all_n", { n: all.before })}: ${desk.word("before_you")}`)];
  if (desk.line && !(held && desk.line.word === "no_such_item")) return h("span", null, desk.word(desk.line.word, desk.line.fill));
  if (!held) return away ? h("span", null, away) : desk.digits ? h("b", { class: "r-digits" }, desk.digits) : h("span", { class: "r-hint" }, desk.word("hand_empty"));
  const { pupil, unit, section, held: x } = held;
  return [of(pupil.key), h("b", null, pupil.name), h("span", null, [unit.no, x.is === "item" ? section.title : "", told(desk, x)].filter(Boolean).join(" \u{b7} "))];
}
const BACK = "M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3";
export function strip(desk: Desk, half: boolean): Node0 {
  const held = desk.held(), undo = desk.undoable(), pending = desk.hand !== "" && desk.marks.has(desk.hand), back = pending ? desk.word(desk.marks.get(desk.hand)!) : undo ? desk.word(undo.own.mark ?? undo.own.state) : "", offer = desk.offer(), can = undo || pending;
  return h("footer", { key: "strip", class: "r-strip", "data-b": "strip", "data-place": desk.settings.button_places["verdict"] ?? "middle", "aria-label": desk.word("verdict_keys") },
    (!desk.sheet && whySlip(desk)) || offerSlip(desk),
    h("div", { key: "hand", class: "r-window", "data-b": "window", role: "status" }, h("p", null, inHand(desk))),
    half && h("div", { key: "pad", class: "r-pad", role: "group", "aria-label": desk.word("number_keys") }, [..."1234567890"].map((d) => key({ id: `digit:${d}`, press: () => desk.type(d), colour: "plate" }, d))),
    h("div", { key: "keys", class: "r-keys", role: "group", "aria-label": desk.word("verdict_keys") }, desk.keys().map((k, i) => {
      const lit = offer !== null && !offer.blind && k.word === offer.verdict, off = (!held && !desk.heldBefore()) || k.off ? (k.off ? desk.word(k.off) : "") : undefined;
      return key({ id: `verdict:${i}`, press: () => desk.press(k), off, lit, letter: k.letter, class: `v-${k.word}`, said: [desk.word(k.word), off, lit && desk.word("proposed_n")].filter(Boolean).join(". ") }, h("span", null, desk.word(k.word), lit && h("small", null, desk.word("proposed_n"))), h("kbd", { "aria-hidden": "true" }, k.letter));
    })),
    key({ id: "take-back", as: "knob", press: () => desk.takeBack(), off: can ? undefined : "", letter: "Backspace", said: back ? `${desk.word("cancel")}: ${back}` : desk.word("cancel"), class: "r-back" }, sign(BACK)));
}
