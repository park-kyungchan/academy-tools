/**
 * The one round key at the edge of every page (R72 of jobs.md): with one press of the thumb, from anywhere, the tool that takes down what is
 * said on the way, for the pupil whose page it is or who was the last in his hand. What lies in it unread for that pupil sticks out of it.
 */
import type { Desk } from "../desk.ts";
import { h, type Child } from "../dom.ts";
import type { Layout } from "../layout.ts";

export function round(desk: Desk, l: Layout): Child {
  const f = desk.faces.find((x) => x.round), all = desk.pupils();
  if (!f || all.length === 0) return null;
  // On the page of one pupil it is that one; on the bench of all the last whom he touched, and nobody when he touched none.
  const p = (l.mode === "bench" || desk.stands === "no_lesson") && !desk.at.pupil ? all.find((x) => x.key === desk.present) ?? null : desk.pupil();
  const day = desk.board?.day ?? "", n = p ? p.rest.filter((r) => f.round!(r)).length : 0, name = desk.word(f.kind);
  return h("button", { key: "round", type: "button", class: `round ${l.mode}`, "data-press": "round", "aria-label": [name, p?.name, n > 0 && desk.word("open_n", { n })].filter(Boolean).join(", "), css: p ? { "--who": `var(--c-${p.key})` } : { "--who": "var(--machine)" },
    press: () => void desk.openJob(f.kind, p?.key ?? desk.classSubject, f.input(p, undefined, day)) },
    n > 0 && h("i", { "aria-hidden": "true" }, n), h("span", { "aria-hidden": "true" }, f.sign && h("svg", { viewBox: "0 0 24 24" }, h("path", { d: f.sign }))));
}
