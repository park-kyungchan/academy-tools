/**
 * What calls for a pupil, in the order of a lesson, and how far the pupil is at each machine. Facts of the store only: no rank is made up here,
 * and what the store does not say is not shown.
 */
import { type Child, flag, h, type Is } from "../kit.ts";
import { type Desk, type Face, type Pupil, unsent } from "./door.ts";
import { goTo, type Machine } from "./machines.ts";

export const isHidden = (desk: Desk, p: Pupil): boolean => desk.hidden && (desk.settings.hide === "all" || desk.present !== p.key);
export const isAway = (desk: Desk, p: Pupil): boolean => desk.absenceOf(p.key) !== null;
const dayOf = (desk: Desk): string => desk.board?.day ?? "";

/** No homework is given for a later day, and he has not said "no homework". The board that this device kept does not know it. */
export function lacksNext(desk: Desk, p: Pupil): boolean {
  const day = dayOf(desk);
  return desk.keptAt === "" && day !== "" && !p.rest.some((r) => r.part === "homework" && r.state === "given" && r.day > day) && !desk.isLeft("homework", `${p.key}|${day}`);
}
const messageAt = (desk: Desk, p: Pupil): Is => {
  const day = dayOf(desk), sent = p.rest.some((r) => r.part === "effect" && r.kind === "alimtalk" && r.day === day && r.state === "confirmed") || [...desk.effects.values()].some((l) => l.kind === "alimtalk" && l.subject === p.key && l.day === day && l.state === "confirmed");
  return sent ? "sent" : unsent(desk, p.key) ? "waits" : "";
};
function recordAt(desk: Desk, p: Pupil): Is {
  if (desk.keptAt !== "") return "";
  const r = p.rest.find((x) => x.part === "record" && x.day === dayOf(desk));
  return !r ? "open" : r.state !== "on_lms" ? "written" : messageAt(desk, p) === "sent" ? "sent" : "saved";
}
/** `n`: how much waits there for this pupil. */
export function isAt(desk: Desk, face: Face, p: Pupil, n: number): Is {
  if (face.kind === "daily_record") return recordAt(desk, p);
  if (face.kind === "alimtalk") return messageAt(desk, p);
  if (face.kind === "homework_check" && !n) return p.checked ? "done" : p.excused ? "excused" : "";
  return !n ? "" : face.kind === "homework_check" && isAway(desk, p) ? "away" : "waits";
}

/** The kinds that call from a shaft, each in the colour of its machine; an unmarked test in the colour of an unmarked marble. */
const CALLS: readonly (readonly [kind: string, colour: string])[] = [["homework_check", "desk"], ["marks", "written"], ["clinic", "printer"], ["next_time", "typer"]];
/** More than three have no room for their words; the last in the order of the lesson comes up when one before it is done. */
const MOST = 3;
export interface Call { kind: string; colour: string; machine: Machine }
export function callsOf(desk: Desk, p: Pupil, machines: readonly Machine[]): Call[] {
  if (isAway(desk, p)) return [];
  const unlooked = machines.some((m) => m.face.kind === "homework_check" && m.waits.includes(p));
  // The next homework follows from the last one: before that is looked at, a flag for it would hang at everybody and say nothing.
  return CALLS.flatMap(([kind, colour]) => { const machine = machines.find((m) => m.face.kind === kind); return machine && (kind === "next_time" ? !unlooked && lacksNext(desk, p) : machine.waits.includes(p)) ? [{ kind, colour, machine }] : []; });
}
export function calls(desk: Desk, p: Pupil, machines: readonly Machine[]): Child {
  const all = callsOf(desk, p, machines), some = all.slice(0, MOST);
  return all.length > 0 && h("div", { key: "calls", class: "r-calls", role: "group", "aria-label": desk.word("jobs") }, some.map((c, i) => flag({ id: `call:${c.kind}:${p.key}`, text: desk.word(`call.${c.kind}`), said: `${p.name}: ${desk.word(c.kind === "next_time" ? "call.none_next" : c.kind)}`, colour: c.colour, first: i === 0, press: () => goTo(desk, c.machine, p) })));
}
