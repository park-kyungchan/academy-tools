/** What became of a press that lies on no plate and in no open tool. */
import type { Desk, Said } from "../desk.ts";
import type { OpenJob } from "../job.ts";
import { h, type Node0 } from "../dom.ts";
import { knows } from "../words.ts";

/** What became of a press that lies on no plate. "Not saved" stands first, whatever the reason is. */
const SAYS_ALL: ReadonlySet<string> = new Set(["store_away", "no_line", "answer_lost"]);
/** Notes that he has seen in the open tool itself. */
const TOLD = new Set<string>();
/** A "Save" that ended before it went out, in a tool that he has left meanwhile. */
export interface Cut { cut: OpenJob }
/** What is to be told outside the tool `own` (its tap): a save that never went out, what is not settled, then what was kept with a note, such as that the record of the day tells it still. */
export function toTell(desk: Desk, own = ""): Said | Cut | undefined {
  // In the tool itself the foot says it, and then he has read it.
  if (desk.sheet?.is === "job" && desk.sheet.job.cut) desk.sheet.job.cutRead = true;
  const cut = [...desk.jobs.values()].find((j) => j.cut !== "" && !j.cutRead);
  if (cut) return { cut };
  if (desk.said.get(own)?.how === "kept") TOLD.add(own);
  return desk.unsettled().find((x) => x.press.tap !== own) ?? [...desk.said.values()].reverse().find((x) => x.how === "kept" && x.answer?.is === "kept" && x.answer.note !== undefined && !TOLD.has(x.press.tap));
}
function cutShort(desk: Desk, j: OpenJob): Node0 {
  const go = (): void => { if (j.pupil) desk.goPupil(j.pupil); void desk.openJob(j.face.kind, j.subject, j.input); }, read = (): void => { j.cutRead = true; desk.touch(); };
  return h("div", { key: `cut:${j.id}`, class: "ask said", role: "alert", "data-at": "" },
    h("p", null, h("strong", null, [desk.nameOf(j.pupil), desk.word(j.face.kind)].filter(Boolean).join(", ")), h("b", null, desk.word(j.face.saves ? "not_saved" : "not_sent")), h("span", null, desk.word(j.cut))),
    h("div", null, h("button", { type: "button", class: "yellow", "data-press": `cut:open:${j.id}`, press: go }, h("span", { class: "face" }, desk.word("open_it"))),
      h("button", { type: "button", class: "plain", "data-press": `cut:read:${j.id}`, press: read }, desk.word("close"))));
}
export function outcome(desk: Desk, s: Said | Cut): Node0 {
  if ("cut" in s) return cutShort(desk, s.cut);
  const a = s.answer, note = a?.is === "kept" ? a.note ?? "" : "", code = note !== "" ? note : s.how === "asking" ? "asking_store" : a && "code" in a ? a.code : "", whose = desk.whoseOf(s.press);
  const field = a?.is === "refused" && a.field ? ` (${a.field})` : "", now = a?.is === "question" ? a.now[0] : undefined;
  return h("div", { key: `said:${s.press.tap}`, class: "ask said", role: "alert", "data-at": "" },
    // Whose it is stands first: he reads this on the page of another pupil.
    h("p", null, h("strong", null, [whose.who, whose.tool].filter(Boolean).join(", ")), h("b", null, note !== "" || s.how === "asking" || SAYS_ALL.has(code) ? desk.word(code) : desk.word("not_done_now")), note === "" && s.how !== "asking" && !SAYS_ALL.has(code) && h("span", null, desk.word(code) + field), now && h("span", null, desk.word("there_now", { what: knows(now.label) ? desk.word(now.label) : now.label }))),
    s.how !== "asking" && h("div", null, h("button", { type: "button", class: "yellow", "data-press": `nod:${s.press.tap}`, press: () => desk.nod(s.press.tap) }, h("span", { class: "face" }, desk.word("close")))));
}

