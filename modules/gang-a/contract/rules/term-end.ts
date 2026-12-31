/** Which volume of a series ends a term (R71): read from the list of books, never assumed. */

export type TermEnd = "yes" | "no" | "unknown";
/** A book as the store names it (`bookActions` in `store/books.ts`): grade is "E5" or "M1", volume 0 is a book without a number. */
export interface Volume { series: string; grade: string; term: number; volume: number }

/** "unknown" when the book has no number or the list does not hold it: then nobody has read where its term ends. */
export function endsTerm(book: Volume, volumes: readonly Volume[]): TermEnd {
  const same = volumes.filter((v) => v.series === book.series && v.grade === book.grade && v.term === book.term).map((v) => v.volume);
  if (book.volume < 1 || !same.includes(book.volume)) return "unknown";
  return book.volume === Math.max(...same) ? "yes" : "no";
}

interface Listed { identity?: { brand?: string; schoolLevel?: string; grade?: number; term?: number; volume?: number | null } | null }
interface Files { readFileSync(path: string, encoding: "utf8"): string }
let kept: readonly Volume[] | undefined;
/**
 * The numbered volumes of the structure file, read once. The job kinds may be bundled for the page too, so the file system is asked for
 * at run time and not imported: in a browser, or without the file, the list is empty and every answer is "unknown".
 */
export function termVolumes(): readonly Volume[] {
  if (kept) return kept;
  try {
    const host = (globalThis as unknown as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const files = host?.getBuiltinModule?.("node:fs") as Files | undefined;
    if (!files) return [];
    const list = JSON.parse(files.readFileSync(`${import.meta.dir}/../../../academy-workbench/tools/edu-ops/data/textbook-structure.json`, "utf8")) as { records: Listed[] };
    kept = list.records.flatMap(({ identity: i }) => {
      if (!i?.brand || !i.grade || !i.term || !i.volume) return [];
      // The same spelling as `identity` and `bookActions` in store/books.ts, or no book of the store would be found.
      return [{ series: i.brand.replace(/\s/g, ""), grade: `${i.schoolLevel === "middle" ? "M" : "E"}${i.grade > 6 ? i.grade - 6 : i.grade}`, term: i.term, volume: i.volume }];
    });
    return kept;
  } catch {
    return [];
  }
}
