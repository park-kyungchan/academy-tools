/**
 * Holds the books that stand beside this source against what the store takes (R57). gang-a-install runs it in each release that it
 * builds, on the real books of the server, for the repository holds invented ones only. Prints counts and book codes, never a title.
 */
import { bookActions, bookFiles, Books, inBatches } from "./books.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the structure files are data
/** What does not fit, by course; none when every book can be kept. */
export function unfitBooks(lms: Any, pinned: Any): string[] {
  const books = new Books(lms, pinned), bad: string[] = [], keys = lms.records.flatMap((r: Any) => r.courseKeys as string[]);
  if (!keys.length) bad.push("no book");
  for (const key of keys) {
    const e = books.ofCourse({ courseKey: key, name: "A course" });
    if (!e || !e.units.length) { bad.push(key + ": no units"); continue; }
    const all = inBatches(bookActions(e, () => false)), seen = new Set<string>();
    if (Math.max(...all.map((b) => b.length)) > 64) bad.push(key + ": a batch over 64");
    for (const a of all.flat().filter((x) => x.action_type === "record_unit")) {
      const parent = (a.parameters["parent"] as { native_key: string } | undefined)?.native_key;
      if (parent !== undefined && !seen.has(parent)) bad.push(key + ": a unit before its parent");
      seen.add((a.parameters["this"] as { native_key: string }).native_key);
    }
    if (seen.size !== e.units.length) bad.push(key + ": two units with one key");
  }
  return [...new Set(bad)];
}

if (import.meta.main) {
  const { lms, pinned } = bookFiles(), bad = "invented" in lms || "invented" in pinned ? ["the invented books"] : unfitBooks(lms, pinned);
  console.log(JSON.stringify({ ok: !bad.length, books: lms.records.length, failed: bad.length, first: bad.slice(0, 10) }));
  process.exit(bad.length ? 1 : 0);
}
