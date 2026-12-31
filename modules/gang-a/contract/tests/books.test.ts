import { expect, test } from "bun:test";
import { bookActions, bookFiles, bookKey, Books, inBatches, type Edition } from "../store/books.ts";
import { unfitBooks } from "../store/check-books.ts";

const edition: Edition = { code: "ZZ31", courseKey: "900000001031", label: "Compass 1-1 v1", name: "Compass 1-1", id: null, workbook: false, revision: "v1", curriculum: "", skipped: 0,
  // A list may name a step before its unit; the store asks for the parent first.
  units: [{ key: "ZZ31|1|1", parent: "ZZ31|1", level: "section", title: "Step 1", no: "1", position: 2, chapter: "1", code: "1", paper: "920000000031" }, { key: "ZZ31|1", parent: "", level: "large", title: "Circles", no: "1", position: 1, chapter: "1", code: "1" }] };
const keys = (has: (t: string, k: string) => boolean) => bookActions(edition, has).map((a) => `${a.action_type} ${(a.parameters["this"] as { native_key: string }).native_key}`);

test("R57 a book, its edition and its units go in, each unit after its parent, and only what is missing", () => {
  expect(keys(() => false)).toEqual([`record_book ${bookKey(edition)}`, "record_edition ZZ31", "record_unit ZZ31|1", "record_unit ZZ31|1|1"]);
  expect(keys((t, k) => t !== "book_unit" || k === "ZZ31|1")).toEqual(["record_unit ZZ31|1|1"]);
  expect(keys(() => true)).toEqual([]);
});
test("R57 a book of the structure files is cut into batches the engine takes, parents never later than their units", () => {
  const e = new Books().ofPaper("no such paper") ?? null;
  expect(e).toBeNull();
  const books = JSON.parse(require("node:fs").readFileSync(`${import.meta.dir}/../../../academy-workbench/tools/edu-ops/data/textbook-structure-lms.json`, "utf8")) as { records: { courseKeys: string[] }[] };
  const course = books.records.find((r) => r.courseKeys.length)!.courseKeys[0]!, found = new Books().ofCourse({ courseKey: course, name: "A course" })!;
  const all = inBatches(bookActions(found, () => false)), seen = new Set<string>();
  expect(all.length).toBeGreaterThan(1);
  expect(Math.max(...all.map((b) => b.length))).toBeLessThanOrEqual(64);
  for (const a of all.flat().filter((x) => x.action_type === "record_unit")) {
    const parent = (a.parameters["parent"] as { native_key: string } | undefined)?.native_key;
    expect(parent === undefined || seen.has(parent)).toBe(true);
    seen.add((a.parameters["this"] as { native_key: string }).native_key);
  }
});
// The same is asked of every real book when a release is built: gang-a-install runs check-books.ts on the files of the server.
test("R57 the check of a release finds a book without units and two units with one key, and passes the files as they are", () => {
  const { lms, pinned } = bookFiles();
  expect(unfitBooks(lms, pinned)).toEqual([]);
  expect(unfitBooks({ records: [] }, pinned)).toEqual(["no book"]);
  const empty = structuredClone(lms);
  empty.records[0].units = [];
  expect(unfitBooks(empty, pinned)).toEqual([empty.records[0].courseKeys[0] + ": no units"]);
});
test("R57 a release with the invented books of the repository is refused", async () => {
  const run = Bun.spawn([process.execPath, "--no-env-file", import.meta.dir + "/../store/check-books.ts"], { stdout: "pipe", stderr: "pipe" });
  expect([await run.exited, JSON.parse(await new Response(run.stdout).text()).first]).toEqual([1, ["the invented books"]]);
});
