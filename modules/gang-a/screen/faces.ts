/** The faces of all jobs, in the order of a lesson, and the only place of the screen that knows them all. */
import { jobOf, JOBS } from "../contract/job/registry.ts";
import { UNBUILT } from "../contract/job/unbuilt.ts";
import { JOB_KINDS, type EffectKind, type JobKindId } from "../contract/vocabulary.ts";
import type { Face } from "./frame.ts";
import { FOUND } from "./jobs-found.ts";
import type { JobShown } from "./transport/port.ts";
import { bringWords } from "./words.ts";

/** Which rows of the board wait for which job, until its part brings a face. Effects find their job by their kind. */
const ROWS: Partial<Record<JobKindId, string>> = { homework_check: "homework", daily_record: "record", clinic: "paper" };
/** Whose bench: these belong to no pupil (R12 of jobs.md). */
const OF_CLASS: readonly JobKindId[] = ["exam_paper", "cism", "week_list"];
/** On a pupil's plate and on the bench of the class: a pupil who is not here yet has no plate, and an exam of a grade belongs to nobody. */
const OF_BOTH: readonly JobKindId[] = ["pupil_card", "marks"];
/**
 * What the thing looks like in the room: a ticked notebook, a log, a plaster, a printer, a glass over a sheet, a phone, a paper with a clock, a week, two chairs, a book;
 * a door ajar, a stair, a sheet with holes, a coin with its two halves, a microphone, a card with a face.
 */
const SIGNS: Partial<Record<JobKindId, string>> = {
  homework_check: "M6 3h13v18H6zM3 7h4M3 12h4M3 17h4M10 12l2.5 2.5L16.5 9", daily_record: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3", clinic: "M4.5 13.5l9-9a4.2 4.2 0 0 1 6 6l-9 9a4.2 4.2 0 0 1-6-6zM9 9l6 6",
  print: "M7 9V3h10v6M4 9h16v8h-3M7 17H4V9M7 14h10v7H7z", study_report: "M4 3h12v7M4 3v18h7M8 8h4M19.5 21.5l-2.6-2.6M18 16a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0z", alimtalk: "M4 5h16v11h-8l-5 4v-4H4z",
  exam_paper: "M13 21H5V3h12v6M9 7h4M21 16a4 4 0 1 1-8 0a4 4 0 0 1 8 0zM17 14v2h1.5", cism: "M4 6h16v14H4zM4 11h16M8 3v4M16 3v4M9.3 11v9M14.7 11v9", counselling: "M4 4v9h6v7M4 13v7M20 4v9h-6v7M20 13v7", book_report: "M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1c3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14",
  next_time: "M4 21V3h11v18M4 21h16M15 5l5 2v14M12 12v1.5", lesson_steps: "M3 20h18V5h-5v5h-5v5H6v5", marks: "M5 3h14v18H5zM9 8a1 1 0 1 0 .01 0M15 12a1 1 0 1 0 .01 0M9 16a1 1 0 1 0 .01 0",
  week_list: "M12 3a9 9 0 1 0 .01 0M12 3l-2 5 4 4-3 4 1 5", on_the_way: "M19 9V8l-5-5H5v18h5M14 3v5h5M8.5 9H11M8.5 13h4M13 21l.8-3.4 5.4-5.4 2.6 2.6-5.4 5.4z", pupil_card: "M3 5h18v14H3zM8.5 9a2 2 0 1 0 .01 0M5.5 16c.5-3.5 5.5-3.5 6 0M15 10h3M15 14h3",
};
const plain = (kind: JobKindId): Face => {
  const effects = JOBS.find((j) => j.id === kind)?.effects.map((e) => e.kind as EffectKind) ?? [];
  return { kind, ...(SIGNS[kind] === undefined ? {} : { sign: SIGNS[kind] }), of: OF_BOTH.includes(kind) ? "both" : OF_CLASS.includes(kind) ? "class" : "pupil", effects, saves: kind === "daily_record" || kind === "cism",
    waits: (r) => r.part === ROWS[kind] || (r.part === "effect" && effects.includes(r.kind as EffectKind) && !["confirmed", "cancelled", "replaced"].includes(r.state)),
    input: (p, row, day) => ({ ...(p ? { student: p.key } : {}), day, ...(row ? { [row.part]: row.key } : {}) }) };
};
/**
 * A part that is built brings `jobs/<job>.ts`, which takes the place of the plain face; its sign and its effects come from here when it
 * names none. A kind that has only its name yet hangs nowhere: there is nothing to open.
 */
export const facesWith = (found: readonly Face[]): Face[] => JOB_KINDS.filter((k) => !UNBUILT.includes(k)).map((k) => { const own = found.find((f) => f.kind === k), base = plain(k); return own ? { ...(base.sign ? { sign: base.sign } : {}), of: base.of!, effects: base.effects!, ...own } : base; });
export const FACES: readonly Face[] = facesWith(FOUND);
/** The signs of all kinds, also of those that do not hang yet. */
export const signOf = (kind: string): string | undefined => SIGNS[kind as JobKindId];
bringWords(FACES);

/** What a job looks like in the invented class: its own example, made by its own derivation and view. */
export function exampleOf(kind: string): JobShown {
  const j = jobOf(kind);
  if (!j) throw new Error(`no such job: ${kind}`);
  const f = j.fixtures.ok;
  return { view: j.view(j.derive(j.input.parse(f.input), j.facts.parse(f.facts), j.edits.parse(f.edits)), "pc"), example: true };
}
