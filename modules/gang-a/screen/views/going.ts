/**
 * The messages that are about to go out, by name, wherever he is: on the pupil's bed, above the bench of one pupil, and in the head of every
 * open tool. Each is the small shutter of its own door (IDEAS.md, "The report and its message"): its seconds, and the key that takes it back.
 */
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { recordKey } from "../../contract/keys.ts";
import type { EffectLine } from "../../contract/messages/api.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";

export interface Going { line: EffectLine; who: string; left: number }
/** Queued, of a kind that can be taken back. After a new start of the page only the row is there, which knows no seconds. */
export function goingOut(desk: Desk): Going[] {
  const faces = desk.faces.filter((f) => f.effects?.some((k) => EFFECT_RULES[k].cancelSeconds > 0)), found = new Map<string, EffectLine>();
  for (const l of [...desk.pupils().flatMap((p) => faces.flatMap((f) => desk.linesOf(f, p.key, {}))), ...desk.effects.values()]) if (l.state === "queued" && EFFECT_RULES[l.kind].cancelSeconds > 0 && !(l.cancel_s > 0 && desk.cancelLeft(l) === 0)) found.set(l.effect, l);
  return [...found.values()].map((line) => ({ line, who: desk.nameOf(line.subject) || line.subject, left: desk.cancelLeft(line) }));
}
/** What a drawing of it depends on, for the lanes that are handed over as they were. */
export const goingMark = (all: readonly Going[], pupil: string): string => all.filter((g) => g.line.subject === pupil).map((g) => `${g.line.effect}:${g.left}`).join();

export function shutter(desk: Desk, g: Going, named: boolean): Node0 {
  const { line: l, who, left } = g, kind = desk.word(l.kind), hidden = desk.hidden && (desk.settings.hide === "all" || desk.present !== l.subject), whole = EFFECT_RULES[l.kind].cancelSeconds, on = desk.outbox.line && desk.device.online();
  return h("div", { key: `going:${l.effect}`, class: ["leaving", named && "named", hidden && named && "hidden"].filter(Boolean).join(" "), css: { "--shut": left > 0 ? Math.round((1 - left / whole) * 1000) / 1000 : 0 } },
    h("span", { class: "leaving-says", "aria-hidden": "true" }, named && h("strong", null, who), h("small", null, kind), h("b", null, left > 0 ? desk.word("seconds_n", { n: left }) : "…")),
    h("button", { type: "button", "data-press": `going-back:${l.effect}`, "aria-label": `${hidden ? "" : `${who}, `}${kind}: ${desk.word("cancel")}`, "aria-disabled": on ? undefined : "true", press: () => { if (on) desk.say({ do: "cancel", effect: l.effect }); } }, desk.word("cancel")));
}
/** Those of the others, in the head of an open tool or above the bench of one pupil. */
export function leaving(desk: Desk, all: readonly Going[]): Child { return all.length > 0 && h("div", { key: "leaving", class: "leavings", role: "group", "aria-label": desk.word("going_out") }, all.map((g) => shutter(desk, g, true))); }

/** The report of today is up and its message neither went out nor was left out: closed or taken back, it hangs on the pupil's bed until he says which. */
export function unsent(desk: Desk, pupil: string): string | null {
  const day = desk.board?.day ?? "", of = (kind: string): EffectLine[] => [...desk.effects.values()].filter((l) => l.kind === kind && l.subject === pupil && l.day === day), lines = of("alimtalk");
  const open = (desk.board?.unfinished ?? []).find((u) => u.what === "message" && u.student === pupil && u.day === day)?.object ?? (of("study_report").some((l) => l.state === "confirmed") ? recordKey(pupil, day) : "");
  return open && !desk.isLeft("message", open) && !lines.some((l) => ["queued", "waiting", "sending", "uncertain", "confirmed"].includes(l.state) || l.code === "alimtalk_already_sent") ? day : null;
}
