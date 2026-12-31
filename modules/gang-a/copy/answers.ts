/**
 * His answers between two copies. `questions` takes them into `readings.json` in its `--out`, and `make` closes by the one beside the sources:
 * between the two an older file can come back, and close again what he has taken back since. So one list for a host, beside the list of the
 * pupils, holds the digest of every entry that was taken and of every one that another replaced. It holds no word of his, and only grows.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonical } from "../contract/canonical.ts";
import { CopyRefusal, notLive, writeWhole } from "./places.ts";
import { digest } from "./questions.ts";

export const readingsAt = (file: string): unknown[] => { const x: unknown = JSON.parse(readFileSync(notLive(file), "utf8")); if (!Array.isArray(x)) throw new CopyRefusal("readings_unreadable", file); return x; };
export const answersIn = (out: string): string => join(out, "readings.json");
export const entryId = (x: unknown): string => digest(canonical(x));
export const replacedBy = (x: unknown): string[] => { const i = (x as { instead?: unknown } | null)?.instead; return Array.isArray(i) ? i.map(String) : []; };
/** How many of `entries` the list `had` neither holds nor replaced: his answers of since. */
export const newTo = (had: readonly unknown[], entries: readonly unknown[]): number => { const known = new Set(had.flatMap((x) => [entryId(x), ...replacedBy(x)])); return entries.filter((x) => !known.has(entryId(x))).length; };

/** `stand`: what was committed and nothing replaced. `gone`: what a later answer replaced, or he took back. `pending`: written before `readings.json` so a killed run still blocks `make` yet lets him answer that place anew. */
interface Pending { id: string; place: string; instead: string[] }
interface Taken { stand: string[]; gone: string[]; pending?: Pending[] }
export const takenAt = (pupils: string): string => join(dirname(pupils), "taken.json");
const placeDigest = (x: unknown): string => digest(String((x as { place?: unknown } | null)?.place ?? ""));
function takenFor(pupils: string): Taken {
  const file = takenAt(pupils);
  if (!existsSync(file)) return { stand: [], gone: [] };
  let x: unknown;
  try { x = JSON.parse(readFileSync(file, "utf8")); } catch { /* said below */ }
  const { stand, gone, pending } = (x ?? {}) as Partial<Record<keyof Taken, unknown>>, ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === "string");
  const isPending = (v: unknown): v is Pending => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>;
    return typeof o["id"] === "string" && typeof o["place"] === "string" && ids(o["instead"]);
  };
  if (!ids(stand) || !ids(gone) || (pending !== undefined && (!Array.isArray(pending) || !pending.every(isPending)))) throw new CopyRefusal("answers_list_broken", file);
  return { stand, gone, ...(pending?.length ? { pending } : {}) };
}
const writeTaken = (pupils: string, was: Taken, next: Taken, rename?: (from: string, to: string) => void): void => {
  if (canonical({ ...next }) !== canonical({ ...was })) writeWhole(takenAt(pupils), JSON.stringify(next, null, 1), rename);
};
/** Written before `readings.json`: records in-flight entries under `pending` (with hashed `place`), and retires any earlier lost pending entry for a place answered anew. */
export function markPending(pupils: string, readings: readonly unknown[], answered: ReadonlySet<string>, rename?: (from: string, to: string) => void): void {
  const was = takenFor(pupils), standSet = new Set(was.stand), goneSet = new Set(was.gone), readingIds = new Set(readings.map(entryId)), nextPending: Pending[] = [];
  for (const p of was.pending ?? []) {
    if (answered.has(p.place) && !readingIds.has(p.id)) goneSet.add(p.id);
    else if (!standSet.has(p.id) && (!goneSet.has(p.id) || readingIds.has(p.id))) nextPending.push(p);
  }
  for (const x of readings) {
    const id = entryId(x), place = placeDigest(x);
    if (!standSet.has(id) && (!goneSet.has(id) || answered.has(place)) && !nextPending.some((p) => p.id === id)) nextPending.push({ id, place, instead: replacedBy(x) });
  }
  const gone = [...goneSet].sort(), pending = nextPending.sort((a, b) => a.id.localeCompare(b.id));
  writeTaken(pupils, was, { stand: [...was.stand].sort(), gone, ...(pending.length ? { pending } : {}) }, rename);
}
/** Every run of `questions` commits its entries into `stand`, also without a new answer: one that was cut after writing `readings.json` is made good by the next. An entry given anew and written leaves `gone` and stands. */
export function growTaken(pupils: string, readings: readonly unknown[], rename?: (from: string, to: string) => void, answered?: ReadonlySet<string>): void {
  const was = takenFor(pupils), pendingIds = new Set((was.pending ?? []).map((p) => p.id));
  const revived = new Set(readings.filter((x) => pendingIds.has(entryId(x)) || answered?.has(placeDigest(x))).map(entryId));
  const old = new Set([...was.gone.filter((id) => !revived.has(id)), ...readings.flatMap(replacedBy)]), ids = new Set(readings.map(entryId));
  const stand = [...new Set([...was.stand, ...ids])].filter((id) => !old.has(id)).sort(), gone = [...old].sort();
  const standSet = new Set(stand), pending = (was.pending ?? []).filter((p) => !ids.has(p.id) && !old.has(p.id) && !standSet.has(p.id));
  writeTaken(pupils, was, { stand, gone, ...(pending.length ? { pending } : {}) }, rename);
}
/** An entry that he replaced or took back, through whichever output, counts no more. `next` and `answered` let a retry or a new answer for the same place supersede an unfinished pending entry. */
export function noneReplaced(pupils: string, readings: readonly unknown[], file: string, next?: readonly unknown[], answered?: ReadonlySet<string>): void {
  const taken = takenFor(pupils), gone = new Set(taken.gone), stand = new Set(taken.stand), nextIds = new Set((next ?? []).map(entryId)), pendingIds = new Set((taken.pending ?? []).map((p) => p.id));
  const resaid = new Set((next ?? []).filter((x) => stand.has(entryId(x))).flatMap(replacedBy));
  const pendingGone = new Set((taken.pending ?? []).filter((p) => !answered?.has(p.place) && !nextIds.has(p.id)).flatMap((p) => p.instead));
  const n = readings.filter((x) => { const id = entryId(x); return (gone.has(id) && !resaid.has(id) && !pendingIds.has(id)) || pendingGone.has(id); }).length;
  if (n) throw new CopyRefusal("answers_newer", `${n} entries of ${file} were replaced since by a later answer; take the readings.json that holds that one`);
}
/** `make` closes by the answers beside the sources. Newer ones, also one he took back or one left pending by a killed run, would be passed over without a word. */
export function noneNewer(out: string, pupils: string, given: readonly unknown[]): void {
  const mine = answersIn(out), n = existsSync(mine) ? newTo(given, readingsAt(mine)) : 0;
  if (n) throw new CopyRefusal("answers_newer", `${n} entries of ${mine} are not in readings.json of --from; lay that file into --from and name a new --out`);
  noneReplaced(pupils, given, "readings.json in --from");
  const taken = takenFor(pupils), known = new Set(given.flatMap((x) => [entryId(x), ...replacedBy(x)]));
  const more = [...taken.stand, ...(taken.pending ?? []).map((p) => p.id)].filter((id) => !known.has(id)).length;
  if (more) throw new CopyRefusal("answers_newer", `${more} answers that were taken through another output are not in readings.json of --from; lay the file that holds them there, or give them again with \`questions --answers\``);
}
