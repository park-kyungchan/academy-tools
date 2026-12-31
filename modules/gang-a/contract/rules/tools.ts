/** Which tools hang out for a pupil, from our store alone (R12 of jobs.md, contract R59). */
import type { JobKindId } from "../vocabulary.ts";

export interface ToolOut { job: JobKindId; /** `<type>:<key>` of what it is about; empty for the day itself. */ object: string; day: string }
interface Row { part: string; key: string; state: string; kind: string; day: string }
export interface ToolFacts {
  today: string; rows: readonly Row[];
  /** `sql_unfinished`: what was left half done on ANY day, without what he said will not be done. */
  unfinished: readonly { what: string; object: string; day: string }[];
  /** Steps of the present unit that are not done. */
  steps_open: number;
  /** "No homework" was pressed for today. */
  no_homework: boolean;
}
const LEFT: Readonly<Record<string, JobKindId>> = { report: "study_report", message: "alimtalk", hand_in: "book_report" };
/** A paper in his hands waits for marks; one that is only chosen, or only on the LMS, waits to be given out. */
const PAPER: Readonly<Record<string, JobKindId>> = { chosen: "clinic", on_lms: "print", printed: "marks" };
export function toolsOut(f: ToolFacts, on_drive: ReadonlySet<string> = new Set()): ToolOut[] {
  const out: ToolOut[] = [], at = (part: string): Row[] => f.rows.filter((r) => r.part === part);
  for (const h of at("homework")) if (h.day <= f.today && h.state !== "checked" && h.state !== "excused") out.push({ job: "homework_check", object: `homework:${h.key}`, day: h.day });
  if (!f.no_homework && !at("homework").some((h) => h.day > f.today)) out.push({ job: "next_time", object: "", day: f.today });
  if (f.steps_open > 0) out.push({ job: "lesson_steps", object: "", day: f.today });
  const records = at("record").filter((r) => r.state !== "on_lms");
  for (const r of records) out.push({ job: "daily_record", object: `lesson_record:${r.key}`, day: r.day });
  if (!at("record").some((r) => r.day === f.today)) out.push({ job: "daily_record", object: "", day: f.today });
  for (const p of at("paper")) {
    const job = on_drive.has(p.key) ? "marks" : PAPER[p.state];
    if (job) out.push({ job, object: `paper:${p.key}`, day: p.day });
  }
  for (const u of f.unfinished) { const job = LEFT[u.what]; if (job) out.push({ job, object: u.object, day: u.day }); }
  return out;
}
