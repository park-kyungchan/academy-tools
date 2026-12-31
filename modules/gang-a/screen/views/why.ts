/**
 * One slip of paper that comes out of the machine above the keys: what a rule proposes for the thing in his hand, that it is hidden, or,
 * after a press, the one word more that is asked of him (R5 to R7 and R89 of jobs.md). Nothing waits for it and no key moves.
 */
import { CORRECTIONS, REASON_CODES } from "../../contract/vocabulary.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";

import { knows } from "../words.ts";

/** Whose it is, where the thing in his hand may be another's by now. */
export interface Whom { name: string; css: Record<string, string> }
const slip = (cls: string, title: string, words: Child, keys: Child[], of?: Whom): Node0 => h("div", { key: "slip", class: of ? `slip ${cls} bears` : `slip ${cls}`, css: of?.css ?? {}, role: "group", "aria-label": of ? `${of.name}. ${title}` : title }, of && h("strong", null, of.name), h("p", null, words), keys.length > 0 && h("div", { class: "slip-row" }, keys));
const key = (desk: Desk, id: string, word: string, press: () => void, plain = false, pressed?: boolean): Node0 => h("button", { key: id, type: "button", class: plain ? "plain" : "yellow", "data-press": id, "aria-pressed": pressed === undefined ? undefined : String(pressed), press }, h("span", { class: "face" }, desk.word(word)));

/** Why, after his press. `tap`: only of this press, for the foot of a tool. */
export function whySlip(desk: Desk, tap?: string, of?: Whom | null): Child {
  const y = desk.why, w = (x: string, share?: number): string => { const base = knows(x) ? desk.word(x) : x; return share === undefined ? base : `${base}, ${share} %`; };
  if (!y || (tap !== undefined && y.tap !== tap)) return null;
  const title = y.is === "correction" && y.was === ""
    ? desk.word("why_changed_now", { now: w(y.now, y.nowShare) })
    : desk.word(y.is === "correction" ? "why_changed" : "why_other", { was: w(y.was, y.wasShare), now: w(y.now, y.nowShare) });
  return slip("asks", title, h("b", null, title), [
    ...(y.is === "correction" ? CORRECTIONS : REASON_CODES).map((c) => key(desk, `why:${c}`, c, () => desk.because(c))),
    ...(y.is === "correction" && y.required ? [key(desk, "why:cancel", "never_mind", () => desk.cancelWhy(), true)] : []),
    ...(y.is === "reason" ? [key(desk, "no-reasons", "no_reasons", () => desk.reasons(false), true)] : []),
  ], of ?? undefined);
}
/** What a rule says to the thing in his hand. Hidden, it says only that there is one. */
export function offerSlip(desk: Desk): Child {
  const o = desk.offer(), first = desk.paperFirst !== "" && desk.paperFirst === desk.hand;
  if (!o) return null;
  if (o.blind) return slip("hides", desk.word("choose_first"), desk.word("choose_first"), [key(desk, "paper-first", "on_paper_first", () => desk.onPaperFirst(), true, false)]);
  return slip("says", desk.word("code"), [h("b", null, `${desk.word("code")}: ${desk.word(o.verdict)}`), `. ${desk.offerText(o)}`], first ? [key(desk, "paper-first", "on_paper_first", () => desk.onPaperFirst(), true, true)] : []);
}
