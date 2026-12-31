/** "Not here" on every bench (R16 of jobs.md): one press opens three reasons, the second keeps it. "Here" takes it back when the pupil came after all. */
import { ABSENT, type Desk } from "../desk.ts";
import { h, type Node0 } from "../dom.ts";
import type { Pupil } from "../model.ts";
import { knows } from "../words.ts";
import { icon } from "./plate.ts";

export function absent(desk: Desk, p: Pupil): Node0 {
  const now = desk.absenceOf(p.key), asks = desk.asksWhy === p.key, w = (x: string): string => desk.word(x);
  if (now) return h("div", { key: "absent", class: "bench-state", role: "group", "aria-label": w("press.not_here") }, h("p", null, h("b", null, w("press.not_here")), ` ${knows(now.reason) ? w(now.reason) : now.reason}`, now.how !== "kept" && h("small", null, ` ${w("not_sent_yet")}`)), h("button", { type: "button", class: "plain", "data-press": `here:${p.key}`, press: () => desk.here(p) }, w("here")));
  if (asks) return h("div", { key: "why", class: "bench-state asks", role: "group", "aria-label": w("excuse_missing") }, h("p", null, h("b", null, w("excuse_missing"))), h("div", { class: "slip-keys" }, ABSENT.map((r) => h("button", { key: r, type: "button", class: "yellow key", "data-press": `absent:${r}:${p.key}`, press: () => desk.notHere(p, r) }, h("span", { class: "face" }, w(r)))), h("button", { type: "button", class: "plain", "data-press": `absent:close:${p.key}`, press: () => desk.askWhy("") }, w("close"))));
  return h("button", { key: "absent-key", type: "button", class: "bench-key", "data-press": `not-here:${p.key}`, press: () => desk.askWhy(p.key) }, icon("M9 7a3 3 0 1 0 .01 0M3 20c.5-5 11.5-5 12 0M16 9l5 5M21 9l-5 5"), h("span", null, w("press.not_here")));
}
