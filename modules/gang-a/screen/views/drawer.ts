/**
 * The drawer of a tool: the pupil's own bed pulled out of the bench, in the same colour and with the same screws, so that it is never in
 * question whose it is. The sheets lie on it as one roll; below them the rail with the ball.
 */
import type { Desk } from "../desk.ts";
import { h, type Node0 } from "../dom.ts";
import { roll } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { standOf } from "../stand.ts";
import { foot } from "./foot.ts";
import { goingOut, leaving } from "./going.ts";
import { outcome, toTell } from "./outcome.ts";

export function toolDrawer(desk: Desk, job: OpenJob): Node0 {
  const s = standOf(job), about = job.face.about?.(job) ?? job.subject, who = desk.nameOf(about) || job.face.whose?.(job) || job.typed.get("whose") || "", whose = who || desk.word(String(job.input["subject"] ?? "").startsWith("teacher:") ? "for_the_teacher" : "the_class"), title = desk.word(job.face.kind), hidden = desk.hidden && desk.settings.hide === "all";
  // What became of another press is told here too; that of this tool stands in its foot.
  const other = toTell(desk, job.keptSays?.press.tap ?? job.tap), bed = who ? { "--bed": `var(--c-${about}, var(--machine))`, "--on-bed": `var(--on-c-${about}, var(--on-machine))` } : { "--bed": "var(--machine)", "--on-bed": "var(--on-machine)" };
  return h("dialog", { key: `drawer:${job.id}`, class: ["drawer", "tool-drawer", job.face.kind, hidden && "hidden"].filter(Boolean).join(" "), "aria-label": [title, who].filter(Boolean).join(", "), css: bed },
    h("div", { key: "top", class: "top" }, job.face.sign && h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: job.face.sign })), h("h2", null, h("strong", null, whose), h("span", null, title), job.day !== desk.board?.day && h("small", null, job.day)),
      // What still counts for another pupil stays in sight, and in reach, while he works on this one.
      leaving(desk, goingOut(desk).filter((g) => g.line.subject !== about)),
      h("button", { type: "button", class: "shut", "data-press": "close", "aria-label": desk.word("close"), "aria-keyshortcuts": "Escape", press: () => desk.show(null) }, h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: "M6 6l12 12M18 6L6 18" })))),
    job.face.above?.(job),
    other && outcome(desk, other),
    h("div", { key: "inside", class: "inside", tabindex: "0", "aria-label": title }, roll(job, s)),
    foot(job, s));
}
