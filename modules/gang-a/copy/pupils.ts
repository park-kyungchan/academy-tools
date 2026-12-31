/** The one list of old words and keys: `{"<old word>": "p-…"}`. Every run on a host uses the same one, or a pupil would get a second key. */
import { existsSync, readFileSync } from "node:fs";
import { newPupilKey, PUPIL_KEY } from "../contract/keys.ts";
import { CopyRefusal, notLive, outside, writeWhole } from "./places.ts";
import type { Memory } from "./sources.ts";
import { basename, dirname, join, resolve } from "node:path";

export type Pupils = Record<string, string>;
/** The place of the list; its directory is held to the same rules as the output. */
export function listAt(path: string): string {
  const file = join(outside(dirname(resolve(path))), basename(path));
  if (existsSync(file)) notLive(file);
  return file;
}
export function readList(file: string): Pupils {
  if (!existsSync(file)) return {};
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(file, "utf8")); } catch { throw new CopyRefusal("pupil_keys_broken", file); }
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) throw new CopyRefusal("pupil_keys_broken", file);
  const keys = Object.values(kept);
  if (keys.some((k) => typeof k !== "string" || !PUPIL_KEY.test(k)) || new Set(keys).size !== keys.length) throw new CopyRefusal("pupil_keys_broken", file);
  return kept as Pupils;
}
/** Adds words, and only that: a word that has another key, or a key that another word has, is refused before anything is written. */
export function grow(file: string, more: Pupils, rename?: (from: string, to: string) => void): Pupils {
  const kept = readList(file), next = { ...more, ...kept };
  if (Object.entries(more).some(([word, key]) => next[word] !== key) || new Set(Object.values(next)).size !== Object.keys(next).length) throw new CopyRefusal("pupil_key_differs", file);
  if (Object.keys(next).length > Object.keys(kept).length) writeWhole(file, JSON.stringify({ ...kept, ...more }, null, 1), rename);
  return next;
}
const words = (m: Memory): string[] => m.objects.filter((o) => o.type === "student").map((o) => o.key);
/** Stops before writing when one pupil's word equals another pupil's LMS number. */
export function noWordIsNumber(m: Memory): void {
  const students = m.objects.filter((o) => o.type === "student");
  for (const a of students) {
    const id = a.props["student_id"], num = id === undefined || id === null ? "" : String(id);
    if (num && students.some((b) => b.key !== a.key && b.key === num)) throw new CopyRefusal("word_is_number", "a pupil's word is another pupil's student_id");
  }
}
/**
 * One key for each pupil of the old store, made once. `stored`: the words and keys of the new store, when it is there. Under another key
 * every pupil would be written a second time, and the engine erases nothing; so that is refused, and the list stays as it was.
 */
export function pupilKeys(m: Memory, file: string, stored: Pupils = {}): Pupils {
  noWordIsNumber(m);
  const kept = readList(file), wordOf = new Map(Object.entries(stored).map(([w, k]) => [k, w]));
  if (words(m).some((w) => Object.hasOwn(stored, w) && stored[w] !== kept[w]) || Object.entries(kept).some(([w, k]) => (Object.hasOwn(stored, w) && stored[w] !== k) || (wordOf.get(k) ?? w) !== w)) throw new CopyRefusal("pupil_key_differs", `${file} is not the list this store was made with`);
  return grow(file, Object.fromEntries(words(m).map((w) => [w, Object.hasOwn(kept, w) ? kept[w]! : newPupilKey()])));
}
/** For a comparison, which makes no key: a pupil without one was never copied with this list. */
export function pupilsKnown(m: Memory, file: string): Pupils {
  noWordIsNumber(m);
  const kept = readList(file);
  if (words(m).some((w) => !Object.hasOwn(kept, w))) throw new CopyRefusal("pupil_without_key", `${file} is not the list this store was made with`);
  return kept;
}
