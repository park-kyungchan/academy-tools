/**
 * A section that he called done and that later tests put in doubt: he wants to hear it at the very next lesson, so it takes the line under the name.
 * The service brings it as `doubts` beside the board; a board without that list says nothing of it here either.
 */
import { shortName } from "../kit.ts";
import type { Desk, Doubt, Pupil } from "./door.ts";

export const doubtsOf = (desk: Desk, p: Pupil): readonly Doubt[] => (desk.board?.doubts ?? []).filter((d) => d.student === p.key);
const nameOf = (p: Pupil, d: Doubt): { no: string; title: string } => { for (const u of p.units) { const s = u.sections.find((x) => x.key === d.section || x.key.endsWith(`|${d.section}`)); if (s) return { no: u.no, title: s.title }; } return { no: "", title: "" }; };
/** One line. Where the name of the section does not fit, its number stands alone; no word is cut. */
export function doubtLine(desk: Desk, p: Pupil, width: number): string {
  const all = doubtsOf(desk, p), first = all[0];
  if (!first) return "";
  if (all.length > 1) return desk.word("room.doubts_n", { n: all.length });
  const { no, title } = nameOf(p, first), whole = desk.word("room.doubt", { s: `${no} ${title}`.trim() });
  return no === "" ? desk.word("room.doubts_n", { n: 1 }) : shortName(whole, width) === whole ? whole : desk.word("room.doubt", { s: no });
}
/** Each in full: what he called done, when, and what came after. */
export const doubtsTold = (desk: Desk, p: Pupil): string[] => doubtsOf(desk, p).map((d) => { const { no, title } = nameOf(p, d); return desk.word("room.doubt_long", { s: `${no} ${title}`.trim(), d: d.done_on, n: d.items, w: d.wrong }); });
