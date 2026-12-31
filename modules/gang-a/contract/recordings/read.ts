/**
 * The recordings of the real edu-ops, for the tests and for the false one. invented.json is made by record.ts and real.json by public.ts;
 * nobody edits them. made-up.json is another thing: answers that nobody has seen, written by hand after the source.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ended, OpId } from "../ops/table.ts";

/** What had really happened when the answer came. For a look: what it can prove. */
export const MEANINGS = ["ok", "refused", "drift", "busy", "uncertain", "killed_before", "killed_after", "found", "not_found", "cannot_tell"] as const;
export type Meaning = (typeof MEANINGS)[number];
export interface Recording {
  op: OpId; meaning: Meaning; about: string; argv: string[];
  /** null: the process was killed. */
  exit: number | null;
  /** How many writes took effect on the other side during this very call. */
  happened: number;
  answer: Record<string, unknown> | null;
}
/**
 * A review token is a digest of a plan, and behind that name a digest looks like a live key to the guard of a repository.
 * So on disk each says that it is invented; whoever reads a recording gets the form that the program really prints.
 * Only the two forms that the anonymiser makes are marked: a real digest that slipped through stays bare, and the guard refuses it.
 */
export const written = (text: string): string => text.replace(/("reviewToken":")((?:(?:ab){31}[0-9]{2}|([0-9a-f]{4})\3{15})")/g, "$1invented-$2");
const printed = (text: string): string => text.replace(/("reviewToken":")invented-([0-9a-f]{64}")/g, "$1$2");
const read = (name: string): Recording[] => JSON.parse(printed(readFileSync(join(import.meta.dir, name), "utf8"))) as Recording[];
/** Every meaning, from the real program against the invented servers of its own tests. */
export const recordings = (): Recording[] => read("invented.json");
/** Readings of the real server, their values invented; the only witness for what no invented server shows. */
export const realRecordings = (): Recording[] => read("real.json");
/**
 * Answers that no invented server gives and no real one was asked for, in the form that the source gives them; `about` begins with
 * "made up: ". Each goes when somebody has recorded the real one.
 */
export const madeUp = (): Recording[] => read("made-up.json");
export const ended = (r: Recording): Ended => ({ exit: r.exit, stdout: r.answer === null ? "" : JSON.stringify(r.answer), stderr: "" });
/** The first recording of an operation with this meaning, and with these words about it. */
export function recorded(all: readonly Recording[], op: OpId, meaning: Meaning, about = ""): Recording {
  const r = all.find((x) => x.op === op && x.meaning === meaning && x.about.includes(about));
  if (!r) throw new Error(`no recording of ${op} ${meaning} ${about}`);
  return r;
}
